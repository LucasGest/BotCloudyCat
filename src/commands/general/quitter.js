const { SlashCommandBuilder, MessageFlags } = require('discord.js');
const { getVoiceConnection, joinVoiceChannel } = require('@discordjs/voice');
const { isStaffMember } = require('../../utils/permissions');

module.exports = {
  data: new SlashCommandBuilder()
    .setName('quitter')
    .setDescription('Fait partir le bot du salon vocal.'),

  async execute(interaction) {
    const me = interaction.guild.members.me;
    const current = me.voice.channel;
    const connection = getVoiceConnection(interaction.guild.id);

    if (!current && !connection) {
      await interaction.reply({ content: 'Je ne suis dans aucun salon vocal.', flags: MessageFlags.Ephemeral });
      return;
    }

    // Seuls les membres du même salon (ou le staff) peuvent faire partir le bot.
    const sameChannel = current && interaction.member.voice.channelId === current.id;
    if (current && !sameChannel && !isStaffMember(interaction.member)) {
      await interaction.reply({ content: `Rejoins ${current} pour me faire partir.`, flags: MessageFlags.Ephemeral });
      return;
    }

    if (connection) {
      connection.destroy();
    } else {
      // Connexion perdue (redémarrage du bot) : Discord le montre encore dans le salon.
      // Rejoindre puis repartir envoie le départ proprement, sans permission de modération.
      joinVoiceChannel({
        channelId: current.id,
        guildId: interaction.guild.id,
        adapterCreator: interaction.guild.voiceAdapterCreator,
        selfDeaf: true
      }).destroy();
    }

    await interaction.reply({ content: current ? `J'ai quitté ${current}.` : 'J\'ai quitté le salon vocal.', allowedMentions: { parse: [] } });
  }
};
