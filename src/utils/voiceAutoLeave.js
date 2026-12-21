const { getVoiceConnection, joinVoiceChannel } = require('@discordjs/voice');

// Le bot quitte seul un salon vocal où il ne reste plus aucun membre (hors bots).
const ALONE_DELAY_MS = 60 * 1000;

const timers = new Map(); // guildId -> timer en cours

function humansIn(channel) {
  return channel ? channel.members.filter((member) => !member.user.bot).size : 0;
}

// Fait partir le bot proprement, y compris après un redémarrage où la connexion
// vocale est perdue alors que Discord le montre encore dans le salon.
function leaveVoice(guild) {
  const connection = getVoiceConnection(guild.id);

  if (connection) {
    connection.destroy();
    return;
  }

  const channel = guild.members.me?.voice.channel;
  if (channel) {
    joinVoiceChannel({
      channelId: channel.id,
      guildId: guild.id,
      adapterCreator: guild.voiceAdapterCreator,
      selfDeaf: true
    }).destroy();
  }
}

// À appeler à chaque changement vocal du serveur et au démarrage.
function checkAlone(guild) {
  const channel = guild.members.me?.voice.channel;
  const alone = Boolean(channel) && humansIn(channel) === 0;

  if (!alone) {
    clearTimeout(timers.get(guild.id));
    timers.delete(guild.id);
    return;
  }

  if (timers.has(guild.id)) {
    return;
  }

  timers.set(guild.id, setTimeout(() => {
    timers.delete(guild.id);
    const current = guild.members.me?.voice.channel;

    if (current && humansIn(current) === 0) {
      leaveVoice(guild);
      console.log(`Vocal : seul dans ${current.name} depuis une minute, salon quitté.`);
    }
  }, ALONE_DELAY_MS));
}

module.exports = { checkAlone, leaveVoice, humansIn, ALONE_DELAY_MS };
