const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { isStaffMember } = require('../../utils/permissions');
const { logError } = require('../../utils/logger');
const { joinRefusal, connectTo } = require('../../utils/voiceJoin');
const { STATIONS, playRadio, stopRadio, currentStation } = require('../../utils/radio');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('radio')
    .setDescription('Écouter une webradio dans ton salon vocal.')
    .addSubcommand((sub) =>
      sub
        .setName('lancer')
        .setDescription('Lance une radio dans ton salon vocal.')
        .addStringOption((option) =>
          option
            .setName('station')
            .setDescription('Radio à écouter')
            .setRequired(true)
            .addChoices(...STATIONS.map((s) => ({ name: `${s.name} (${s.description})`, value: s.key })))
        )
    )
    .addSubcommand((sub) => sub.setName('stop').setDescription('Arrête la radio (le bot reste dans le salon).')),

  async execute(interaction) {
    if (interaction.options.getSubcommand() === 'stop') {
      const current = interaction.guild.members.me.voice.channel;
      const station = currentStation(interaction.guild.id);

      if (!station) {
        await interaction.reply({ content: 'Aucune radio en cours.', flags: MessageFlags.Ephemeral });
        return;
      }

      // Mêmes règles que /quitter : membres du salon du bot, ou staff.
      if (current && interaction.member.voice.channelId !== current.id && !isStaffMember(interaction.member)) {
        await interaction.reply({ content: `Rejoins ${current} pour arrêter la radio.`, flags: MessageFlags.Ephemeral });
        return;
      }

      stopRadio(interaction.guild.id);
      await interaction.reply({ content: `${station.name} arrêtée.`, allowedMentions: { parse: [] } });
      return;
    }

    const station = STATIONS.find((s) => s.key === interaction.options.getString('station'));
    if (!station) {
      await interaction.reply({ content: 'Station inconnue.', flags: MessageFlags.Ephemeral });
      return;
    }

    const refusal = joinRefusal(interaction, { speak: true });
    if (refusal) {
      await interaction.reply({ content: refusal, flags: MessageFlags.Ephemeral });
      return;
    }

    await interaction.deferReply();
    const target = interaction.member.voice.channel;

    try {
      const connection = await connectTo(target);
      playRadio(connection, station);
      await interaction.editReply({
        content: `📻 **${station.name}** (${station.description}) dans ${target}. \`/radio stop\` pour arrêter, \`/quitter\` pour me faire partir.`,
        allowedMentions: { parse: [] }
      });
    } catch (error) {
      await logError('Commande /radio', error);
      await interaction.editReply('Impossible de lancer la radio pour le moment.');
    }
  }
};
