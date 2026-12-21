const { Events } = require('discord.js');
const { startBirthdayScheduler } = require('../utils/birthdayScheduler');
const { startAgentCacheScheduler } = require('../utils/valorantAgents');
const { startWeaponCacheScheduler } = require('../utils/valorantWeapons');
const { startCustomRoleScheduler } = require('../utils/customRoles');
const { startLiveAnnounceScheduler } = require('../utils/liveAnnounce');
const { startTrainingReminder } = require('../utils/trainingReminder');
const { startBumpReminder } = require('../utils/bumpReminder');
const { startGameActivity } = require('../utils/gameActivity');
const { startVoiceRanking } = require('../utils/voiceRanking');
const { seedVoiceSessions } = require('./voiceStateUpdate');
const { checkAlone } = require('../utils/voiceAutoLeave');
const { logError } = require('../utils/logger');
const config = require('../config');

module.exports = {
  name: Events.ClientReady,
  once: true,
  execute(client) {
    const commit = process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? 'local';
    console.log(`🚀 Bot démarré : connecté en tant que ${client.user.tag} (commit ${commit})`);
    startBirthdayScheduler(client);
    startAgentCacheScheduler();
    startWeaponCacheScheduler();
    startCustomRoleScheduler(client);
    startLiveAnnounceScheduler(client);
    startTrainingReminder(client);
    startBumpReminder(client);
    startGameActivity(client, config.guildId).catch((error) => logError('Détection des jeux (démarrage)', error));
    client.guilds
      .fetch(config.guildId)
      .then((guild) => {
        seedVoiceSessions(guild);
        // Resté seul dans un vocal après un redémarrage : il part au bout d'une minute.
        checkAlone(guild);
      })
      .catch((error) => logError('Sessions vocales (démarrage)', error));
    startVoiceRanking(client, config.guildId).catch((error) => logError('Classement vocal (démarrage)', error));
  }
};
