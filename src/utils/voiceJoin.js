const { PermissionFlagsBits } = require('discord.js');
const { joinVoiceChannel, getVoiceConnection, entersState, VoiceConnectionStatus } = require('@discordjs/voice');
const { isStaffMember } = require('./permissions');
const { humansIn } = require('./voiceAutoLeave');

const JOIN_TIMEOUT_MS = 15000;

// Raison pour laquelle le bot ne peut pas rejoindre le salon de ce membre, ou null.
// Règles communes à /vocal et /musique.
function joinRefusal(interaction, { speak = false } = {}) {
  const target = interaction.member.voice.channel;

  if (!target) {
    return 'Rejoins d\'abord un salon vocal.';
  }

  const me = interaction.guild.members.me;
  const current = me.voice.channel;

  if (current?.id === target.id) {
    return null;
  }

  // On ne retire pas le bot d'un salon où d'autres membres l'utilisent, sauf demande du staff.
  if (current && humansIn(current) > 0 && !isStaffMember(interaction.member)) {
    return `Je suis déjà dans ${current}, avec d'autres membres.`;
  }

  const needed = [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect];
  if (speak) needed.push(PermissionFlagsBits.Speak);

  if (!target.permissionsFor(me)?.has(needed)) {
    return speak ? `Je n'ai pas la permission de parler dans ${target}.` : `Je n'ai pas la permission de rejoindre ${target}.`;
  }

  return null;
}

// Raison pour laquelle ce membre ne peut pas piloter le bot en vocal (arrêter, passer), ou null.
// Seuls les membres du salon où se trouve le bot, ou le staff, le peuvent.
function controlRefusal(interaction, action) {
  const current = interaction.guild.members.me.voice.channel;
  if (current && interaction.member.voice.channelId !== current.id && !isStaffMember(interaction.member)) {
    return `Rejoins ${current} pour ${action}.`;
  }
  return null;
}

// Connecte le bot au salon (ou garde la connexion s'il y est déjà) et attend qu'elle soit prête.
async function connectTo(channel) {
  const existing = getVoiceConnection(channel.guild.id);

  if (existing && existing.joinConfig.channelId === channel.id && existing.state.status === VoiceConnectionStatus.Ready) {
    return existing;
  }

  const connection = joinVoiceChannel({
    channelId: channel.id,
    guildId: channel.guild.id,
    adapterCreator: channel.guild.voiceAdapterCreator,
    selfDeaf: true
  });

  try {
    await entersState(connection, VoiceConnectionStatus.Ready, JOIN_TIMEOUT_MS);
  } catch (error) {
    connection.destroy();
    throw error;
  }

  return connection;
}

module.exports = { joinRefusal, controlRefusal, connectTo };
