const { SlashCommandBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');
const { joinVoiceChannel, getVoiceConnection, entersState, VoiceConnectionStatus } = require('@discordjs/voice');
const { isStaffMember } = require('../../utils/permissions');
const { logError } = require('../../utils/logger');

const JOIN_TIMEOUT_MS = 15000;

function humansIn(channel) {
  return channel ? channel.members.filter((member) => !member.user.bot).size : 0;
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('vocal')
    .setDescription('Fait venir le bot dans ton salon vocal.'),

  async execute(interaction) {
    const target = interaction.member.voice.channel;

    if (!target) {
      await interaction.reply({ content: 'Rejoins d\'abord un salon vocal.', flags: MessageFlags.Ephemeral });
      return;
    }

    const me = interaction.guild.members.me;
    const current = me.voice.channel;

    if (current?.id === target.id) {
      await interaction.reply({ content: `Je suis déjà dans ${target}.`, flags: MessageFlags.Ephemeral });
      return;
    }

    // On ne retire pas le bot d'un salon où d'autres membres l'utilisent, sauf demande du staff.
    if (current && humansIn(current) > 0 && !isStaffMember(interaction.member)) {
      await interaction.reply({ content: `Je suis déjà dans ${current}, avec d'autres membres.`, flags: MessageFlags.Ephemeral });
      return;
    }

    const permissions = target.permissionsFor(me);
    if (!permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect])) {
      await interaction.reply({ content: `Je n'ai pas la permission de rejoindre ${target}.`, flags: MessageFlags.Ephemeral });
      return;
    }

    await interaction.deferReply();

    try {
      const connection = joinVoiceChannel({
        channelId: target.id,
        guildId: interaction.guild.id,
        adapterCreator: interaction.guild.voiceAdapterCreator,
        selfDeaf: true
      });
      await entersState(connection, VoiceConnectionStatus.Ready, JOIN_TIMEOUT_MS);
      await interaction.editReply({ content: `Je suis dans ${target}. Utilise /quitter pour me faire partir.`, allowedMentions: { parse: [] } });
    } catch (error) {
      getVoiceConnection(interaction.guild.id)?.destroy();
      await logError('Commande /vocal', error);
      await interaction.editReply('Impossible de rejoindre le salon vocal pour le moment.');
    }
  }
};
