const { Events } = require('discord.js');
const config = require('../config');
const { handlePresence } = require('../utils/gameActivity');
const { checkSoon, startedStreaming } = require('../utils/liveAnnounce');

module.exports = {
  name: Events.PresenceUpdate,
  async execute(oldPresence, newPresence) {
    if (newPresence.guild?.id !== config.guildId) {
      return;
    }

    if (startedStreaming(oldPresence, newPresence) && !newPresence.user?.bot) checkSoon(newPresence.client);
    await handlePresence(newPresence.member, newPresence);
  }
};
