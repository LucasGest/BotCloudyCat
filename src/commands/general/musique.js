const {
  SlashCommandBuilder, MessageFlags, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle
} = require('discord.js');
const { isStaffMember } = require('../../utils/permissions');
const { logError } = require('../../utils/logger');
const { joinRefusal, controlRefusal, connectTo } = require('../../utils/voiceJoin');
const music = require('../../utils/music');
const { VIOLET_CLAIR } = require('../../utils/palette');

const REQUEST_COOLDOWN_MS = 60 * 1000;
const lastRequest = new Map(); // userId -> date de la dernière proposition

async function startPlayback(interaction, tracks, { replace }) {
  const refusal = joinRefusal(interaction, { speak: true });
  if (refusal) {
    await interaction.editReply(refusal);
    return null;
  }
  const connection = await connectTo(interaction.member.voice.channel);
  return music.enqueue(interaction.client, connection, tracks, { replace });
}

async function play(interaction) {
  await interaction.deferReply();
  const tracks = await music.loadLibrary(interaction.client);
  const track = tracks.find((t) => t.id === interaction.options.getString('titre'))
    ?? music.searchTracks(tracks, interaction.options.getString('titre'), 1)[0];

  if (!track) {
    await interaction.editReply(`Aucun morceau trouvé. Tape le début du titre dans \`/musique jouer\` pour voir les suggestions.`);
    return;
  }

  const position = await startPlayback(interaction, [track], { replace: false });
  if (position === null) return;
  await interaction.editReply({
    content: position === 0 ? `🎵 Lecture : **${track.title}**` : `🎵 **${track.title}** ajouté à la file (position ${position}).`,
    allowedMentions: { parse: [] }
  });
}

async function shuffleAll(interaction) {
  await interaction.deferReply();
  const tracks = await music.loadLibrary(interaction.client);

  if (tracks.length === 0) {
    await interaction.editReply(`La bibliothèque est vide. Propose un morceau avec \`/musique proposer\`.`);
    return;
  }

  const shuffled = music.shuffle(tracks);
  const position = await startPlayback(interaction, shuffled, { replace: true });
  if (position === null) return;
  await interaction.editReply({ content: `🔀 Lecture aléatoire de ${tracks.length} morceau(x). Premier : **${shuffled[0].title}**`, allowedMentions: { parse: [] } });
}

async function next(interaction) {
  const refusal = controlRefusal(interaction, 'passer le morceau');
  if (refusal) {
    await interaction.reply({ content: refusal, flags: MessageFlags.Ephemeral });
    return;
  }
  const skipped = await music.skip(interaction.client, interaction.guild.id);
  await interaction.reply(skipped
    ? { content: `⏭️ **${skipped.title}** passé.`, allowedMentions: { parse: [] } }
    : { content: 'Rien en cours de lecture.', flags: MessageFlags.Ephemeral });
}

async function stop(interaction) {
  if (!music.getSession(interaction.guild.id)) {
    await interaction.reply({ content: 'Aucune musique en cours.', flags: MessageFlags.Ephemeral });
    return;
  }
  const refusal = controlRefusal(interaction, 'arrêter la musique');
  if (refusal) {
    await interaction.reply({ content: refusal, flags: MessageFlags.Ephemeral });
    return;
  }
  music.stopMusic(interaction.guild.id);
  await interaction.reply('⏹️ Musique arrêtée, file vidée.');
}

async function showQueue(interaction) {
  const session = music.getSession(interaction.guild.id);
  if (!session?.current) {
    await interaction.reply({ content: 'Rien en cours de lecture.', flags: MessageFlags.Ephemeral });
    return;
  }
  const upcoming = session.queue.slice(0, 10).map((t, i) => `${i + 1}. ${t.title}`);
  const more = session.queue.length > 10 ? `\n… et ${session.queue.length - 10} autre(s)` : '';
  const embed = new EmbedBuilder()
    .setColor(VIOLET_CLAIR)
    .setTitle('🎵 File de lecture')
    .setDescription(`**En cours :** ${session.current.title}\n\n${upcoming.length ? upcoming.join('\n') + more : 'Rien après ce morceau.'}`);
  await interaction.reply({ embeds: [embed], allowedMentions: { parse: [] } });
}

// Lien Spotify d'un morceau : https://open.spotify.com/(intl-fr/)track/<id>
const SPOTIFY_TRACK = /^https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([A-Za-z0-9]{22})(?:[/?#].*)?$/;

function spotifyTrackUrl(link) {
  const match = SPOTIFY_TRACK.exec((link ?? '').trim());
  return match ? `https://open.spotify.com/track/${match[1]}` : null;
}

// « Artiste - Titre » lu sur la page publique du morceau, comme les noms de la bibliothèque (aucun accès au son).
function decodeHtml(text) {
  return text.replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
}

function titleFromSpotifyPage(html) {
  const meta = (attr, name) => new RegExp(`<meta ${attr}="${name}" content="([^"]*)"`).exec(html)?.[1];
  const title = meta('property', 'og:title');
  if (!title) return null;
  const artists = meta('name', 'music:musician_description');
  return decodeHtml(artists ? `${artists} - ${title}` : title).slice(0, 90);
}

async function spotifyTitle(url) {
  const response = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (CloudyBot)' } }).catch(() => null);
  if (!response?.ok) return null;
  return titleFromSpotifyPage(await response.text());
}

function cooldownRefusal(interaction) {
  const waitMs = REQUEST_COOLDOWN_MS - (Date.now() - (lastRequest.get(interaction.user.id) ?? 0));
  if (waitMs > 0 && !isStaffMember(interaction.member)) return `Attends ${Math.ceil(waitMs / 1000)} s avant de proposer un autre morceau.`;
  return null;
}

function requestButtons(userId, acceptId, acceptLabel) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`musique:${acceptId}:${userId}`).setLabel(acceptLabel).setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`musique:refuser:${userId}`).setLabel('Refuser').setStyle(ButtonStyle.Danger)
  );
}

// Demande par lien : le staff trouve le MP3 lui-même et le dépose dans la bibliothèque.
async function propose(interaction) {
  const url = spotifyTrackUrl(interaction.options.getString('lien'));
  if (!url) {
    await interaction.reply({ content: 'Il faut le lien d\'un morceau Spotify (open.spotify.com/track/...). Les albums et playlists ne sont pas acceptés.', flags: MessageFlags.Ephemeral });
    return;
  }
  const wait = cooldownRefusal(interaction);
  if (wait) {
    await interaction.reply({ content: wait, flags: MessageFlags.Ephemeral });
    return;
  }

  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  lastRequest.set(interaction.user.id, Date.now());
  const title = interaction.options.getString('titre') || await spotifyTitle(url) || 'un morceau';

  const channel = await interaction.client.channels.fetch(music.REQUESTS_CHANNEL_ID);
  await channel.send({
    content: `🔗 <@${interaction.user.id}> voudrait **${title.replace(/\*/g, '')}**\n${url}\nSi vous l'ajoutez : déposez le MP3 dans <#${music.MUSIC_CHANNEL_ID}>, puis cliquez sur « Ajouté ».`,
    components: [requestButtons(interaction.user.id, 'ajoute', 'Ajouté')],
    allowedMentions: { parse: [] }
  });

  await interaction.editReply('Demande envoyée au staff. Tu recevras un message privé quand elle sera traitée.');
}

async function notifyRequester(client, userId, text) {
  const user = await client.users.fetch(userId).catch(() => null);
  await user?.send(text).catch(() => null); // messages privés fermés : tant pis
}

module.exports = {
  data: new SlashCommandBuilder()
    .setName('musique')
    .setDescription('Écouter les musiques du serveur en vocal.')
    .addSubcommand((sub) => sub
      .setName('jouer')
      .setDescription('Joue un morceau de la bibliothèque (ou l\'ajoute à la file).')
      .addStringOption((o) => o.setName('titre').setDescription('Titre du morceau').setRequired(true).setAutocomplete(true)))
    .addSubcommand((sub) => sub.setName('aleatoire').setDescription('Joue toute la bibliothèque dans un ordre aléatoire.'))
    .addSubcommand((sub) => sub.setName('suivant').setDescription('Passe au morceau suivant.'))
    .addSubcommand((sub) => sub.setName('file').setDescription('Affiche le morceau en cours et la suite.'))
    .addSubcommand((sub) => sub.setName('stop').setDescription('Arrête la musique et vide la file (le bot reste dans le salon).'))
    .addSubcommand((sub) => sub
      .setName('proposer')
      .setDescription('Propose un morceau Spotify, validé par le staff.')
      .addStringOption((o) => o.setName('lien').setDescription('Lien Spotify du morceau').setRequired(true))
      .addStringOption((o) => o.setName('titre').setDescription('Titre à afficher (sinon celui de Spotify)').setMaxLength(90))),

  async execute(interaction) {
    const handlers = { jouer: play, aleatoire: shuffleAll, suivant: next, file: showQueue, stop, proposer: propose };
    try {
      await handlers[interaction.options.getSubcommand()](interaction);
    } catch (error) {
      await logError(`Commande /musique ${interaction.options.getSubcommand()}`, error);
      const reply = { content: 'Impossible pour le moment, réessaie plus tard.' };
      if (interaction.deferred || interaction.replied) await interaction.editReply(reply).catch(() => null);
      else await interaction.reply({ ...reply, flags: MessageFlags.Ephemeral }).catch(() => null);
    }
  },

  async autocomplete(interaction) {
    const query = interaction.options.getFocused();
    const tracks = await music.loadLibrary(interaction.client).catch(() => []);
    const found = query ? music.searchTracks(tracks, query, 25) : tracks.slice(0, 25);
    await interaction.respond(found.map((t) => ({ name: t.title.slice(0, 100), value: t.id })));
  },

  // Boutons Ajouté / Refuser dans 📥・demandes-musique (customId "musique:<action>:<id du membre>").
  async handleButton(interaction, action) {
    if (!isStaffMember(interaction.member)) {
      await interaction.reply({ content: 'Réservé au staff.', flags: MessageFlags.Ephemeral });
      return;
    }

    const requesterId = interaction.customId.split(':')[2];
    const title = /\*\*(.+?)\*\*/.exec(interaction.message.content)?.[1] ?? 'ce morceau';

    // Demande par lien : le bot n'a pas le son, le staff doit avoir déposé le MP3 avant de valider.
    // « Artiste - Titre » : le fichier peut citer les artistes autrement, le titre seul suffit.
    if (action === 'ajoute') {
      const tracks = await music.loadLibrary(interaction.client, { force: true });
      const songOnly = title.includes(' - ') ? title.slice(title.indexOf(' - ') + 3) : title;
      if (music.searchTracks(tracks, title, 1).length === 0 && music.searchTracks(tracks, songOnly, 1).length === 0) {
        await interaction.reply({
          content: `Dépose d'abord le MP3 de **${title}** dans <#${music.MUSIC_CHANNEL_ID}>, puis clique à nouveau sur « Ajouté ».`,
          flags: MessageFlags.Ephemeral,
          allowedMentions: { parse: [] }
        });
        return;
      }
    }

    await interaction.deferUpdate();

    if (action === 'ajoute') {
      music.invalidateLibrary();
      await notifyRequester(interaction.client, requesterId, `🎵 Ta demande **${title}** a été ajoutée à la bibliothèque de CloudyCat.`);
    } else {
      await notifyRequester(interaction.client, requesterId, `Ta proposition **${title}** n'a pas été retenue par le staff de CloudyCat.`);
    }

    const accepted = action === 'ajoute';
    const verdict = accepted ? `✅ Acceptée par <@${interaction.user.id}>` : `❌ Refusée par <@${interaction.user.id}>`;
    await interaction.editReply({
      content: `${interaction.message.content}\n${verdict}`,
      components: [],
      allowedMentions: { parse: [] }
    });
  },

  // Exportés pour les tests.
  spotifyTrackUrl,
  titleFromSpotifyPage
};
