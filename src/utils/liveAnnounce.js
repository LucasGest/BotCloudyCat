const { EmbedBuilder, ActivityType } = require('discord.js');
const { getLiveStreams } = require('./twitch');
const { getDb } = require('./firebase');
const { logError } = require('./logger');
const config = require('../config');
const { VIOLET } = require('./palette');

// Chaînes toujours suivies ; s'y ajoutent les membres dont le statut Discord affiche « En live ».
const STREAMERS = ['biskar8', 'lucanemone'];
const TWITCH_URL = /^https?:\/\/(?:www\.)?twitch\.tv\/([A-Za-z0-9_]{3,25})\/?$/i;
const MAX_TWITCH_LOGINS = 100; // limite d'une requête Helix
const ANNOUNCE_CHANNEL_ID = '1555946540202336286';
const CHECK_INTERVAL_MS = 3 * 60 * 1000; // 3 min : largement dans les limites de l'API Helix
// Un live coupé puis relancé dans ce délai est le même live : pas de nouvelle annonce.
const SAME_LIVE_GAP_MS = 20 * 60 * 1000;
// En cas de panne Twitch, une alerte au début, puis une piqûre de rappel toutes les 6 h.
const ALERT_EVERY_MS = 6 * 60 * 60 * 1000;

// Dernier live annoncé par chaîne : { id, lastSeen }. Gardé dans Firestore
// (lives/annonces) pour qu'un redémarrage du bot pendant un live ne le réannonce
// pas. Sans Firestore, en mémoire (perdu au redémarrage).
const memoryState = {};
const stateRef = () => getDb()?.collection('lives').doc('annonces');

// Faut-il annoncer ce live ? Non s'il a déjà été annoncé (même identifiant
// Twitch), ou si la chaîne était en live il y a peu (coupure puis relance).
function isNewLive(previous, streamId, now) {
  if (!previous) return true;
  if (previous.id === streamId) return false;
  return now - (previous.lastSeen || 0) > SAME_LIVE_GAP_MS;
}

// Réserve l'annonce avant de l'envoyer. La transaction empêche deux instances
// du bot (pendant un redéploiement, l'ancienne et la nouvelle tournent un
// instant ensemble) d'annoncer le même live.
async function claim(login, streamId, now) {
  const ref = stateRef();
  if (!ref) {
    const announce = isNewLive(memoryState[login], streamId, now);
    memoryState[login] = { id: streamId, lastSeen: now };
    return { announce, previous: null };
  }
  return getDb().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    const previous = doc.exists ? doc.data()[login] ?? null : null;
    const announce = isNewLive(previous, streamId, now);
    tx.set(ref, { [login]: { id: streamId, lastSeen: now } }, { merge: true });
    return { announce, previous };
  });
}

// L'envoi a échoué : on rend la place pour réessayer à la prochaine vérification.
async function release(login, previous) {
  const ref = stateRef();
  if (!ref) {
    delete memoryState[login];
    return;
  }
  const { FieldValue } = require('firebase-admin/firestore');
  await ref.set({ [login]: previous ?? FieldValue.delete() }, { merge: true });
}

async function announce(client, stream) {
  const channel = await client.channels.fetch(ANNOUNCE_CHANNEL_ID).catch(() => null);
  if (!channel?.isTextBased()) {
    throw new Error(`salon d'annonce ${ANNOUNCE_CHANNEL_ID} introuvable`);
  }

  const thumbnail = stream.thumbnail_url.replace('{width}', '440').replace('{height}', '248');

  const embed = new EmbedBuilder()
    .setColor(VIOLET)
    .setAuthor({ name: `${stream.user_name} est en live sur Twitch !` })
    .setTitle(stream.title || 'Sans titre')
    .setURL(`https://twitch.tv/${stream.user_login}`)
    .addFields({ name: 'Jeu', value: stream.game_name || 'Inconnu', inline: true })
    .setImage(`${thumbnail}?t=${Date.now()}`)
    .setTimestamp();

  await channel.send({ content: `🔴 **${stream.user_name}** est en live !`, embeds: [embed], allowedMentions: { parse: [] } });
}

// Live hors Twitch (YouTube...) : seul le statut Discord le montre, l'annonce est faite à partir de lui.
async function announceFromPresence(client, member, activity) {
  const channel = await client.channels.fetch(ANNOUNCE_CHANNEL_ID).catch(() => null);
  if (!channel?.isTextBased()) {
    throw new Error(`salon d'annonce ${ANNOUNCE_CHANNEL_ID} introuvable`);
  }
  const name = member.displayName;
  const embed = new EmbedBuilder()
    .setColor(VIOLET)
    .setAuthor({ name: `${name} est en live sur ${activity.name || 'un stream'} !`, iconURL: member.displayAvatarURL() })
    .setTitle((activity.details || 'Sans titre').slice(0, 256))
    .setURL(activity.url)
    .setTimestamp();
  if (activity.state) embed.addFields({ name: 'Jeu', value: activity.state.slice(0, 1024), inline: true });
  await channel.send({ content: `🔴 **${name}** est en live !`, embeds: [embed], allowedMentions: { parse: [] } });
}

// Membres du serveur dont le statut Discord affiche « En live » (compte Twitch ou YouTube lié).
function streamingMembers(client) {
  const guild = client.guilds?.cache.get(config.guildId);
  const found = [];
  for (const presence of guild?.presences.cache.values() ?? []) {
    if (presence.member?.user?.bot) continue;
    const activity = presence.activities?.find((a) => a.type === ActivityType.Streaming && a.url);
    if (activity) found.push({ member: presence.member, activity, twitchLogin: TWITCH_URL.exec(activity.url)?.[1]?.toLowerCase() ?? null });
  }
  return found;
}

// Chaînes à interroger : les fixes, plus celles des membres en live, sans doublon.
function twitchLoginsToCheck(streaming) {
  return [...new Set([...STREAMERS, ...streaming.map((s) => s.twitchLogin).filter(Boolean)])].slice(0, MAX_TWITCH_LOGINS);
}

async function checkStreams(client) {
  if (!config.twitch.clientId || !config.twitch.clientSecret) {
    return;
  }

  const streaming = streamingMembers(client);
  const streams = await getLiveStreams(twitchLoginsToCheck(streaming));
  const now = Date.now();

  for (const stream of streams) {
    const login = stream.user_login.toLowerCase();
    const { announce: isNew, previous } = await claim(login, stream.id, now);
    if (!isNew) continue;
    try {
      await announce(client, stream);
      console.log(`📺 Live annoncé : ${stream.user_name} (${stream.id})`);
    } catch (error) {
      await release(login, previous).catch(() => {});
      throw error;
    }
  }

  // Lives hors Twitch : clé par membre ; tant que le statut reste « En live », lastSeen est rafraîchi
  // toutes les 3 min, donc pas de nouvelle annonce pour le même live.
  for (const { member, activity, twitchLogin } of streaming) {
    if (twitchLogin) continue; // déjà traité par l'API Twitch, qui confirme le live
    const key = `discord_${member.id}`;
    const { announce: isNew, previous } = await claim(key, activity.url, now);
    if (!isNew) continue;
    try {
      await announceFromPresence(client, member, activity);
      console.log(`📺 Live annoncé : ${member.displayName} (${activity.name})`);
    } catch (error) {
      await release(key, previous).catch(() => {});
      throw error;
    }
  }
}

// Un membre vient de passer « En live » : vérification dans quelques secondes, sans attendre les 3 min.
let soonTimer = null;
function checkSoon(client) {
  if (soonTimer || !config.twitch.clientId || !config.twitch.clientSecret) return;
  soonTimer = setTimeout(() => {
    soonTimer = null;
    runCheck(client);
  }, 15 * 1000);
}

function startedStreaming(oldPresence, newPresence) {
  const live = (p) => Boolean(p?.activities?.some((a) => a.type === ActivityType.Streaming && a.url));
  return live(newPresence) && !live(oldPresence);
}

// Panne de Twitch ou des identifiants : signalée dans le salon de logs dès la
// première erreur, rappelée toutes les 6 h, et le retour à la normale est
// signalé aussi. Sans ça, les annonces pourraient s'arrêter des semaines sans
// que personne ne le remarque.
let failingSince = null;
let lastAlertAt = 0;

async function runCheck(client) {
  try {
    await checkStreams(client);
    if (failingSince) {
      console.log(`✅ Lives Twitch : vérifications rétablies (en panne depuis <t:${Math.floor(failingSince / 1000)}:R>).`);
      failingSince = null;
    }
  } catch (error) {
    const now = Date.now();
    failingSince ??= now;
    if (now - lastAlertAt >= ALERT_EVERY_MS) {
      lastAlertAt = now;
      const since = failingSince === now ? '' : ` (en panne depuis <t:${Math.floor(failingSince / 1000)}:R>, les lives ne sont plus annoncés)`;
      await logError(`Lives Twitch${since}`, error);
    }
  }
}

function startLiveAnnounceScheduler(client) {
  if (!config.twitch.clientId || !config.twitch.clientSecret) {
    console.warn('TWITCH_CLIENT_ID ou TWITCH_CLIENT_SECRET manquant : les lives Twitch ne sont pas annoncés.');
    return;
  }
  runCheck(client);
  setInterval(() => runCheck(client), CHECK_INTERVAL_MS);
}

module.exports = {
  startLiveAnnounceScheduler, checkSoon, startedStreaming,
  isNewLive, SAME_LIVE_GAP_MS, TWITCH_URL, streamingMembers, twitchLoginsToCheck
};
