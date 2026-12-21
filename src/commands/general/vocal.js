const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { logError } = require('../../utils/logger');
const { joinRefusal, connectTo } = require('../../utils/voiceJoin');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('vocal')
    .setDescription('Fait venir le bot dans ton salon vocal.'),

  async execute(interaction) {
    const target = interaction.member.voice.channel;

    if (target && interaction.guild.members.me.voice.channelId === target.id) {
      await interaction.reply({ content: `Je suis déjà dans ${target}.`, flags: MessageFlags.Ephemeral });
      return;
    }

    const refusal = joinRefusal(interaction);
    if (refusal) {
      await interaction.reply({ content: refusal, flags: MessageFlags.Ephemeral });
      return;
    }

    await interaction.deferReply();

    try {
      await connectTo(target);
      await interaction.editReply({ content: `Je suis dans ${target}. Utilise /quitter pour me faire partir.`, allowedMentions: { parse: [] } });
    } catch (error) {
      await logError('Commande /vocal', error);
      await interaction.editReply('Impossible de rejoindre le salon vocal pour le moment.');
    }
  }
};
