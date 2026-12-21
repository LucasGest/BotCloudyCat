const fs = require('fs');
const path = require('path');
const {
  createAudioPlayer, createAudioResource, entersState, AudioPlayerStatus, StreamType, NoSubscriberBehavior
} = require('@discordjs/voice');

// Sons de La Sonothèque (lasonotheque.org), libres de droits (équivalent CC0).
const SOUNDS = {
  arrivee: path.join(__dirname, '..', '..', 'assets', 'sons', 'miaou-arrivee.ogg'),
  depart: path.join(__dirname, '..', '..', 'assets', 'sons', 'miaou-depart.ogg')
};
const MAX_WAIT_MS = 5000;

// Joue un miaulement court et attend qu'il soit fini. Ne lève jamais d'erreur : un son raté ne doit rien bloquer.
async function meow(connection, kind) {
  const file = SOUNDS[kind];
  if (!connection || !file) return false;

  const player = createAudioPlayer({ behaviors: { noSubscriber: NoSubscriberBehavior.Play } });
  player.on('error', () => {});
  try {
    player.play(createAudioResource(fs.createReadStream(file), { inputType: StreamType.OggOpus }));
    connection.subscribe(player);
    await entersState(player, AudioPlayerStatus.Playing, MAX_WAIT_MS);
    await entersState(player, AudioPlayerStatus.Idle, MAX_WAIT_MS);
    return true;
  } catch {
    return false;
  } finally {
    player.stop(true);
  }
}

module.exports = { meow, SOUNDS };
