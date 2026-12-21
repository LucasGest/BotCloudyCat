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
