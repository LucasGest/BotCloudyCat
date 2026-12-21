const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { getVoiceConnection } = require('@discordjs/voice');
const { isStaffMember } = require('../../utils/permissions');
const { leaveVoice } = require('../../utils/voiceAutoLeave');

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

    leaveVoice(interaction.guild);
    await interaction.reply({ content: current ? `J'ai quitté ${current}.` : 'J\'ai quitté le salon vocal.', allowedMentions: { parse: [] } });
  }
};
