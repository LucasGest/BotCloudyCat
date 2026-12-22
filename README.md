# Bot CloudyCat 🐾

Bot Discord du serveur **CloudyCat** ☁️🐱 (ex-« Les Cacahuètes »), en [discord.js](https://discord.js.org/) v14. Hébergé sur Render, données sur Firebase (Firestore).

## Ce que fait le bot

- **Accueil** : message de bienvenue et souhaits d'anniversaire.
- **Économie en 🐾 pattes** : gain en écrivant et en vocal, `/daily`, `/boutique` (couleur de pseudo, rôle perso 7 jours, imposer un agent).
- **Valorant** : `/lier-riot` (rôle de rang automatique), `/customs` (équipes équilibrées par rang), `/dispos` (disponibilités de l'équipe Premier), `/defi-valorant`, `/agent-random`, `/arme-random`, `/crosshair`, `/mes-agents`.
- **Activité** : détection des jeux lancés (rôles 🎮 et 🕹️ En jeu, tableau « Qui joue en ce moment ? »), classement vocal de la semaine avec récompenses le dimanche. Les rôles 🎮 des jeux détectés automatiquement sont retirés après 2 heures sans y jouer (vérification toutes les 2 heures), et supprimés quand ils sont vides ; les 4 jeux du serveur (Valorant, Rocket League, Minecraft, Among Us) restent.
- **Premier** : rappel des entraînements planifiés sur le site, 2 heures avant le début, dans #entraînements avec un ping du rôle Premier (présents, absents, pas encore répondu).
- **Vocal et musique** : `/vocal` fait venir le bot (miaulement d'arrivée, puis toute la bibliothèque en aléatoire), `/quitter` le fait partir (miaulement de départ). Il part seul après une minute sans personne. `/musique` joue les morceaux de 🎵・bibliothèque ; les membres proposent un lien Spotify, le staff dépose le MP3 et valide.
- **Lives** : annonce dans 📺・stream, sans mention, de tout membre dont le statut Discord affiche « En live » (Twitch ou YouTube lié), plus les chaînes Twitch suivies en permanence (`STREAMERS` dans `liveAnnounce.js`). Un live Twitch est confirmé par l'API Twitch avant d'être annoncé, et jamais annoncé deux fois.
- **Communauté** : `/cherche-mate`, `/sondage`, XP et niveaux (`/rank`, `/leaderboard`), rappel de bump DISBOARD toutes les 2 heures (`/bumps`).
- **Staff** : tickets (catégorie « 🎫 Tickets », retrouvée même renommée), modération (`/ban`, `/kick`, `/timeout`, `/unmute`, `/warn`, `/clear`), `/roles-jeux`. Le fonctionnement complet est expliqué au staff dans 📘・recap-bot.

## Commandes

| Commande | Description |
| --- | --- |
| `/agent-random` | Tire un agent Valorant parmi ceux que tu as débloqués. |
| `/anniversaire` | Définit ou retire ton anniversaire. |
| `/arme-random` | Tire une arme principale au hasard. |
| `/boutique` | Dépense tes pattes contre des avantages. |
| `/bumps` | Classement des bumpeurs DISBOARD et prochain bump possible. |
| `/cherche-mate` | Cherche un mate pour jouer (mode, rang, places). |
| `/classement-vocal` | Classement du temps passé en vocal (semaine, mois, total). |
| `/crosshair` | Partage ou consulte un code de viseur Valorant. |
| `/customs` | Session de customs : inscriptions et équipes équilibrées par rang. |
| `/dispos` | Sondage de disponibilités de l'équipe Premier dans #dispos : chaque joueur coche ses jours, le message liste qui manque. Lancé par l'IGL ou le staff. |
| `/daily` | Récupère tes pattes du jour (bonus de série). |
| `/defi-valorant` | 5 défis Valorant au hasard, validés à l'honneur, récompensés en pattes. |
| `/leaderboard` | Membres les plus actifs. |
| `/lier-riot` | Lie ton compte Riot pour obtenir ton rôle de rang. |
| `/mes-agents` | Gère la liste de tes agents débloqués. |
| `/ping` | Latence du bot. |
| `/quitter` | Fait partir le bot du salon vocal, avec un miaulement (membres du même salon ou staff). Il part aussi seul, sans miauler, après une minute sans personne. |
| `/musique` | Musiques du serveur en vocal : `jouer` (recherche par titre, sans tenir compte des accents ni de la ponctuation), `aleatoire`, `suivant`, `file`, `stop`. `proposer lien:` envoie au staff un lien Spotify (morceau seulement) dans 📥・demandes-musique ; le staff dépose le MP3 dans 🎵・bibliothèque puis clique sur « Ajouté », qui refuse tant que le fichier n'y est pas. Le titre affiché vient du nom du fichier, nettoyé (« feat. », « Official Video »...). |
| `/rank` | Niveau et XP d'un membre. |
| `/solde` | Solde de pattes d'un membre. |
| `/sondage` | Sondage rapide, jusqu'à 5 options. |
| `/vocal` | Fait venir le bot dans ton salon vocal (en sourdine) : il miaule, puis lance toute la bibliothèque en aléatoire si rien ne joue déjà. |
| `/ban`, `/kick`, `/timeout`, `/unmute`, `/warn`, `/clear` | Modération (staff). |
| `/roles-jeux` | Publie le choix des rôles de jeux (staff). |
| `/ticket-setup` | Publie le message d'ouverture de ticket (staff). |

Les commandes ne s'utilisent que dans 🤖・commandes, sauf pour le staff (`STAFF_ROLE_IDS`).

## Installation

Node.js 18.17 ou plus récent.

```bash
npm install
```

Copie `.env.example` en `.env` et remplis-le : `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `DISCORD_GUILD_ID`, et en option `LOG_CHANNEL_ID`, `LOG_WEBHOOK_URL` (copie des logs dans un salon d'un autre serveur), `STAFF_ROLE_IDS`, les identifiants Firebase, `HENRIKDEV_API_KEY` (Valorant) et `TWITCH_CLIENT_ID` / `TWITCH_CLIENT_SECRET`. Une fonctionnalité dont la clé manque est simplement désactivée.

`.env` et la clé Firebase (`*firebase-adminsdk*.json`) ne sont jamais commités (voir `.gitignore`).

```bash
npm run deploy   # enregistre les commandes slash sur le serveur
npm start        # lance le bot
```

Sur Render, un push sur `master` redéploie et redémarre le bot. Après un ajout ou un retrait de commande, relancer `npm run deploy`.

## Inviter le bot

Sans Administrateur, avec uniquement les permissions utilisées par le code (modération, rôles, salons, vocal, messages) :

```
https://discord.com/oauth2/authorize?client_id=1553356954351570944&permissions=1099800505430&integration_type=0&scope=bot+applications.commands
```

Ensuite, placer le rôle du bot **sous les rôles staff** et **au-dessus des rôles qu'il gère** (rôle de base, 🕹️ En jeu, 🎮 jeux, 🏅 rangs, 🎟️ et couleurs de la boutique).

## Sécurité

- **Serveur unique** : `interactionCreate.js` ignore toute interaction venant d'un autre serveur que `DISCORD_GUILD_ID`.
- **Staff** : les commandes et boutons réservés vérifient `isStaffMember()` (`STAFF_ROLE_IDS`) en plus des permissions Discord.
- **Rôles** : `roleSafety.js` refuse de donner un rôle qui porterait une permission (modération, admin…), même via la boutique.
- **Mentions** : `allowedMentions` limite les pings ; aucun texte d'utilisateur ne peut déclencher `@everyone`.
- **Anti-abus économique** : plafonds journaliers (daily, customs, défis à 150 🐾/jour), plafond anti-AFK en vocal.
- **Stabilité** : chaque commande et chaque event est protégé par un `try/catch` ; les erreurs vont dans la console et dans le salon de logs.

## Vérifications automatiques

`npm test` vérifie, sans se connecter à Discord ni à Firebase : la syntaxe de tous les fichiers, que chaque commande et chaque event se charge (sans doublon), les niveaux d'XP, la traduction des rangs Valorant, le tirage des défis, l'heure de Paris des entraînements (changements d'heure compris), la détection des jeux, les lives (doublons, membres en live, aucune mention), `/vocal` et `/quitter` (refus, départ automatique, lecture aléatoire), la musique (titres, recherche, propositions, bouton « Ajouté »), les miaulements (lisibles par Discord), la catégorie des tickets, les couleurs de la charte, et l'absence de secret dans le code.

- **Avant chaque commit** : le hook `.githooks/pre-commit` bloque l'envoi d'un token ou d'une clé (activé par `npm install`).
- **À chaque push** : GitHub Actions lance `npm test` (`.github/workflows/ci.yml`).
- **Render** : *Settings → Auto-Deploy* est réglé sur **After CI Checks Pass** : une version qui échoue n'est jamais mise en ligne.

## Intents

`Guilds`, `GuildMembers`, `GuildMessages`, `MessageContent` (XP et gains par message), `GuildVoiceStates` (vocal), `GuildPresences` (détection des jeux et des lives). Les trois intents privilégiés sont à activer dans **Bot → Privileged Gateway Intents**.

## Structure

```
src/
  commands/general/   commandes pour tous
  commands/staff/     commandes réservées au staff
  events/             events Discord (ready, interactionCreate, guildMemberAdd…)
  utils/              économie, XP, rôles, Firestore, logs, activité, classement vocal, musique, lives…
assets/sons/          miaulements d'arrivée et de départ (Ogg Opus)
  config.js
  deploy-commands.js
  index.js
```

Le son passe par `ffmpeg` (paquet `@ffmpeg-installer/ffmpeg`) : Node télécharge le fichier, ffmpeg ne fait que le convertir, car ce ffmpeg plante sous Linux quand il gère lui-même le réseau.

Les miaulements viennent de [La Sonothèque](https://lasonotheque.org), sons libres de droits (équivalent CC0).

`index.js` charge automatiquement chaque fichier de `src/commands/` et `src/events/`. Pour ajouter une commande, il suffit de déposer le fichier au bon endroit, puis de lancer `npm run deploy`.
