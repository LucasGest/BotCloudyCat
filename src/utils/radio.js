const { spawn } = require('child_process');
const fs = require('fs');
const { Readable } = require('stream');
const {
  createAudioPlayer, createAudioResource, AudioPlayerStatus, StreamType,
  NoSubscriberBehavior, VoiceConnectionStatus
} = require('@discordjs/voice');
const { logError } = require('./logger');

// Webradios publiques, en écoute libre. Ajouter une station ici suffit pour qu'elle apparaisse dans /radio.
const STATIONS = [
  { key: 'lofi', name: 'Lofi', description: 'lofi hip-hop', url: 'https://stream.laut.fm/lofi' },
  { key: 'chill', name: 'Groove Salad', description: 'chill, ambient (SomaFM)', url: 'https://ice1.somafm.com/groovesalad-128-mp3' },
  { key: 'fip', name: 'FIP', description: 'éclectique', url: 'https://icecast.radiofrance.fr/fip-midfi.mp3' },
  { key: 'fip-hiphop', name: 'FIP Hip-Hop', description: 'hip-hop, rap', url: 'https://icecast.radiofrance.fr/fiphiphop-midfi.mp3' },
  { key: 'mouv', name: "Mouv'", description: 'rap, urbain', url: 'https://icecast.radiofrance.fr/mouv-midfi.mp3' },
  { key: 'fip-groove', name: 'FIP Groove', description: 'funk, soul', url: 'https://icecast.radiofrance.fr/fipgroove-midfi.mp3' },
  { key: 'fip-electro', name: 'FIP Electro', description: 'électro', url: 'https://icecast.radiofrance.fr/fipelectro-midfi.mp3' },
  { key: 'fip-pop', name: 'FIP Pop', description: 'pop', url: 'https://icecast.radiofrance.fr/fippop-midfi.mp3' },
  { key: 'fip-rock', name: 'FIP Rock', description: 'rock', url: 'https://icecast.radiofrance.fr/fiprock-midfi.mp3' },
  { key: 'fip-jazz', name: 'FIP Jazz', description: 'jazz', url: 'https://icecast.radiofrance.fr/fipjazz-midfi.mp3' }
];

const MAX_RESTARTS = 3; // relances automatiques d'affilée si le flux se coupe
const RESTART_DELAY_MS = 5000;
const STABLE_PLAY_MS = 30000; // écoute sans coupure au-delà de laquelle on repart de zéro relance

const sessions = new Map(); // guildId -> { station, player, stream, restarts, stopped }

function ffmpegPath() {
  const { path } = require('@ffmpeg-installer/ffmpeg');
  // Sous Linux, le binaire doit être exécutable (normalement fait à l'installation).
  if (process.platform !== 'win32') {
    try {
      fs.accessSync(path, fs.constants.X_OK);
    } catch {
      fs.chmodSync(path, 0o755);
    }
  }
  return path;
}

// Node télécharge le flux (HTTPS, redirections) et ffmpeg ne fait que convertir le MP3 en Opus.
// Le ffmpeg embarqué est un binaire statique ancien : on ne lui confie pas le réseau.
function startStream(station) {
  const ffmpeg = spawn(ffmpegPath(), [
    '-i', 'pipe:0',
    '-vn', '-af', 'volume=0.7',
    '-c:a', 'libopus', '-b:a', '96k', '-ar', '48000', '-ac', '2',
    '-f', 'ogg', '-loglevel', 'warning', 'pipe:1'
  ], { stdio: ['pipe', 'pipe', 'pipe'] });

  const download = new AbortController();
  let errors = '';
  ffmpeg.stderr.on('data', (chunk) => {
    errors = (errors + chunk).slice(-500);
    console.warn(`Radio ${station.name} (ffmpeg) : ${String(chunk).trim().slice(0, 300)}`);
  });
  ffmpeg.stdin.on('error', () => {}); // ffmpeg arrêté pendant l'écriture : géré par 'close'
  ffmpeg.on('error', (error) => console.error(`Radio : ffmpeg n'a pas démarré (${error.message}).`));
  ffmpeg.on('close', (code, signal) => {
    download.abort();
    if (signal !== 'SIGKILL') console.log(`Radio ${station.name} : ffmpeg terminé (code ${code}, signal ${signal}${errors ? `, ${errors.trim().slice(-200)}` : ''}).`);
  });

  fetch(station.url, { headers: { 'User-Agent': 'CloudyBot' }, signal: download.signal })
    .then((response) => {
      if (!response.ok || !response.body) throw new Error(`HTTP ${response.status}`);
      const body = Readable.fromWeb(response.body);
      body.on('error', () => ffmpeg.stdin.end());
      body.pipe(ffmpeg.stdin);
    })
    .catch((error) => {
      if (!download.signal.aborted) console.error(`Radio ${station.name} : flux injoignable (${error.message}).`);
      ffmpeg.stdin.end();
    });

  const stop = () => { download.abort(); ffmpeg.kill('SIGKILL'); };
  return { ffmpeg, stop, resource: createAudioResource(ffmpeg.stdout, { inputType: StreamType.OggOpus }) };
}

function stopRadio(guildId) {
  const session = sessions.get(guildId);
  if (!session) return false;

  session.stopped = true;
  sessions.delete(guildId);
  session.player.stop(true);
  session.stream?.stop();
  session.connection?.off('stateChange', session.onConnection);
  return true;
}

function playRadio(connection, station) {
  const guildId = connection.joinConfig.guildId;
  stopRadio(guildId);

  const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
  const session = { station, player, stream: null, restarts: 0, stopped: false };
  sessions.set(guildId, session);

  const play = () => {
    session.stream?.stop();
    session.stream = startStream(station);
    const { resource } = session.stream;
    player.play(resource);
  };

  // Le compteur de relances ne repart à zéro qu'après une vraie écoute, pas au premier son.
  player.on(AudioPlayerStatus.Playing, () => { session.playingSince = Date.now(); });
  // Suivi dans les logs : on voit si le son démarre vraiment, et sinon où ça bloque.
  player.on('stateChange', (oldState, newState) => {
    if (oldState.status !== newState.status) console.log(`Radio ${station.name} : lecteur ${oldState.status} -> ${newState.status}`);
  });
  session.onConnection = (oldState, newState) => {
    if (oldState.status !== newState.status) console.log(`Radio ${station.name} : connexion vocale ${oldState.status} -> ${newState.status}`);
  };
  session.connection = connection;
  connection.on('stateChange', session.onConnection);
  setTimeout(() => {
    if (session.stopped) return;
    const seconds = Math.round((player.state.playbackDuration ?? 0) / 1000);
    console.log(`Radio ${station.name} : après 15 s, lecteur ${player.state.status}, ${seconds} s envoyées, connexion ${connection.state.status}, ffmpeg ${session.stream?.ffmpeg.exitCode ?? 'en cours'}.`);
  }, 15000);
  player.on('error', (error) => console.error(`Radio ${station.name} : ${error.message}`));
  // Flux coupé sans qu'on l'ait demandé : on relance quelques fois avant d'abandonner.
  player.on(AudioPlayerStatus.Idle, () => {
    if (session.stopped) return;
    if (session.playingSince && Date.now() - session.playingSince > STABLE_PLAY_MS) session.restarts = 0;
    session.playingSince = null;
    if (session.restarts >= MAX_RESTARTS) {
      logError(`Radio ${station.name}`, new Error(`flux injoignable après ${MAX_RESTARTS} relances, radio arrêtée`));
      stopRadio(guildId);
      return;
    }
    session.restarts += 1;
    setTimeout(() => { if (!session.stopped) play(); }, RESTART_DELAY_MS);
  });

  // Le bot quitte le vocal (/quitter, départ automatique, kick) : la radio s'arrête avec lui.
  connection.once(VoiceConnectionStatus.Destroyed, () => {
    if (sessions.get(guildId) === session) stopRadio(guildId);
  });

  connection.subscribe(player);
  play();
}

function currentStation(guildId) {
  return sessions.get(guildId)?.station ?? null;
}

module.exports = { STATIONS, playRadio, stopRadio, currentStation };
