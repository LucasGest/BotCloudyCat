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
    for (const app of ['Medal', 'Spotify', 'OBS Studio', 'Riot Client', 'NVIDIA Overlay', '', 'Visual Studio Code', 'IntelliJ IDEA Ultimate', 'Blender', 'YouTube Music', 'Opera GX', 'Adobe Photoshop 2026']) assert.strictEqual(normalizeActivityName(app), null, `« ${app} » ne doit pas compter comme un jeu`);
    for (const game of ['VALORANT', 'Rocket League', 'Minecraft', 'Sea of Thieves', 'Unity Of Command', 'Code Vein', 'Visual Novel Maker']) assert.ok(normalizeActivityName(game), `« ${game} » est un jeu`);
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

  await check('Lives : tout membre en live est suivi, sans mention', () => {
    const { ActivityType, Collection } = require('discord.js');
    const live = require('../src/utils/liveAnnounce');
    assert.strictEqual(live.TWITCH_URL.exec('https://www.twitch.tv/Chiyan_Wawa')?.[1], 'Chiyan_Wawa');
    assert.strictEqual(live.TWITCH_URL.exec('https://twitch.tv/x/videos'), null, 'pas une chaîne');

    const presence = (id, activities, bot = false) => [id, { member: { id, displayName: id, user: { bot } }, activities }];
    const twitch = { type: ActivityType.Streaming, name: 'Twitch', url: 'https://www.twitch.tv/Chiyan_Wawa' };
    const youtube = { type: ActivityType.Streaming, name: 'YouTube', url: 'https://www.youtube.com/watch?v=abc' };
    const presences = new Collection([
      presence('chiyan', [twitch]),
      presence('lucas', [{ type: ActivityType.Streaming, name: 'Twitch', url: 'https://twitch.tv/lucanemone' }]),
      presence('tom', [youtube]),
      presence('joueur', [{ type: ActivityType.Playing, name: 'VALORANT' }]),
      presence('robot', [twitch], true)
    ]);
    const config = require('../src/config');
    const client = { guilds: { cache: new Collection([[config.guildId, { presences: { cache: presences } }]]) } };
    const streaming = live.streamingMembers(client);
    assert.deepStrictEqual(streaming.map((x) => x.member.id), ['chiyan', 'lucas', 'tom'], 'membres en live, sans les joueurs ni les bots');
    assert.deepStrictEqual(live.twitchLoginsToCheck(streaming), ['biskar8', 'lucanemone', 'chiyan_wawa'], 'chaînes fixes + membres, sans doublon');

    assert.strictEqual(live.startedStreaming({ activities: [] }, { activities: [twitch] }), true, 'passage en live');
    assert.strictEqual(live.startedStreaming({ activities: [twitch] }, { activities: [twitch] }), false, 'déjà en live');
    assert.strictEqual(live.startedStreaming(null, { activities: [{ type: ActivityType.Playing, name: 'x' }] }), false);

    const code = require('fs').readFileSync(require.resolve('../src/utils/liveAnnounce'), 'utf8');
    assert.strictEqual((code.match(/allowedMentions: \{ parse: \[\] \}/g) || []).length, 2, 'les deux annonces partent sans mention');
  });

  await check('Tickets : une seule catégorie, même renommée', () => {
    const { ChannelType } = require('discord.js');
    const { isTicketCategory } = require('../src/utils/tickets');
    const cat = (name, type = ChannelType.GuildCategory) => ({ name, type });
    assert(isTicketCategory(cat('🎫 Tickets')));
    assert(isTicketCategory(cat('Tickets')), 'catégorie renommée sans emoji');
    assert(isTicketCategory(cat('🎟️ TICKET')));
    assert(!isTicketCategory(cat('Support')), 'Support n\'est pas la catégorie des tickets');
    assert(!isTicketCategory(cat('ticket-chiyan', ChannelType.GuildText)), 'un salon de ticket n\'est pas une catégorie');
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

  await check('/vocal : lecture aléatoire automatique de la bibliothèque', async () => {
    const vocal = require('../src/commands/general/vocal');
    const music = require('../src/utils/music');
    const real = { loadLibrary: music.loadLibrary, enqueue: music.enqueue, getSession: music.getSession };
    const { guild, channel, member } = fakeVoiceGuild();
    const i = fakeInteraction(guild, member('lucas'));
    const queued = [];
    try {
      music.enqueue = async (client, connection, tracks, options) => { queued.push({ tracks, options }); return 0; };
      music.getSession = () => null;
      music.loadLibrary = async () => [{ id: '1', title: 'PLK - Demain' }, { id: '2', title: '4h du mat.' }];
      assert.match(await vocal.autoPlay(i, channel('a'), {}), /aléatoire de 2 morceau/, 'bibliothèque lancée');
      assert.strictEqual(queued[0].tracks.length, 2);
      assert.strictEqual(queued[0].options.replace, true);

      assert.strictEqual(await vocal.autoPlay(i, channel('muet', { canJoin: false }), {}), null, 'pas de lecture sans droit de parler');
      music.loadLibrary = async () => [];
      assert.strictEqual(await vocal.autoPlay(i, channel('a'), {}), null, 'bibliothèque vide');
      music.loadLibrary = async () => [{ id: '1', title: 'x' }];
      music.getSession = () => ({ current: { title: 'en cours' } });
      assert.strictEqual(await vocal.autoPlay(i, channel('a'), {}), null, 'ne coupe pas la musique en cours');
      assert.strictEqual(queued.length, 1, 'une seule mise en file');
    } finally {
      Object.assign(music, real);
    }
  });

  await check('Miaulements d\'arrivée et de départ lisibles par Discord', async () => {
    const fs = require('fs');
    const { createAudioResource, StreamType } = require('@discordjs/voice');
    const { meow, SOUNDS } = require('../src/utils/meow');
    for (const [kind, file] of Object.entries(SOUNDS)) {
      assert(fs.existsSync(file), `son manquant : ${kind}`);
      const packets = await new Promise((resolve, reject) => {
        const stream = createAudioResource(fs.createReadStream(file), { inputType: StreamType.OggOpus }).playStream;
        let n = 0;
        stream.on('data', () => n++).on('end', () => resolve(n)).on('error', reject);
      });
      assert(packets > 10 && packets < 250, `${kind} : ${packets} paquets de 20 ms, il faut un son court (0,2 à 5 s)`);
    }
    assert.strictEqual(await meow(null, 'arrivee'), false, 'sans connexion : rien, sans erreur');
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

  await check('Musique : bibliothèque (titres, recherche, staff seulement, aléatoire)', () => {
    const music = require('../src/utils/music');
    assert.strictEqual(music.titleFromFilename('Ninho_-_Jefe.mp3'), 'Ninho - Jefe');
    assert.strictEqual(music.titleFromFilename('son.FLAC'), 'son');
    assert.strictEqual(music.titleFromFilename('John_Michael_Howell_-_Missing_Piece_feat._Davide_Dalmonte_OFFICIAL_LYRIC_VIDEO.mp3'), 'John Michael Howell - Missing Piece');
    assert.strictEqual(music.titleFromFilename('The Weeknd - Die For You (Official Audio).mp3'), 'The Weeknd - Die For You');
    assert.strictEqual(music.titleFromFilename('Artiste ft. X - Titre.mp3'), 'Artiste - Titre');
    assert.strictEqual(music.titleFromFilename('Video Games.mp3'), 'Video Games');
    assert.strictEqual(music.titleFromFilename('Madonna - Music.mp3'), 'Madonna - Music');

    const { Collection } = require('discord.js');
    const msg = (authorId, staff, files) => ({
      id: `m-${authorId}`, client: { user: { id: 'bot' } }, author: { id: authorId, bot: authorId === 'bot' },
      member: { roles: { cache: new Collection(staff ? [['role-staff', { id: 'role-staff' }]] : []) } },
      attachments: new Collection(files.map((name, i) => [`a${i}`, { id: `a${i}`, name, size: 1000 }]))
    });
    assert.strictEqual(music.tracksFromMessage(msg('modo', true, ['a.mp3', 'image.png'])).length, 1, 'seuls les fichiers audio comptent');
    assert.strictEqual(music.tracksFromMessage(msg('membre', false, ['a.mp3'])).length, 0, 'un fichier posté par un non-staff est ignoré');
    assert.strictEqual(music.tracksFromMessage(msg('bot', false, ['a.mp3'])).length, 1, 'les demandes acceptées (postées par le bot) comptent');

    const tracks = ['Été indien', 'Jefe', 'Bande organisée'].map((title, i) => ({ id: String(i), title }));
    assert.deepStrictEqual(music.searchTracks(tracks, 'ete').map((t) => t.title), ['Été indien'], 'recherche sans accents');
    assert.deepStrictEqual(music.searchTracks(tracks, 'BANDE org').map((t) => t.title), ['Bande organisée'], 'recherche sans majuscules, plusieurs mots');
    const named = [{ id: 1, title: 'Yasuha - Flyday Chinatown' }, { id: 2, title: '4h du mat.' }];
    assert.strictEqual(music.searchTracks(named, 'Fly-day Chinatown').length, 1, 'tirets et mots collés comme Spotify');
    assert.strictEqual(music.searchTracks(named, '4h_du_mat.').length, 1, 'tirets bas et points ignorés');
    const mixed = music.shuffle(tracks);
    assert.deepStrictEqual([...mixed].sort((a, b) => a.id - b.id), tracks, 'le mélange garde tous les morceaux');
    assert(require('@ffmpeg-installer/ffmpeg').path, 'ffmpeg introuvable');
  });

  await check('/musique : refus clairs et propositions contrôlées', async () => {
    const musique = require('../src/commands/general/musique');
    const { guild, channel, member, sent } = fakeVoiceGuild();
    const a = channel('a'), b = channel('b');
    const lucas = member('lucas');
    const run = async (sub, options = {}, who = lucas) => {
      const i = fakeInteraction(guild, who);
      i.options = { getSubcommand: () => sub, getString: (k) => options[k] ?? null };
      await musique.execute(i);
      return i.answers[0];
    };

    assert.match((await run('stop')).text, /Aucune musique/);
    assert.match((await run('suivant')).text, /Rien en cours/);
    assert.match((await run('file')).text, /Rien en cours/);

    guild.members.me.moveTo(a); lucas.moveTo(b);
    assert.match((await run('suivant')).text, /Rejoins #a/, 'passer un morceau depuis un autre salon');

    assert.strictEqual(sent.length, 0, 'aucune connexion vocale après un refus');

    assert.match((await run('proposer', { lien: 'mon son préféré' })).text, /lien d'un morceau Spotify/, 'du texte au lieu d\'un lien');
    assert.match((await run('proposer', { lien: 'https://open.spotify.com/album/59i6c9Y4NtR28gdkQ4Bg0S' })).text, /albums et playlists/, 'un album est refusé');
    assert.match((await run('proposer', { lien: 'https://exemple.com/track/25DOfzfpERYnUtEauoZgNA' })).text, /lien d'un morceau Spotify/, 'un autre site est refusé');
    assert.strictEqual(musique.spotifyTrackUrl('https://open.spotify.com/intl-fr/track/25DOfzfpERYnUtEauoZgNA?si=6935786e887a4f7'), 'https://open.spotify.com/track/25DOfzfpERYnUtEauoZgNA', 'lien partagé depuis l\'appli');
    assert.strictEqual(musique.spotifyTrackUrl('https://open.spotify.com.pirate.io/track/25DOfzfpERYnUtEauoZgNA'), null, 'faux domaine refusé');
    assert.strictEqual(musique.titleFromSpotifyPage('<meta property="og:title" content="Die For You"/><meta name="music:musician_description" content="VALORANT, Grabbitz"/>'), 'VALORANT, Grabbitz - Die For You', 'titre au format de la bibliothèque');
    assert.strictEqual(musique.titleFromSpotifyPage('<html></html>'), null);


    const refus = fakeInteraction(guild, lucas);
    Object.assign(refus, { customId: 'musique:ajoute:123', message: { attachments: new Collection() } });
    await musique.handleButton(refus, 'ajoute');
    assert.match(refus.answers[0].text, /Réservé au staff/, 'un non-staff ne peut pas valider une demande');

    // « Ajouté » sur une demande Spotify : refusé tant que le MP3 n'est pas dans la bibliothèque.
    const music = require('../src/utils/music');
    const realLoad = music.loadLibrary;
    const modo = member('modo', { staff: true });
    const ajout = (library) => {
      music.loadLibrary = async () => library;
      const i = fakeInteraction(guild, modo);
      const edits = [];
      Object.assign(i, {
        customId: 'musique:ajoute:123', client: { users: { fetch: async () => ({ send: async () => {} }) } },
        message: { content: '🔗 <@123> voudrait **Die For You**\nlien', attachments: new Collection() },
        deferUpdate: async () => {}, editReply: async (o) => edits.push(o)
      });
      return { i, edits };
    };
    try {
      let t = ajout([]);
      await musique.handleButton(t.i, 'ajoute');
      assert.match(t.i.answers[0]?.text ?? '', /Dépose d'abord le MP3 de \*\*Die For You\*\*/, 'MP3 absent : la demande reste ouverte');
      assert.strictEqual(t.edits.length, 0, 'la demande ne doit pas être close');

      t = ajout([{ id: '1', title: 'Grabbitz - Die For You' }]);
      t.i.message.content = '🔗 <@123> voudrait **VALORANT, Grabbitz - Die For You**\nlien';
      await musique.handleButton(t.i, 'ajoute');
      assert.match(t.edits[0]?.content ?? '', /Acceptée par/, 'MP3 présent : la demande est validée');
    } finally {
      music.loadLibrary = realLoad;
    }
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
