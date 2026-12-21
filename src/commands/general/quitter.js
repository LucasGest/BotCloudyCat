const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { getVoiceConnection, VoiceConnectionStatus } = require('@discordjs/voice');
const { isStaffMember } = require('../../utils/permissions');
const { leaveVoice } = require('../../utils/voiceAutoLeave');
const { stopMusic } = require('../../utils/music');
const { meow } = require('../../utils/meow');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('quitter')
    .setDescription('Fait partir le bot du salon vocal.'),

  async execute(interaction) {
    const current = interaction.guild.members.me.voice.channel;

    if (!current && !getVoiceConnection(interaction.guild.id)) {
      await interaction.reply({ content: 'Je ne suis dans aucun salon vocal.', flags: MessageFlags.Ephemeral });
      return;
    }

    // Seuls les membres du même salon (ou le staff) peuvent faire partir le bot.
    const sameChannel = current && interaction.member.voice.channelId === current.id;
    if (current && !sameChannel && !isStaffMember(interaction.member)) {
      await interaction.reply({ content: `Rejoins ${current} pour me faire partir.`, flags: MessageFlags.Ephemeral });
      return;
    }

    await interaction.reply({ content: current ? `J'ai quitté ${current}.` : 'J\'ai quitté le salon vocal.', allowedMentions: { parse: [] } });

    // Miaulement d'au revoir, seulement ici (pas lors du départ automatique, où personne ne l'entendrait).
    const connection = getVoiceConnection(interaction.guild.id);
    if (connection?.state.status === VoiceConnectionStatus.Ready) {
      stopMusic(interaction.guild.id);
      await meow(connection, 'depart');
    }
    leaveVoice(interaction.guild);
  }
};
