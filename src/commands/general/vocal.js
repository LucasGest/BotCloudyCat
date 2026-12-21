const { SlashCommandBuilder, MessageFlags, PermissionFlagsBits } = require('discord.js');
const { logError } = require('../../utils/logger');
const { joinRefusal, connectTo } = require('../../utils/voiceJoin');
const music = require('../../utils/music');
const { meow } = require('../../utils/meow');

// Lecture automatique : toute la bibliothèque en aléatoire dès l'arrivée du bot.
async function autoPlay(interaction, target, connection) {
  if (music.getSession(interaction.guild.id)?.current) return null; // déjà en train de jouer
  if (!target.permissionsFor(interaction.guild.members.me)?.has(PermissionFlagsBits.Speak)) return null;
  try {
    const tracks = await music.loadLibrary(interaction.client);
    if (tracks.length === 0) return null;
    const shuffled = music.shuffle(tracks);
    await music.enqueue(interaction.client, connection, shuffled, { replace: true });
    return `🔀 Lecture aléatoire de ${tracks.length} morceau(x). Premier : **${shuffled[0].title}**`;
  } catch (error) {
    await logError('Lecture automatique après /vocal', error);
    return null;
  }
}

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
      const connection = await connectTo(target);
      if (!music.getSession(interaction.guild.id)?.current) await meow(connection, 'arrivee');
      const playing = await autoPlay(interaction, target, connection);
      const help = playing ? `${playing}\n\`/musique stop\` pour couper, /quitter pour me faire partir.` : 'Utilise /quitter pour me faire partir.';
      await interaction.editReply({ content: `Je suis dans ${target}. ${help}`, allowedMentions: { parse: [] } });
    } catch (error) {
      await logError('Commande /vocal', error);
      await interaction.editReply('Impossible de rejoindre le salon vocal pour le moment.');
    }
  },

  autoPlay // exporté pour les tests
};
