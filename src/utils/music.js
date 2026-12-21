const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  createAudioPlayer, createAudioResource, AudioPlayerStatus, StreamType,
  NoSubscriberBehavior, VoiceConnectionStatus
} = require('@discordjs/voice');
const { isStaffMember } = require('./permissions');
const { logError } = require('./logger');

// Bibliothèque : les fichiers audio déposés par le staff dans ce salon.
const MUSIC_CHANNEL_ID = '1584555430212931705'; // 🎵・bibliothèque
const REQUESTS_CHANNEL_ID = '1584555432809078884'; // 📥・demandes-musique (staff)
const AUDIO_FILE = /\.(mp3|ogg|opus|wav|flac|m4a|aac|webm)$/i;
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const LIBRARY_CACHE_MS = 60 * 1000;
const MAX_MESSAGES = 5000;
const MAX_FAILURES = 3; // morceaux illisibles d'affilée avant d'arrêter la file

let library = { tracks: [], loadedAt: 0 };

// À appeler quand la bibliothèque change (demande acceptée) pour ne pas attendre la fin du cache.
function invalidateLibrary() {
  library = { tracks: [], loadedAt: 0 };
}

// Mentions ajoutées par YouTube et les convertisseurs, retirées du titre affiché.
// Seulement en fin de titre, pour garder « Video Games » ou « Madonna - Music ».
const TRAILING_NOISE = /(?:\s+(?:official|officiel(?:le)?|lyrics?|paroles|music|musique|vid[ée]o|clip|audio|visuali[sz]er|hd|hq|4k|remastered))+$/i;

function tidy(text) {
  return text.replace(/\s+/g, ' ').trim();
}

// « Artiste_-_Titre_feat._X_OFFICIAL_LYRIC_VIDEO.mp3 » -> « Artiste - Titre »
function titleFromFilename(filename) {
  const base = tidy(filename.replace(AUDIO_FILE, '').replace(/_/g, ' '));
  let clean = tidy(base
    .replace(/[([][^)\]]*[)\]]/g, ' ') // (feat. X), [Official Video]
    .replace(/\s(?:feat|ft)\.?\s.*?(?=\s-\s|$)/gi, ' '));
  const withoutNoise = tidy(clean.replace(TRAILING_NOISE, ''));
  if (withoutNoise && !/-$/.test(withoutNoise)) clean = withoutNoise;
  clean = clean.replace(/^[\s-]+|[\s-]+$/g, '').trim();
  return clean || base || filename;
}

// Sans accents, majuscules ni ponctuation : « Fly-day » et « Flyday », « 4h_du_mat. » et « 4h du mat » se retrouvent.
function normalize(text) {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function compact(text) {
  return normalize(text).replace(/ /g, '');
}

// Morceaux d'un message : seulement les fichiers audio, postés par le staff ou par le bot (demandes acceptées).
function tracksFromMessage(message) {
  const byThisBot = message.author?.id === message.client?.user?.id;
  if (!byThisBot && !isStaffMember(message.member)) return [];

  return [...message.attachments.values()]
    .filter((a) => AUDIO_FILE.test(a.name) && a.size <= MAX_FILE_BYTES)
    .map((a) => ({
      id: `${message.id}:${a.id}`,
      messageId: message.id,
      attachmentId: a.id,
      filename: a.name,
      title: titleFromFilename(a.name)
    }));
}

async function loadLibrary(client, { force = false } = {}) {
  if (!force && Date.now() - library.loadedAt < LIBRARY_CACHE_MS) return library.tracks;

  const channel = await client.channels.fetch(MUSIC_CHANNEL_ID);
  const tracks = [];
  let before;

  for (let fetched = 0; fetched < MAX_MESSAGES;) {
    const batch = await channel.messages.fetch({ limit: 100, before });
    if (batch.size === 0) break;
    for (const message of batch.values()) tracks.push(...tracksFromMessage(message));
    fetched += batch.size;
    before = batch.last().id;
  }

  tracks.sort((a, b) => a.title.localeCompare(b.title, 'fr'));
  library = { tracks, loadedAt: Date.now() };
  return tracks;
}

function searchTracks(tracks, query, limit = 25) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  return tracks.filter((t) => {
    const title = compact(t.title);
    return words.every((w) => title.includes(w));
  }).slice(0, limit);
}

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function ffmpegPath() {
  const { path: binary } = require('@ffmpeg-installer/ffmpeg');
  if (process.platform !== 'win32') {
    try {
      fs.accessSync(binary, fs.constants.X_OK);
    } catch {
      fs.chmodSync(binary, 0o755);
    }
  }
  return binary;
}

// Le fichier est téléchargé par Node (le ffmpeg embarqué est ancien : on ne lui confie pas
// le réseau), puis lu depuis le disque pour que tous les formats passent, M4A compris.
async function downloadTrack(client, track) {
  const channel = await client.channels.fetch(MUSIC_CHANNEL_ID);
  const message = await channel.messages.fetch(track.messageId); // adresse du fichier à jour
  const attachment = message.attachments.get(track.attachmentId);
  if (!attachment) throw new Error('fichier supprimé du salon');

  const response = await fetch(attachment.url);
  if (!response.ok) throw new Error(`téléchargement refusé (HTTP ${response.status})`);

  const file = path.join(os.tmpdir(), `cloudybot-${process.pid}-${track.attachmentId}${path.extname(track.filename)}`);
  fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
  return file;
}

function encode(file, title) {
  const ffmpeg = spawn(ffmpegPath(), [
    '-i', file,
    '-vn', '-c:a', 'libopus', '-b:a', '96k', '-ar', '48000', '-ac', '2',
    '-f', 'ogg', '-loglevel', 'error', 'pipe:1'
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  let errors = '';
  ffmpeg.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(-300); });
  ffmpeg.on('error', (error) => console.error(`Musique : ffmpeg n'a pas démarré (${error.message}).`));
  ffmpeg.on('close', (code, signal) => {
    fs.rm(file, { force: true }, () => {});
    if (code && signal !== 'SIGKILL') console.error(`Musique « ${title} » : lecture impossible (${errors.trim() || `code ${code}`}).`);
  });

  return { ffmpeg, resource: createAudioResource(ffmpeg.stdout, { inputType: StreamType.OggOpus, metadata: { title } }) };
}

const sessions = new Map(); // guildId -> { player, connection, queue, current, ffmpeg, failures, stopped }

function getSession(guildId) {
  return sessions.get(guildId) ?? null;
}

function stopMusic(guildId) {
  const session = sessions.get(guildId);
  if (!session) return false;

  session.stopped = true;
  sessions.delete(guildId);
  session.queue = [];
  session.player.stop(true);
  session.ffmpeg?.kill('SIGKILL');
  return true;
}

async function playNext(client, session) {
  session.ffmpeg?.kill('SIGKILL');
  session.ffmpeg = null;
  const track = session.queue.shift();
  session.current = track ?? null;

  if (!track || session.stopped) return;

  try {
    const file = await downloadTrack(client, track);
    if (session.stopped) {
      fs.rm(file, { force: true }, () => {});
      return;
    }
    const { ffmpeg, resource } = encode(file, track.title);
    session.ffmpeg = ffmpeg;
    session.startedAt = Date.now();
    session.player.play(resource);
  } catch (error) {
    console.error(`Musique « ${track.title} » : ${error.message}`);
    session.failures += 1;
    if (session.failures >= MAX_FAILURES) {
      logError('Musique', new Error(`${MAX_FAILURES} morceaux illisibles d'affilée, lecture arrêtée`));
      stopMusic(session.guildId);
      return;
    }
    await playNext(client, session);
  }
}

// Crée la file du serveur si besoin et la branche sur la connexion vocale.
function ensureSession(client, connection) {
  const guildId = connection.joinConfig.guildId;
  const existing = sessions.get(guildId);
  if (existing && existing.connection === connection) {
    connection.subscribe(existing.player); // un miaulement a pu prendre la main entre-temps
    return existing;
  }
  if (existing) stopMusic(guildId);

  const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
  const session = { guildId, player, connection, queue: [], current: null, ffmpeg: null, failures: 0, startedAt: 0, stopped: false };
  sessions.set(guildId, session);

  player.on(AudioPlayerStatus.Idle, () => {
    if (session.stopped) return;
    // Un morceau terminé en moins de 3 s est compté comme illisible.
    session.failures = Date.now() - session.startedAt < 3000 ? session.failures + 1 : 0;
    if (session.failures >= MAX_FAILURES) {
      logError('Musique', new Error(`${MAX_FAILURES} morceaux illisibles d'affilée, lecture arrêtée`));
      stopMusic(guildId);
      return;
    }
    playNext(client, session).catch((error) => logError('Musique', error));
  });
  player.on('error', (error) => console.error(`Musique : ${error.message}`));

  // Le bot quitte le vocal (/quitter, départ automatique, kick) : la musique s'arrête avec lui.
  connection.once(VoiceConnectionStatus.Destroyed, () => {
    if (sessions.get(guildId) === session) stopMusic(guildId);
  });

  connection.subscribe(player);
  return session;
}

// Ajoute des morceaux à la file ; lance la lecture si rien ne joue. Renvoie la position du premier ajouté.
async function enqueue(client, connection, tracks, { replace = false } = {}) {
  const session = ensureSession(client, connection);
  if (replace) session.queue = [];
  session.queue.push(...tracks);

  if (replace || !session.current) {
    session.failures = 0;
    await playNext(client, session);
    return 0;
  }
  return session.queue.length - tracks.length + 1;
}

async function skip(client, guildId) {
  const session = sessions.get(guildId);
  if (!session?.current) return null;
  const skipped = session.current;
  session.startedAt = Date.now() - 10000; // un passage volontaire n'est pas un échec
  session.player.stop(true); // déclenche le morceau suivant via l'état Idle
  return skipped;
}

module.exports = {
  MUSIC_CHANNEL_ID, REQUESTS_CHANNEL_ID, AUDIO_FILE,
  titleFromFilename, tracksFromMessage, searchTracks, shuffle,
  loadLibrary, invalidateLibrary, enqueue, skip, stopMusic, getSession
};
