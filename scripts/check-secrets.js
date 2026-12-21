// Scanner de secrets : empêche qu'un token ou une clé parte sur GitHub.
//   node scripts/check-secrets.js           → vérifie tous les fichiers suivis par git (CI)
//   node scripts/check-secrets.js --staged  → vérifie les fichiers du commit en cours (hook pre-commit)
const { execSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const staged = process.argv.includes("--staged");
const git = (cmd) => execSync(`git ${cmd}`, { cwd: root, encoding: "utf8", maxBuffer: 50 * 1024 * 1024 });

// Fichiers qui ne doivent JAMAIS être commités
const FORBIDDEN_FILES = [/(^|\/)\.env$/, /firebase-adminsdk.*\.json$/i, /serviceAccount.*\.json$/i, /(^|\/)data\//];

// Formes connues de secrets (construites en morceaux pour que ce fichier ne se détecte pas lui-même)
const PATTERNS = [
  ["Token de bot Discord", /[MNO][A-Za-z\d_-]{23,25}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,38}/],
  ["Token GitHub", new RegExp("github_" + "pat_[A-Za-z0-9_]{22,}|gh[pousr]_[A-Za-z0-9]{36}")],
  ["Clé privée", new RegExp("BEGIN (RSA |EC )?" + "PRIVATE KEY-----(\\\\n|\\n)[A-Za-z0-9+/]{20}")],
  ["Clé d'API Google", new RegExp("AI" + "za[0-9A-Za-z_-]{35}")],
  ["URL MongoDB avec mot de passe", /mongodb(\+srv)?:\/\/[^:\s"'<>]+:[^@\s"'<>]+@/],
];

// Les vraies valeurs du .env local (si présent) : même un secret au format inconnu est repéré
function localSecrets() {
  const file = path.join(root, ".env");
  if (!fs.existsSync(file)) return [];
  const secretKeys = /TOKEN|SECRET|KEY|PASSWORD|SERVICE_ACCOUNT|URI/i;
  const values = [];
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.+)$/);
    if (!m || !secretKeys.test(m[1])) continue;
    const v = m[2].trim();
    if (v.length >= 16) values.push([m[1], v.length > 200 ? v.slice(0, 200) : v]);
    const pk = v.match(/"private_key":"([^"]{60})/); // morceau de la clé Firebase
    if (pk) values.push([`${m[1]} (clé privée)`, pk[1]]);
  }
  return values;
}

const files = (staged ? git("diff --cached --name-only --diff-filter=ACMR") : git("ls-files"))
  .split("\n")
  .map((f) => f.trim())
  .filter(Boolean);

const read = (f) => {
  try {
    return staged ? git(`show ":${f}"`) : fs.readFileSync(path.join(root, f), "utf8");
  } catch {
    return "";
  }
};

const secrets = localSecrets();
const problems = [];

for (const f of files) {
  if (FORBIDDEN_FILES.some((re) => re.test(f))) {
    problems.push(`${f} : ce fichier ne doit jamais être publié`);
    continue;
  }
  if (/(^|\/)(node_modules|package-lock\.json)/.test(f)) continue;
  const content = read(f);
  if (content.includes("\u0000")) continue; // fichier binaire

  content.split(/\r?\n/).forEach((line, i) => {
    for (const [label, re] of PATTERNS) if (re.test(line)) problems.push(`${f}:${i + 1} : ${label}`);
    for (const [key, value] of secrets) if (line.includes(value)) problems.push(`${f}:${i + 1} : valeur de ${key} (.env)`);
  });
}

if (problems.length) {
  console.error("\n🚨 Secret détecté, rien n'a été envoyé :\n");
  for (const p of [...new Set(problems)]) console.error("   • " + p);
  console.error("\nRetire le secret du fichier (mets-le dans .env ou sur Render), puis réessaie.\n");
  process.exit(1);
}
console.log(`🔑 Aucun secret trouvé (${files.length} fichier(s) vérifié(s)).`);
