const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const { getDb } = require('./firebase');
const { addCoins } = require('./economy');
const { logError } = require('./logger');

// Rappel de bump DISBOARD. Un bot ne peut pas lancer /bump à la place d'un
// membre (et DISBOARD retire les serveurs qui bumpent automatiquement) : on
// repère donc la réponse « Bump effectué » de DISBOARD, on remercie le
// bumpeur avec des pattes, et 2 h plus tard on rappelle aux volontaires
// (rôle Bumpeur) qu'un nouveau bump est possible. L'état est gardé dans
// Firestore (bumps/etat) pour survivre aux redémarrages.

const DISBOARD_ID = '302050872383242240';
const COMMANDS_CHANNEL_ID = '1553347106217926676'; // 🤖・commandes
const COOLDOWN_MS = 2 * 60 * 60 * 1000;
const CHECK_INTERVAL_MS = 60 * 1000;
const REWARD = 20; // pattes par bump
const ROLE_NAME = '🐾・Bumpeur';

// Sans Firestore, l'état reste en mémoire (perdu au redémarrage).
let memoryState = null;
const memoryCounts = new Map();

const stateRef = () => getDb()?.collection('bumps').doc('etat');
const userRef = (id) => getDb()?.collection('bumps').doc('etat').collection('membres').doc(id);

async function readState() {
  const ref = stateRef();
  if (!ref) return memoryState;
  const doc = await ref.get();
  return doc.exists ? doc.data() : null;
}

async function writeState(patch) {
  const ref = stateRef();
  if (!ref) {
    memoryState = { ...memoryState, ...patch };
    return;
  }
  await ref.set(patch, { merge: true });
}

async function countBump(user) {
  const ref = userRef(user.id);
  if (!ref) {
    memoryCounts.set(user.id, { nom: user.username, total: (memoryCounts.get(user.id)?.total || 0) + 1 });
    return;
  }
  await getDb().runTransaction(async (tx) => {
    const doc = await tx.get(ref);
    tx.set(ref, { nom: user.username, total: (doc.exists ? doc.data().total || 0 : 0) + 1 }, { merge: true });
  });
}

// Classement des bumpeurs, du plus actif au moins actif.
async function getBumpLeaderboard(limit = 10) {
  const db = getDb();
  if (!db) {
    return [...memoryCounts.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.total - a.total).slice(0, limit);
  }
  const snap = await db.collection('bumps').doc('etat').collection('membres').orderBy('total', 'desc').limit(limit).get();
  return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
}

// Le bump a-t-il réussi ? DISBOARD répond en français ou en anglais selon le serveur.
function isBumpSuccess(message) {
  if (message.author?.id !== DISBOARD_ID) return false;
  return message.embeds.some((e) => /bump (effectué|done)/i.test(e.description || ''));
}

// Appelé pour chaque message d'un bot : ne fait quelque chose que pour un bump réussi.
async function handleDisboardMessage(message) {
  if (!isBumpSuccess(message)) return;
  const bumper = message.interactionMetadata?.user ?? message.interaction?.user ?? null;
  const nextAt = Date.now() + COOLDOWN_MS;
  await writeState({ nextAt, channelId: message.channelId, lastBumperId: bumper?.id || null, remindedFor: null });

  if (!bumper) return;
  await countBump(bumper);
  await addCoins(bumper.id, REWARD);
  await message.channel.send({
    content: `Merci ${bumper} pour le bump ! +${REWARD} 🐾 pattes. Prochain bump possible <t:${Math.floor(nextAt / 1000)}:R>.`,
    allowedMentions: { users: [bumper.id] }
  });
}

// Bouton présent sous chaque rappel : prendre ou rendre le rôle Bumpeur.
function notifyButton() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('bumps:notif').setLabel('Me prévenir des bumps / ne plus me prévenir').setStyle(ButtonStyle.Secondary)
  );
}

// Rôle Bumpeur : créé au premier besoin, sans aucune permission, mentionnable
// pour que le rappel puisse le pinger.
async function getBumperRole(guild, create = false) {
  const existing = guild.roles.cache.find((r) => r.name === ROLE_NAME);
  if (existing || !create) return existing || null;
  return guild.roles.create({ name: ROLE_NAME, permissions: [], mentionable: true, reason: 'Rappels de bump DISBOARD' });
}

async function checkReminder(client) {
  const state = await readState();
  if (!state?.nextAt || Date.now() < state.nextAt || state.remindedFor === state.nextAt) return;
  // Marqué avant l'envoi : un échec ne doit pas faire spammer le salon toutes les minutes.
  await writeState({ remindedFor: state.nextAt });
  const channel = await client.channels.fetch(state.channelId || COMMANDS_CHANNEL_ID).catch(() => null);
  if (!channel) return;
  const role = await getBumperRole(channel.guild);
  await channel.send({
    content: `${role ? `${role} ` : ''}C'est l'heure du bump ! Tapez **/bump** (commande de DISBOARD) pour faire remonter le serveur. +${REWARD} 🐾 pattes à la clé.`,
    allowedMentions: { roles: role ? [role.id] : [] },
    components: [notifyButton()]
  });
}

function startBumpReminder(client) {
  const run = () => checkReminder(client).catch((error) => logError('Rappel de bump', error));
  run();
  setInterval(run, CHECK_INTERVAL_MS);
}

module.exports = { startBumpReminder, handleDisboardMessage, getBumpLeaderboard, getBumperRole, notifyButton, readState, REWARD };
