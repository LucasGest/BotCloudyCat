const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require('discord.js');
const { getBumpLeaderboard, getBumperRole, notifyButton, readState, REWARD } = require('../../utils/bumpReminder');
const { VIOLET_CLAIR } = require('../../utils/palette');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('bumps')
    .setDescription('Classement des bumpeurs DISBOARD et prochain bump possible.'),

  async execute(interaction) {
    const [top, state] = await Promise.all([getBumpLeaderboard(10), readState()]);
    const medals = ['🥇', '🥈', '🥉'];
    const lines = top.map((b, i) => `${medals[i] ?? `${i + 1}.`} **${b.nom}** : ${b.total} bump${b.total > 1 ? 's' : ''}`);
    const next = state?.nextAt
      ? state.nextAt > Date.now()
        ? `Prochain bump possible <t:${Math.floor(state.nextAt / 1000)}:R>.`
        : 'Le bump est disponible maintenant : tapez **/bump** !'
      : 'Aucun bump enregistré pour le moment : tapez **/bump** !';

    const embed = new EmbedBuilder()
      .setColor(VIOLET_CLAIR)
      .setTitle('Bumpeurs de CloudyCat')
      .setDescription(`${lines.length ? lines.join('\n') : 'Personne n\'a encore bumpé.'}\n\n${next}\nChaque bump rapporte ${REWARD} 🐾 pattes.`);

    await interaction.reply({ embeds: [embed], components: [notifyButton()] });
  },

  // Bouton « Me prévenir des bumps » : ajoute ou retire le rôle Bumpeur.
  async handleButton(interaction, action) {
    if (action !== 'notif') return;
    const role = await getBumperRole(interaction.guild, true);
    const member = await interaction.guild.members.fetch(interaction.user.id);
    const had = member.roles.cache.has(role.id);
    if (had) await member.roles.remove(role, 'Ne veut plus les rappels de bump');
    else await member.roles.add(role, 'Veut les rappels de bump');
    await interaction.reply({
      content: had ? 'Tu ne seras plus prévenu des bumps.' : `Tu seras prévenu à chaque bump possible (rôle ${role.name}).`,
      flags: MessageFlags.Ephemeral
    });
  }
};
