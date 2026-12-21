const { spawn } = require('child_process');
const fs = require('fs');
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

const sessions = new Map(); // guildId -> { station, player, ffmpeg, restarts, stopped }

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

// ffmpeg lit le flux MP3 et l'encode directement en Opus : rien à recoder côté Node.
function startStream(station) {
  const ffmpeg = spawn(ffmpegPath(), [
    '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '5',
    '-user_agent', 'CloudyBot',
    '-i', station.url,
    '-vn', '-af', 'volume=0.7',
    '-c:a', 'libopus', '-b:a', '96k', '-ar', '48000', '-ac', '2',
    '-f', 'ogg', '-loglevel', 'warning', 'pipe:1'
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  let errors = '';
  ffmpeg.stderr.on('data', (chunk) => {
    errors = (errors + chunk).slice(-500);
    console.warn(`Radio ${station.name} (ffmpeg) : ${String(chunk).trim().slice(0, 300)}`);
  });
  ffmpeg.on('error', (error) => console.error(`Radio : ffmpeg n'a pas démarré (${error.message}).`));
  ffmpeg.on('close', (code, signal) => {
    if (signal !== 'SIGKILL') console.log(`Radio ${station.name} : ffmpeg terminé (code ${code}${errors ? `, ${errors.trim().slice(-200)}` : ''}).`);
  });

  return { ffmpeg, resource: createAudioResource(ffmpeg.stdout, { inputType: StreamType.OggOpus }) };
}

function stopRadio(guildId) {
  const session = sessions.get(guildId);
  if (!session) return false;

  session.stopped = true;
  sessions.delete(guildId);
  session.player.stop(true);
  session.ffmpeg?.kill('SIGKILL');
  session.connection?.off('stateChange', session.onConnection);
  return true;
}

function playRadio(connection, station) {
  const guildId = connection.joinConfig.guildId;
  stopRadio(guildId);

  const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Pause } });
  const session = { station, player, ffmpeg: null, restarts: 0, stopped: false };
  sessions.set(guildId, session);

  const play = () => {
    session.ffmpeg?.kill('SIGKILL');
    const { ffmpeg, resource } = startStream(station);
    session.ffmpeg = ffmpeg;
    player.play(resource);
  };

  player.on(AudioPlayerStatus.Playing, () => { session.restarts = 0; });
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
    console.log(`Radio ${station.name} : après 15 s, lecteur ${player.state.status}, ${seconds} s envoyées, connexion ${connection.state.status}, ffmpeg ${session.ffmpeg?.exitCode ?? 'en cours'}.`);
  }, 15000);
  player.on('error', (error) => console.error(`Radio ${station.name} : ${error.message}`));
  // Flux coupé sans qu'on l'ait demandé : on relance quelques fois avant d'abandonner.
  player.on(AudioPlayerStatus.Idle, () => {
    if (session.stopped) return;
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
