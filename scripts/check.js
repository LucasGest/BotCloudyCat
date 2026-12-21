// Vérifications avant déploiement (lancées par `npm test` et par GitHub Actions).
// Aucun accès à Discord, Firebase, Twitch ou Riot : on vérifie seulement que le code tient debout.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.join(__dirname, '..');
const src = path.join(root, 'src');

// Valeurs factices : config.js refuse de se charger sans elles. Les vraies (fichier .env) ne sont jamais lues ici.
process.env.DOTENV_CONFIG_PATH = path.join(root, 'aucun-fichier.env');
for (const k of ['DISCORD_TOKEN', 'DISCORD_CLIENT_ID', 'DISCORD_GUILD_ID']) process.env[k] = 'test';
process.env.STAFF_ROLE_IDS = 'role-staff';
for (const k of ['LOG_CHANNEL_ID', 'LOG_WEBHOOK_URL']) delete process.env[k];
for (const k of ['FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY', 'TWITCH_CLIENT_ID', 'TWITCH_CLIENT_SECRET', 'HENRIKDEV_API_KEY']) delete process.env[k];

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ❌ ${name}\n     ${e.message.split('\n').join('\n     ')}`);
  }
}

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    if (['node_modules', '.git', 'data'].includes(d.name)) return [];
    const p = path.join(dir, d.name);
    return d.isDirectory() ? jsFiles(p) : d.name.endsWith('.js') ? [p] : [];
  });
}

(async () => {
  console.log('\n🧪 Vérifications de CloudyBot\n');

  await check('Syntaxe de tous les fichiers .js', () => {
    for (const f of jsFiles(root)) execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
  });

  await check('Commandes slash valides et sans doublon', () => {
    const names = new Set();
    for (const folder of fs.readdirSync(path.join(src, 'commands'))) {
      for (const f of fs.readdirSync(path.join(src, 'commands', folder)).filter((f) => f.endsWith('.js'))) {
        const cmd = require(path.join(src, 'commands', folder, f));
        assert(cmd.data && typeof cmd.execute === 'function', `${folder}/${f} : il manque data ou execute()`);
        const json = cmd.data.toJSON(); // lève une erreur si la commande est mal construite
        assert(!names.has(json.name), `commande /${json.name} en double`);
        assert(json.description && json.description.length <= 100, `/${json.name} : description vide ou > 100 caractères`);
        names.add(json.name);
      }
    }
    assert(names.size >= 20, `seulement ${names.size} commandes trouvées`);
    assert(names.size <= 100, 'Discord limite un serveur à 100 commandes');
  });

  await check('Événements Discord valides', () => {
    const { Events } = require('discord.js');
    const known = new Set(Object.values(Events));
    for (const f of fs.readdirSync(path.join(src, 'events')).filter((f) => f.endsWith('.js'))) {
      const ev = require(path.join(src, 'events', f));
      assert(known.has(ev.name), `${f} : événement inconnu « ${ev.name} »`);
      assert(typeof ev.execute === 'function', `${f} : il manque execute()`);
    }
  });

  await check('Niveaux et XP', () => {
    const { levelForXp, xpForLevel } = require('../src/utils/xp');
    for (let lvl = 0; lvl <= 100; lvl++) {
      assert.strictEqual(levelForXp(xpForLevel(lvl)), lvl, `le niveau ${lvl} doit commencer à ${xpForLevel(lvl)} XP`);
      if (lvl) assert.strictEqual(levelForXp(xpForLevel(lvl) - 1), lvl - 1, `juste avant le niveau ${lvl}`);
    }
  });

  await check('Rangs Valorant : traduction de tous les rangs', () => {
    const { toBaseTier } = require('../src/utils/riotRank');
    const tiers = ['Iron', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Ascendant', 'Immortal'];
    const seen = new Set();
    for (const t of tiers) for (const n of [1, 2, 3]) {
      const fr = toBaseTier(`${t} ${n}`);
      assert(fr, `« ${t} ${n} » n'est pas traduit`);
      seen.add(fr);
    }
    assert(toBaseTier('Radiant'), '« Radiant » n\'est pas traduit');
    assert.strictEqual(seen.size, tiers.length, 'deux rangs différents donnent le même rôle');
    assert.strictEqual(toBaseTier('Rang inventé 2'), null);
  });

  await check('Défis Valorant : 5 défis distincts, sans défi de groupe en solo', () => {
    const { drawChallenges } = require('../src/utils/valorantChallenges');
    for (let i = 0; i < 200; i++) {
      for (const solo of [true, false]) {
        const list = drawChallenges(solo);
        assert.strictEqual(list.length, 5, 'il faut 5 défis');
        assert.strictEqual(new Set(list.map((c) => c.text)).size, 5, 'défi tiré deux fois');
        if (solo) assert(!list.some((c) => c.team), 'défi de groupe tiré en solo');
      }
    }
  });

  await check('Heure de Paris des entraînements (été, hiver, changement d\'heure)', () => {
    const { parisToInstant, parisDate } = require('../src/utils/trainingReminder');
    const iso = (d, h) => new Date(parisToInstant(d, h)).toISOString();
    assert.strictEqual(iso('2026-07-14', '21:00'), '2026-07-14T19:00:00.000Z', 'été : UTC+2');
    assert.strictEqual(iso('2026-12-25', '21:00'), '2026-12-25T20:00:00.000Z', 'hiver : UTC+1');
    assert.strictEqual(iso('2026-03-29', '21:00'), '2026-03-29T19:00:00.000Z', 'jour du passage à l\'heure d\'été');
    assert.strictEqual(iso('2026-10-25', '21:00'), '2026-10-25T20:00:00.000Z', 'jour du passage à l\'heure d\'hiver');
    assert.strictEqual(parisDate(new Date('2026-12-31T23:30:00Z')), '2027-01-01', 'minuit passé à Paris');
  });

  await check('Jeux détectés : noms nettoyés, applis ignorées', () => {
    const { normalizeActivityName, resolveGame } = require('../src/utils/games');
    assert.strictEqual(normalizeActivityName('Fortnite with Medal'), 'Fortnite');
    assert.strictEqual(normalizeActivityName('Overwatch®'), 'Overwatch');
    for (const app of ['Medal', 'Spotify', 'OBS Studio', 'Riot Client', 'NVIDIA Overlay', '']) assert.strictEqual(normalizeActivityName(app), null, `« ${app} » ne doit pas compter comme un jeu`);
    assert.strictEqual(resolveGame('VALORANT').key, 'valorant');
    assert.strictEqual(resolveGame('Lunar Client').key, 'minecraft');
    assert(resolveGame('Un jeu quelconque').auto, 'un jeu inconnu doit avoir un rôle automatique');
    assert(resolveGame('x'.repeat(300)).roleName.length <= 100, 'nom de rôle trop long pour Discord');
  });

  await check('Lives Twitch : jamais deux annonces pour le même live', () => {
    const { isNewLive, SAME_LIVE_GAP_MS } = require('../src/utils/liveAnnounce');
    const now = Date.now();
    assert.strictEqual(isNewLive(null, '1', now), true, 'premier live de la chaîne');
    assert.strictEqual(isNewLive({ id: '1', lastSeen: now - 5 * 3600e3 }, '1', now), false, 'même live après un redémarrage du bot');
    assert.strictEqual(isNewLive({ id: '1', lastSeen: now - 5 * 60e3 }, '2', now), false, 'live coupé puis relancé quelques minutes après');
    assert.strictEqual(isNewLive({ id: '1', lastSeen: now - SAME_LIVE_GAP_MS - 60e3 }, '2', now), true, 'nouveau live plus tard');
  });

  // Faux serveur pour les commandes vocales : aucune connexion à Discord.
  const { Collection } = require('discord.js');
  function fakeVoiceGuild() {
    const sent = []; // messages « rejoindre / quitter le vocal » envoyés à Discord
    const guild = {
      id: `serveur-${Math.random()}`,
      voiceAdapterCreator: () => ({ sendPayload: (payload) => { sent.push(payload.d.channel_id); return true; }, destroy() {} }),
      members: { me: null },
      sent
    };
    const channel = (id, { canJoin = true } = {}) => ({
      id, members: new Collection(), toString: () => `#${id}`,
      permissionsFor: () => ({ has: () => canJoin })
    });
    const member = (id, { bot = false, staff = false } = {}) => {
      const m = { id, user: { bot }, roles: { cache: new Collection(staff ? [['role-staff', { id: 'role-staff' }]] : []) }, voice: { channel: null, channelId: null } };
      m.moveTo = (ch) => {
        m.voice.channel?.members.delete(id);
        m.voice.channel = ch; m.voice.channelId = ch?.id ?? null;
        ch?.members.set(id, m);
      };
      return m;
    };
    guild.members.me = member('bot', { bot: true });
    return { guild, channel, member, sent };
  }
  function fakeInteraction(guild, member) {
    const answers = [];
    const answer = async (o) => answers.push({ text: typeof o === 'string' ? o : o.content, private: Boolean(o.flags) });
    return { guild, member, user: member.user, answers, reply: answer, editReply: answer, deferReply: async () => {} };
  }

  await check('/vocal : refus clairs (pas en vocal, déjà là, salon occupé, sans permission)', async () => {
    const vocal = require('../src/commands/general/vocal');
    const { guild, channel, member, sent } = fakeVoiceGuild();
    const lucas = member('lucas');
    const a = channel('a'), b = channel('b'), ferme = channel('ferme', { canJoin: false });

    let i = fakeInteraction(guild, lucas);
    await vocal.execute(i);
    assert.match(i.answers[0].text, /Rejoins d'abord/, 'membre hors vocal');

    lucas.moveTo(a); guild.members.me.moveTo(a);
    i = fakeInteraction(guild, lucas);
    await vocal.execute(i);
    assert.match(i.answers[0].text, /déjà dans #a/, 'bot déjà dans le salon');

    member('autre').moveTo(a); lucas.moveTo(b);
    i = fakeInteraction(guild, lucas);
    await vocal.execute(i);
    assert.match(i.answers[0].text, /avec d'autres membres/, 'ne quitte pas un salon occupé pour un non-staff');

    guild.members.me.moveTo(null); lucas.moveTo(ferme);
    i = fakeInteraction(guild, lucas);
    await vocal.execute(i);
    assert.match(i.answers[0].text, /pas la permission/, 'salon interdit au bot');

    assert(i.answers.every((x) => x.private), 'les refus doivent être visibles seulement par l\'auteur');
    assert.strictEqual(sent.length, 0, 'aucune connexion vocale ne doit partir après un refus');
  });

  await check('/quitter : membres du même salon ou staff, départ envoyé à Discord', async () => {
    const quitter = require('../src/commands/general/quitter');
    const { guild, channel, member, sent } = fakeVoiceGuild();
    const a = channel('a'), b = channel('b');
    const lucas = member('lucas'), modo = member('modo', { staff: true });

    let i = fakeInteraction(guild, lucas);
    await quitter.execute(i);
    assert.match(i.answers[0].text, /aucun salon vocal/, 'bot hors vocal');

    guild.members.me.moveTo(a); lucas.moveTo(b);
    i = fakeInteraction(guild, lucas);
    await quitter.execute(i);
    assert.match(i.answers[0].text, /Rejoins #a/, 'membre d\'un autre salon refusé');
    assert.strictEqual(sent.length, 0, 'aucun départ après un refus');

    lucas.moveTo(a);
    i = fakeInteraction(guild, lucas);
    await quitter.execute(i);
    assert.match(i.answers[0].text, /J'ai quitté #a/);
    assert.strictEqual(sent.at(-1), null, 'le départ du salon doit être envoyé à Discord');

    sent.length = 0; modo.moveTo(b);
    i = fakeInteraction(guild, modo);
    await quitter.execute(i);
    assert.match(i.answers[0].text, /J'ai quitté/, 'le staff peut faire partir le bot de n\'importe où');
    assert.strictEqual(sent.at(-1), null);
  });

  await check('Vocal : départ automatique après une minute seul', async () => {
    const { checkAlone, ALONE_DELAY_MS } = require('../src/utils/voiceAutoLeave');
    const { guild, channel, member, sent } = fakeVoiceGuild();
    const a = channel('a');
    const lucas = member('lucas');
    member('autre-bot', { bot: true }).moveTo(a);

    // Minuteries capturées pour ne pas attendre une vraie minute.
    const timers = [];
    const realSetTimeout = global.setTimeout, realClearTimeout = global.clearTimeout, realLog = console.log;
    global.setTimeout = (fn, ms) => { const t = { fn, ms, cleared: false }; timers.push(t); return t; };
    global.clearTimeout = (t) => { if (t) t.cleared = true; };
    console.log = () => {};
    try {
      guild.members.me.moveTo(a); lucas.moveTo(a);
      checkAlone(guild);
      assert.strictEqual(timers.length, 0, 'pas de départ prévu quand un membre est là');

      lucas.moveTo(null);
      checkAlone(guild);
      checkAlone(guild);
      assert.strictEqual(timers.length, 1, 'un seul départ prévu, même après plusieurs changements');
      assert.strictEqual(timers[0].ms, ALONE_DELAY_MS);
      assert.strictEqual(ALONE_DELAY_MS, 60e3, 'le délai annoncé est d\'une minute');

      lucas.moveTo(a);
      checkAlone(guild);
      assert(timers[0].cleared, 'le départ est annulé si quelqu\'un revient');

      lucas.moveTo(null);
      checkAlone(guild);
      lucas.moveTo(a);
      timers.at(-1).fn();
      assert.strictEqual(sent.length, 0, 'ne part pas si quelqu\'un est revenu juste avant la fin');

      lucas.moveTo(null);
      checkAlone(guild);
      timers.at(-1).fn();
      assert.strictEqual(sent.at(-1), null, 'seul depuis une minute : le bot doit partir (les autres bots ne comptent pas)');
    } finally {
      global.setTimeout = realSetTimeout; global.clearTimeout = realClearTimeout; console.log = realLog;
    }
  });

  await check('Radio : stations valides', () => {
    const { STATIONS } = require('../src/utils/radio');
    assert(STATIONS.length > 0 && STATIONS.length <= 25, 'Discord accepte 25 choix au maximum');
    assert.strictEqual(new Set(STATIONS.map((s) => s.key)).size, STATIONS.length, 'deux stations ont la même clé');
    for (const s of STATIONS) {
      assert(/^https:\/\//.test(s.url), `${s.name} : adresse non sécurisée`);
      assert(`${s.name} (${s.description})`.length <= 100, `${s.name} : nom trop long pour Discord`);
    }
    assert(require('@ffmpeg-installer/ffmpeg').path, 'ffmpeg introuvable');
  });

  await check('/radio : refus clairs (hors vocal, salon muet, station inconnue, rien à arrêter)', async () => {
    const radio = require('../src/commands/general/radio');
    const { guild, channel, member, sent } = fakeVoiceGuild();
    const muet = channel('muet', { canJoin: false });
    const lucas = member('lucas');
    const withOptions = (i, sub, station) => Object.assign(i, { options: { getSubcommand: () => sub, getString: () => station } });

    let i = withOptions(fakeInteraction(guild, lucas), 'lancer', 'fip');
    await radio.execute(i);
    assert.match(i.answers[0].text, /Rejoins d'abord/, 'membre hors vocal');

    lucas.moveTo(muet);
    i = withOptions(fakeInteraction(guild, lucas), 'lancer', 'fip');
    await radio.execute(i);
    assert.match(i.answers[0].text, /permission de parler/, 'salon où le bot ne peut pas parler');

    i = withOptions(fakeInteraction(guild, lucas), 'lancer', 'inconnue');
    await radio.execute(i);
    assert.match(i.answers[0].text, /Station inconnue/);

    i = withOptions(fakeInteraction(guild, lucas), 'stop');
    await radio.execute(i);
    assert.match(i.answers[0].text, /Aucune radio/, 'stop sans radio en cours');

    assert(i.answers.every((x) => x.private), 'les refus doivent être visibles seulement par l\'auteur');
    assert.strictEqual(sent.length, 0, 'aucune connexion vocale après un refus');
  });

  await check('Couleurs de la charte', () => {
    const palette = require('../src/utils/palette');
    for (const [name, c] of Object.entries(palette)) assert(Number.isInteger(c) && c >= 0 && c <= 0xffffff, `${name} n'est pas une couleur valide`);
  });

  await check('Aucun secret dans le code', () => {
    execFileSync(process.execPath, [path.join(__dirname, 'check-secrets.js')], { stdio: 'pipe' });
  });

  console.log(failed ? `\n💥 ${failed} vérification(s) en échec.\n` : '\n🎉 Tout est bon.\n');
  process.exit(failed ? 1 : 0);
})();
