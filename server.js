// MHL site. Install dependencies with npm install, then run node server.js.
//
// env vars (none needed locally):
//   PORT                 default 3000
//   DATA_DIR             where data.json, uploads/, and player sessions live; use persistent storage when hosted
//   ADMIN_PASSWORD_HASH  from `node hash-password.js` (use this when hosted)
//   ADMIN_PASSWORD       plain text password, works but the hash is better
//   STEAM_API_KEY        Steam Web API key for custom profile links and in-game sign-in
//   MHL_MOD_API_KEY      key for protected roster access and game-stat uploads; the public roster needs no key
//   MHL_STATS_SFTP_CONFIG optional SFTP sources for pulling pending game-stat JSON
//   MHL_STATS_SFTP_POLL_SECONDS polling interval for SFTP sources; default 60
//   MHL_STATS_PUSH_KEY   optional key for the server-script stats import endpoint
//   STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, MHL_PRO_PUBLIC_ORIGIN configure MHL Pro payments
//   The public mod roster endpoint exposes linked Steam IDs, player values, tracked stats, and the Ice Cap.
//   NODE_ENV=production  won't start without a password
//   TRUST_PROXY=1        set when behind a proxy so the login lockout sees the real ip
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const { AsyncLocalStorage } = require('async_hooks');
const {
  applyCompletedGame,
  createProgress,
  ensureProgress,
  levelForXp,
  levelTier,
  playerAchievementList,
  resetAchievementPeriods,
  syncProgressXp,
} = require('./achievement-system');

const PORT = process.env.PORT || 3000;
const DIR = __dirname;
const DATA_DIR = path.resolve(process.env.DATA_DIR || DIR);
const DATA_FILE = path.join(DATA_DIR, 'data.json');
const PW_FILE = path.join(DATA_DIR, '.admin-password');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const PLAYER_SESSION_DIR = path.join(DATA_DIR, '.player-sessions');
const STEAM_OPENID = 'https://steamcommunity.com/openid/login';
const STEAM_API_KEY = (process.env.STEAM_API_KEY || '').trim();
const STEAM_APP_ID = '2994020';
const STEAM_TICKET_IDENTITY = 'mhlwebsite.rtstudios.uk';
const MHL_MOD_API_KEY = (process.env.MHL_MOD_API_KEY || '').trim();
const MHL_STATS_PUSH_KEY = (process.env.MHL_STATS_PUSH_KEY || '').trim();
const STRIPE_SECRET_KEY = (process.env.STRIPE_SECRET_KEY || '').trim();
const STRIPE_WEBHOOK_SECRET = (process.env.STRIPE_WEBHOOK_SECRET || '').trim();
const MHL_PRO_PUBLIC_ORIGIN = (process.env.MHL_PRO_PUBLIC_ORIGIN || '').trim();
const Stripe = STRIPE_SECRET_KEY ? require('stripe') : null;
// league logo: logo.png, logo.webp or logo.jpg next to server.js (optional)
const LOGO_TYPES = { png: 'image/png', webp: 'image/webp', jpg: 'image/jpeg' };
const findLogo = () => { for (const ext of Object.keys(LOGO_TYPES)) { const file = path.join(DIR, 'logo.' + ext); if (fs.existsSync(file)) return { file, url: '/logo.' + ext, type: LOGO_TYPES[ext] }; } return null; };
const PROD = process.env.NODE_ENV === 'production';
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const stripeClient = STRIPE_SECRET_KEY ? new Stripe(STRIPE_SECRET_KEY) : null;
const MAX_STATS_IMPORT_LOGS = 500;
const MAX_STATS_IMPORT_BYTES = 20_000_000;
const MAX_TRACKED_STAT_GAMES = 20;
const MAX_BANNER_NOTIFICATIONS = 100;
const MAX_OBSERVED_BANNER_UNLOCKS = 5000;
const DRAFT_PICK_DURATION_MS = 5 * 60 * 1000;
const DEFAULT_STATS_POINT_REQUIREMENTS = { goals: 1, assists: 1, saves: 2 };
const DEFAULT_PODIUM_STAT = 'points';
const PODIUM_STAT_KEYS = new Set([
  'points', 'gamesPlayed', 'wins', 'losses', 'goals', 'assists', 'saves', 'shots',
  'blockedShots', 'hits', 'takeaways', 'giveaways', 'faceoffs', 'passes', 'timeOnIce',
  'distanceSkated', 'volleyGoals', 'gameWinningGoals', 'goalsAgainst', 'pugMmr',
]);
const MHL_PRO_ADMIN_STEAM_ID = '76561198980566127';
const MHL_PRO_ADMIN_SESSION_MS = 15 * 60 * 1000;
const EMPTY = { site: { season: 'Season 1', activeSeason: 'season1', discord: '', twitchUrl: '', iceCap: 0, teamCap: 0, podiumStat: DEFAULT_PODIUM_STAT, statsPointRequirements: DEFAULT_STATS_POINT_REQUIREMENTS, draftCountdown: { startsAt: 0, streamUrl: '' } }, teams: [], season2Teams: [], rounds: [], matches: [], season2Rounds: [], season2Matches: [], players: [], news: [], rules: [], signups: [], badges: [], achievementConfig: { daily: [], weekly: [], base: [], statXp: {}, levelBadgeImage: '', levelBadgeStages: [] }, playerAchievementProgress: {}, bannedSteamIds: [], playerListExclusions: [], season1PlayerIds: [], playerGroups: [], bannerPoses: [], bannerSprites: [], backgroundSprites: [], helmetSprites: [], torsoSprites: [], stickSprites: [], puckSprites: [], borderSprites: [], bannerLayers: [], bannerDefaults: { badge: '', banner: '', poseId: 'default', background: '', helmet: '', torso: '', stick: '', puck: '', border: '', badgeTransforms: [], statTransforms: [], statValueTransforms: [], playerNameTransform: {}, playerValueTransform: {}, layerOrder: [], canvasVersion: 0 }, draft: { active: false, showTeams: false, enableBuying: false, manualOrder: false, order: [], nextIndex: 0, picks: [] }, leagueTransferRequests: [], playerStats: {}, modStatEventIds: [], season2PlayerStats: {}, season2ModStatEventIds: [], trackedStatGames: [], season2TrackedMatches: [], hiddenTrackedGameIds: [], trackedGameReports: [], trackedGameSequence: 0, unclassifiedTrackedGames: [], trackedStatsMigrationVersion: 0, statsImportLogs: [], mhlPro: null };
EMPTY.christmasPresent = {
  message: 'A Christmas present for you',
  previewImage: '',
  rewardType: '',
  rewardId: '',
};
EMPTY.christmasPresentSends = [];

const pendingTrackedGameIds = data => new Set(
  (Array.isArray(data.trackedGameReports) ? data.trackedGameReports : [])
    .filter(report => report && report.status !== 'resolved')
    .map(report => report.gameId),
);
const trimTrackedStatGames = (games, pendingGameIds = new Set()) => {
  return Array.isArray(games) ? games : [];
};

const { readFinalScores, finalScoreFor } = require('./final-score');
// Every game a server reports, one line per report. Append-only: nothing here is ever deleted.
const GAME_LOG_FILE = path.join(DATA_DIR, 'games.jsonl');
const logTrackedGame = (payload, write = line => fs.appendFileSync(GAME_LOG_FILE, line)) => {
  const list = value => Array.isArray(value) ? value : [];
  const score = value => Number.isSafeInteger(value) && value >= 0 ? value : -1;
  const players = new Map();
  const add = (id, name, team) => {
    const steamId = String(id || '');
    if (!/^\d{17}$/.test(steamId)) return;
    const player = players.get(steamId) || { steamId, name: '', team: '' };
    if (name) player.name = String(name).slice(0, 80);
    if (team === 'Blue' || team === 'Red') player.team = team;
    players.set(steamId, player);
  };
  for (const player of list(payload.players)) if (player) add(player.steamId, player.name, player.team);
  for (const entry of list(payload.names)) if (entry) add(entry.steamId, entry.name);
  for (const event of list(payload.events)) if (event)
    for (const key of ['steamId', 'scorerSteamId', 'assist1SteamId', 'assist2SteamId']) add(event[key]);
  write(JSON.stringify({
    gameId: String(payload.gameId || 'unknown-' + crypto.randomUUID()).slice(0, 120),
    playedAt: String(payload.playedAt || '').slice(0, 40),
    receivedAt: new Date().toISOString(),
    completed: payload.completed === true,
    blueScore: score(payload.blueScore),
    redScore: score(payload.redScore),
    players: [...players.values()],
  }) + '\n');
};
const linkedSteamIds = data => {
  // A real signup, or someone who has signed in with Steam. Profiles the tracker creates itself don't count.
  return new Set([...(data.signups || [])
    .filter(signup => !signup.pugOnly || signup.discord).map(signupSteamId).filter(Boolean), ...signedInSteamIds()]);
};
const signedInSteamIds = () => {
  const ids = new Set();
  try {
    for (const file of fs.readdirSync(PLAYER_SESSION_DIR)) {
      try {
        const session = JSON.parse(fs.readFileSync(path.join(PLAYER_SESSION_DIR, file), 'utf8'));
        if (session && /^\d{17}$/.test(String(session.steamId))) ids.add(String(session.steamId));
      } catch {}
    }
  } catch {}
  return ids;
};
const playerProfiles = require('./player-profiles');
const trackedGamesList = data => {
  let text = '';
  try { text = fs.readFileSync(GAME_LOG_FILE, 'utf8'); } catch {}
  const games = new Map();
  for (const line of text.split('\n')) {
    if (!line) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    let game = games.get(entry.gameId);
    if (!game) games.set(entry.gameId, game = {
      playedAt: entry.playedAt || entry.receivedAt, completed: false,
      blueScore: -1, redScore: -1, players: new Map(),
    });
    game.completed = game.completed || entry.completed;
    if (entry.blueScore >= 0) game.blueScore = entry.blueScore;
    if (entry.redScore >= 0) game.redScore = entry.redScore;
    for (const player of entry.players || []) {
      const old = game.players.get(player.steamId) || {};
      game.players.set(player.steamId, { name: player.name || old.name || '', team: player.team || old.team || '' });
    }
  }
  const linked = linkedSteamIds(data), profiles = playerProfiles(data, signupSteamId);
  return [...games.values()].map(({ players, ...game }) => {
    const ids = [...players.keys()];
    return {
      ...game,
      players: [...players].map(([id, player]) => ({ name: player.name || 'Unknown player', team: player.team, ...(profiles.has(id) ? { profile: profiles.get(id) } : {}) })),
      possibleLeague: ids.length > 0 && ids.filter(id => !linked.has(id)).length <= 2,
    };
  }).reverse().sort((a, b) => String(b.playedAt).localeCompare(String(a.playedAt)));
};

// first run: copy the bundled data.json + uploads into DATA_DIR
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(PLAYER_SESSION_DIR, { recursive: true, mode: 0o700 });
if (!fs.existsSync(DATA_FILE)) {
  const seed = path.join(DIR, 'data.json');
  if (DATA_DIR !== DIR && fs.existsSync(seed)) {
    fs.copyFileSync(seed, DATA_FILE);
    const seedUploads = path.join(DIR, 'uploads');
    if (fs.existsSync(seedUploads)) for (const f of fs.readdirSync(seedUploads)) fs.copyFileSync(path.join(seedUploads, f), path.join(UPLOAD_DIR, f));
    console.log('Seeded', DATA_DIR, 'from the bundled data.json and uploads/');
  } else {
    fs.writeFileSync(DATA_FILE, JSON.stringify(EMPTY, null, 2));
  }
}

const IMG_TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };
const UPLOAD_RE = /^\/uploads\/[a-f0-9]{16}\.(png|jpg|webp|gif)$/;
const BADGE_UPLOAD_RE = /^\/uploads\/[a-f0-9]{16}\.png$/;
const PLAYER_ANTHEM_FILE_RE = /^[a-f0-9]{16}\.mp4$/;
const PLAYER_ANTHEM_PREVIEW_FILE_RE = /^[a-f0-9]{16}\.(png|jpg|webp)$/;
const PLAYER_ANTHEM_ID_RE = /^[a-f0-9]{16}$/;
const UPLOAD_CLEANUP_GRACE_MS = 60 * 60 * 1000;
const uploadFile = urlPath => path.join(DATA_DIR, urlPath);
const sandboxUpload = urlPath => {
  const sandbox = currentSandbox();
  return sandbox && sandbox.uploads.get(urlPath);
};
const readPlayerAnthemAsset = file => {
  const inSandbox = sandboxUpload('/uploads/' + file);
  if (inSandbox) return inSandbox;
  const filePath = path.join(UPLOAD_DIR, file);
  return fs.existsSync(filePath) ? fs.readFileSync(filePath) : null;
};
const uploadExists = urlPath => !!sandboxUpload(urlPath) || fs.existsSync(uploadFile(urlPath));
const writeFileAtomically = (filePath, content) => {
  const tempPath = `${filePath}.${crypto.randomBytes(8).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tempPath, content, { flag: 'wx' });
    fs.renameSync(tempPath, filePath);
  } finally {
    if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
  }
};
const storeUpload = (name, buffer) => {
  const sandbox = currentSandbox();
  if (!sandbox) {
    writeFileAtomically(path.join(UPLOAD_DIR, name), buffer);
    return;
  }
  const totalBytes = [...sandbox.uploads.values()].reduce((sum, item) => sum + item.length, 0);
  if (sandbox.uploads.size >= 50 || totalBytes + buffer.length > 25_000_000) {
    const error = new Error('Sandbox upload storage is full. Reset the sandbox to continue.');
    error.statusCode = 413;
    throw error;
  }
  sandbox.uploads.set('/uploads/' + name, buffer);
};
const removePlayerAnthemFile = file => {
  if (!PLAYER_ANTHEM_FILE_RE.test(String(file || '')) &&
      !PLAYER_ANTHEM_PREVIEW_FILE_RE.test(String(file || ''))) return;
  const sandbox = currentSandbox();
  if (sandbox) {
    sandbox.uploads.delete('/uploads/' + file);
    return;
  }
  const filePath = path.join(UPLOAD_DIR, file);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
};
// check the actual bytes, content-type can't be trusted
const sniff = b => {
  if (b.length > 12 && b.slice(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]))) return 'png';
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 12 && b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP') return 'webp';
  if (b.length > 6 && /^GIF8[79]a$/.test(b.slice(0, 6).toString())) return 'gif';
  return null;
};
const pngCrcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
const pngChunkCrc = (image, start, end) => {
  let value = 0xffffffff;
  for (let index = start; index < end; index++)
    value = pngCrcTable[(value ^ image[index]) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
};
const hasValidBadgePng = image => {
  if (sniff(image) !== 'png' || image.length < 45) return false;
  let offset = 8, sawHeader = false, sawData = false, hasImageData = false, endedData = false, sawEnd = false;
  let bitDepth = 0, colorType = 0, interlace = 0, palette = false;
  while (offset + 12 <= image.length) {
    const length = image.readUInt32BE(offset);
    if (length > image.length - offset - 12) return false;
    const type = image.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8, crcStart = dataStart + length, chunkEnd = crcStart + 4;
    if (pngChunkCrc(image, offset + 4, crcStart) !== image.readUInt32BE(crcStart)) return false;
    if (!sawHeader && (type !== 'IHDR' || length !== 13 || offset !== 8)) return false;
    if (type === 'IHDR') {
      const width = image.readUInt32BE(dataStart), height = image.readUInt32BE(dataStart + 4);
      if (sawHeader || width === 0 || height === 0 || width > 0x7fffffff || height > 0x7fffffff)
        return false;
      bitDepth = image[dataStart + 8];
      colorType = image[dataStart + 9];
      if (image[dataStart + 10] !== 0 || image[dataStart + 11] !== 0) return false;
      interlace = image[dataStart + 12];
      if (interlace !== 0 && interlace !== 1) return false;
      const validDepths = {
        0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16],
      };
      if (!validDepths[colorType] || !validDepths[colorType].includes(bitDepth)) return false;
      sawHeader = true;
    } else if (type === 'PLTE') {
      if (sawData || length === 0 || length > 768 || length % 3 !== 0) return false;
      palette = true;
    } else if (type === 'IDAT') {
      if (endedData || (colorType === 3 && !palette)) return false;
      sawData = true;
      if (length) hasImageData = true;
    } else if (type === 'IEND') {
      if (length !== 0 || !sawData || chunkEnd !== image.length) return false;
      sawEnd = true;
      offset = chunkEnd;
      break;
    } else if (sawData) {
      endedData = true;
    }
    offset = chunkEnd;
  }
  return sawHeader && sawData && hasImageData && sawEnd;
};
const isBadgePng = filePath => {
  try {
    const stored = sandboxUpload('/uploads/' + path.basename(filePath));
    const image = stored || fs.readFileSync(filePath);
    return hasValidBadgePng(image);
  } catch {
    return false;
  }
};

// password
const safeEq = (a, b) => {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
};
const scrypt = (pw, salt) => new Promise((resolve, reject) =>
  crypto.scrypt(String(pw), salt, 64, { N: 16384, r: 8, p: 1 }, (e, k) => e ? reject(e) : resolve(k)));

const HASH = (process.env.ADMIN_PASSWORD_HASH || '').trim();
let PASSWORD = process.env.ADMIN_PASSWORD;
if (HASH && !/^scrypt\$[0-9a-f]{32}\$[0-9a-f]{128}$/.test(HASH)) {
  console.error('ADMIN_PASSWORD_HASH is not valid. Create one with: node hash-password.js');
  process.exit(1);
}
if (!HASH && !PASSWORD) {
  if (PROD) {
    console.error('No admin password set. Set ADMIN_PASSWORD_HASH (recommended) or ADMIN_PASSWORD, then start again.');
    process.exit(1);
  }
  if (!fs.existsSync(PW_FILE)) {
    fs.writeFileSync(PW_FILE, crypto.randomBytes(9).toString('base64url'));
    console.log('Generated a new admin password, see the file .admin-password');
  }
  PASSWORD = fs.readFileSync(PW_FILE, 'utf8').trim();
}
async function checkPassword(pw) {
  if (HASH) {
    const [, salt, hash] = HASH.split('$');
    const got = await scrypt(pw, Buffer.from(salt, 'hex'));
    return crypto.timingSafeEqual(got, Buffer.from(hash, 'hex'));
  }
  return safeEq(pw, PASSWORD);
}

const HTML = 'text/html; charset=utf-8', JS = 'application/javascript; charset=utf-8';
// url -> file
const STATIC = {
  '/': ['index.html', HTML],
  '/league': ['league.html', HTML],
  '/matches': ['matches.html', HTML],
  '/replays': ['replays.html', HTML],
  '/replay-format.js': ['replay-format.js', JS],
  '/replay-viewer.js': ['replay-viewer.js', JS],
  '/replay-viewer.css': ['replay-viewer.css', 'text/css; charset=utf-8'],
  '/replay-analysis.js': ['replay-analysis.js', JS],
  '/admin-replays.js': ['admin-replays.js', JS],
  '/viewer-open.js': ['viewer-open.js', JS],
  '/live-section.js': ['live-section.js', JS],
  '/three.module.min.js': ['three.module.min.js', JS],
  '/live.css': ['live.css', 'text/css; charset=utf-8'],
  '/replays.css': ['replays.css', 'text/css; charset=utf-8'],
  '/replays-page.js': ['replays-page.js', JS],
  '/match': ['match.html', HTML],
  '/match-page.js': ['match-page.js', JS],
  '/match-maps.js': ['match-maps.js', JS],
  '/match-maps.css': ['match-maps.css', 'text/css; charset=utf-8'],
  '/match-list.js': ['match-list.js', JS],
  '/match.css': ['match.css', 'text/css; charset=utf-8'],
  '/clips.css': ['clips.css', 'text/css; charset=utf-8'],
  '/clips-page.js': ['clips-page.js', JS],
  '/discord-link.js': ['discord-link.js', JS],
  '/schedule': ['schedule.html', HTML],
  '/transfers': ['transfers.html', HTML],
  '/standings': ['standings.html', HTML],
  '/teams': ['teams.html', HTML],
  '/players': ['players.html', HTML],
  '/season-2': ['season-2.html', HTML],
  '/sign-up': ['sign-up.html', HTML],
  '/player-login': ['player-login.html', HTML],
  '/player-banner': ['player-banner.html', HTML],
  '/player-achievements': ['player-achievements.html', HTML],
  '/game-login': ['game-login.html', HTML],
  '/player-card-preview': ['player-card-preview.html', HTML],
  '/season-2-players': ['season-2-players.html', HTML],
  '/mhl-pro': ['mhl-pro.html', HTML],
  '/mhl-pro-panel': ['mhl-pro-panel.html', HTML],
  '/news': ['news.html', HTML],
  '/rules': ['rules.html', HTML],
  '/pug': ['pug.html', HTML], // every /pug/<number>
  '/pug-page.js': ['pug-page.js', JS],
  '/admin': ['admin.html', HTML],
  '/site.css': ['site.css', 'text/css; charset=utf-8'],
  '/site.js': ['site.js', JS],
  '/standings.js': ['standings.js', JS],
  '/player-banner.js': ['player-banner.js', JS],
  '/christmas-present.js': ['christmas-present.js', JS],
  '/player-achievements.js': ['player-achievements.js', JS],
  '/robots.txt': ['robots.txt', 'text/plain; charset=utf-8'],
  '/bg.webp': ['bg.webp', 'image/webp'],
  '/mhl-league.png': ['MHL League.png', 'image/png'],
  '/mhl-pugs.png': ['MHL Pugs.png', 'image/png'],
  '/mtaches-logo.png': ['Mtaches logo.png', 'image/png'],
  '/teams-logo.png': ['Teams Logo.png', 'image/png'],
  '/standings-logo.png': ['Standings Logo.png', 'image/png'],
  '/sign-up-logo.png': ['Sign up Logo.png', 'image/png'],
  '/players-logo.png': ['Players Logo.png', 'image/png'],
  '/discord-logo.png': ['discord-logo.png', 'image/png'],
  '/steam-logo.png': ['Steam-logo.png', 'image/png'],
};

// Static files are kept in memory and re-read only when they change on disk.
// Each gets an ETag so a returning browser gets a tiny 304 instead of the whole file.
const staticFiles = new Map(); // file path -> { mtimeMs, size, body, etag }
const readStatic = file => {
  const stat = fs.statSync(file);
  const cached = staticFiles.get(file);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) return cached;
  const body = fs.readFileSync(file);
  const etag = '"' + crypto.createHash('sha1').update(body).digest('base64url') + '"';
  const entry = { mtimeMs: stat.mtimeMs, size: stat.size, body, etag };
  staticFiles.set(file, entry);
  return entry;
};
const notModified = (req, res, entry, headers) => {
  const tags = String(req.headers['if-none-match'] || '').split(',').map(tag => tag.trim().replace(/^W\//, ''));
  if (!tags.includes(entry.etag)) return false;
  res.writeHead(304, { ETag: entry.etag, ...headers });
  res.end();
  return true;
};
// Images change rarely: let browsers reuse them for a day without asking.
// HTML, CSS and JS revalidate on every load (cheap 304s) so deploys show up at once.
const staticCacheControl = (urlPath, type) =>
  urlPath === '/admin' ? 'no-store' : type.startsWith('image/') ? 'public, max-age=86400' : 'no-cache';

const sessions = new Map(); // token -> expiry
const SESSION_MS = 12 * 3600 * 1000;
const sandboxContext = new AsyncLocalStorage();
const sandboxSessions = new Map();
const SANDBOX_SESSION_MS = 4 * 60 * 60 * 1000;
const mhlProAdminSessions = new Map(); // token -> { adminToken, expires }
const mhlProAdminPasswordProofs = new Map(); // adminToken -> expiry
const steamStates = new Map(); // state -> { returnTo, realm, expires }
const steamNonces = new Map(); // nonce -> expiry
const steamGameLoginCodes = new Map(); // code -> { steamId, returnPath, expires }
const PLAYER_SESSION_COOKIE_SECONDS = 400 * 24 * 60 * 60;
const playerSessionCookie = (token, secure) =>
  `mhl_player=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${PLAYER_SESSION_COOKIE_SECONDS}${secure}`;
const STEAM_STATE_MS = 5 * 60 * 1000;
const STEAM_GAME_LOGIN_CODE_MS = 60 * 1000;
const fails = new Map(); // ip -> {n, until}
const publicLimits = new Map(); // key -> {n, until}
setInterval(() => {
  const now = Date.now();
  for (const [t, exp] of sessions) if (exp < now) sessions.delete(t);
  for (const [token, sandbox] of sandboxSessions)
    if (sandbox.expiresAt < now) sandboxSessions.delete(token);
  for (const [t, entry] of mhlProAdminSessions) if (entry.expires < now) mhlProAdminSessions.delete(t);
  for (const [t, proof] of mhlProAdminPasswordProofs)
    if (proof.expires < now) mhlProAdminPasswordProofs.delete(t);
  prunePlayerSessions();
  for (const [state, entry] of steamStates) if (entry.expires < now) steamStates.delete(state);
  for (const [nonce, exp] of steamNonces) if (exp < now) steamNonces.delete(nonce);
  for (const [code, entry] of steamGameLoginCodes) if (entry.expires < now) steamGameLoginCodes.delete(code);
  for (const [ip, f] of fails) if (f.until < now && f.n === 0) fails.delete(ip);
  for (const [key, limit] of publicLimits) if (limit.until < now) publicLimits.delete(key);
}, 10 * 60 * 1000).unref();

const clientIp = req => {
  if (TRUST_PROXY) {
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
    if (xff.length) return xff[xff.length - 1]; // last hop = what the proxy saw
  }
  return req.socket.remoteAddress;
};
const publicLimitKey = (name, req) => {
  const sandbox = currentSandbox();
  return `${sandbox ? `sandbox:${sandbox.token}:` : ''}${name}:${clientIp(req)}`;
};
const allowPublic = (key, max, windowMs) => {
  const now = Date.now();
  let limit = publicLimits.get(key);
  if (!limit || limit.until <= now) {
    if (publicLimits.size >= 10000) publicLimits.delete(publicLimits.keys().next().value);
    limit = { n: 0, until: now + windowMs };
    publicLimits.set(key, limit);
  }
  if (limit.n >= max) return false;
  limit.n++;
  return true;
};
const getCookie = (req, name) => {
  const m = (req.headers.cookie || '').split(/;\s*/).find(c => c.startsWith(name + '='));
  return m ? m.slice(name.length + 1) : null;
};
const currentSandbox = () => sandboxContext.getStore() || null;
const isSandboxFeaturePreview = req => {
  const sandbox = currentSandbox();
  const actorId = String(req.headers['x-mhl-sandbox-actor'] || '');
  return !!sandbox && sandbox.featurePreview === true && sandbox.accountsById.has(actorId);
};
const isSandboxPreviewPlayer = (req, signup) =>
  isSandboxFeaturePreview(req) &&
  String(req.headers['x-mhl-sandbox-actor'] || '') === signup.id;
const playerSessionFile = token => path.join(
  PLAYER_SESSION_DIR,
  crypto.createHash('sha256').update(token).digest('hex') + '.json',
);
const removePlayerSession = token => {
  try {
    fs.unlinkSync(playerSessionFile(token));
  } catch (error) {
    if (error.code !== 'ENOENT') {
      error.statusCode = 500;
      throw error;
    }
  }
};
const prunePlayerSessions = () => {
  let names;
  try {
    names = fs.readdirSync(PLAYER_SESSION_DIR);
  } catch (error) {
    console.error('[player-session] Could not list session storage:', error.message);
    return;
  }
  for (const name of names) {
    if (!/^[a-f0-9]{64}\.json$/.test(name)) continue;
    const file = path.join(PLAYER_SESSION_DIR, name);
    let session;
    try {
      session = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      if (!(error instanceof SyntaxError)) {
        console.error('[player-session] Could not read session file:', name, error.message);
        continue;
      }
      console.error('[player-session] Removing invalid session file:', name, error.message);
    }
    if (!validPlayerSession(session)) {
      try {
        fs.unlinkSync(file);
      } catch (error) {
        if (error.code !== 'ENOENT')
          console.error('[player-session] Could not remove invalid session file:', name, error.message);
      }
    }
  }
};
const savePlayerSession = (token, session) => {
  fs.writeFileSync(playerSessionFile(token), JSON.stringify(session), { flag: 'wx', mode: 0o600 });
};
const validPlayerSession = session =>
  !!session &&
  /^\d{17}$/.test(session.steamId) &&
  typeof session.profileUrl === 'string' &&
  typeof session.lookupFailed === 'boolean' &&
  (session.expires === undefined || session.expires === null || Number.isFinite(session.expires));
const isAdmin = req => {
  if (currentSandbox() && req.headers['x-mhl-sandbox-actor']) return false;
  const t = getCookie(req, 'mhl_session');
  const exp = t && sessions.get(t);
  if (!exp) return false;
  if (exp < Date.now()) { sessions.delete(t); return false; }
  return true;
};
const mhlProAdminSession = req => {
  const token = getCookie(req, 'mhl_pro_admin');
  const session = token && mhlProAdminSessions.get(token);
  const adminToken = getCookie(req, 'mhl_session');
  const adminExpires = adminToken && sessions.get(adminToken);
  if (!session || session.expires <= Date.now() ||
      session.adminToken !== adminToken || !adminExpires || adminExpires <= Date.now()) {
    if (token) mhlProAdminSessions.delete(token);
    return null;
  }
  return session;
};
const playerSession = req => {
  const sandbox = currentSandbox();
  if (sandbox) {
    const actorId = String(req.headers['x-mhl-sandbox-actor'] || '');
    const account = sandbox.accountsById.get(actorId);
    if (!account) return null;
    const signup = sandbox.data.signups.find(item => item.id === actorId);
    if (!signup) return null;
    return {
      steamId: signup.steamId,
      profileUrl: signup.steam,
      lookupFailed: false,
      expires: sandbox.expiresAt,
    };
  }
  const token = getCookie(req, 'mhl_player');
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const file = playerSessionFile(token);
  let contents;
  try {
    contents = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    error.statusCode = 500;
    throw error;
  }
  let session;
  try {
    session = JSON.parse(contents);
  } catch (error) {
    console.error('[player-session] Removing invalid session file:', path.basename(file), error.message);
    removePlayerSession(token);
    return null;
  }
  if (!validPlayerSession(session)) {
    removePlayerSession(token);
    return null;
  }
  return session;
};
const requestOrigin = req => {
  const host = String(req.headers.host || '');
  if (!/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(host)) return '';
  const forwarded = TRUST_PROXY ? String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() : '';
  const secure = forwarded ? forwarded === 'https' : !!req.socket.encrypted;
  if (forwarded && forwarded !== 'http' && forwarded !== 'https') return '';
  if (PROD && !secure) return '';
  return `${secure ? 'https' : 'http'}://${host.toLowerCase()}`;
};
const steamFailure = (res, mhlProAdmin = false) => send(res, 303, 'Returning to sign-in', 'text/plain; charset=utf-8', {
  Location: mhlProAdmin ? '/admin?mhlpro=failed' : '/player-login?steam=failed',
  'Set-Cookie': 'mhl_steam_state=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0',
});

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');
const SANDBOX_RUNTIME = String.raw`(() => {
  const query = new URLSearchParams(location.search);
  const token = query.get('sandbox') || '';
  window.MHLSandboxFeaturePreview = __FEATURE_PREVIEW__;
  let actor = query.get('actor') || '';
  if (!token) return;
  const addContext = value => {
    const url = new URL(value, location.href);
    if (url.protocol === 'blob:' || url.protocol === 'data:') return value;
    if (url.origin !== location.origin) return value;
    url.searchParams.set('sandbox', token);
    if (actor) url.searchParams.set('actor', actor);
    return url.href;
  };
  const imageSource = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    configurable: imageSource.configurable,
    enumerable: imageSource.enumerable,
    get: imageSource.get,
    set(value) { imageSource.set.call(this, addContext(value)); },
  });
  const patchLinks = root => {
    const selector = 'a[href],form[action],img[src]';
    if (root.matches && root.matches(selector)) {
      const attr = root.matches('form[action]') ? 'action' : root.matches('img[src]') ? 'src' : 'href';
      root.setAttribute(attr, addContext(root.getAttribute(attr)));
    }
    if (root.querySelectorAll) root.querySelectorAll(selector).forEach(node => {
      const attr = node.matches('form[action]') ? 'action' : node.matches('img[src]') ? 'src' : 'href';
      node.setAttribute(attr, addContext(node.getAttribute(attr)));
    });
  };
  patchLinks(document);
  new MutationObserver(records => records.forEach(record =>
    record.addedNodes.forEach(node => { if (node.nodeType === 1) patchLinks(node); })))
    .observe(document.documentElement, { childList: true, subtree: true });
  const originalFetch = window.fetch.bind(window);
  window.fetch = (input, init = {}) => {
    const requestUrl = input instanceof Request ? input.url : input;
    const url = new URL(requestUrl, location.href);
    if (url.origin !== location.origin) return originalFetch(input, init);
    const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
    headers.set('X-MHL-Sandbox-Token', token);
    if (actor) headers.set('X-MHL-Sandbox-Actor', actor);
    return originalFetch(input, { ...init, headers });
  };
  const originalOpen = window.open.bind(window);
  window.open = (url, ...args) => originalOpen(
    url && new URL(url, location.href).origin === location.origin ? addContext(url) : url, ...args);
  const originalPushState = history.pushState.bind(history);
  const originalReplaceState = history.replaceState.bind(history);
  history.pushState = (state, unused, url) =>
    originalPushState(state, unused, url == null ? url : addContext(url));
  history.replaceState = (state, unused, url) =>
    originalReplaceState(state, unused, url == null ? url : addContext(url));
  window.MHLSandboxUrl = addContext;
  window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== parent ||
        !event.data || event.data.type !== 'sandbox-actor') return;
    actor = String(event.data.actor || '');
    const next = new URL(location.href);
    if (actor) next.searchParams.set('actor', actor);
    else next.searchParams.delete('actor');
    location.assign(next.href);
  });
  if (window.self === window.top) {
    const installSandboxControls = () => {
      const style = document.createElement('style');
      style.textContent = [
        "#mhlSandboxCaptainSwitcher{position:fixed;top:16px;right:16px;z-index:2147483647;width:min(430px,calc(100vw - 32px));max-height:calc(100vh - 32px);overflow:auto;padding:16px;border:1px solid var(--gold,#c9a35c);background:var(--paper,#151418);color:var(--ink,#ece6da);box-shadow:0 12px 32px #000b;font:14px/1.5 var(--body,system-ui,sans-serif)}",
        "#mhlSandboxCaptainSwitcher[hidden]{display:none!important}",
        "#mhlSandboxCaptainSwitcher h2{margin:0;font:600 18px/1.25 var(--disp,system-ui,sans-serif)}",
        "#mhlSandboxCaptainSwitcher p{margin:0 0 12px;color:var(--muted,#8f887d);font-size:12px}",
        "#mhlSandboxCaptainSwitcher label{display:grid;min-width:0;gap:5px;margin:0;font-weight:600}",
        "#mhlSandboxCaptainSwitcher select,#mhlSandboxCaptainSwitcher input[type=number]{width:100%;min-height:42px;padding:8px;background:var(--ice,#111013);border:1px solid var(--line,#26242b);color:inherit;font:inherit}",
        "#mhlSandboxCaptainSwitcher .sandbox-settings-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-bottom:12px}",
        "#mhlSandboxCaptainSwitcher .sandbox-switches,#mhlSandboxCaptainSwitcher .sandbox-actions{display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;margin-bottom:12px}",
        "#mhlSandboxCaptainSwitcher .sandbox-switches label{display:flex;align-items:center;gap:7px}",
        "#mhlSandboxCaptainSwitcher input[type=checkbox]{width:18px;height:18px;min-height:0;accent-color:var(--gold,#c9a35c)}",
        "#mhlSandboxCaptainSwitcher button{min-height:36px;padding:5px 12px;border:1px solid var(--line,#26242b);background:transparent;color:inherit;font:inherit;cursor:pointer}",
        "#mhlSandboxCaptainSwitcher button:disabled{opacity:.5;cursor:default}",
        "#mhlSandboxCaptainSwitcher button:focus-visible,#mhlSandboxCaptainSwitcher select:focus-visible,#mhlSandboxCaptainSwitcher input:focus-visible{outline:2px solid var(--gold,#c9a35c);outline-offset:2px}",
        "#mhlSandboxCaptainSwitcher .sandbox-control-heading{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:8px}",
        "#mhlSandboxCaptainSwitcher .sandbox-control-heading button{min-height:30px;padding:2px 8px}",
        "#mhlSandboxCaptainSwitcher .sandbox-requests{display:grid;gap:8px}",
        "#mhlSandboxCaptainSwitcher .sandbox-request{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px;border:1px solid var(--line,#26242b)}",
        "#mhlSandboxCaptainSwitcher .sandbox-request-actions{display:flex;gap:6px;flex-shrink:0}",
        "#mhlSandboxCaptainSwitcher .sandbox-group-section{margin-top:16px;padding-top:12px;border-top:1px solid var(--line,#26242b)}",
        "#mhlSandboxCaptainSwitcher .sandbox-group-section h3{margin:0 0 6px;font:600 15px/1.3 var(--disp,system-ui,sans-serif)}",
        "#mhlSandboxCaptainSwitcher .sandbox-group-form{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px;align-items:end;margin-bottom:10px}",
        "#mhlSandboxCaptainSwitcher .sandbox-group-form button{grid-column:1/-1}",
        "#mhlSandboxCaptainSwitcher .sandbox-group-status{min-height:1.5em;margin:0 0 8px}",
        "#mhlSandboxCaptainSwitcher .sandbox-group-list{display:grid;gap:8px}",
        "#mhlSandboxCaptainSwitcher .sandbox-group-card{padding:8px;border:1px solid var(--line,#26242b)}",
        "#mhlSandboxCaptainSwitcher .sandbox-group-card h4{margin:0 0 6px;color:var(--gold,#c9a35c);font-size:12px}",
        "#mhlSandboxCaptainSwitcher .sandbox-group-member{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:5px 0;border-top:1px solid var(--line,#26242b)}",
        "#mhlSandboxCaptainSwitcher .sandbox-group-member span{min-width:0;overflow-wrap:anywhere}",
        "#mhlSandboxCaptainSwitcher .sandbox-control-error{color:#e08474}",
        "#mhlSandboxViewportPreview{position:fixed;inset:0;z-index:2147483645;display:grid;place-items:center;background:#000d}",
        "#mhlSandboxViewportPreview iframe{display:block;border:0;background:#fff;box-shadow:0 12px 32px #000b}",
        "#mhlSandboxViewportPreview button{position:absolute;top:12px;left:12px;min-height:36px;padding:5px 12px;border:1px solid #fff;background:#151418;color:#fff;font:14px/1.5 system-ui,sans-serif;cursor:pointer}",
        "@media(max-width:480px){#mhlSandboxCaptainSwitcher{top:8px;right:8px;width:calc(100vw - 16px);max-height:calc(100vh - 16px)}#mhlSandboxCaptainSwitcher .sandbox-settings-grid,#mhlSandboxCaptainSwitcher .sandbox-group-form{grid-template-columns:1fr}#mhlSandboxCaptainSwitcher .sandbox-request{align-items:flex-start;flex-direction:column}}",
      ].join('');
      document.head.append(style);
      const panel = document.createElement('aside');
      panel.id = 'mhlSandboxCaptainSwitcher';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', 'Sandbox controls');
      panel.hidden = sessionStorage.getItem('mhlSandboxControlsOpen') !== '1';
      const headingBar = document.createElement('div');
      headingBar.className = 'sandbox-control-heading';
      const title = document.createElement('h2');
      title.textContent = 'Sandbox controls';
      const aspect = document.createElement('select');
      aspect.setAttribute('aria-label', 'Preview aspect ratio');
      [
        ['full', 'Full browser'],
        ['16/9', 'Standard PC · 16:9'],
        ['4/3', 'Classic · 4:3'],
        ['1/1', 'Square · 1:1'],
        ['9/16', 'Mobile · 9:16'],
      ].forEach(([value, text]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        aspect.append(option);
      });
      aspect.value = sessionStorage.getItem('mhlSandboxPreviewAspect') || 'full';
      const close = document.createElement('button');
      close.type = 'button';
      close.textContent = 'Close';
      headingBar.append(title, close);
      const hint = document.createElement('p');
      hint.textContent = 'Ctrl+Shift+S toggles this panel. Switching captain reloads the page with that captain’s information.';
      const accountSelect = document.createElement('select');
      accountSelect.setAttribute('aria-label', 'Active sandbox captain');
      const teamCount = document.createElement('select');
      teamCount.setAttribute('aria-label', 'Sandbox team count');
      [['6', '6 teams'], ['12', '12 teams']].forEach(([value, text]) => {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = text;
        teamCount.append(option);
      });
      const budget = document.createElement('input');
      budget.type = 'number';
      budget.min = '1000000';
      budget.max = '200000000';
      budget.step = '1000000';
      budget.setAttribute('aria-label', 'Sandbox starting team budget');
      const firstCaptain = document.createElement('select');
      firstCaptain.setAttribute('aria-label', 'First eligible captain');
      const showTeams = document.createElement('input');
      showTeams.type = 'checkbox';
      const enableBuying = document.createElement('input');
      enableBuying.type = 'checkbox';
      const switches = document.createElement('div');
      switches.className = 'sandbox-switches';
      const makeToggle = (input, text) => {
        const label = document.createElement('label');
        const caption = document.createElement('span');
        caption.textContent = text;
        label.append(input, caption);
        switches.append(label);
      };
      makeToggle(showTeams, 'Show Season 2 Teams');
      makeToggle(enableBuying, 'Enable buying');
      const settingsGrid = document.createElement('div');
      settingsGrid.className = 'sandbox-settings-grid';
      const makeField = (text, control) => {
        const label = document.createElement('label');
        const caption = document.createElement('span');
        caption.textContent = text;
        label.append(caption, control);
        settingsGrid.append(label);
      };
      makeField('Preview size', aspect);
      makeField('Act as captain', accountSelect);
      makeField('Teams in sandbox', teamCount);
      makeField('Starting budget per team', budget);
      makeField('First eligible captain', firstCaptain);
      const actions = document.createElement('div');
      actions.className = 'sandbox-actions';
      const draftButton = document.createElement('button');
      draftButton.type = 'button';
      const resetButton = document.createElement('button');
      resetButton.type = 'button';
      resetButton.textContent = 'Reset sandbox';
      actions.append(draftButton, resetButton);
      const status = document.createElement('p');
      status.setAttribute('role', 'status');
      const requestsHeading = document.createElement('h3');
      requestsHeading.textContent = 'Sandbox League Requests';
      const requests = document.createElement('div');
      requests.className = 'sandbox-requests';
      const groupSection = document.createElement('section');
      groupSection.className = 'sandbox-group-section';
      groupSection.hidden = true;
      const groupHeading = document.createElement('h3');
      groupHeading.textContent = 'Sandbox MHL Pro Groups';
      const groupHint = document.createElement('p');
      groupHint.textContent = 'Add or remove sandbox players from MHL Pro groups. These changes stay in this temporary sandbox.';
      const groupForm = document.createElement('form');
      groupForm.className = 'sandbox-group-form';
      const sandboxGroup = document.createElement('select');
      sandboxGroup.setAttribute('aria-label', 'Sandbox MHL Pro group');
      const sandboxPlayer = document.createElement('select');
      sandboxPlayer.setAttribute('aria-label', 'Sandbox linked player');
      const sandboxGroupAdd = document.createElement('button');
      sandboxGroupAdd.type = 'submit';
      sandboxGroupAdd.textContent = 'Add player to group';
      sandboxGroupAdd.disabled = true;
      const makeGroupField = (text, control) => {
        const label = document.createElement('label');
        const caption = document.createElement('span');
        caption.textContent = text;
        label.append(caption, control);
        groupForm.append(label);
      };
      makeGroupField('Group', sandboxGroup);
      makeGroupField('Player', sandboxPlayer);
      groupForm.append(sandboxGroupAdd);
      const groupStatus = document.createElement('p');
      groupStatus.className = 'sandbox-group-status';
      groupStatus.setAttribute('role', 'status');
      const groupList = document.createElement('div');
      groupList.className = 'sandbox-group-list';
      groupSection.append(groupHeading, groupHint, groupForm, groupStatus, groupList);
      panel.append(headingBar, hint, settingsGrid, switches, actions, status, requestsHeading, requests, groupSection);
      document.body.append(panel);
      let previewLayer = null;
      let resizePreview = null;
      let togglePanelHandler = null;
      const setPreviewAspect = value => {
        sessionStorage.setItem('mhlSandboxPreviewAspect', value);
        if (previewLayer) {
          previewLayer.remove();
          previewLayer = null;
        }
        if (resizePreview) {
          window.removeEventListener('resize', resizePreview);
          resizePreview = null;
        }
        if (value === 'full') return;
        const parts = value.split('/').map(Number);
        if (parts.length !== 2 || !parts.every(part => Number.isFinite(part) && part > 0)) return;
        previewLayer = document.createElement('div');
        previewLayer.id = 'mhlSandboxViewportPreview';
        const frame = document.createElement('iframe');
        frame.title = 'Sandbox viewport preview';
        frame.src = location.href;
        frame.addEventListener('load', () => {
          if (togglePanelHandler && frame.contentDocument)
            frame.contentDocument.addEventListener('keydown', togglePanelHandler);
        });
        const exit = document.createElement('button');
        exit.type = 'button';
        exit.textContent = 'Exit preview';
        exit.addEventListener('click', () => {
          aspect.value = 'full';
          setPreviewAspect('full');
        });
        previewLayer.append(frame, exit);
        document.body.append(previewLayer);
        resizePreview = () => {
          const baseHeight = 780;
          const baseWidth = baseHeight * parts[0] / parts[1];
          const scale = Math.max(0.1, Math.min(
            1,
            (window.innerWidth - 24) / baseWidth,
            (window.innerHeight - 24) / baseHeight,
          ));
          frame.style.width = Math.round(baseWidth * scale) + 'px';
          frame.style.height = Math.round(baseHeight * scale) + 'px';
        };
        resizePreview();
        window.addEventListener('resize', resizePreview);
      };
      aspect.addEventListener('change', () => setPreviewAspect(aspect.value));
      let settings = null;
      let refreshTimer = 0;
      const callJson = async (path, options = {}) => {
        const response = await window.fetch(path, {
          ...options,
          cache: 'no-store',
          headers: options.body
            ? { 'Content-Type': 'application/json', ...(options.headers || {}) }
            : options.headers,
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'The sandbox request could not be completed.');
        return result;
      };
      const showError = error => {
        status.className = 'sandbox-control-error';
        status.textContent = error.message || 'The sandbox request could not be completed.';
        console.error('Could not update sandbox controls:', error);
      };
      const addFieldOptions = (select, captains) => {
        select.replaceChildren(...captains.map(captain => {
          const option = document.createElement('option');
          option.value = captain.key;
          option.textContent = captain.name;
          option.dataset.actorId = captain.id;
          return option;
        }));
      };
      const renderRequests = pendingRequests => {
        requests.replaceChildren();
        if (!pendingRequests.length) {
          const empty = document.createElement('p');
          empty.textContent = 'No pending sandbox requests.';
          requests.append(empty);
          return;
        }
        pendingRequests.forEach(request => {
          const row = document.createElement('div');
          row.className = 'sandbox-request';
          const summary = document.createElement('span');
          summary.textContent = request.type === 'trade'
            ? 'Trade: ' + request.fromTeamName + ' offers ' + request.offeredPlayers.join(', ')
              + ' for ' + request.toTeamName + ': ' + request.targetPlayers.join(', ')
              + (request.status === 'pending_recipient' ? ' · Awaiting recipient captain' : ' · Awaiting league review')
              + (request.message ? ' · ' + request.message : '')
            : (request.type === 'sell' ? 'Sell: ' : 'Buy: ')
              + String(request.playerName || 'Player') + ' · '
              + String(request.teamName || 'Team') + ' · '
              + (Number(request.value) / 1000000).toFixed(1) + 'M';
          const buttons = document.createElement('div');
          buttons.className = 'sandbox-request-actions';
          if (request.status === 'pending_admin') {
            [['accept', 'Approve'], ['reject', 'Deny']].forEach(([action, label]) => {
              const button = document.createElement('button');
              button.type = 'button';
              button.textContent = label;
              button.addEventListener('click', async () => {
                button.disabled = true;
                try {
                  await callJson('/api/admin/league-requests/respond', {
                    method: 'POST',
                    body: JSON.stringify({ requestId: request.id, action }),
                  });
                  await loadState();
                } catch (error) {
                  button.disabled = false;
                  showError(error);
                }
              });
              buttons.append(button);
            });
          } else {
            buttons.textContent = 'Awaiting recipient captain';
          }
          row.append(summary, buttons);
          requests.append(row);
        });
      };
      const renderSandboxGroups = result => {
        const groups = Array.isArray(result.groups) ? result.groups : [];
        const players = Array.isArray(result.players) ? result.players : [];
        sandboxGroup.replaceChildren(...groups.map(group => {
          const option = document.createElement('option');
          option.value = group.id;
          option.textContent = group.name;
          return option;
        }));
        sandboxPlayer.replaceChildren(...players.map(player => {
          const option = document.createElement('option');
          option.value = player.steamId;
          option.textContent = player.displayName + ' · ' + player.steamId;
          return option;
        }));
        sandboxGroupAdd.disabled = !groups.length || !players.length;
        groupList.replaceChildren(...groups.map(group => {
          const members = Array.isArray(result.groupMembers && result.groupMembers[group.id])
            ? result.groupMembers[group.id] : [];
          const card = document.createElement('section');
          card.className = 'sandbox-group-card';
          const heading = document.createElement('h4');
          heading.textContent = group.name + ' · ' + members.length;
          card.append(heading);
          if (!members.length) {
            const empty = document.createElement('p');
            empty.textContent = 'No players in this group.';
            card.append(empty);
          }
          members.forEach(member => {
            const row = document.createElement('div');
            row.className = 'sandbox-group-member';
            const name = document.createElement('span');
            name.textContent = member.displayName + ' · ' + member.steamId;
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.textContent = 'Remove';
            remove.addEventListener('click', () =>
              changeSandboxGroup(group.id, member.steamId, 'remove'));
            row.append(name, remove);
            card.append(row);
          });
          return card;
        }));
      };
      const loadSandboxGroups = async () => {
        groupSection.hidden = !settings || settings.featurePreview !== true;
        if (groupSection.hidden) {
          groupList.replaceChildren();
          return;
        }
        groupStatus.className = 'sandbox-group-status';
        groupStatus.textContent = 'Loading sandbox player groups…';
        try {
          const result = await callJson('/api/mhl-pro/panel');
          if (!result.canManageGroups) throw new Error('Sandbox group preview is unavailable.');
          renderSandboxGroups(result);
          groupStatus.textContent = 'Group changes apply only to sandbox players.';
        } catch (error) {
          groupStatus.className = 'sandbox-control-error sandbox-group-status';
          groupStatus.textContent = error.message || 'Could not load sandbox player groups.';
        }
      };
      const changeSandboxGroup = async (groupId, steamId, action) => {
        if (!settings || settings.featurePreview !== true) return;
        sandboxGroupAdd.disabled = true;
        groupList.querySelectorAll('button').forEach(button => { button.disabled = true; });
        groupStatus.className = 'sandbox-group-status';
        groupStatus.textContent = action === 'add' ? 'Adding sandbox player…' : 'Removing sandbox player…';
        try {
          await callJson('/api/mhl-pro/panel/groups', {
            method: 'POST',
            body: JSON.stringify({ groupId, steamId, action }),
          });
          await loadSandboxGroups();
          groupStatus.textContent = action === 'add'
            ? 'Sandbox player added to the group.' : 'Sandbox player removed from the group.';
        } catch (error) {
          groupStatus.className = 'sandbox-control-error sandbox-group-status';
          groupStatus.textContent = error.message || 'Could not update sandbox player groups.';
        } finally {
          sandboxGroupAdd.disabled = !sandboxGroup.options.length || !sandboxPlayer.options.length;
          groupList.querySelectorAll('button').forEach(button => { button.disabled = false; });
        }
      };
      groupForm.addEventListener('submit', event => {
        event.preventDefault();
        changeSandboxGroup(sandboxGroup.value, sandboxPlayer.value, 'add');
      });
      const loadState = async () => {
        status.className = '';
        status.textContent = 'Loading sandbox settings…';
        try {
          const result = await callJson('/api/admin/website-testing/state');
          const captains = Array.isArray(result.captains) ? result.captains : [];
          settings = result.settings;
          if (!settings || !captains.length) throw new Error('Sandbox settings or captain accounts are unavailable.');
          addFieldOptions(accountSelect, captains);
          accountSelect.value = captains.some(captain => captain.id === actor)
            ? captains.find(captain => captain.id === actor).key : '';
          addFieldOptions(firstCaptain, captains);
          firstCaptain.value = settings.firstCaptain;
          teamCount.value = String(settings.teamCount);
          budget.value = String(settings.teamBudget);
          showTeams.checked = settings.showTeams;
          enableBuying.checked = settings.enableBuying;
          draftButton.textContent = settings.draftActive ? 'Stop draft' : 'Start draft';
          renderRequests(Array.isArray(result.pendingRequests) ? result.pendingRequests : []);
          await loadSandboxGroups();
          status.textContent = accountSelect.value
            ? 'Settings save automatically. Switching captain reloads their account data.'
            : 'Choose a sandbox captain account.';
        } catch (error) {
          showError(error);
        }
      };
      const refreshRequests = async () => {
        try {
          const result = await callJson('/api/admin/website-testing/state');
          renderRequests(Array.isArray(result.pendingRequests) ? result.pendingRequests : []);
        } catch (error) {
          showError(error);
        }
      };
      const saveSettings = async () => {
        try {
          const teamBudget = Number(budget.value);
          if (!Number.isSafeInteger(teamBudget) || teamBudget < 1000000 || teamBudget > 200000000)
            throw new Error('Starting budget must be between 1M and 200M.');
          await callJson('/api/admin/website-testing/settings', {
            method: 'POST',
            body: JSON.stringify({
              featurePreview: settings.featurePreview,
              showTeams: showTeams.checked,
              enableBuying: enableBuying.checked,
              draftActive: settings.draftActive,
              teamCount: Number(teamCount.value),
              teamBudget: Number(budget.value),
              firstCaptain: firstCaptain.value,
            }),
          });
          await loadState();
        } catch (error) {
          showError(error);
        }
      };
      accountSelect.addEventListener('change', () => {
        if (!accountSelect.value) return;
        const selected = accountSelect.selectedOptions[0];
        if (!selected || !selected.dataset.actorId || selected.dataset.actorId === actor) return;
        sessionStorage.setItem('mhlSandboxControlsOpen', '1');
        const next = new URL(location.href);
        next.searchParams.set('actor', selected.dataset.actorId);
        location.assign(next.href);
      });
      teamCount.addEventListener('change', saveSettings);
      budget.addEventListener('change', saveSettings);
      firstCaptain.addEventListener('change', saveSettings);
      showTeams.addEventListener('change', saveSettings);
      enableBuying.addEventListener('change', saveSettings);
      draftButton.addEventListener('click', async () => {
        if (!settings) return;
        settings.draftActive = !settings.draftActive;
        await saveSettings();
      });
      resetButton.addEventListener('click', async () => {
        if (!window.confirm('Reset the isolated sandbox accounts, picks, teams, and requests?')) return;
        resetButton.disabled = true;
        try {
          const result = await callJson('/api/sandbox/reset', { method: 'POST', body: '{}' });
          const next = new URL(location.href);
          next.searchParams.set('sandbox', result.token);
          next.searchParams.set('actor', result.accounts.captains[0].id);
          sessionStorage.setItem('mhlSandboxControlsOpen', '1');
          location.assign(next.href);
        } catch (error) {
          resetButton.disabled = false;
          showError(error);
        }
      });
      const setPanelOpen = open => {
        panel.hidden = !open;
        sessionStorage.setItem('mhlSandboxControlsOpen', open ? '1' : '0');
        if (open) {
          loadState();
          if (!refreshTimer) refreshTimer = window.setInterval(refreshRequests, 5000);
          accountSelect.focus();
        } else if (refreshTimer) {
          window.clearInterval(refreshTimer);
          refreshTimer = 0;
        }
      };
      togglePanelHandler = event => {
        if (!event.ctrlKey || !event.shiftKey || event.code !== 'KeyS') return;
        event.preventDefault();
        setPanelOpen(panel.hidden);
      };
      document.addEventListener('keydown', togglePanelHandler);
      close.addEventListener('click', () => setPanelOpen(false));
      setPreviewAspect(aspect.value);
      if (!panel.hidden) setPanelOpen(true);
    };
    if (document.readyState === 'loading')
      document.addEventListener('DOMContentLoaded', installSandboxControls, { once: true });
    else installSandboxControls();
  }
  parent.postMessage({ type: 'sandbox-ready' }, location.origin);
})();`;
const sendSandboxHtml = (res, code, body, extra = {}) => {
  const sandbox = currentSandbox();
  const runtimeUrl = `/sandbox-runtime.js?sandbox=${encodeURIComponent(sandbox.token)}`;
  const runtimeTag = `<script src="${runtimeUrl}"></script>`;
  const html = String(body).includes('sandbox-runtime.js')
    ? String(body)
    : String(body).replace(/<head([^>]*)>/i, match => match + runtimeTag);
  return send(res, code, html, HTML, {
    'X-Frame-Options': 'SAMEORIGIN',
    'Content-Security-Policy': CSP.replace("frame-ancestors 'none'", "frame-ancestors 'self'"),
    ...extra,
  });
};
// Text responses (HTML, CSS, JS, JSON) are gzipped when the browser accepts it.
const COMPRESSIBLE_TYPE = /^(text\/|application\/(json|javascript))/;
const gzipCache = new WeakMap(); // Buffer body -> gzipped copy, so cached static files compress once
const gzipBody = payload => {
  if (!Buffer.isBuffer(payload)) return zlib.gzipSync(payload);
  let gz = gzipCache.get(payload);
  if (!gz) gzipCache.set(payload, gz = zlib.gzipSync(payload));
  return gz;
};
const send = (res, code, body, type = 'application/json', extra = {}) => {
  let payload = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  const headers = {
    'Content-Type': type, 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy': CSP,
    ...extra,
  };
  if (COMPRESSIBLE_TYPE.test(type) && !headers['Content-Length'] && !headers['Content-Encoding']) {
    headers.Vary = 'Accept-Encoding';
    const acceptsGzip = /\bgzip\b/.test(String(res.req && res.req.headers['accept-encoding'] || ''));
    if (acceptsGzip && Buffer.byteLength(payload) > 1024) {
      payload = gzipBody(payload);
      headers['Content-Encoding'] = 'gzip';
    }
  }
  res.writeHead(code, headers);
  res.end(payload);
};
const sendMp4Buffer = (req, res, buffer) => {
  const baseHeaders = {
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
  };
  const range = String(req.headers.range || '').match(/^bytes=(\d*)-(\d*)$/);
  if (req.headers.range && !range)
    return send(res, 416, { error: 'Invalid video byte range.' }, 'application/json', {
      ...baseHeaders,
      'Content-Range': `bytes */${buffer.length}`,
    });
  if (!range)
    return send(res, 200, buffer, 'video/mp4', {
      ...baseHeaders,
      'Content-Length': buffer.length,
    });
  let start = range[1] ? Number(range[1]) : 0;
  let end = range[2] ? Number(range[2]) : buffer.length - 1;
  if (!range[1] && range[2]) {
    const suffixLength = Number(range[2]);
    start = Math.max(0, buffer.length - suffixLength);
    end = buffer.length - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
      start < 0 || end < start || start >= buffer.length)
    return send(res, 416, { error: 'Invalid video byte range.' }, 'application/json', {
      ...baseHeaders,
      'Content-Range': `bytes */${buffer.length}`,
    });
  end = Math.min(end, buffer.length - 1);
  const partial = buffer.subarray(start, end + 1);
  return send(res, 206, partial, 'video/mp4', {
    ...baseHeaders,
    'Content-Length': partial.length,
    'Content-Range': `bytes ${start}-${end}/${buffer.length}`,
  });
};
const readRaw = (req, max = 300_000) => new Promise((resolve, reject) => {
  let size = 0; const chunks = [];
  req.on('data', c => { size += c.length; if (size > max) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
  req.on('end', () => resolve(Buffer.concat(chunks)));
  req.on('error', reject);
});
const readRawLimited = (req, max) => new Promise((resolve, reject) => {
  let size = 0;
  let tooLarge = false;
  const chunks = [];
  req.on('data', chunk => {
    if (tooLarge) return;
    size += chunk.length;
    if (size > max) {
      tooLarge = true;
      chunks.length = 0;
      const error = new Error('Request body too large.');
      error.statusCode = 413;
      reject(error);
    } else {
      chunks.push(chunk);
    }
  });
  req.on('end', () => {
    if (!tooLarge) resolve(Buffer.concat(chunks));
  });
  req.on('error', error => {
    if (!tooLarge) reject(error);
  });
});
const parseMultipart = (buffer, contentType) => {
  const boundaryMatch = String(contentType || '').match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  const boundary = boundaryMatch && (boundaryMatch[1] || boundaryMatch[2]).trim();
  if (!boundary || boundary.length > 70 || !/^[A-Za-z0-9'()+_,./:=?-]+$/.test(boundary))
    throw new Error('The upload form is missing a valid multipart boundary.');
  const marker = Buffer.from('--' + boundary);
  const nextMarker = Buffer.from('\r\n--' + boundary);
  const parts = new Map();
  let offset = 0;
  if (!buffer.subarray(0, marker.length).equals(marker))
    throw new Error('The upload form is malformed.');
  while (offset < buffer.length) {
    if (!buffer.subarray(offset, offset + marker.length).equals(marker))
      throw new Error('The upload form is malformed.');
    offset += marker.length;
    if (buffer.subarray(offset, offset + 2).toString() === '--') break;
    if (buffer.subarray(offset, offset + 2).toString() !== '\r\n')
      throw new Error('The upload form is malformed.');
    offset += 2;
    const headersEnd = buffer.indexOf(Buffer.from('\r\n\r\n'), offset);
    if (headersEnd < 0) throw new Error('The upload form is malformed.');
    const headers = buffer.toString('latin1', offset, headersEnd);
    const disposition = headers.match(/content-disposition:\s*form-data;[^\r\n]*\bname="([^"]+)"/i);
    if (!disposition) throw new Error('The upload form contains an unnamed field.');
    const name = disposition[1];
    if (parts.has(name)) throw new Error('The upload form contains duplicate fields.');
    const dataStart = headersEnd + 4;
    const boundaryStart = buffer.indexOf(nextMarker, dataStart);
    if (boundaryStart < 0) throw new Error('The upload form is malformed.');
    const typeMatch = headers.match(/content-type:\s*([^\r\n]+)/i);
    parts.set(name, {
      buffer: buffer.subarray(dataStart, boundaryStart),
      contentType: typeMatch ? typeMatch[1].trim().toLowerCase() : '',
    });
    offset = boundaryStart + 2;
  }
  return parts;
};

// clean up whatever the admin page sends
const readBody = async (req, max = 1_000_000) => (await readRaw(req, max)).toString();
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const num = (v, max = 9999) => { const x = Math.floor(Number(v)); return Number.isFinite(x) && x >= 0 ? Math.min(x, max) : 0; };
const MHL_PRO_TIERS = Object.freeze({
  pro: { name: 'MHL Pro', amount: 250 },
  deluxe: { name: 'MHL Pro Deluxe', amount: 500 },
  elite: { name: 'MHL Pro Elite', amount: 1000 },
});
const MHL_PRO_PLAYER_GROUPS = Object.freeze([
  { id: 'mhl-pro', tierKey: 'pro' },
  { id: 'mhl-pro-deluxe', tierKey: 'deluxe' },
  { id: 'mhl-pro-elite', tierKey: 'elite' },
  { id: 'mhl-pro-donators', tierKey: '' },
]);
const MHL_PRO_PLAYER_GROUP_IDS = new Set(MHL_PRO_PLAYER_GROUPS.map(group => group.id));
const MHL_PRO_AUTO_GRANT_STATUSES = new Set(['active', 'trialing']);
const MHL_PRO_ANTHEM_DONATION_MINIMUM = 1500;
const MHL_PRO_DONATION_AMOUNTS = [100, 500, 1000, 2000];
const MHL_PRO_CUSTOM_DONATION_MIN_AMOUNT = 100;
const MHL_PRO_CUSTOM_DONATION_MAX_AMOUNT = 99_999_999;
const isMhlProDonationAmount = amount =>
  Number.isSafeInteger(amount) &&
  (MHL_PRO_DONATION_AMOUNTS.includes(amount) ||
    (amount >= MHL_PRO_CUSTOM_DONATION_MIN_AMOUNT &&
     amount <= MHL_PRO_CUSTOM_DONATION_MAX_AMOUNT));
const MHL_PRO_STATUSES = new Set([
  'active', 'trialing', 'past_due', 'incomplete', 'incomplete_expired',
  'unpaid', 'paused', 'canceled',
]);
const cleanMhlProDisplayName = value =>
  String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40);
const cleanMhlProAnthemName = value =>
  String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80);
const mhlProPublicOrigin = () => {
  try {
    const origin = new URL(MHL_PRO_PUBLIC_ORIGIN);
    if ((PROD && origin.protocol !== 'https:') ||
        (origin.protocol !== 'https:' && !(origin.protocol === 'http:' &&
          ['localhost', '127.0.0.1'].includes(origin.hostname))) ||
        origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password)
      return '';
    return origin.origin;
  } catch {
    return '';
  }
};
const mhlProPaymentsReady = () =>
  !!stripeClient && !!STRIPE_WEBHOOK_SECRET && !!mhlProPublicOrigin();
const normalizeMhlPro = raw => {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const normalizePerks = perks => (Array.isArray(perks) ? perks : [])
    .slice(0, 40)
    .map(perk => String(perk ?? '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 240))
    .filter(Boolean);
  const rawTiers = source.tiers && typeof source.tiers === 'object' && !Array.isArray(source.tiers)
    ? source.tiers : {};
  const tiers = Object.fromEntries(Object.entries(MHL_PRO_TIERS).map(([key, defaults]) => {
    const tier = rawTiers[key] && typeof rawTiers[key] === 'object' && !Array.isArray(rawTiers[key])
      ? rawTiers[key] : {};
    return [key, {
      name: str(tier.name, 60) || defaults.name,
      perks: normalizePerks(tier.perks),
    }];
  }));
  const members = (Array.isArray(source.members) ? source.members : []).slice(-5000)
    .map(member => {
      const item = member && typeof member === 'object' ? member : {};
      const tierKey = Object.prototype.hasOwnProperty.call(MHL_PRO_TIERS, item.tierKey)
        ? item.tierKey : '';
      const status = MHL_PRO_STATUSES.has(item.status) ? item.status : 'incomplete';
      return {
        subscriptionId: str(item.subscriptionId, 255),
        customerId: str(item.customerId, 255),
        steamId: /^\d{17}$/.test(String(item.steamId || '')) ? String(item.steamId) : '',
        signupId: str(item.signupId, 40),
        tierKey,
        displayName: cleanMhlProDisplayName(item.displayName),
        status,
        currentPeriodEnd: str(item.currentPeriodEnd, 40),
        cancelAtPeriodEnd: item.cancelAtPeriodEnd === true,
        startedAt: str(item.startedAt, 40),
        updatedAt: str(item.updatedAt, 40),
      };
    })
    .filter(member => member.subscriptionId && member.tierKey && member.steamId && member.displayName);
  const donations = (Array.isArray(source.donations) ? source.donations : []).slice(-5000)
    .map(donation => {
      const item = donation && typeof donation === 'object' ? donation : {};
      const amount = Number(item.amount);
      return {
        paymentIntentId: str(item.paymentIntentId, 255),
        checkoutSessionId: str(item.checkoutSessionId, 255),
        customerId: str(item.customerId, 255),
        steamId: /^\d{17}$/.test(String(item.steamId || '')) ? String(item.steamId) : '',
        signupId: str(item.signupId, 40),
        displayName: cleanMhlProDisplayName(item.displayName),
        amount: isMhlProDonationAmount(amount) ? amount : 0,
        currency: ['eur', 'gbp'].includes(item.currency) ? item.currency : '',
        paidAt: str(item.paidAt, 40),
      };
    })
    .filter(donation => (donation.paymentIntentId || donation.checkoutSessionId) &&
      donation.displayName && donation.amount && donation.currency);
  const subscriptionPayments = (Array.isArray(source.subscriptionPayments)
    ? source.subscriptionPayments : []).slice(-5000)
    .map(payment => {
      const item = payment && typeof payment === 'object' ? payment : {};
      const amount = Number(item.amount);
      return {
        invoiceId: str(item.invoiceId, 255),
        subscriptionId: str(item.subscriptionId, 255),
        steamId: /^\d{17}$/.test(String(item.steamId || '')) ? String(item.steamId) : '',
        signupId: str(item.signupId, 40),
        displayName: cleanMhlProDisplayName(item.displayName),
        amount: Number.isSafeInteger(amount) && amount > 0 &&
          amount <= MHL_PRO_CUSTOM_DONATION_MAX_AMOUNT ? amount : 0,
        currency: item.currency === 'eur' ? 'eur' : '',
        paidAt: str(item.paidAt, 40),
      };
    })
    .filter(payment => payment.invoiceId && payment.subscriptionId &&
      (payment.steamId || payment.signupId) && payment.displayName &&
      payment.amount && payment.currency);
  const rawDonationTotals = source.donationTotals &&
    typeof source.donationTotals === 'object' && !Array.isArray(source.donationTotals)
    ? source.donationTotals : null;
  const donationTotals = {};
  if (rawDonationTotals) {
    for (const [signupId, value] of Object.entries(rawDonationTotals).slice(-5000)) {
      const amount = Number(value);
      const id = str(signupId, 40);
      if (id && Number.isSafeInteger(amount) && amount >= 0)
        donationTotals[id] = amount;
    }
  } else {
    for (const payment of donations) {
      if (payment.currency !== 'eur' || !payment.signupId) continue;
      donationTotals[payment.signupId] = Math.min(
        Number.MAX_SAFE_INTEGER,
        (donationTotals[payment.signupId] || 0) + payment.amount,
      );
    }
  }
  const processedEventIds = [...new Set((Array.isArray(source.processedEventIds)
    ? source.processedEventIds : []).map(id => str(id, 255)).filter(Boolean))].slice(-5000);
  const rawGroupOverrides = source.groupOverrides &&
    typeof source.groupOverrides === 'object' && !Array.isArray(source.groupOverrides)
    ? source.groupOverrides : {};
  const groupOverrides = Object.fromEntries(MHL_PRO_PLAYER_GROUPS.map(group => {
    const raw = rawGroupOverrides[group.id] &&
      typeof rawGroupOverrides[group.id] === 'object' &&
      !Array.isArray(rawGroupOverrides[group.id]) ? rawGroupOverrides[group.id] : {};
    const steamIds = value => [...new Set((Array.isArray(value) ? value : [])
      .filter(id => /^\d{17}$/.test(String(id || '')))
      .map(String))].slice(0, 5000);
    return [group.id, {
      includedSteamIds: steamIds(raw.includedSteamIds),
      excludedSteamIds: steamIds(raw.excludedSteamIds),
    }];
  }));
  const playerAnthems = (Array.isArray(source.playerAnthems) ? source.playerAnthems : [])
    .map(anthem => {
      const item = anthem && typeof anthem === 'object' ? anthem : {};
      const file = PLAYER_ANTHEM_FILE_RE.test(String(item.file || '')) ? String(item.file) : '';
      const start = Number(item.trimStart);
      const end = Number(item.trimEnd);
      const trimStart = Number.isFinite(start) ? Math.max(0, Math.min(start, 86_400)) : 0;
      const trimEnd = Number.isFinite(end) && end > trimStart
        ? Math.min(end, trimStart + 15, 86_400) : Math.min(trimStart + 15, 86_400);
      return {
        id: PLAYER_ANTHEM_ID_RE.test(String(item.id || ''))
          ? String(item.id) : file.slice(0, 16),
        steamId: /^\d{17}$/.test(String(item.steamId || '')) ? String(item.steamId) : '',
        signupId: str(item.signupId, 40),
        file,
        previewFile: PLAYER_ANTHEM_PREVIEW_FILE_RE.test(String(item.previewFile || ''))
          ? String(item.previewFile) : '',
        displayName: cleanMhlProAnthemName(item.displayName) || 'Player Anthem',
        visibility: item.visibility === 'private' ? 'private' : 'public',
        trimStart,
        trimEnd,
        active: item.active === true,
        createdAt: str(item.createdAt, 40) || str(item.updatedAt, 40),
        updatedAt: str(item.updatedAt, 40),
      };
    })
    .filter(anthem => anthem.steamId && anthem.file)
    .slice(-5000);
  const rawPlayerAnthemSelections = Array.isArray(source.playerAnthemSelections)
    ? source.playerAnthemSelections.slice(-5000) : [];
  const activeBySteamId = new Map();
  for (const anthem of playerAnthems) {
    if (anthem.active) activeBySteamId.set(anthem.steamId, anthem);
  }
  const anthemsBySteamId = new Map();
  for (const anthem of playerAnthems) {
    const items = anthemsBySteamId.get(anthem.steamId) || [];
    items.push(anthem);
    anthemsBySteamId.set(anthem.steamId, items);
  }
  const anthemsById = new Map(playerAnthems.map(anthem => [anthem.id, anthem]));
  const selectedBySteamId = new Map();
  for (const selection of rawPlayerAnthemSelections) {
    const item = selection && typeof selection === 'object' ? selection : {};
    const steamId = /^\d{17}$/.test(String(item.steamId || '')) ? String(item.steamId) : '';
    const anthemId = PLAYER_ANTHEM_ID_RE.test(String(item.anthemId || ''))
      ? String(item.anthemId) : '';
    const anthem = anthemsById.get(anthemId);
    if (steamId && anthem && (anthem.steamId === steamId || anthem.visibility === 'public'))
      selectedBySteamId.set(steamId, anthemId);
  }
  for (const [steamId, anthems] of anthemsBySteamId) {
    if (!selectedBySteamId.has(steamId)) {
      const active = activeBySteamId.get(steamId) || anthems[anthems.length - 1];
      selectedBySteamId.set(steamId, active.id);
    }
    for (const anthem of anthems)
      anthem.active = selectedBySteamId.get(steamId) === anthem.id;
  }
  const playerAnthemSelections = [...selectedBySteamId].map(([steamId, anthemId]) => ({
    steamId,
    anthemId,
  }));
  return {
    donationPerks: normalizePerks(source.donationPerks),
    tiers,
    members,
    donations,
    subscriptionPayments,
    donationTotals,
    processedEventIds,
    groupOverrides,
    playerAnthems,
    playerAnthemSelections,
  };
};
const DONATIONS_STAT_ENABLED = false;
// MMR on banners. Off until every player has a mod that knows it (xmas10): the older one would write "MMR 0" there.
const MMR_BANNER_ENABLED = process.env.MHL_MMR_BANNER === 'on';
const bannerStatAllowed = stat => (DONATIONS_STAT_ENABLED || stat !== 'Donations') && (MMR_BANNER_ENABLED || stat !== 'MMR');
const publicTrackedStats = stats => {
  const visibleStats = { ...stats };
  if (!DONATIONS_STAT_ENABLED) delete visibleStats.donations;
  return visibleStats;
};
const BADGE_REQUIREMENT_KEYS = [
  'goals', 'volleyGoals', 'assists', 'saves', 'wins', 'losses',
  'stickSaves', 'bodySaves', 'passes', 'gamesPlayed', 'shots',
  'goalPercentage', 'savePercentage', 'goalieGames', 'skaterGames', 'points', 'level', 'donations', 'gamesScoredIn',
  'gamesWith3Goals', 'gamesWith5Goals', 'gamesWith10Goals',
  'gamesWith100PercentGoalPercentage', 'gamesWith100PercentSavePercentage',
  'gamesWith10Saves', 'gamesWith20Saves', 'gamesWith30Saves',
  'gameWinningGoals', 'goalsAgainst', 'blockedShots', 'hits', 'takeaways', 'giveaways',
  'faceoffs', 'timeOnIce', 'distanceSkated', 'pugMmr',
];
const statRequirementValue = (key, value) => {
  if (key === 'timeOnIce' || key === 'distanceSkated') {
    const measurement = Number(value);
    return Number.isFinite(measurement) && measurement >= 0
      ? Math.min(Math.round(measurement * 100) / 100, Number.MAX_SAFE_INTEGER)
      : 0;
  }
  if (key !== 'donations') return num(value, Number.MAX_SAFE_INTEGER);
  const amount = Number(value);
  return Number.isFinite(amount) && amount >= 0
    ? Math.min(Math.round(amount * 100) / 100, MHL_PRO_CUSTOM_DONATION_MAX_AMOUNT / 100)
    : 0;
};
const badgeRequirementsFor = requirements => Object.fromEntries(
  BADGE_REQUIREMENT_KEYS.map(key => [key, statRequirementValue(key, requirements && requirements[key])]));
const ACHIEVEMENT_STAT_KEYS = [...new Set([
  ...BADGE_REQUIREMENT_KEYS,
  'gameWinningGoals', 'goalsAgainst', 'blockedShots', 'hits', 'takeaways', 'giveaways',
  'faceoffs', 'timeOnIce', 'distanceSkated',
])].filter(key => key !== 'donations' && key !== 'level' && key !== 'pugMmr'); // the MMR is a current value and never gives XP
const ACHIEVEMENT_COMPONENT_COLLECTIONS = new Set([
  'badges', 'bannerPoses', 'bannerSprites', 'backgroundSprites',
  'helmetSprites', 'torsoSprites', 'stickSprites', 'puckSprites', 'borderSprites',
]);
const LEVEL_BADGE_STAGE_TIERS = [
  { tier: 'blue-gold', numberColor: '#ffffff' },
  { tier: 'gold', numberColor: '#ffffff' },
  { tier: 'red', numberColor: '#ffffff' },
  { tier: 'white', numberColor: '#27272b' },
  { tier: 'purple', numberColor: '#ffffff' },
];
const normalizeAchievementConfig = (source, validComponents = null) => {
  const config = source && typeof source === 'object' && !Array.isArray(source) ? source : {};
  const componentIsValid = (type, id) => ACHIEVEMENT_COMPONENT_COLLECTIONS.has(type)
    && (!validComponents || validComponents[type] && validComponents[type].has(id));
  const normalizeCollection = category => (Array.isArray(config[category])
    ? config[category] : []).slice(0, 500).map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const type = str(item.rewardComponent && item.rewardComponent.type, 40);
    const id = str(item.rewardComponent && item.rewardComponent.id, 40);
    const rewardComponent = componentIsValid(type, id) ? { type, id } : null;
    return {
      id: str(item.id, 40) || crypto.randomUUID(),
      name: str(item.name, 80) || 'Achievement',
      description: str(item.description, 240),
      xp: num(item.xp, 1_000_000),
      requirements: badgeRequirementsFor(item.requirements),
      requireAllStats: item.requireAllStats !== false,
      rewardComponent: category === 'base' ? rewardComponent : null,
    };
  }).filter(Boolean);
  const statXpSource = config.statXp && typeof config.statXp === 'object'
    && !Array.isArray(config.statXp) ? config.statXp : {};
  const statXp = Object.fromEntries(ACHIEVEMENT_STAT_KEYS.map(key => {
    const value = Number(statXpSource[key]);
    return [key, Number.isSafeInteger(value) && value >= 0
      ? Math.min(value, 10000) : 0];
  }));
  const imagePath = str(config.levelBadgeImage, 100);
  const legacyImage = BADGE_UPLOAD_RE.test(imagePath)
    && uploadExists(imagePath)
    && isBadgePng(uploadFile(imagePath)) ? imagePath : '';
  const stageSources = Array.isArray(config.levelBadgeStages) ? config.levelBadgeStages : [];
  const levelBadgeStages = LEVEL_BADGE_STAGE_TIERS.map(definition => {
    const sourceStage = stageSources.find(stage =>
      stage && stage.tier === definition.tier) || {};
    const stageImagePath = str(sourceStage.image, 100);
    const uploadedStageImage = BADGE_UPLOAD_RE.test(stageImagePath)
      && uploadExists(stageImagePath)
      && isBadgePng(uploadFile(stageImagePath)) ? stageImagePath : '';
    const number = sourceStage.number && typeof sourceStage.number === 'object'
      && !Array.isArray(sourceStage.number) ? sourceStage.number : {};
    const percentage = value => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? Math.max(0, Math.min(100, parsed)) : 50;
    };
    const scalePercentage = value => {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : 100;
    };
    const numberColor = str(number.color, 7);
    return {
      tier: definition.tier,
      image: uploadedStageImage,
      imageScale: scalePercentage(sourceStage.imageScale),
      number: {
        x: percentage(number.x),
        y: percentage(number.y),
        color: /^#[0-9a-f]{6}$/i.test(numberColor)
          ? numberColor.toLowerCase() : definition.numberColor,
        scale: scalePercentage(number.scale),
      },
    };
  });
  return {
    daily: normalizeCollection('daily'),
    weekly: normalizeCollection('weekly'),
    base: normalizeCollection('base'),
    statXp,
    levelBadgeImage: legacyImage,
    levelBadgeStages,
  };
};
const signupValues = signup => ({
  skaterValue: num(signup.skaterValue ?? signup.value, Number.MAX_SAFE_INTEGER),
  goalieValue: num(signup.goalieValue ?? signup.value, Number.MAX_SAFE_INTEGER),
});
const playerAchievementProgressFor = (data, signup) => {
  if (!data.playerAchievementProgress || typeof data.playerAchievementProgress !== 'object'
      || Array.isArray(data.playerAchievementProgress))
    data.playerAchievementProgress = {};
  const progress = ensureProgress(data.playerAchievementProgress[signup.id]);
  data.playerAchievementProgress[signup.id] = progress;
  return progress;
};
const playerLevelFor = (data, signup) => {
  const progress = playerAchievementProgressFor(data, signup);
  syncProgressXp(progress, trackedStatsFor(data, signup.id), data.achievementConfig);
  return levelForXp(progress.xp);
};
const levelBadgeDisplayFor = (data, tier) => {
  const stages = LEVEL_BADGE_STAGE_TIERS.map(definition => {
    const stage = (data.achievementConfig.levelBadgeStages || [])
      .find(item => item.tier === definition.tier);
    const hasStageImage = Boolean(stage && stage.image);
    return {
      tier: definition.tier,
      image: hasStageImage
        ? stage.image : data.achievementConfig.levelBadgeImage || '',
      imageIsStage: hasStageImage,
      imageScale: stage && stage.imageScale || 100,
      number: stage && stage.number ? { ...stage.number } : {
        x: 50,
        y: 50,
        color: definition.numberColor,
        scale: 100,
      },
    };
  });
  const currentStage = stages.find(stage => stage.tier === tier) || stages[0];
  return {
    levelBadgeImage: currentStage.image,
    levelBadgeImageIsStage: currentStage.imageIsStage,
    levelBadgeImageScale: currentStage.imageScale,
    levelBadgeNumber: { ...currentStage.number },
    levelBadgeStages: stages,
  };
};
const levelBadgeFor = (data, signup) => {
  const progress = playerAchievementProgressFor(data, signup);
  syncProgressXp(progress, trackedStatsFor(data, signup.id), data.achievementConfig);
  const xp = progress.xp;
  const level = levelForXp(xp);
  const tier = levelTier(level);
  return {
    xp,
    level,
    levelTier: tier,
    ...levelBadgeDisplayFor(data, tier),
  };
};
const achievementComponentIdsFor = data => Object.fromEntries([
  ['badges', data.badges],
  ['bannerPoses', data.bannerPoses],
  ['bannerSprites', data.bannerSprites],
  ['backgroundSprites', data.backgroundSprites],
  ['helmetSprites', data.helmetSprites],
  ['torsoSprites', data.torsoSprites],
  ['stickSprites', data.stickSprites],
  ['puckSprites', data.puckSprites],
  ['borderSprites', data.borderSprites],
].map(([key, items]) => [
  key,
  new Set((Array.isArray(items) ? items : []).map(item => item && item.id).filter(Boolean)),
]));
const achievementComponentUnlocked = (data, signup, componentType, componentId) => {
  const progress = playerAchievementProgressFor(data, signup);
  const completed = new Set(progress.baseCompletedIds);
  return (data.achievementConfig.base || []).some(achievement =>
    achievement.rewardComponent
      && achievement.rewardComponent.type === componentType
      && achievement.rewardComponent.id === componentId
      && completed.has(achievement.id));
};
const achievementRewardFor = (data, achievement) => {
  const reward = achievement && achievement.rewardComponent;
  if (!reward) return { rewardImage: '', rewardComponentName: '' };
  const collections = {
    badges: data.badges,
    bannerPoses: data.bannerPoses,
    bannerSprites: data.bannerSprites,
    backgroundSprites: data.backgroundSprites,
    helmetSprites: data.helmetSprites,
    torsoSprites: data.torsoSprites,
    stickSprites: data.stickSprites,
    puckSprites: data.puckSprites,
    borderSprites: data.borderSprites,
  };
  const component = (collections[reward.type] || [])
    .find(item => item && item.id === reward.id);
  return {
    rewardImage: component && (component.image || component.previewImage) || '',
    rewardComponentName: component && component.name || '',
  };
};
const playerAchievementsPayloadFor = (data, signup, { persist = true } = {}) => {
  const progress = playerAchievementProgressFor(data, signup);
  const reset = resetAchievementPeriods(progress);
  const xpSync = syncProgressXp(
    reset.progress,
    trackedStatsFor(data, signup.id),
    data.achievementConfig,
  );
  data.playerAchievementProgress[signup.id] = reset.progress;
  if (persist && (reset.changed || xpSync.changed)) writeData(data);
  const level = levelForXp(reset.progress.xp);
  const tier = levelTier(level);
  return {
    xp: reset.progress.xp,
    level,
    xpIntoLevel: reset.progress.xp % 10000,
    xpToNextLevel: 10000 - (reset.progress.xp % 10000),
    levelTier: tier,
    ...levelBadgeDisplayFor(data, tier),
    achievements: playerAchievementList(
      data.achievementConfig,
      reset.progress,
      trackedStatsFor(data, signup.id),
      mmrOf(signup),
    ).map(achievement => ({
      ...achievement,
      ...achievementRewardFor(data, achievement),
    })),
    notifications: reset.progress.notifications.filter(item => !item.read),
  };
};
// What the game mod shows without signing the player in. Works on a copy of the progress,
// so a public request can never write anything, and leaves the notifications out.
const publicAchievementsPayloadFor = (data, signup) => {
  const view = {
    ...data,
    playerAchievementProgress: {
      ...data.playerAchievementProgress,
      [signup.id]: structuredClone((data.playerAchievementProgress || {})[signup.id] || null),
    },
  };
  const { notifications, ...payload } =
    playerAchievementsPayloadFor(view, signup, { persist: false });
  return payload;
};
const scorerCards = require('./scorer-card');
const modRosterSnapshot = data => {
  const seenSteamIds = new Set();
  const players = [];
  const spriteCollections = {
    banner: data.bannerSprites || [],
    background: data.backgroundSprites || [],
    helmet: data.helmetSprites || [],
    torso: data.torsoSprites || [],
    stick: data.stickSprites || [],
    puck: data.puckSprites || [],
    border: data.borderSprites || [],
  };
  const spriteByTypeAndId = {};
  for (const [type, items] of Object.entries(spriteCollections))
    spriteByTypeAndId[type] = new Map(items.map(item => [item.id, item]));
  const defaults = data.bannerDefaults || {};
  const resolvedDefaultSprite = (type, id, poseId) => {
    const items = spriteCollections[type] || [];
    const item = (id ? spriteByTypeAndId[type].get(id) : null);
    const matchesPose = sprite => type === 'border' ? !sprite.poseId : sprite.poseId === poseId;
    const matchingDefault = item && matchesPose(item)
      ? item
      : items.find(sprite => matchesPose(sprite) && sprite.image);
    return matchingDefault && matchingDefault.image ? matchingDefault.image : '';
  };
  const statRanksForAll = bannerStatRankingsForAll(data);
  for (const signup of data.signups) {
    const badgesById = new Map(badgeCollectionFor(data, signup).map(badge => [badge.id, badge]));
    const steamId = signupSteamId(signup);
    if (!/^\d{17}$/.test(steamId)) continue;
    if (seenSteamIds.has(steamId))
      return { error: 'Duplicate Steam accounts are linked to MHL signups.' };
    seenSteamIds.add(steamId);
    const team = data.season2Teams.find(item => item.id === signup.team);
    const config = playerBannerConfigFor(data, signup);
    const poseId = config.poseId || defaults.poseId;
    const resolvedSprite = (type, id, defaultId) => {
      const selected = id ? spriteByTypeAndId[type].get(id) : null;
      if (selected && (type === 'border' ? !selected.poseId : selected.poseId === poseId) && selected.image) return selected.image;
      return resolvedDefaultSprite(type, defaultId, poseId);
    };
    const selectedBadges = equippedBadgeSlotsFor(data, signup).map(id => {
      const badge = badgesById.get(id);
      return badge ? badge.image : '';
    });
    const notifications = signup.bannerNotificationState
      && Array.isArray(signup.bannerNotificationState.notifications)
      ? signup.bannerNotificationState.notifications
      : [];
    const unreadBannerNotificationCounts = {};
    for (const notification of notifications) {
      if (!notification || notification.read === true
          || !BANNER_NOTIFICATION_CATEGORIES.has(notification.category))
        continue;
      unreadBannerNotificationCounts[notification.category] =
        (unreadBannerNotificationCounts[notification.category] || 0) + 1;
    }
    const defaultBadge = badgesById.get(defaults.badge);
    if (!selectedBadges[0] && defaultBadge && defaultBadge.image)
      selectedBadges[0] = defaultBadge.image;
    const torsoImage = resolvedSprite('torso', config.torsoSpriteId, defaults.torso);
    const poseBackground = scorerCards.backgroundFor(data.backgroundSprites, poseId,
      (data.torsoSprites || []).find(sprite => sprite.poseId === poseId && (config.torsoSpriteId ? sprite.id === config.torsoSpriteId : sprite.image === torsoImage)));
    const transformOrDefault = value => ({
      x: Number.isFinite(Number(value && value.x)) ? Number(value.x) : 0,
      y: Number.isFinite(Number(value && value.y)) ? Number(value.y) : 0,
      scale: Number.isFinite(Number(value && value.scale)) ? Number(value.scale) : 1,
      rotation: Number.isFinite(Number(value && value.rotation)) ? Number(value.rotation) : 0,
      equipped: !(value && value.equipped === false),
    });
    players.push({
      steamId,
      name: signup.name,
      unreadNotificationCount: notifications.filter(
        notification => notification && notification.read !== true).length,
      unreadBannerNotificationCounts,
      position: signup.position,
      teamName: team ? team.name : '',
      pugMmr: mmrOf(signup),
      photo: okImage(signup.photo) ? signup.photo : '',
      cardArtwork: okImage(signup.cardArtwork) ? signup.cardArtwork : '',
      bannerConfig: {
        ...config,
        equippedStats: (config.equippedStats || [])
          .filter(bannerStatAllowed),
      },
      bannerDefaults: data.bannerDefaults || {},
      bannerLayers: data.bannerLayers || [],
      bannerPoses: playerBannerPosesFor(data, signup),
      badgeSlots: equippedBadgeSlotsFor(data, signup),
      badges: badgeCollectionFor(data, signup),
      bannerSprites: playerBannerSpritesFor(data, signup, 'bannerSprites'),
      backgroundSprites: playerBannerSpritesFor(data, signup, 'backgroundSprites'),
      helmetSprites: playerBannerSpritesFor(data, signup, 'helmetSprites'),
      torsoSprites: playerBannerSpritesFor(data, signup, 'torsoSprites'),
      stickSprites: playerBannerSpritesFor(data, signup, 'stickSprites'),
      puckSprites: playerBannerSpritesFor(data, signup, 'puckSprites'),
      borderSprites: playerBannerSpritesFor(data, signup, 'borderSprites'),
      statRanks: statRanksForAll.get(signup.id) || {},
      badgeImages: selectedBadges,
      bannerImage: resolvedSprite('banner', config.bannerSpriteId, defaults.banner),
      backgroundImage: poseBackground ? poseBackground.image : '',
      helmetImage: resolvedSprite('helmet', config.helmetSpriteId, defaults.helmet),
      torsoImage,
      stickImage: resolvedSprite('stick', config.stickSpriteId, defaults.stick),
      puckImage: resolvedSprite('puck', config.puckSpriteId, defaults.puck),
      borderImage: resolvedSprite('border', config.borderSpriteId, defaults.border),
      defaultBadgeImages: [
        defaultBadge && defaultBadge.image ? defaultBadge.image : '',
        '',
        '',
      ],
      defaultBannerImage: resolvedDefaultSprite('banner', defaults.banner, poseId),
      defaultHelmetImage: resolvedDefaultSprite('helmet', defaults.helmet, poseId),
      defaultTorsoImage: resolvedDefaultSprite('torso', defaults.torso, poseId),
      defaultStickImage: resolvedDefaultSprite('stick', defaults.stick, poseId),
      defaultBorderImage: resolvedDefaultSprite('border', defaults.border, poseId),
      defaultPuckImage: resolvedDefaultSprite('puck', defaults.puck, poseId),
      badgeTransforms: (Array.isArray(config.badgeTransforms) ? config.badgeTransforms : [])
        .slice(0, 3)
        .map(transformOrDefault),
      helmetTransform: transformOrDefault(config.helmetTransform),
      torsoTransform: transformOrDefault(config.torsoTransform),
      stickTransform: transformOrDefault(config.stickTransform),
      puckTransform: transformOrDefault(config.puckTransform),
      bannerTransform: transformOrDefault(config.bannerTransform),
      equippedStats: Array.isArray(config.equippedStats)
        ? config.equippedStats.slice(0, 20).map(value => str(value, 40)).filter(stat => stat && bannerStatAllowed(stat))
        : [],
      ...signupValues(signup),
      ...trackedStatsFor(data, signup.id),
      ...levelBadgeFor(data, signup),
      statsAvailable: true,
    });
  }
  return {
    iceCap: num(data.site && data.site.iceCap, Number.MAX_SAFE_INTEGER),
    statXp: data.achievementConfig.statXp,
    players,
  };
};
function syncSignupPlayers(data) {
  const playersBySignupId = new Map(data.players.filter(player => player.signupId).map(player => [player.signupId, player]));
  let changed = false;
  for (const signup of data.signups) {
    let player = playersBySignupId.get(signup.id);
    if (!player) {
      player = { id: crypto.randomUUID(), signupId: signup.id, number: '' };
      data.players.push(player);
      playersBySignupId.set(signup.id, player);
      changed = true;
    }
    const values = {
      signupId: signup.id,
      name: signup.name,
      role: signup.position === 'Goalie' ? 'goalie' : 'skater',
      discord: signup.discord,
      steam: signup.steam,
      hours: signup.hours,
      signupPosition: signup.position,
      captain: signup.captain,
      photo: signup.photo,
      ...signupValues(signup),
    };
    if (Object.entries(values).some(([key, value]) => player[key] !== value)) changed = true;
    Object.assign(player, values);
  }
  return changed;
}
const assignCaptainTeamMemberships = data => {
  if (!data || !Array.isArray(data.season2Teams) || !Array.isArray(data.signups))
    return false;

  const signupsById = new Map(data.signups
    .filter(signup => signup && signup.id)
    .map(signup => [signup.id, signup]));
  const assignedCaptainIds = new Set();
  let changed = false;
  for (const team of data.season2Teams) {
    if (!team || !team.id || !team.captainSignupId || assignedCaptainIds.has(team.captainSignupId))
      continue;

    const captain = signupsById.get(team.captainSignupId);
    if (!captain || captain.pugOnly)
      continue;

    assignedCaptainIds.add(captain.id);
    if (captain.team !== team.id) {
      captain.team = team.id;
      changed = true;
    }
  }
  return changed;
};
const draftPrice = signup => {
  const { skaterValue, goalieValue } = signupValues(signup);
  return Math.max(skaterValue, goalieValue);
};
const normalizeDraft = (raw, teams, signups) => {
  const teamIds = new Set(teams.map(team => team.id));
  const signupIds = new Set(signups.filter(signup => !signup.pugOnly).map(signup => signup.id));
  const picked = new Set(), picks = [];
  for (const pick of Array.isArray(raw && raw.picks) ? raw.picks : []) {
    const teamId = str(pick && pick.teamId, 40), signupId = str(pick && pick.signupId, 40);
    if (!teamIds.has(teamId) || !signupIds.has(signupId) || picked.has(signupId)) continue;
    picked.add(signupId);
    picks.push({ teamId, signupId, price: num(pick.price, Number.MAX_SAFE_INTEGER) });
  }
  const manualOrder = !!(raw && raw.manualOrder) || !!(raw && raw.active) || picks.length > 0;
  const order = [], ordered = new Set();
  const rawOrder = Array.isArray(raw && raw.order) ? raw.order : [];
  for (let index = 0; index < teams.length; index++) {
    const id = rawOrder[index];
    if (manualOrder && teamIds.has(id) && !ordered.has(id)) {
      ordered.add(id);
      order.push(id);
    } else order.push('');
  }
  return {
    active: !!(raw && raw.active),
    showTeams: !!(raw && raw.showTeams),
    enableBuying: !!(raw && raw.enableBuying),
    manualOrder,
    order,
    nextIndex: order.length ? num(raw && raw.nextIndex, Number.MAX_SAFE_INTEGER) % order.length : 0,
    turnStartedAt: raw && raw.active && Number.isSafeInteger(Number(raw.turnStartedAt))
      && Number(raw.turnStartedAt) > 0 ? Number(raw.turnStartedAt) : 0,
    picks,
  };
};
const draftBudget = (data, draft, teamId) => Math.max(0,
  num(data.site && data.site.teamCap, Number.MAX_SAFE_INTEGER) -
  draftTeamSpend(data, draft, teamId));
const pendingBuySpend = (data, teamId) => (data.leagueTransferRequests || [])
  .filter(request => request.type === 'buy' && request.fromTeamId === teamId && request.status === 'pending_admin')
  .reduce((sum, request) => sum + (Number(request.price) || 0), 0);
const captainSignupIdForTeam = (data, teamId) =>
  data.season2Teams.find(team => team.id === teamId)?.captainSignupId || '';
const teamRosterValue = (data, teamId, signupIds) => {
  const teamSignups = data.signups
    .filter(signup => signupIds ? signupIds.has(signup.id) : signup.team === teamId);
  const captainSignupId = captainSignupIdForTeam(data, teamId);
  const captain = data.signups.find(signup => signup.id === captainSignupId);
  if (captain && !captain.team && !teamSignups.some(signup => signup.id === captain.id))
    teamSignups.push(captain);

  return teamSignups.reduce((sum, signup) => sum + draftPrice(signup), 0);
};
const draftTeamSpend = (data, draft, teamId) => {
  const pickedIds = new Set();
  const pickedSpend = draft.picks.filter(pick => pick.teamId === teamId).reduce((sum, pick) => {
    pickedIds.add(pick.signupId);
    return sum + pick.price;
  }, 0);
  const assignedIds = new Set(data.signups
    .filter(signup => signup.team === teamId && !pickedIds.has(signup.id))
    .map(signup => signup.id));
  const captainSignupId = captainSignupIdForTeam(data, teamId);
  const captain = data.signups.find(signup => signup.id === captainSignupId);
  if (captain && !captain.team && !pickedIds.has(captain.id))
    assignedIds.add(captain.id);
  const assignedSpend = data.signups
    .filter(signup => assignedIds.has(signup.id))
    .reduce((sum, signup) => sum + draftPrice(signup), 0);
  return pickedSpend + assignedSpend + pendingBuySpend(data, teamId);
};
const transferRosterValue = (data, teamId) => teamRosterValue(data, teamId);
const transferRemainingBudget = (data, teamId) =>
  Math.max(0, num(data.site && data.site.teamCap, Number.MAX_SAFE_INTEGER)
    - transferRosterValue(data, teamId) - pendingBuySpend(data, teamId));
const normalizeTransferRequests = data => {
  const teamIds = new Set((data.season2Teams || []).map(team => team.id));
  const signupIds = new Set((data.signups || []).map(signup => signup.id));
  const requests = [];
  for (const raw of Array.isArray(data.leagueTransferRequests) ? data.leagueTransferRequests : []) {
    if (!raw || typeof raw !== 'object') continue;
    const type = ['trade', 'buy'].includes(raw.type) ? raw.type : 'sell';
    const id = str(raw.id, 40) || crypto.randomUUID();
    const fromTeamId = str(raw.fromTeamId, 40);
    const toTeamId = str(raw.toTeamId, 40);
    if (!teamIds.has(fromTeamId) || (type === 'trade' && !teamIds.has(toTeamId))
        || (type === 'buy' && !signupIds.has(str(raw.signupId, 40)))) continue;
    const status = ['pending_recipient', 'pending_admin', 'cancelled', 'declined', 'accepted', 'rejected'].includes(raw.status)
      ? raw.status : 'pending_admin';
    requests.push({
      id,
      type,
      fromTeamId,
      toTeamId: type === 'trade' ? toTeamId : '',
      requestedBy: str(raw.requestedBy, 40),
      targetPlayerIds: type === 'trade'
        ? (Array.isArray(raw.targetPlayerIds) ? raw.targetPlayerIds : []).map(id => str(id, 40)).filter(id => signupIds.has(id)).slice(0, 20)
        : [],
      offeredPlayerIds: type === 'trade'
        ? (Array.isArray(raw.offeredPlayerIds) ? raw.offeredPlayerIds : []).map(id => str(id, 40)).filter(id => signupIds.has(id)).slice(0, 20)
        : [],
      playerId: type === 'sell' ? str(raw.playerId, 40) : '',
      signupId: type === 'buy' ? str(raw.signupId, 40) : '',
      price: type === 'buy' ? num(raw.price, Number.MAX_SAFE_INTEGER) : 0,
      message: str(raw.message, 500),
      status,
      createdAt: str(raw.createdAt, 40),
      updatedAt: str(raw.updatedAt, 40),
    });
  }
  data.leagueTransferRequests = requests;
  return requests;
};
const eligibleDraftTurnIndexes = (data, draft) => {
  if (!draft.active || !draft.order.length) return [];
  const pendingBuys = new Set((data.leagueTransferRequests || [])
    .filter(request => request.type === 'buy' && request.status === 'pending_admin')
    .map(request => request.signupId));
  const picked = new Set([...draft.picks.map(pick => pick.signupId), ...pendingBuys]);
  const captains = new Set(data.season2Teams.map(team => team.captainSignupId).filter(Boolean));
  const available = data.signups.filter(signup =>
    !signup.pugOnly && !signup.team && !picked.has(signup.id) &&
    !captains.has(signup.id) && draftPrice(signup) > 0);
  if (!available.length) return [];
  const cheapest = Math.min(...available.map(draftPrice));
  return draft.order.map((teamId, index) => {
    const team = data.season2Teams.find(item => item.id === teamId);
    return team && team.captainSignupId && draftBudget(data, draft, team.id) >= cheapest
      ? index
      : -1;
  }).filter(index => index >= 0);
};
const currentDraftTurn = (data, draft) => {
  const eligibleIndexes = new Set(eligibleDraftTurnIndexes(data, draft) || []);
  for (let offset = 0; offset < draft.order.length; offset++) {
    const index = (draft.nextIndex + offset) % draft.order.length;
    if (!eligibleIndexes.has(index)) continue;
    const team = data.season2Teams.find(item => item.id === draft.order[index]);
    if (team) return { team, index };
  }
  return null;
};
const advanceExpiredDraftTurn = (data, draft, now = Date.now()) => {
  if (!draft.active || !draft.turnStartedAt ||
      now - draft.turnStartedAt < DRAFT_PICK_DURATION_MS) return false;
  const turn = currentDraftTurn(data, draft);
  if (!turn) return false;
  draft.nextIndex = (turn.index + 1) % draft.order.length;
  draft.turnStartedAt = now;
  data.draft = draft;
  writeData(data);
  return true;
};
const signupForPlayer = (data, player) => {
  const profileKey = steamKey(player.profileUrl);
  const matches = data.signups.filter(signup =>
    (player.steamId && signup.steamId === player.steamId) ||
    (profileKey && steamKey(signup.steam) === profileKey));
  return matches.length === 1 ? matches[0] : null;
};
const captainTeamForPlayer = (data, player) => {
  const signup = player && signupForPlayer(data, player);
  return signup && data.season2Teams.find(team => team.captainSignupId === signup.id) || null;
};
const captainPanelTeamForPlayer = (data, player) => {
  const signup = player && signupForPlayer(data, player);
  return signup && data.season2Teams.find(team =>
    team.captainSignupId === signup.id ||
    (team.assistantCaptainSignupId === signup.id && signup.team === team.id)) || null;
};
const matchSeriesComplete = (match, rounds) => {
  const round = rounds.find(item => item.id === match.round);
  const bestOf = round && round.playoffStage === 'finals' ? 7
    : round && round.playoffStage === 'semifinals' ? 5 : 3;
  const winsNeeded = Math.floor(bestOf / 2) + 1;
  let aWins = 0, bWins = 0;
  for (const [index, game] of (Array.isArray(match.games) ? match.games : []).slice(0, bestOf).entries()) {
    if (aWins >= winsNeeded || bWins >= winsNeeded) break;
    if (bestOf === 3 && index === 2 && !(aWins === 1 && bWins === 1)) break;
    if (!game || game.as == null || game.bs == null || game.as === game.bs) continue;
    if (game.as > game.bs) aWins++;
    else bWins++;
  }
  return aWins >= winsNeeded || bWins >= winsNeeded;
};
const validScheduleDate = value => {
  if (!value) return true;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.getUTCFullYear() >= 1900 && date.toISOString() === value;
};
const scheduleWindowForRound = round => {
  const start = round && round.scheduleWindowStart;
  const end = round && round.scheduleWindowEnd;
  if (!start || !end || !validScheduleDate(start) || !validScheduleDate(end)) return null;
  const startTime = Date.parse(start), endTime = Date.parse(end);
  return startTime < endTime ? { start, end, startTime, endTime } : null;
};
const isAllowedCaptainScheduleSlot = (value, window) => {
  if (!window || !validScheduleDate(value)) return false;
  const time = Date.parse(value);
  return time >= window.startTime && time <= window.endTime
    && new Date(time).getUTCSeconds() === 0
    && new Date(time).getUTCMilliseconds() === 0
    && new Date(time).getUTCMinutes() % 15 === 0;
};
// Every pose keeps its own reskins: bannerConfig.poseReskins = { poseId: { helmetSpriteId, … } }. The fields directly in
// bannerConfig are the ones of the pose in use. Only the player's own editors get poseReskins, never a public answer.
const RESKIN_FIELDS = { bannerSpriteId: 'bannerSprites', helmetSpriteId: 'helmetSprites', torsoSpriteId: 'torsoSprites', stickSpriteId: 'stickSprites', puckSpriteId: 'puckSprites' };
const freeReskins = (data, signup, poseId, field) => (data[RESKIN_FIELDS[field]] || []).filter(sprite =>
  sprite.image && sprite.poseId === poseId && badgeIsUnlocked(data, signup, sprite, RESKIN_FIELDS[field]));
// A reskin that was deleted or locked becomes '' (the default), the others stay.
const usableReskins = (data, signup, poseId, chosen) => Object.fromEntries(Object.keys(RESKIN_FIELDS).map(field => {
  const id = chosen && typeof chosen[field] === 'string' ? chosen[field].trim() : '';
  return [field, id && freeReskins(data, signup, poseId, field).some(sprite => sprite.id === id) ? id : ''];
}));
const sameNamedReskins = (data, signup, poseId, worn) => Object.fromEntries(Object.entries(RESKIN_FIELDS).map(([field, key]) => {
  const nameOf = sprite => String(sprite.name || '').trim().toLowerCase();
  const from = worn[field] && (data[key] || []).find(sprite => sprite.id === worn[field]);
  const to = from && freeReskins(data, signup, poseId, field).find(sprite => nameOf(sprite) === nameOf(from));
  return [field, to ? to.id : ''];
}));
const poseReskinsFor = (data, signup) => {
  const config = sanitizeBannerConfig(signup.bannerConfig);
  const saved = { ...config.poseReskins, ...(config.poseId ? { [config.poseId]: config } : {}) };
  return Object.fromEntries((data.bannerPoses || []).filter(pose => Object.hasOwn(saved, pose.id))
    .map(pose => [pose.id, usableReskins(data, signup, pose.id, saved[pose.id])]));
};
const playerBannerConfigFor = (data, signup) => {
  const config = sanitizeBannerConfig(signup.bannerConfig);
  const unlockedPoses = (data.bannerPoses || [])
    .filter(pose => poseIsUnlocked(data, signup, pose));
  const defaultPose = unlockedPoses.find(pose => pose.id === data.bannerDefaults.poseId)
    || unlockedPoses[0];
  if (!unlockedPoses.some(pose => pose.id === config.poseId)) {
    config.poseId = defaultPose ? defaultPose.id : '';
    Object.assign(config, config.poseReskins && config.poseReskins[config.poseId]);
  }
  delete config.poseReskins;
  config.backgroundSpriteId = '';

  const spriteFields = [
    ['bannerSpriteId', 'bannerSprites', true],
    ['helmetSpriteId', 'helmetSprites', true],
    ['torsoSpriteId', 'torsoSprites', true],
    ['stickSpriteId', 'stickSprites', true],
    ['puckSpriteId', 'puckSprites', true],
    ['borderSpriteId', 'borderSprites', false],
  ];
  for (const [field, collection, poseBound] of spriteFields) {
    const id = config[field];
    if (!id) continue;
    const sprite = (data[collection] || []).find(item => item.id === id);
    if (!sprite || !sprite.image || (poseBound && sprite.poseId !== config.poseId)
        || (!poseBound && sprite.poseId) || !badgeIsUnlocked(data, signup, sprite, collection))
      config[field] = '';
  }

  return config;
};
const playerBannerPosesFor = (data, signup) => (data.bannerPoses || []).map(pose => ({
  id: pose.id,
  name: pose.name,
  previewImage: pose.previewImage,
  requirements: pose.requirements,
  requireAllStats: pose.requireAllStats !== false,
  allPlayers: pose.allPlayers,
  season1Players: pose.season1Players,
  season2Players: pose.season2Players,
  unlocked: poseIsUnlocked(data, signup, pose),
}));
const playerBannerSignupPayload = (data, signup, { own = false } = {}) => {
  const stats = trackedStatsFor(data, signup.id);
  const season2Stats = trackedStatsFor(data, signup.id, true);
  const team = data.season2Teams.find(item => item.id === signup.team)
    || data.season2Teams.find(item => item.captainSignupId === signup.id);
  const values = signupValues(signup);
  const bannerConfig = playerBannerConfigFor(data, signup);
  if (own) bannerConfig.poseReskins = poseReskinsFor(data, signup);
  return {
    id: signup.id, discord: signup.discord, name: signup.name, steam: signup.steam,
    pugOnly: signup.pugOnly === true,
    hours: signup.hours, position: signup.position, captain: signup.captain,
    europeanLeagueAcknowledgement: signup.europeanLeagueAcknowledgement === true,
    photo: signup.photo, cardArtwork: signup.cardArtwork || '', team: signup.team,
    teamName: team ? team.name : '', teamLogo: team ? team.logo || '' : '',
    value: signup.position === 'Goalie' ? values.goalieValue : values.skaterValue,
    points: configuredPointsFor(data, signup, stats),
    trackedStats: withPugMmr(publicTrackedStats(stats), signup),
    season2Points: configuredPointsFor(data, signup, season2Stats),
    season2TrackedStats: publicTrackedStats(season2Stats),
    ...levelBadgeFor(data, signup),
    donationsStatEnabled: DONATIONS_STAT_ENABLED,
    mmrBannerEnabled: MMR_BANNER_ENABLED,
    badgeSlots: equippedBadgeSlotsFor(data, signup),
    badges: badgeCollectionFor(data, signup),
    bannerConfig,
    statRanks: bannerStatRankings(data, signup),
    bannerPoses: playerBannerPosesFor(data, signup),
    bannerSprites: playerBannerSpritesFor(data, signup, 'bannerSprites'),
    backgroundSprites: playerBannerSpritesFor(data, signup, 'backgroundSprites'),
    helmetSprites: playerBannerSpritesFor(data, signup, 'helmetSprites'),
    torsoSprites: playerBannerSpritesFor(data, signup, 'torsoSprites'),
    stickSprites: playerBannerSpritesFor(data, signup, 'stickSprites'),
    puckSprites: playerBannerSpritesFor(data, signup, 'puckSprites'),
    borderSprites: playerBannerSpritesFor(data, signup, 'borderSprites'),
    bannerDefaults: data.bannerDefaults || {},
    bannerLayers: data.bannerLayers || [],
    ...values,
  };
};
const savePlayerBannerConfig = (data, signup, changes) => {
  const currentBannerConfig = sanitizeBannerConfig(signup.bannerConfig);
  const requestedPoseId = typeof changes.poseId === 'string'
    ? changes.poseId.trim()
    : currentBannerConfig.poseId || data.bannerDefaults.poseId;
  const pose = (data.bannerPoses || []).find(item => item.id === requestedPoseId);
  if (!pose || !poseIsUnlocked(data, signup, pose))
    return { status: 400, error: 'The selected pose is unavailable.' };
  // What was saved for the other poses stays, also when an editor does not know poseReskins (the game's up to now).
  const poseReskins = poseReskinsFor(data, signup), sent = changes.poseReskins;
  const knowsPoses = !!sent && typeof sent === 'object' && !Array.isArray(sent);
  if (knowsPoses) for (const item of data.bannerPoses || [])
    if (Object.hasOwn(sent, item.id)) poseReskins[item.id] = usableReskins(data, signup, item.id, sent[item.id]);
  const samePose = pose.id === currentBannerConfig.poseId;
  let reskins = usableReskins(data, signup, pose.id, Object.fromEntries(Object.keys(RESKIN_FIELDS).map(field =>
    [field, changes[field] === undefined && samePose ? currentBannerConfig[field] : changes[field]])));
  // Such an editor shows another pose without any reskin. If the player left it so, the pose gets what it had.
  if (!knowsPoses && !samePose && !Object.values(reskins).some(Boolean))
    reskins = poseReskins[pose.id] || sameNamedReskins(data, signup, pose.id, currentBannerConfig);
  poseReskins[pose.id] = reskins;
  const borderId = changes.borderSpriteId === undefined ? currentBannerConfig.borderSpriteId : str(changes.borderSpriteId, 40);
  const border = (data.borderSprites || []).find(sprite => sprite.id === borderId && sprite.image && !sprite.poseId);
  const borderSpriteId = border && badgeIsUnlocked(data, signup, border, 'borderSprites') ? border.id : '';
  if (changes.badgeSlots !== undefined) {
    if (!Array.isArray(changes.badgeSlots) || changes.badgeSlots.length > 3)
      return { status: 400, error: 'Choose up to three badge slots.' };
    const unlockedBadgeIds = new Set(
      badgeCollectionFor(data, signup).filter(badge => badge.unlocked).map(badge => badge.id));
    const badgeSlots = changes.badgeSlots.map(value => str(value, 40));
    if (badgeSlots.some(id => id && !unlockedBadgeIds.has(id)))
      return { status: 400, error: 'One or more selected badges are unavailable.' };
    while (badgeSlots.length < 3) badgeSlots.push('');
    signup.badgeSlots = badgeSlots;
  }
  const equippedStats = Array.isArray(changes.equippedStats)
    ? changes.equippedStats.slice(0, 20).map(value => str(value, 40)).filter(stat => stat && (stat !== 'MMR' || MMR_BANNER_ENABLED))
    : [];
  signup.bannerConfig = sanitizeBannerConfig({
    ...currentBannerConfig,
    ...changes,
    ...reskins,
    borderSpriteId,
    poseReskins,
    poseId: pose.id,
    backgroundSpriteId: '',
    equippedStats,
  });
  signup.bannerConfig.equippedStats = equippedStats;
  writeData(data);
  return {
    bannerConfig: signup.bannerConfig,
    badgeSlots: equippedBadgeSlotsFor(data, signup),
  };
};
const score = v => (v === null || v === '' || v === undefined) ? null : num(v, 99);
const okImage = u => UPLOAD_RE.test(u) && uploadExists(u);
const okBadgeImage = u => BADGE_UPLOAD_RE.test(u) && uploadExists(u) && isBadgePng(uploadFile(u));
const okSpriteImage = u => typeof u === 'string'
  && /^\/uploads\/[a-f0-9]{16}\.png$/i.test(u)
  && uploadExists(u);
const steamProfile = v => {
  const u = str(v, 300);
  return /^https:\/\/(?:www\.)?steamcommunity\.com\/(?:id\/[a-z0-9_-]+|profiles\/\d{17})\/?$/i.test(u) ? u : '';
};
const steamIdFromProfileUrl = v => {
  const match = steamProfile(v).match(/^https:\/\/(?:www\.)?steamcommunity\.com\/profiles\/(\d{17})\/?$/i);
  return match ? match[1] : '';
};
const signupSteamId = signup => {
  const profileId = steamIdFromProfileUrl(signup.steam);
  if (profileId) return profileId;
  const storedId = String(signup.steamId || '');
  return /^\d{17}$/.test(storedId) ? storedId : '';
};
const emptyTrackedStats = () => ({
  goals: 0, volleyGoals: 0, assists: 0, saves: 0, wins: 0, losses: 0,
  stickSaves: 0, bodySaves: 0, passes: 0, gamesPlayed: 0, shots: 0,
  gameWinningGoals: 0, goalsAgainst: 0, blockedShots: 0, hits: 0, takeaways: 0,
  giveaways: 0, faceoffs: 0, timeOnIce: 0, distanceSkated: 0,
  goalieGames: 0, skaterGames: 0, gamesWith100PercentGoalPercentage: 0,
  savePercentageTotalBasisPoints: 0, savePercentageGames: 0,
  gamesScoredIn: 0, gamesWith3Goals: 0, gamesWith5Goals: 0, gamesWith10Goals: 0,
  gamesWith100PercentSavePercentage: 0,
  gamesWith10Saves: 0, gamesWith20Saves: 0, gamesWith30Saves: 0,
  donations: 0,
});
const TRACKED_STAT_KEYS = new Set(Object.keys(emptyTrackedStats()).filter(key => key !== 'donations'));
const ensureTrackedGameNumbers = data => {
  const collections = [
    data.trackedStatGames,
    data.season2TrackedMatches,
    data.unclassifiedTrackedGames,
    data.trackedGameReports,
  ];
  const gamesById = new Map();
  for (const collection of collections) {
    for (const entry of Array.isArray(collection) ? collection : []) {
      if (!entry || typeof entry !== 'object') continue;
      const id = entry.gameId || entry.id;
      if (typeof id !== 'string' || !id) continue;
      const game = gamesById.get(id) || { id, entries: [], timestamp: 0 };
      game.entries.push(entry);
      const timestamp = Date.parse(entry.playedAt || entry.recordedAt || '');
      if (Number.isFinite(timestamp) && (!game.timestamp || timestamp < game.timestamp))
        game.timestamp = timestamp;
      gamesById.set(id, game);
    }
  }
  const games = [...gamesById.values()];
  const needsMigration = games.some(game =>
    game.entries.some(entry => !Number.isSafeInteger(entry.matchNumber) || entry.matchNumber < 1));
  if (!needsMigration && Number.isSafeInteger(data.trackedGameSequence)) return false;

  games.sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id));
  games.forEach((game, index) => game.entries.forEach(entry => {
    entry.matchNumber = index + 1;
  }));
  data.trackedGameSequence = Math.max(
    Number.isSafeInteger(data.trackedGameSequence) ? data.trackedGameSequence : 0,
    games.length,
  );
  return true;
};
const nextTrackedGameNumber = data => {
  let highest = Number.isSafeInteger(data.trackedGameSequence) && data.trackedGameSequence >= 0
    ? data.trackedGameSequence
    : 0;
  for (const game of [
    ...(Array.isArray(data.trackedStatGames) ? data.trackedStatGames : []),
    ...(Array.isArray(data.season2TrackedMatches) ? data.season2TrackedMatches : []),
  ]) {
    if (Number.isSafeInteger(game && game.matchNumber) && game.matchNumber > highest)
      highest = game.matchNumber;
  }
  data.trackedGameSequence = highest + 1;
  return data.trackedGameSequence;
};
const trackedGameNumberFor = (data, gameId, preferredNumber) => {
  const collections = [
    data.trackedStatGames,
    data.season2TrackedMatches,
    data.unclassifiedTrackedGames,
    data.trackedGameReports,
  ];
  for (const collection of collections) {
    const existing = (Array.isArray(collection) ? collection : [])
      .find(entry => entry && (entry.gameId === gameId || entry.id === gameId));
    if (Number.isSafeInteger(existing && existing.matchNumber) && existing.matchNumber > 0) {
      data.trackedGameSequence = Math.max(data.trackedGameSequence || 0, existing.matchNumber);
      return existing.matchNumber;
    }
  }
  if (Number.isSafeInteger(preferredNumber) && preferredNumber > 0) {
    data.trackedGameSequence = Math.max(data.trackedGameSequence || 0, preferredNumber);
    return preferredNumber;
  }
  return nextTrackedGameNumber(data);
};
const recordTrackedGameReports = (data, report) => {
  const events = Array.isArray(report.events) ? report.events : [];
  const highStats = events.filter(event => event && event.type === 'game' &&
    (event.goalsScored > 7 || event.savesInGame > 17));
  if (!highStats.length) return;

  report.matchNumber = trackedGameNumberFor(data, report.gameId, report.matchNumber);
  const signupBySteamId = new Map((data.signups || []).map(signup =>
    [signupSteamId(signup), signup]).filter(([steamId]) => steamId));
  data.trackedGameReports = Array.isArray(data.trackedGameReports)
    ? data.trackedGameReports
    : [];
  for (const event of highStats) {
    const signup = signupBySteamId.get(event.steamId);
    if (!signup) continue;
    const existing = data.trackedGameReports.find(item =>
      item.gameId === report.gameId && item.signupId === signup.id);
    if (existing) {
      existing.goals = Math.max(num(existing.goals, 1000), event.goalsScored);
      existing.saves = Math.max(num(existing.saves, 1000), event.savesInGame);
      if (existing.target !== report.target) existing.target = 'both';
      continue;
    }
    data.trackedGameReports.unshift({
      id: crypto.randomUUID(),
      gameId: report.gameId,
      matchNumber: report.matchNumber,
      signupId: signup.id,
      playerName: str(signup.name, 80),
      goals: event.goalsScored,
      saves: event.savesInGame,
      target: report.target,
      playedAt: report.playedAt || '',
      recordedAt: new Date().toISOString(),
      status: 'open',
    });
  }
};
const ensureTrackedStatsGame = (data, report) => {
  data.trackedStatGames = Array.isArray(data.trackedStatGames)
    ? data.trackedStatGames
    : [];
  let game = data.trackedStatGames.find(entry => entry && entry.id === report.gameId);
  if (!game) {
    game = {
      id: report.gameId,
      target: report.target,
      playedAt: report.playedAt || '',
      matchNumber: trackedGameNumberFor(data, report.gameId, report.matchNumber),
      recordedAt: new Date().toISOString(),
      playerStats: {},
      playerNames: {},
    };
    data.trackedStatGames.unshift(game);
  } else if (game.target !== report.target) {
    game.target = 'both';
  }
  if (!Number.isSafeInteger(game.matchNumber) || game.matchNumber < 1)
    game.matchNumber = trackedGameNumberFor(data, report.gameId, report.matchNumber);
  if (!game.playedAt && report.playedAt) game.playedAt = report.playedAt;
  game.playerStats = game.playerStats && typeof game.playerStats === 'object'
    && !Array.isArray(game.playerStats) ? game.playerStats : {};
  game.playerNames = game.playerNames && typeof game.playerNames === 'object'
    && !Array.isArray(game.playerNames) ? game.playerNames : {};
  data.trackedStatGames = trimTrackedStatGames(
    data.trackedStatGames,
    pendingTrackedGameIds(data),
  );
  return game;
};
const increaseTrackedStat = (value, amount = 1) =>
  Math.min(Number.MAX_SAFE_INTEGER, num(value, Number.MAX_SAFE_INTEGER) + amount);
const trackedStatValue = (key, value) => {
  if (key !== 'timeOnIce' && key !== 'distanceSkated')
    return num(value, Number.MAX_SAFE_INTEGER);
  const number = Number(value);
  return Number.isFinite(number) && number >= 0
    ? Math.min(Number.MAX_SAFE_INTEGER, number)
    : 0;
};
const trackedStatsFor = (data, signupId, seasonTwo = false) => {
  const statsBySignup = seasonTwo ? data.season2PlayerStats : data.playerStats;
  const raw = statsBySignup && Object.prototype.hasOwnProperty.call(statsBySignup, signupId)
    ? statsBySignup[signupId]
    : null;
  const goals = num(raw && raw.goals, Number.MAX_SAFE_INTEGER);
  const shots = num(raw && raw.shots, Number.MAX_SAFE_INTEGER);
  const measurement = key => {
    const value = Number(raw && raw[key]);
    return Number.isFinite(value) && value >= 0
      ? Math.min(Number.MAX_SAFE_INTEGER, value)
      : 0;
  };
  return {
    goals,
    volleyGoals: num(raw && raw.volleyGoals, Number.MAX_SAFE_INTEGER),
    assists: num(raw && raw.assists, Number.MAX_SAFE_INTEGER),
    saves: num(raw && raw.saves, Number.MAX_SAFE_INTEGER),
    wins: num(raw && raw.wins, Number.MAX_SAFE_INTEGER),
    losses: num(raw && raw.losses, Number.MAX_SAFE_INTEGER),
    stickSaves: num(raw && raw.stickSaves, Number.MAX_SAFE_INTEGER),
    bodySaves: num(raw && raw.bodySaves, Number.MAX_SAFE_INTEGER),
    passes: num(raw && raw.passes, Number.MAX_SAFE_INTEGER),
    gamesPlayed: num(raw && raw.gamesPlayed, Number.MAX_SAFE_INTEGER),
    shots,
    gameWinningGoals: num(raw && raw.gameWinningGoals, Number.MAX_SAFE_INTEGER),
    goalsAgainst: num(raw && raw.goalsAgainst, Number.MAX_SAFE_INTEGER),
    blockedShots: num(raw && raw.blockedShots, Number.MAX_SAFE_INTEGER),
    hits: num(raw && raw.hits, Number.MAX_SAFE_INTEGER),
    takeaways: num(raw && raw.takeaways, Number.MAX_SAFE_INTEGER),
    giveaways: num(raw && raw.giveaways, Number.MAX_SAFE_INTEGER),
    faceoffs: num(raw && raw.faceoffs, Number.MAX_SAFE_INTEGER),
    timeOnIce: measurement('timeOnIce'),
    distanceSkated: measurement('distanceSkated'),
    goalPercentage: shots ? goals / shots * 100 : 0,
    goalieGames: num(raw && raw.goalieGames, Number.MAX_SAFE_INTEGER),
    skaterGames: num(raw && raw.skaterGames, Number.MAX_SAFE_INTEGER),
    gamesWith100PercentGoalPercentage: num(
      raw && raw.gamesWith100PercentGoalPercentage, Number.MAX_SAFE_INTEGER),
    savePercentageTotalBasisPoints: num(raw && raw.savePercentageTotalBasisPoints, Number.MAX_SAFE_INTEGER),
    savePercentageGames: num(raw && raw.savePercentageGames, Number.MAX_SAFE_INTEGER),
    gamesScoredIn: num(raw && raw.gamesScoredIn, Number.MAX_SAFE_INTEGER),
    gamesWith3Goals: num(raw && raw.gamesWith3Goals, Number.MAX_SAFE_INTEGER),
    gamesWith5Goals: num(raw && raw.gamesWith5Goals, Number.MAX_SAFE_INTEGER),
    gamesWith10Goals: num(raw && raw.gamesWith10Goals, Number.MAX_SAFE_INTEGER),
    gamesWith100PercentSavePercentage: num(raw && raw.gamesWith100PercentSavePercentage, Number.MAX_SAFE_INTEGER),
    gamesWith10Saves: num(raw && raw.gamesWith10Saves, Number.MAX_SAFE_INTEGER),
    gamesWith20Saves: num(raw && raw.gamesWith20Saves, Number.MAX_SAFE_INTEGER),
    gamesWith30Saves: num(raw && raw.gamesWith30Saves, Number.MAX_SAFE_INTEGER),
    donations: totalDonationCentsForSignup(data, signupId) / 100,
  };
};
const trackedStatsBeforeGame = (lifetimeStats, gameStats) => {
  const previous = { ...lifetimeStats };
  for (const [key, rawAmount] of Object.entries(gameStats || {})) {
    const amount = Number(rawAmount);
    if (!Number.isFinite(amount) || amount <= 0) continue;
    previous[key] = Math.max(0, (Number(previous[key]) || 0) - amount);
  }
  return previous;
};
const totalDonationCentsForSignup = (data, signupId) => {
  const signup = (data.signups || []).find(item => item.id === signupId);
  const steamId = signup ? signupSteamId(signup) : '';
  const total = data.mhlPro.donationTotals[signupId] || 0;
  const unassignedPayments = [
    ...(data.mhlPro.donations || []),
    ...(data.mhlPro.subscriptionPayments || []),
  ].filter(payment => payment.currency === 'eur' && !payment.signupId &&
    !!steamId && payment.steamId === steamId);
  return unassignedPayments.reduce((amount, payment) =>
    Math.min(Number.MAX_SAFE_INTEGER, amount + payment.amount), total);
};
const lifetimeDonationsCentsForSignup = (data, signup) => {
  const steamId = signupSteamId(signup);
  const donations = (data.mhlPro.donations || []).filter(payment => payment.currency === 'eur');
  const signupDonations = donations
    .filter(payment => payment.signupId === signup.id)
    .reduce((amount, payment) => Math.min(Number.MAX_SAFE_INTEGER, amount + payment.amount), 0);
  const storedTotal = data.mhlPro.donationTotals[signup.id] || 0;
  const otherLinkedDonations = steamId
    ? donations.filter(payment => payment.signupId !== signup.id && payment.steamId === steamId)
      .reduce((amount, payment) => Math.min(Number.MAX_SAFE_INTEGER, amount + payment.amount), 0)
    : 0;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.max(storedTotal, signupDonations) + otherLinkedDonations);
};
const addMhlProDonationTotal = (mhlPro, signupId, amount) => {
  const id = str(signupId, 40);
  if (!id) return;
  mhlPro.donationTotals[id] = Math.min(
    Number.MAX_SAFE_INTEGER,
    (mhlPro.donationTotals[id] || 0) + amount,
  );
};
const historicalRoleGames = (gamesPlayed, goals, saves) => {
  if (goals < 3 && saves > 15) return { goalieGames: gamesPlayed, skaterGames: 0 };
  if (goals >= 5 && saves === 0) return { goalieGames: 0, skaterGames: gamesPlayed };

  const goalieEquivalent = saves / 3;
  const totalEquivalent = goals + goalieEquivalent;
  const skaterShare = totalEquivalent ? goals / totalEquivalent : 0.5;
  let skaterGames = Math.round(gamesPlayed * skaterShare);
  if (gamesPlayed > 1)
    skaterGames = Math.max(1, Math.min(gamesPlayed - 1, skaterGames));
  return { goalieGames: gamesPlayed - skaterGames, skaterGames };
};
const migrateTrackedStats = data => {
  if (num(data.trackedStatsMigrationVersion) >= 1) return false;
  for (const key of ['playerStats', 'season2PlayerStats']) {
    const bucket = data[key] && typeof data[key] === 'object' && !Array.isArray(data[key])
      ? data[key]
      : {};
    for (const stats of Object.values(bucket)) {
      if (!stats || typeof stats !== 'object' || Array.isArray(stats)) continue;
      const goals = num(stats.goals, Number.MAX_SAFE_INTEGER);
      const saves = num(stats.saves, Number.MAX_SAFE_INTEGER);
      const gamesPlayed = num(stats.gamesPlayed, Number.MAX_SAFE_INTEGER);
      const roles = historicalRoleGames(gamesPlayed, goals, saves);
      stats.goalieGames = roles.goalieGames;
      stats.skaterGames = roles.skaterGames;
      stats.shots = Math.min(Number.MAX_SAFE_INTEGER, goals * 2);
      stats.gamesWith100PercentGoalPercentage = 0;
    }
    data[key] = bucket;
  }
  data.trackedStatsMigrationVersion = 1;
  return true;
};
// The MMR everybody starts with: STARTING_MMR of the bot (queue-logic.js). It is only shown, never saved: what the bot sends takes its place.
const DEFAULT_MMR = 1000;
// The MMR a player has played for, from the bot, as a whole number; undefined before the first PUG. Only this one is ranked.
const playedMmrOf = signup => {
  const mmr = signup && botApi.mmrBySteamId().get(signupSteamId(signup));
  return typeof mmr === 'number' && Math.abs(mmr) <= 1e6 ? Math.round(mmr) : undefined;
};
// The MMR players see. Always a whole number: with anything else the game's mod cannot read the whole roster. It belongs to the PUG stats only and
// is never kept with the counted stats: nothing may add it up per game, give XP for it, or take it from an import or a correction.
const mmrOf = signup => playedMmrOf(signup) ?? DEFAULT_MMR;
// pugMmrDefault: nobody has played for it, so lists give it no place.
const withPugMmr = (stats, signup) => ({ ...stats, pugMmr: mmrOf(signup), ...(playedMmrOf(signup) === undefined ? { pugMmrDefault: true } : {}) });
// What the bot may know about a player, by Steam ID.
const botDirectory = data => ({
  teams: (data.season2Teams || []).map(team => ({ id: team.id, name: team.name })),
  lookup: ((bySteamId, teamId) => steamId => {
    const signup = bySteamId.get(steamId);
    return signup ? { name: signup.name, teamId: teamId(signup), ...signupValues(signup) }
      : { name: '', teamId: '', skaterValue: 0, goalieValue: 0 };
  })(new Map((data.signups || []).map(signup => [signupSteamId(signup), signup])), require('./league-feed').teamOf(data)),
});
const attachTrackedStats = data => {
  const levelsBySignupId = new Map(data.signups.map(signup => [
    signup.id,
    playerLevelFor(data, signup),
  ]));
  data.signups = data.signups.map(signup => ({
    ...signup,
    level: levelsBySignupId.get(signup.id) || 1,
    trackedStats: withPugMmr(publicTrackedStats(trackedStatsFor(data, signup.id)), signup),
    season2TrackedStats: publicTrackedStats(trackedStatsFor(data, signup.id, true)),
  }));
  const statRanksForAll = bannerStatRankingsForAll(data);
  data.signups.forEach(signup => {
    signup.statRanks = statRanksForAll.get(signup.id) || {};
  });
  const statsBySignupId = new Map(data.signups.map(signup => [signup.id, signup.trackedStats]));
  data.players = data.players.map(player => ({
    ...player,
    level: levelsBySignupId.get(player.signupId) || 1,
    trackedStats: publicTrackedStats(statsBySignupId.get(player.signupId) || withPugMmr(emptyTrackedStats(), null)),
    season2TrackedStats: publicTrackedStats(trackedStatsFor(data, player.signupId, true)),
  }));
  return data;
};
const steamKey = v => steamProfile(v).replace(/^https:\/\/www\./i, 'https://').replace(/\/+$/, '').toLowerCase();
async function steamProfileUrl(steamId) {
  const canonical = `https://steamcommunity.com/profiles/${steamId}`;
  if (!STEAM_API_KEY) return { profileUrl: canonical, lookupFailed: false };
  const endpoint = new URL('https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/');
  endpoint.searchParams.set('key', STEAM_API_KEY);
  endpoint.searchParams.set('steamids', steamId);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(endpoint, { signal: controller.signal });
    if (!response.ok) throw new Error('Steam profile lookup failed');
    const result = await response.json();
    const profile = steamProfile(result.response && result.response.players && result.response.players[0] && result.response.players[0].profileurl);
    return { profileUrl: profile || canonical, lookupFailed: false };
  } catch (error) {
    console.error('Steam profile URL lookup failed:', error.message);
    return { profileUrl: canonical, lookupFailed: true };
  } finally {
    clearTimeout(timeout);
  }
}
async function authenticateGameSteamTicket(ticket) {
  const endpoint = new URL('https://api.steampowered.com/ISteamUserAuth/AuthenticateUserTicket/v1/');
  endpoint.searchParams.set('key', STEAM_API_KEY);
  endpoint.searchParams.set('appid', STEAM_APP_ID);
  endpoint.searchParams.set('ticket', ticket);
  endpoint.searchParams.set('identity', STEAM_TICKET_IDENTITY);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(endpoint, { signal: controller.signal });
    if (!response.ok) throw new Error('Steam ticket validation failed with HTTP ' + response.status);
    const result = await response.json();
    const params = result && result.response && result.response.params;
    const steamId = params && String(params.steamid || '');
    if (!params || params.result !== 'OK' || !/^\d{17}$/.test(steamId))
      return '';
    return steamId;
  } finally {
    clearTimeout(timeout);
  }
}
const okUrl = u => /^https:\/\/[^\s"<>]+$/.test(String(u || '')) ? String(u).slice(0, 300) : '';
const normalizeTwitchUrl = value => {
  const source = String(value || '').trim();
  if (!source || source.length > 300) return '';
  try {
    const url = new URL(source);
    const hostname = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || (hostname !== 'twitch.tv' && !hostname.endsWith('.twitch.tv'))
        || url.username || url.password) return '';
    return url.href;
  } catch {
    return '';
  }
};
const normalizeDraftCountdown = value => {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const startsAt = Number(source.startsAt);
  return {
    startsAt: Number.isSafeInteger(startsAt) && startsAt > 0 ? startsAt : 0,
    streamUrl: normalizeTwitchUrl(source.streamUrl),
  };
};
const normalizeStatsPointRequirements = value => {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const requirement = (input, fallback) => {
    const number = Number(input);
    return Number.isSafeInteger(number) && number >= 1 && number <= 100_000 ? number : fallback;
  };
  return {
    goals: requirement(raw.goals, DEFAULT_STATS_POINT_REQUIREMENTS.goals),
    assists: requirement(raw.assists, DEFAULT_STATS_POINT_REQUIREMENTS.assists),
    saves: requirement(raw.saves, DEFAULT_STATS_POINT_REQUIREMENTS.saves),
  };
};
const normalizePodiumStat = value => PODIUM_STAT_KEYS.has(value) ? value : DEFAULT_PODIUM_STAT;
const configuredPointsFor = (data, signup, stats) => {
  const requirements = normalizeStatsPointRequirements(data.site && data.site.statsPointRequirements);
  const primaryPoints = signup.position === 'Goalie'
    ? Math.floor(stats.saves / requirements.saves)
    : Math.floor(stats.goals / requirements.goals);
  return primaryPoints + Math.floor(stats.assists / requirements.assists);
};
const isSeason1Player = (data, signup) => {
  const ids = new Set(Array.isArray(data.season1PlayerIds) ? data.season1PlayerIds : []);
  if (ids.has(signup.id)) return true;
  const linkedPlayer = (data.players || []).find(player => player.signupId === signup.id);
  return !!linkedPlayer && ids.has(linkedPlayer.id);
};
const isInPlayerGroup = (data, signup, groupId) => {
  const mhlProGroup = MHL_PRO_PLAYER_GROUPS.find(group => group.id === groupId);
  if (mhlProGroup) {
    const steamId = signupSteamId(signup);
    if (!steamId) return false;
    const override = data.mhlPro.groupOverrides[groupId] || {
      includedSteamIds: [],
      excludedSteamIds: [],
    };
    if (override.excludedSteamIds.includes(steamId)) return false;
    if (override.includedSteamIds.includes(steamId)) return true;
    if (!mhlProGroup.tierKey)
      return lifetimeDonationsCentsForSignup(data, signup) > 0;
    const matchesSignup = item => item.signupId === signup.id || item.steamId === steamId;
    return (data.mhlPro.members || []).some(member =>
      member.tierKey === mhlProGroup.tierKey &&
      MHL_PRO_AUTO_GRANT_STATUSES.has(member.status) &&
      matchesSignup(member));
  }
  const group = (data.playerGroups || []).find(item => item.id === groupId);
  if (!group) return false;
  if (group.playerIds.includes(signup.id)) return true;
  const linkedPlayer = (data.players || []).find(player => player.signupId === signup.id);
  return !!linkedPlayer && group.playerIds.includes(linkedPlayer.id);
};
const canUsePlayerAnthems = (data, signup, req) => !!signup && (
  isSandboxPreviewPlayer(req, signup) ||
  isInPlayerGroup(data, signup, 'mhl-pro') ||
  isInPlayerGroup(data, signup, 'mhl-pro-deluxe') ||
  isInPlayerGroup(data, signup, 'mhl-pro-elite') ||
  lifetimeDonationsCentsForSignup(data, signup) >= MHL_PRO_ANTHEM_DONATION_MINIMUM);
const playerAnthemUploadLimitFor = (data, signup, req) => {
  if (!signup) return 0;
  if (isSandboxPreviewPlayer(req, signup) || isInPlayerGroup(data, signup, 'mhl-pro-elite'))
    return 10;
  if (isInPlayerGroup(data, signup, 'mhl-pro-deluxe') ||
      lifetimeDonationsCentsForSignup(data, signup) >= MHL_PRO_ANTHEM_DONATION_MINIMUM)
    return 1;
  return 0;
};
const selectedPlayerAnthemFor = (data, steamId) => {
  const selection = data.mhlPro.playerAnthemSelections.find(item => item.steamId === steamId);
  return selection
    ? data.mhlPro.playerAnthems.find(anthem => anthem.id === selection.anthemId) || null
    : data.mhlPro.playerAnthems.find(anthem => anthem.steamId === steamId && anthem.active) || null;
};
const setPlayerAnthemSelection = (data, steamId, anthemId) => {
  const existing = data.mhlPro.playerAnthemSelections.find(item => item.steamId === steamId);
  if (existing) existing.anthemId = anthemId;
  else data.mhlPro.playerAnthemSelections.push({ steamId, anthemId });
  data.mhlPro.playerAnthems.forEach(anthem => {
    if (anthem.steamId === steamId) anthem.active = anthem.id === anthemId;
  });
};
const matchesPlayerGroupRequirements = (data, signup, item) => {
  const groupIds = Array.isArray(item.playerGroupIds) ? item.playerGroupIds : [];
  return !groupIds.length || groupIds.some(groupId => isInPlayerGroup(data, signup, groupId));
};
const matchesSeason2TeamRequirements = (data, signup, item) => {
  const teamIds = Array.isArray(item.season2TeamIds) ? item.season2TeamIds : [];
  return !teamIds.length || (teamIds.includes(signup.team)
    && (data.season2Teams || []).some(team => team.id === signup.team));
};
const statRequirementsMet = (data, signup, requirements, requireAllStats) => {
  const stats = trackedStatsFor(data, signup.id);
  const available = {
    level: playerLevelFor(data, signup),
    goals: stats.goals,
    volleyGoals: stats.volleyGoals,
    assists: stats.assists,
    saves: stats.saves,
    wins: stats.wins,
    losses: stats.losses,
    stickSaves: stats.stickSaves,
    bodySaves: stats.bodySaves,
    passes: stats.passes,
    gamesPlayed: stats.gamesPlayed,
    shots: stats.shots,
    gameWinningGoals: stats.gameWinningGoals,
    goalsAgainst: stats.goalsAgainst,
    blockedShots: stats.blockedShots,
    hits: stats.hits,
    takeaways: stats.takeaways,
    giveaways: stats.giveaways,
    faceoffs: stats.faceoffs,
    timeOnIce: stats.timeOnIce,
    distanceSkated: stats.distanceSkated,
    goalPercentage: stats.goalPercentage,
    savePercentage: stats.savePercentageGames
      ? stats.savePercentageTotalBasisPoints / stats.savePercentageGames / 100
      : 0,
    goalieGames: stats.goalieGames,
    skaterGames: stats.skaterGames,
    gamesScoredIn: stats.gamesScoredIn,
    gamesWith3Goals: stats.gamesWith3Goals,
    gamesWith5Goals: stats.gamesWith5Goals,
    gamesWith10Goals: stats.gamesWith10Goals,
    gamesWith100PercentGoalPercentage: stats.gamesWith100PercentGoalPercentage,
    gamesWith100PercentSavePercentage: stats.gamesWith100PercentSavePercentage,
    gamesWith10Saves: stats.gamesWith10Saves,
    gamesWith20Saves: stats.gamesWith20Saves,
    gamesWith30Saves: stats.gamesWith30Saves,
    points: configuredPointsFor(data, signup, stats),
    pugMmr: mmrOf(signup),
  };
  if (!DONATIONS_STAT_ENABLED && num(requirements && requirements.donations) > 0)
    return false;
  if (DONATIONS_STAT_ENABLED) available.donations = stats.donations;
  const required = Object.entries(available)
    .map(([key, value]) => key === 'donations'
      ? [Math.round(statRequirementValue(key, requirements && requirements[key]) * 100),
        Math.round(value * 100)]
      : [statRequirementValue(key, requirements && requirements[key]), value])
    .filter(([threshold]) => threshold > 0);
  if (!required.length) return true;
  return requireAllStats === false
    ? required.some(([threshold, value]) => value >= threshold)
    : required.every(([threshold, value]) => value >= threshold);
};
const automaticallyGranted = (data, signup, item) => {
  if (item.allPlayers) return true;
  const season1 = isSeason1Player(data, signup);
  return (item.season1Players && season1)
    || (item.season2Players && !season1)
    || (Array.isArray(item.season2TeamIds) && item.season2TeamIds.includes(signup.team))
    || (item.playerGroupIds || []).some(groupId => isInPlayerGroup(data, signup, groupId));
};
const badgeStagesFor = badge => Array.isArray(badge && badge.stages) && badge.stages.length
  ? badge.stages
  : [{
    description: badge && badge.description,
    image: badge && badge.image,
    requirements: badge && badge.requirements,
    requireAllStats: badge && badge.requireAllStats,
  }];
const badgeStageImage = (badge, stageIndex) => {
  const stages = badgeStagesFor(badge);
  for (let index = Math.min(stageIndex, stages.length - 1); index >= 0; index--)
    if (stages[index].image) return stages[index].image;
  return badge && badge.image || '';
};
const CHRISTMAS_PRESENT_REWARD_TYPES = new Set([
  'badges', 'bannerPoses', 'helmetSprites', 'torsoSprites', 'stickSprites', 'borderSprites',
  'reskins',
]);
const CHRISTMAS_PRESENT_RESKIN_COMPONENTS = [
  ['helmetSprites', 'helmet'],
  ['torsoSprites', 'torso'],
  ['stickSprites', 'stick'],
  ['borderSprites', 'border'],
];
const christmasPresentReskinItemsFor = (data, id) => {
  const reskinName = str(id, 80).toLowerCase();
  return CHRISTMAS_PRESENT_RESKIN_COMPONENTS.flatMap(([collection, category]) =>
    (data[collection] || [])
      .filter(item => item.image && str(item.name, 80).toLowerCase() === reskinName)
      .map(item => ({ item, category, collection })));
};
const christmasPresentRewardFor = (data, type, id) => {
  if (!CHRISTMAS_PRESENT_REWARD_TYPES.has(type)) return null;
  if (type === 'reskins') {
    const items = christmasPresentReskinItemsFor(data, id);
    return items.length
      ? { id: str(id, 80).toLowerCase(), name: items[0].item.name, items }
      : null;
  }
  const item = (data[type] || []).find(candidate => candidate.id === id);
  if (!item) return null;
  if (type === 'bannerPoses') return item;
  if (type === 'badges')
    return badgeStageImage(item, badgeStagesFor(item).length - 1) ? item : null;
  return item.image ? item : null;
};
const christmasPresentOwnedBy = (data, signup, type, id) => {
  const item = christmasPresentRewardFor(data, type, id);
  if (!item) return false;
  if (type === 'reskins')
    return item.items.every(entry =>
      badgeIsUnlocked(data, signup, entry.item, entry.collection));
  if (type === 'bannerPoses') return poseIsUnlocked(data, signup, item);
  return badgeIsUnlocked(data, signup, item, type);
};
const christmasPresentEditorUrlFor = (data, type, id) => {
  if (type === 'reskins') {
    const firstItem = christmasPresentRewardFor(data, type, id).items[0];
    const pose = firstItem.item.poseId
      ? `&pose=${encodeURIComponent(firstItem.item.poseId)}` : '';
    const category = encodeURIComponent(firstItem.category);
    const item = encodeURIComponent(firstItem.item.id);
    return `/player-banner?category=${category}&item=${item}${pose}`;
  }
  return type === 'bannerPoses'
    ? `/player-banner?focus=pose&pose=${encodeURIComponent(id)}`
    : `/player-banner?category=${encodeURIComponent({
    badges: 'badges',
    helmetSprites: 'helmet',
    torsoSprites: 'torso',
    stickSprites: 'stick',
    borderSprites: 'border',
  }[type])}&item=${encodeURIComponent(id)}`;
};
const badgeProgressFor = (data, signup, badge, componentType = 'badges') => {
  const stages = badgeStagesFor(badge);
  const firstStage = stages[0];
  const achievementUnlocked = badge
    && achievementComponentUnlocked(data, signup, componentType, badge.id);
  const manuallyGranted = Array.isArray(badge && badge.manualPlayerIds)
    && badge.manualPlayerIds.includes(signup.id);
  if (!badge || !firstStage
      || (!badgeStageImage(badge, 0) && !achievementUnlocked && !manuallyGranted))
    return { unlocked: false, stageIndex: 0 };
  if (!manuallyGranted
      && (!matchesPlayerGroupRequirements(data, signup, badge)
        || !matchesSeason2TeamRequirements(data, signup, badge)))
    return { unlocked: false, stageIndex: 0 };
  const firstStageUnlocked = achievementUnlocked
    || manuallyGranted
    || automaticallyGranted(data, signup, badge)
    || statRequirementsMet(data, signup, firstStage.requirements, firstStage.requireAllStats);
  if (!firstStageUnlocked) return { unlocked: false, stageIndex: 0 };
  let stageIndex = 0;
  for (let index = 1; index < stages.length; index++) {
    const stage = stages[index];
    const hasRequirements = BADGE_REQUIREMENT_KEYS.some(key =>
      statRequirementValue(key, stage.requirements && stage.requirements[key]) > 0);
    if (!hasRequirements
        || !statRequirementsMet(data, signup, stage.requirements, stage.requireAllStats))
      break;
    stageIndex = index;
  }
  return { unlocked: true, stageIndex };
};
const badgeIsUnlocked = (data, signup, badge, componentType = 'badges') =>
  badgeProgressFor(data, signup, badge, componentType).unlocked;
const poseIsUnlocked = (data, signup, pose) => {
  if (!pose) return false;
  if (Array.isArray(pose.manualPlayerIds) && pose.manualPlayerIds.includes(signup.id)) return true;
  if (!matchesPlayerGroupRequirements(data, signup, pose)
      || !matchesSeason2TeamRequirements(data, signup, pose)) return false;
  return automaticallyGranted(data, signup, pose)
    || achievementComponentUnlocked(data, signup, 'bannerPoses', pose.id)
    || statRequirementsMet(data, signup, pose.requirements, pose.requireAllStats);
};
const unlockedBannerComponentsFor = (data, signup) => {
  const components = [];
  const add = (category, item, poseId = '') => {
    if (!item || !item.id) return;
    components.push({
      key: `${category}:${item.id}`,
      category,
      componentId: item.id,
      title: item.name || category,
      poseId,
    });
  };
  (data.badges || []).forEach(badge => {
    if (badge.image && badgeIsUnlocked(data, signup, badge, 'badges')) add('badges', badge);
  });
  (data.bannerPoses || []).forEach(pose => {
    if (poseIsUnlocked(data, signup, pose)) add('pose', pose, pose.id);
  });
  const collections = [
    ['helmet', 'helmetSprites'],
    ['torso', 'torsoSprites'],
    ['stick', 'stickSprites'],
    ['border', 'borderSprites'],
  ];
  collections.forEach(([category, collection]) => {
    (data[collection] || []).forEach(sprite => {
      if (!sprite.image || !badgeIsUnlocked(data, signup, sprite, collection)) return;
      add(category, sprite, sprite.poseId);
    });
  });
  return components;
};
const bannerStatRankings = (data, currentSignup) =>
  bannerStatRankingsForAll(data).get(currentSignup.id) || {};
const bannerStatRankingsForAll = data => {
  const statsById = new Map(data.signups.map(signup => [signup.id, trackedStatsFor(data, signup.id)]));
  const mmrById = new Map(data.signups.map(signup => [signup.id, playedMmrOf(signup)])); // nobody is first without having played
  const statValue = (signup, stat) => {
    const stats = statsById.get(signup.id);
    const values = {
      Goals: stats.goals,
      MMR: mmrById.get(signup.id),
      'Volley Goals': stats.volleyGoals,
      Assists: stats.assists,
      Saves: stats.saves,
      Wins: stats.wins,
      Losses: stats.losses,
      'Stick Saves': stats.stickSaves,
      'Body Saves': stats.bodySaves,
      Passes: stats.passes,
      'Games Played': stats.gamesPlayed,
      Shots: stats.shots,
      'Game-Winning Goals': stats.gameWinningGoals,
      'Goals Against': stats.goalsAgainst,
      'Blocked Shots': stats.blockedShots,
      Hits: stats.hits,
      Takeaways: stats.takeaways,
      Giveaways: stats.giveaways,
      'Faceoffs Won': stats.faceoffs,
      'Time on Ice': stats.timeOnIce,
      'Distance Skated': stats.distanceSkated,
      'Goal Percentage': stats.goalPercentage,
      'Goalie Games': stats.goalieGames,
      'Skater Games': stats.skaterGames,
      'Games With 100% Goal Percentage': stats.gamesWith100PercentGoalPercentage,
      'Games Scored In': stats.gamesScoredIn,
      '3-Goal Games': stats.gamesWith3Goals,
      '5-Goal Games': stats.gamesWith5Goals,
      '10-Goal Games': stats.gamesWith10Goals,
      Donations: stats.donations,
      '100% Save Percentage Games': stats.gamesWith100PercentSavePercentage,
      '10-Save Games': stats.gamesWith10Saves,
      '20-Save Games': stats.gamesWith20Saves,
      '30-Save Games': stats.gamesWith30Saves,
    };
    if (Object.prototype.hasOwnProperty.call(values, stat)) return Number(values[stat]) || 0;
    if (stat === 'Skater Value') return Number(signupValues(signup).skaterValue) || 0;
    if (stat === 'Goalie Value') return Number(signupValues(signup).goalieValue) || 0;
    if (stat === 'Save Percentage') {
      const games = Number(stats.savePercentageGames) || 0;
      const basis = Number(stats.savePercentageTotalBasisPoints) || 0;
      return games ? basis / games : 0;
    }
    return 0;
  };
  const statNames = [
    'Goals', 'Volley Goals', 'Assists', 'Saves', 'Wins', 'Losses', 'Stick Saves', 'Body Saves',
    'Passes', 'Games Played', 'Shots', 'Game-Winning Goals', 'Goals Against', 'Blocked Shots',
    'Hits', 'Takeaways', 'Giveaways', 'Faceoffs Won', 'Time on Ice', 'Distance Skated',
    'Goal Percentage', 'Goalie Games', 'Skater Games',
    'Save Percentage', 'Games Scored In', 'Donations', 'Games With 100% Goal Percentage',
    '3-Goal Games', '5-Goal Games', '10-Goal Games',
    '100% Save Percentage Games', '10-Save Games', '20-Save Games', '30-Save Games',
    'Skater Value', 'Goalie Value', 'MMR',
  ].filter(stat => DONATIONS_STAT_ENABLED || stat !== 'Donations');
  const all = new Map();
  for (const stat of statNames) {
    const ordered = data.signups
      .map(signup => ({ signupId: signup.id, value: statValue(signup, stat) }))
      .sort((a, b) => b.value - a.value || String(a.signupId).localeCompare(String(b.signupId)));
    let rank = 1;
    for (let index = 0; index < ordered.length && index < 3; index++) {
      if (index > 0 && ordered[index].value < ordered[index - 1].value) rank = index + 1;
      const { signupId, value } = ordered[index];
      if (value <= 0) break;
      if (!all.has(signupId)) all.set(signupId, {});
      if (!Object.prototype.hasOwnProperty.call(all.get(signupId), stat)) all.get(signupId)[stat] = rank;
    }
  }
  return all;
};
const badgeCollectionFor = (data, signup) => {
  const badges = data.badges
    .filter(badge => badgeStageImage(badge, badgeStagesFor(badge).length - 1))
    .map(badge => {
    const progress = badgeProgressFor(data, signup, badge);
    const stages = badgeStagesFor(badge);
    const stage = stages[progress.stageIndex] || stages[0];
    const description = !progress.unlocked
      ? stage.description || ''
      : progress.stageIndex < stages.length - 1
        ? stages[progress.stageIndex + 1].description || ''
        : badge.finalDescription || stage.description || '';
    return {
      id: badge.id,
      name: badge.name,
      description,
      image: badgeStageImage(badge, progress.stageIndex),
      scale: badge.scale,
      unlocked: progress.unlocked,
      stage: progress.stageIndex + 1,
      stageCount: stages.length,
      requirements: stage.requirements,
      requireAllStats: stage.requireAllStats !== false,
      allPlayers: badge.allPlayers,
      season1Players: badge.season1Players,
      season2Players: badge.season2Players,
    };
  });
  const level = levelBadgeFor(data, signup);
  badges.push({
    id: 'mhl-level',
    name: 'Level',
    description: 'Your current player level.',
    image: level.levelBadgeImage,
    scale: 1,
    unlocked: true,
    isLevelBadge: true,
    level: level.level,
    levelTier: level.levelTier,
    levelBadgeImageIsStage: level.levelBadgeImageIsStage,
    levelBadgeImageScale: level.levelBadgeImageScale,
    levelBadgeNumber: level.levelBadgeNumber,
    levelBadgeStages: level.levelBadgeStages,
    requirements: {},
    requireAllStats: true,
    allPlayers: true,
    season1Players: false,
    season2Players: false,
  });
  return badges;
};
const playerBannerSpriteFor = (data, signup, sprite, collection) => ({
  id: sprite.id,
  name: sprite.name,
  description: sprite.description,
  image: sprite.image,
  poseId: sprite.poseId,
  naturalWidth: sprite.naturalWidth,
  naturalHeight: sprite.naturalHeight,
  transform: sprite.transform,
  requirements: sprite.requirements,
  requireAllStats: sprite.requireAllStats !== false,
  allPlayers: sprite.allPlayers,
  season1Players: sprite.season1Players,
  season2Players: sprite.season2Players,
  unlocked: collection === 'backgroundSprites'
    || badgeIsUnlocked(data, signup, sprite, collection),
});
const playerBannerSpritesFor = (data, signup, collection) =>
  (data[collection] || []).filter(sprite => sprite.image)
    .map(sprite => playerBannerSpriteFor(data, signup, sprite, collection));
const equippedBadgeSlotsFor = (data, signup) => {
  const unlocked = new Set(badgeCollectionFor(data, signup).filter(badge => badge.unlocked).map(badge => badge.id));
  const slots = Array.isArray(signup.badgeSlots) ? signup.badgeSlots : [];
  return [0, 1, 2].map(index => unlocked.has(slots[index]) ? slots[index] : '');
};
const PLAYOFF_STAGES = ['quarterfinals', 'semifinals', 'finals'];
const PLAYOFF_MATCH_LIMITS = { quarterfinals: 4, semifinals: 2, finals: 1 };
const PLAYOFF_STAGE_LABELS = { quarterfinals: 'Quarter Finals', semifinals: 'Semi Finals', finals: 'Finals' };
const normalizePlayoffStage = round => {
  if (round && PLAYOFF_STAGES.includes(round.playoffStage)) return round.playoffStage;
  const name = String(round && round.name || '').toLowerCase().replace(/[^a-z]/g, '');
  if (['quarterfinal', 'quarterfinals'].includes(name)) return 'quarterfinals';
  if (['semifinal', 'semifinals'].includes(name)) return 'semifinals';
  if (['final', 'finals'].includes(name)) return 'finals';
  return '';
};
const sanitizeTransform = value => {
  const transform = value && typeof value === 'object' ? value : {};
  const finite = (input, fallback, limit) => {
    const number = Number(input);
    return Number.isFinite(number) ? Math.max(-limit, Math.min(limit, number)) : fallback;
  };
  return {
    x: finite(transform.x, 0, 2),
    y: finite(transform.y, 0, 2),
    scale: finite(transform.scale, 1, 3),
    rotation: finite(transform.rotation, 0, 360),
    equipped: transform.equipped !== false,
  };
};
const sanitizeCanvasTransform = (value, fallback = {}) => {
  const transform = value && typeof value === 'object' ? value : {};
  const finite = (input, defaultValue, limit) => {
    const number = Number(input);
    return Number.isFinite(number) ? Math.max(-limit, Math.min(limit, number)) : defaultValue;
  };
  return {
    x: finite(transform.x, Number(fallback.x) || 0, 1698),
    y: finite(transform.y, Number(fallback.y) || 0, 2400),
    scale: Math.max(0.1, Math.min(5, finite(transform.scale, Number(fallback.scale) || 1, 5))),
  };
};
const sanitizeBannerConfig = value => {
  const config = value && typeof value === 'object' ? value : {};
  const badgeTransforms = Array.isArray(config.badgeTransforms)
    ? config.badgeTransforms.slice(0, 3).map(sanitizeTransform)
    : [];
  while (badgeTransforms.length < 3) badgeTransforms.push(sanitizeTransform(null));
  const poseReskins = Object.entries(config.poseReskins && typeof config.poseReskins === 'object' ? config.poseReskins : {})
    .filter(([poseId, reskins]) => /^[\w-]{1,40}$/.test(poseId) && poseId !== '__proto__' && reskins && typeof reskins === 'object').slice(0, 100)
    .map(([poseId, reskins]) => [poseId, Object.fromEntries(Object.keys(RESKIN_FIELDS).map(field => [field, str(reskins[field], 40)]))]);
  return {
    poseId: str(config.poseId, 40),
    ...(poseReskins.length ? { poseReskins: Object.fromEntries(poseReskins) } : {}),
    bannerSpriteId: str(config.bannerSpriteId, 40),
    bannerTransform: sanitizeTransform(config.bannerTransform),
    backgroundSpriteId: str(config.backgroundSpriteId, 40),
    helmetSpriteId: str(config.helmetSpriteId, 40),
    torsoSpriteId: str(config.torsoSpriteId, 40),
    stickSpriteId: str(config.stickSpriteId, 40),
    puckSpriteId: str(config.puckSpriteId, 40),
    borderSpriteId: str(config.borderSpriteId, 40),
    badgeTransforms,
    helmetTransform: sanitizeTransform(config.helmetTransform),
    torsoTransform: sanitizeTransform(config.torsoTransform),
    stickTransform: sanitizeTransform(config.stickTransform),
    puckTransform: sanitizeTransform(config.puckTransform),
    defaultBadgeCleared: config.defaultBadgeCleared === true,
    equippedStats: Array.isArray(config.equippedStats)
      ? config.equippedStats.slice(0, 20).map(item => str(item, 40)).filter(Boolean)
      : ['Goals', 'Assists', 'Saves'],
  };
};
const BANNER_NOTIFICATION_CATEGORIES = new Set(['badges', 'pose', 'helmet', 'torso', 'stick', 'border']);
const PLAYER_NOTIFICATION_CATEGORIES = new Set([...BANNER_NOTIFICATION_CATEGORIES, 'transfers']);
const BANNER_NOTIFICATION_COLLECTIONS = {
  badges: 'badges',
  pose: 'bannerPoses',
  helmet: 'helmetSprites',
  torso: 'torsoSprites',
  stick: 'stickSprites',
  border: 'borderSprites',
};
const sanitizeBannerItemNotification = item => ({
  notificationTitle: str(item.notificationTitle, 120),
  notificationDescription: String(item.notificationDescription ?? '').trim().slice(0, 500),
  notificationCampaignId: str(item.notificationCampaignId, 40),
  notificationSentAt: str(item.notificationSentAt, 40),
});
const sanitizeBannerNotificationState = value => {
  const state = value && typeof value === 'object' ? value : {};
  const notifications = (Array.isArray(state.notifications) ? state.notifications : [])
    .slice(-MAX_BANNER_NOTIFICATIONS)
    .map(notification => {
      if (!notification || typeof notification !== 'object') return null;
      const category = str(notification.category, 20);
      const id = str(notification.id, 80);
      const componentId = str(notification.componentId, 40);
      const title = str(notification.title, 120);
      if (!PLAYER_NOTIFICATION_CATEGORIES.has(category) || !id || !componentId || !title) return null;
      return {
        id,
        category,
        componentId,
        title,
        kind: ['badge-stage', 'transfer-request'].includes(notification.kind) ? notification.kind : '',
        description: String(notification.description ?? '').trim().slice(0, 500),
        campaignId: str(notification.campaignId, 40),
        poseId: str(notification.poseId, 40),
        createdAt: str(notification.createdAt, 40),
        read: notification.read === true,
      };
    }).filter(Boolean);
  const observedUnlocks = [...new Set((Array.isArray(state.observedUnlocks) ? state.observedUnlocks : [])
    .slice(-MAX_OBSERVED_BANNER_UNLOCKS)
    .map(value => str(value, 80))
    .filter(Boolean))];
  const observedBadgeStages = {};
  if (state.observedBadgeStages && typeof state.observedBadgeStages === 'object'
      && !Array.isArray(state.observedBadgeStages)) {
    Object.entries(state.observedBadgeStages).slice(-MAX_OBSERVED_BANNER_UNLOCKS).forEach(([id, stage]) => {
      const badgeId = str(id, 40);
      if (badgeId && Number.isSafeInteger(stage) && stage >= 0 && stage <= 20)
        observedBadgeStages[badgeId] = stage;
    });
  }
  return {
    initialized: state.initialized === true,
    observedUnlocks,
    observedBadgeStages,
    notifications,
  };
};
const bannerNotificationCampaignFor = (data, component) => {
  const collection = BANNER_NOTIFICATION_COLLECTIONS[component.category];
  const item = collection && (data[collection] || []).find(entry =>
    entry.id === component.componentId);
  if (!item || !item.notificationCampaignId || !item.notificationSentAt ||
      !item.notificationTitle || !item.notificationDescription)
    return null;
  return {
    campaignId: item.notificationCampaignId,
    title: item.notificationTitle,
    description: item.notificationDescription,
  };
};
const appendBannerCampaignNotification = (signup, component, campaign) => {
  const state = signup.bannerNotificationState;
  if (state.notifications.some(notification =>
    notification.campaignId === campaign.campaignId)) return false;
  state.notifications.push({
    id: crypto.randomUUID(),
    category: component.category,
    componentId: component.componentId,
    title: campaign.title,
    description: campaign.description,
    campaignId: campaign.campaignId,
    poseId: component.poseId,
    createdAt: new Date().toISOString(),
    read: false,
  });
  state.notifications = state.notifications.slice(-MAX_BANNER_NOTIFICATIONS);
  return true;
};
const appendTransferNotification = (data, signupId, requestId, title, description) => {
  const signup = data.signups.find(item => item.id === signupId);
  if (!signup) return false;
  signup.bannerNotificationState = sanitizeBannerNotificationState(signup.bannerNotificationState);
  signup.bannerNotificationState.notifications.push({
    id: crypto.randomUUID(),
    category: 'transfers',
    componentId: requestId,
    title: str(title, 120),
    kind: 'transfer-request',
    description: String(description || '').trim().slice(0, 500),
    campaignId: '',
    poseId: '',
    createdAt: new Date().toISOString(),
    read: false,
  });
  signup.bannerNotificationState.notifications =
    signup.bannerNotificationState.notifications.slice(-MAX_BANNER_NOTIFICATIONS);
  return true;
};
const appendTransferNotificationToCaptain = (data, teamId, requestId, title, description) => {
  const team = data.season2Teams.find(item => item.id === teamId);
  return team && appendTransferNotification(data, team.captainSignupId, requestId, title, description);
};
const deliverBannerCampaignsForSignup = (data, signup, components = unlockedBannerComponentsFor(data, signup)) => {
  signup.bannerNotificationState = sanitizeBannerNotificationState(signup.bannerNotificationState);
  let changed = false;
  for (const component of components) {
    const campaign = bannerNotificationCampaignFor(data, component);
    if (campaign && appendBannerCampaignNotification(signup, component, campaign))
      changed = true;
  }
  return changed;
};
const recordBadgeStageUnlocksForSignup = (data, signup, notify) => {
  const state = signup.bannerNotificationState;
  const observed = new Set(state.observedUnlocks);
  let changed = false;
  for (const badge of data.badges || []) {
    const progress = badgeProgressFor(data, signup, badge);
    if (!progress.unlocked) continue;
    const previousStage = Math.max(
      state.observedBadgeStages[badge.id] || 0,
      observed.has(`badges:${badge.id}`) ? 1 : 0,
    );
    const currentStage = progress.stageIndex + 1;
    if (currentStage <= previousStage) continue;
    if (notify) {
      for (let stage = previousStage + 1; stage <= currentStage; stage++) {
        state.notifications.push({
          id: crypto.randomUUID(),
          category: 'badges',
          componentId: badge.id,
          title: `You unlocked a new stage of ${badge.name}`,
          kind: 'badge-stage',
          description: '',
          campaignId: '',
          poseId: '',
          createdAt: new Date().toISOString(),
          read: false,
        });
        state.notifications = state.notifications.slice(-MAX_BANNER_NOTIFICATIONS);
      }
    }
    state.observedBadgeStages[badge.id] = currentStage;
    changed = true;
  }
  return changed;
};
function sanitize(d) {
  if (!d || typeof d !== 'object') throw new Error('bad data');
  const s = d.site && typeof d.site === 'object' ? d.site : {};
  const site = {
    season: str(s.season, 40),
    activeSeason: s.activeSeason === 'season2' ? 'season2' : 'season1',
    discord: okUrl(s.discord),
    twitchUrl: normalizeTwitchUrl(s.twitchUrl),
    iceCap: num(s.iceCap, Number.MAX_SAFE_INTEGER),
    teamCap: num(s.teamCap, Number.MAX_SAFE_INTEGER),
    podiumStat: normalizePodiumStat(s.podiumStat),
    statsPointRequirements: normalizeStatsPointRequirements(s.statsPointRequirements),
    draftCountdown: normalizeDraftCountdown(s.draftCountdown),
  };
  const normalizeTeams = source => (Array.isArray(source) ? source : []).slice(0, 64).map(t => ({
    id: str(t.id, 40) || crypto.randomUUID(),
    name: str(t.name, 40) || 'Unnamed team',
    short: str(t.short, 4).toUpperCase().replace(/[^A-Z0-9]/g, ''),
    color: /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : '#c8102e',
    logo: okImage(t.logo) ? t.logo : '',
    photo: okImage(t.photo) ? t.photo : '',
    standingsPointsAdjustment: Number.isSafeInteger(t.standingsPointsAdjustment) &&
      Math.abs(t.standingsPointsAdjustment) <= 1000000
      ? t.standingsPointsAdjustment
      : 0,
    captainSignupId: str(t.captainSignupId, 40),
    assistantCaptainSignupId: str(t.assistantCaptainSignupId, 40),
    slug: str(t.slug, 40),
  }));
  const teams = normalizeTeams(d.teams);
  const season2Teams = normalizeTeams(Array.isArray(d.season2Teams) ? d.season2Teams : d.teams);
  if (!Array.isArray(d.season2Teams)) teams.forEach(team => { team.captainSignupId = ''; });
  normalizeTeamSlugs(teams);
  normalizeTeamSlugs(season2Teams);
  const ids = new Set(teams.map(t => t.id));
  const season2Ids = new Set(season2Teams.map(team => team.id));
  const normalizeSeason2TeamIds = value => [...new Set((Array.isArray(value) ? value : [])
    .slice(0, 100)
    .map(teamId => str(teamId, 40))
    .filter(teamId => season2Ids.has(teamId)))];
  const normalizeRounds = source => (Array.isArray(source) ? source : []).slice(0, 100).map(r => {
    const name = str(r.name, 40) || 'Round';
    return {
      id: str(r.id, 40) || crypto.randomUUID(),
      name,
      playoffStage: normalizePlayoffStage({ ...r, name }),
      scheduleWindowStart: r.scheduleWindowStart && validScheduleDate(r.scheduleWindowStart)
        ? r.scheduleWindowStart : '',
      scheduleWindowEnd: r.scheduleWindowEnd && validScheduleDate(r.scheduleWindowEnd)
        ? r.scheduleWindowEnd : '',
    };
  });
  const rounds = normalizeRounds(d.rounds);
  const season2Rounds = normalizeRounds(d.season2Rounds);
  const players = (Array.isArray(d.players) ? d.players : []).slice(0, 5000).filter(p => !p.team || ids.has(p.team)).map(p => ({
    id: str(p.id, 40) || crypto.randomUUID(),
    signupId: str(p.signupId, 40),
    name: str(p.name, 40) || 'Player', team: ids.has(p.team) ? p.team : '',
    role: p.role === 'goalie' ? 'goalie' : 'skater',
    number: str(p.number, 3).replace(/[^0-9]/g, ''),
    discord: str(p.discord, 80),
    steam: steamProfile(p.steam),
    hours: num(p.hours, 100000),
    signupPosition: ['Goalie', 'Attacker', 'Defender', 'Flexible'].includes(p.signupPosition) ? p.signupPosition : '',
    captain: ['Yes', 'No', 'Maybe'].includes(p.captain) ? p.captain : '',
    photo: okImage(p.photo) ? p.photo : '',
    ...signupValues(p),
  }));
  const pids = new Set(players.map(p => p.id));
  const pid = v => pids.has(v) ? v : '';
  const normalizeMatches = (source, matchRounds, teamIds) => {
    const roundIds = new Set(matchRounds.map(round => round.id));
    return (Array.isArray(source) ? source : []).slice(0, 2000).filter(m => teamIds.has(m.a) && teamIds.has(m.b) && m.a !== m.b).map(m => {
      // Playoff stages can use up to seven games; the standings logic applies the round's limit.
      const games = (Array.isArray(m.games) ? m.games : []).slice(0, 7).map(g => ({ as: score(g && g.as), bs: score(g && g.bs) }));
      // goal log: g = game index, t = 'a'/'b', n = which goal of that team in that game
      // a goal can't be past the score, and empty slots aren't stored
      const seen = new Set();
      const goals = (Array.isArray(m.goals) ? m.goals : []).slice(0, 300).map(x => ({
        g: num(x && x.g, 6), t: x && x.t === 'b' ? 'b' : 'a', n: num(x && x.n, 98),
        s: pid(x && x.s), a1: pid(x && x.a1), a2: pid(x && x.a2),
      })).filter(x => {
        const game = games[x.g], max = game ? (x.t === 'a' ? game.as : game.bs) || 0 : 0;
        const key = x.g + x.t + x.n;
        if (x.n >= max || seen.has(key) || !(x.s || x.a1 || x.a2)) return false;
        seen.add(key); return true;
      }).map(x => {
        if (x.a1 === x.s) x.a1 = '';
        if (x.a2 === x.s || x.a2 === x.a1) x.a2 = '';
        if (!x.a1 && x.a2) { x.a1 = x.a2; x.a2 = ''; }
        return x;
      });
      return {
        id: str(m.id, 40) || crypto.randomUUID(),
        date: str(m.date, 25), a: m.a, b: m.b,
        round: roundIds.has(m.round) ? m.round : '',
        games, goals,
        ...(Number.isSafeInteger(m.pointsA) && m.pointsA >= 0 && m.pointsA <= 1000
          ? { pointsA: m.pointsA }
          : {}),
        ...(Number.isSafeInteger(m.pointsB) && m.pointsB >= 0 && m.pointsB <= 1000
          ? { pointsB: m.pointsB }
          : {}),
      };
    });
  };
  const matches = normalizeMatches(d.matches, rounds, ids);
  const season2Matches = normalizeMatches(d.season2Matches, season2Rounds, season2Ids);
  const news = (Array.isArray(d.news) ? d.news : []).slice(0, 300).map(n => ({
    id: str(n.id, 40) || crypto.randomUUID(),
    title: str(n.title, 120) || 'Untitled',
    body: String(n.body ?? '').trim().slice(0, 4000),
    date: /^\d{4}-\d{2}-\d{2}$/.test(n.date) ? n.date : new Date().toISOString().slice(0, 10),
    pinned: !!n.pinned,
  }));
  const rules = (Array.isArray(d.rules) ? d.rules : []).slice(0, 100).map(r => ({
    id: str(r.id, 40) || crypto.randomUUID(),
    title: str(r.title, 120) || 'Rule',
    body: String(r.body ?? '').trim().slice(0, 4000),
  }));
  const signups = (Array.isArray(d.signups) ? d.signups : []).slice(0, 5000).map(p => ({
    id: str(p.id, 40) || crypto.randomUUID(),
    discord: str(p.discord, 80),
    steam: steamProfile(p.steam),
    steamId: /^\d{17}$/.test(String(p.steamId || '')) ? String(p.steamId) : '',
    name: str(p.name, 40),
    hours: num(p.hours, 100000),
    position: ['Goalie', 'Attacker', 'Defender', 'Flexible'].includes(p.position) ? p.position : '',
    captain: ['Yes', 'No', 'Maybe'].includes(p.captain) ? p.captain : 'No',
    europeanLeagueAcknowledgement: p.europeanLeagueAcknowledgement === true,
    team: season2Ids.has(p.team) ? p.team : '',
    photo: okImage(p.photo) ? p.photo : '',
    cardArtwork: okImage(p.cardArtwork) ? p.cardArtwork : '',
    badgeSlots: Array.isArray(p.badgeSlots) ? p.badgeSlots.slice(0, 3).map(id => str(id, 40)) : [],
    bannerConfig: sanitizeBannerConfig({
      ...(p.bannerConfig && typeof p.bannerConfig === 'object' ? p.bannerConfig : {}),
      equippedStats: Array.isArray(p.bannerConfig && p.bannerConfig.equippedStats)
        && (p.bannerConfig.equippedStats.length || Object.prototype.hasOwnProperty.call(p.bannerConfig, 'equippedStats'))
        ? p.bannerConfig.equippedStats
        : ['Goals', 'Assists', 'Saves'],
    }),
    bannerNotificationState: sanitizeBannerNotificationState(p.bannerNotificationState),
    ...signupValues(p),
    pugOnly: p.pugOnly === true,
    ...(Number.isSafeInteger(p.registeredAt) && p.registeredAt > 0 ? { registeredAt: p.registeredAt } : {}),
  })).filter(p => p.name && (p.discord || p.pugOnly));
  const signupIds = new Set(signups.map(signup => signup.id));
  const bannedSteamIds = [...new Set((Array.isArray(d.bannedSteamIds) ? d.bannedSteamIds : [])
    .map(value => String(value || '').trim())
    .filter(value => /^\d{17}$/.test(value)))];
  const playerListExclusions = [...new Set((Array.isArray(d.playerListExclusions) ? d.playerListExclusions : [])
    .map(value => str(value, 40))
    .filter(value => signupIds.has(value)))];
  const playerIds = new Set(players.map(player => player.id));
  const season1PlayerIds = [...new Set((Array.isArray(d.season1PlayerIds) ? d.season1PlayerIds : [])
    .map(value => str(value, 40))
    .filter(value => playerIds.has(value)))];
  const playerGroupIds = new Set();
  const playerGroups = (Array.isArray(d.playerGroups) ? d.playerGroups : []).slice(0, 100).map(source => {
    if (!source || typeof source !== 'object') return null;
    const id = str(source.id, 40) || crypto.randomUUID();
    if (playerGroupIds.has(id) || MHL_PRO_PLAYER_GROUP_IDS.has(id)) return null;
    playerGroupIds.add(id);
    const memberIds = new Set();
    const groupPlayerIds = (Array.isArray(source.playerIds) ? source.playerIds : [])
      .slice(0, 5000)
      .map(value => str(value, 40))
      .filter(value => playerIds.has(value) && !memberIds.has(value) && memberIds.add(value));
    return {
      id,
      name: str(source.name, 80) || 'Player group',
      playerIds: groupPlayerIds,
    };
  }).filter(Boolean);
  const validPlayerGroupIds = new Set([
    ...playerGroups.map(group => group.id),
    ...MHL_PRO_PLAYER_GROUP_IDS,
  ]);
  const normalizePlayerGroupIds = value => [...new Set((Array.isArray(value) ? value : [])
    .slice(0, 100)
    .map(groupId => str(groupId, 40))
    .filter(groupId => validPlayerGroupIds.has(groupId)))];
  const rawBannerDefaults = d.bannerDefaults && typeof d.bannerDefaults === 'object'
    ? d.bannerDefaults : {};
  const badgeIds = new Set();
  const badges = (Array.isArray(d.badges) ? d.badges : []).slice(0, 500).map(badge => {
    const source = badge && typeof badge === 'object' ? badge : {};
    const id = str(source.id, 40) || crypto.randomUUID();
    if (badgeIds.has(id)) return null;
    badgeIds.add(id);
    const manualIds = new Set();
    const manualPlayerIds = (Array.isArray(source.manualPlayerIds) ? source.manualPlayerIds : [])
      .slice(0, 5000)
      .map(value => str(value, 40))
      .filter(value => signupIds.has(value) && !manualIds.has(value) && manualIds.add(value));
    const legacyStage = {
      description: source.description,
      image: source.image,
      requirements: source.requirements,
      requireAllStats: source.requireAllStats,
    };
    const sourceStages = Array.isArray(source.stages) && source.stages.length
      ? source.stages.slice(0, 20)
      : [legacyStage];
    const stages = sourceStages.map(stageSource => {
      const stage = stageSource && typeof stageSource === 'object' ? stageSource : {};
      return {
        description: str(stage.description, 240),
        image: okBadgeImage(stage.image) ? stage.image : '',
        requirements: badgeRequirementsFor(stage.requirements),
        requireAllStats: stage.requireAllStats !== false,
      };
    });
    const firstStage = stages[0];
    return {
      id,
      name: str(source.name, 80) || 'Badge',
      description: firstStage.description,
      finalDescription: str(source.finalDescription, 240),
      ...sanitizeBannerItemNotification(source),
      image: firstStage.image,
      scale: Math.max(0.1, Math.min(5, Number.isFinite(Number(source.scale)) ? Number(source.scale) : 1)),
      requirements: firstStage.requirements,
      requireAllStats: firstStage.requireAllStats,
      stages,
      allPlayers: !!source.allPlayers,
      season1Players: !!source.season1Players,
      season2Players: !!source.season2Players,
      season2TeamIds: normalizeSeason2TeamIds(source.season2TeamIds),
      playerGroupIds: normalizePlayerGroupIds(source.playerGroupIds),
      manualPlayerIds,
    };
  }).filter(Boolean);
  const poseRequirementKeys = [
    'goals', 'volleyGoals', 'assists', 'saves', 'wins', 'losses',
    'stickSaves', 'bodySaves', 'passes', 'gamesPlayed', 'shots',
    'goalPercentage', 'savePercentage', 'goalieGames', 'skaterGames', 'points', 'gamesScoredIn',
    'gamesWith3Goals', 'gamesWith5Goals', 'gamesWith10Goals',
    'gamesWith100PercentGoalPercentage', 'gamesWith100PercentSavePercentage', 'gamesWith10Saves',
    'gamesWith20Saves', 'gamesWith30Saves', 'pugMmr',
  ];
  const poseIds = new Set();
  const bannerPoses = (Array.isArray(d.bannerPoses) ? d.bannerPoses : []).slice(0, 100).map(source => {
    if (!source || typeof source !== 'object') return null;
    const id = str(source.id, 40) || crypto.randomUUID();
    if (poseIds.has(id)) return null;
    poseIds.add(id);
    const requirements = source.requirements && typeof source.requirements === 'object'
      ? source.requirements : {};
    const manualIds = new Set();
    const manualPlayerIds = (Array.isArray(source.manualPlayerIds) ? source.manualPlayerIds : [])
      .slice(0, 5000)
      .map(value => str(value, 40))
      .filter(value => signupIds.has(value) && !manualIds.has(value) && manualIds.add(value));
    return {
      id,
      name: str(source.name, 80) || 'Pose',
      ...sanitizeBannerItemNotification(source),
      previewImage: okSpriteImage(source.previewImage) ? source.previewImage : '',
      requirements: Object.fromEntries(poseRequirementKeys.map(key =>
        [key, num(requirements[key], Number.MAX_SAFE_INTEGER)])),
      requireAllStats: source.requireAllStats !== false,
      allPlayers: !!source.allPlayers,
      season1Players: !!source.season1Players,
      season2Players: !!source.season2Players,
      season2TeamIds: normalizeSeason2TeamIds(source.season2TeamIds),
      playerGroupIds: normalizePlayerGroupIds(source.playerGroupIds),
      manualPlayerIds,
    };
  }).filter(Boolean);
  let defaultPose = bannerPoses.find(pose => pose.name.toLowerCase() === 'default')
    || bannerPoses.find(pose => pose.id === 'default')
    || bannerPoses.find(pose => pose.id === str(rawBannerDefaults.poseId, 40));
  if (!defaultPose) {
    defaultPose = {
      id: poseIds.has('default') ? crypto.randomUUID() : 'default',
      name: 'Default',
      previewImage: '',
      requirements: Object.fromEntries(poseRequirementKeys.map(key => [key, 0])),
      requireAllStats: true,
      allPlayers: true,
      season1Players: false,
      season2Players: false,
      season2TeamIds: [],
      playerGroupIds: [],
      manualPlayerIds: [],
    };
    bannerPoses.unshift(defaultPose);
    poseIds.add(defaultPose.id);
  }
  const dimension = value => {
    const number = Number(value);
    return Number.isSafeInteger(number) && number > 0 && number <= 10000 ? number : 0;
  };
  const normalizeSpriteCollection = (key, signupIds, poseIndependent = false) => {
    const byId = new Set();
    return (Array.isArray(d[key]) ? d[key] : []).slice(0, 500).map(source => {
      if (!source || typeof source !== 'object') return null;
      const id = str(source.id, 40) || crypto.randomUUID();
      if (byId.has(id)) return null;
      byId.add(id);
      const requirements = source.requirements && typeof source.requirements === 'object'
        ? source.requirements : {};
      const manualIds = new Set();
      const manualPlayerIds = (Array.isArray(source.manualPlayerIds) ? source.manualPlayerIds : [])
        .slice(0, 5000)
        .map(value => str(value, 40))
        .filter(value => signupIds.has(value) && !manualIds.has(value) && manualIds.add(value));
      return {
        id,
        name: str(source.name, 80) || 'Sprite',
        ...sanitizeBannerItemNotification(source),
        poseId: poseIndependent ? '' : poseIds.has(str(source.poseId, 40)) ? str(source.poseId, 40) : defaultPose.id,
        description: str(source.description, 240),
        image: okSpriteImage(source.image) ? source.image : '',
        naturalWidth: dimension(source.naturalWidth),
        naturalHeight: dimension(source.naturalHeight),
        transform: sanitizeCanvasTransform(source.transform, { x: 334, y: 510, scale: 1 }),
        requirements: badgeRequirementsFor(requirements),
        requireAllStats: source.requireAllStats !== false,
        allPlayers: !!source.allPlayers,
        season1Players: !!source.season1Players,
        season2Players: !!source.season2Players,
        season2TeamIds: normalizeSeason2TeamIds(source.season2TeamIds),
        playerGroupIds: normalizePlayerGroupIds(source.playerGroupIds),
        manualPlayerIds,
      };
    }).filter(Boolean);
  };
  const bannerSprites = normalizeSpriteCollection('bannerSprites', signupIds);
  const backgroundSprites = normalizeSpriteCollection('backgroundSprites', signupIds);
  const helmetSprites = normalizeSpriteCollection('helmetSprites', signupIds);
  const torsoSprites = normalizeSpriteCollection('torsoSprites', signupIds);
  const stickSprites = normalizeSpriteCollection('stickSprites', signupIds);
  const puckSprites = normalizeSpriteCollection('puckSprites', signupIds);
  const borderSprites = normalizeSpriteCollection('borderSprites', signupIds, true);
  const bannerLayerIds = new Set();
  const bannerLayers = (Array.isArray(d.bannerLayers) ? d.bannerLayers : []).slice(0, 50).map(source => {
    if (!source || typeof source !== 'object') return null;
    const id = str(source.id, 40) || crypto.randomUUID();
    if (bannerLayerIds.has(id)) return null;
    bannerLayerIds.add(id);
    return {
      id,
      name: str(source.name, 80) || 'New layer',
      image: okSpriteImage(source.image) ? source.image : '',
      naturalWidth: dimension(source.naturalWidth),
      naturalHeight: dimension(source.naturalHeight),
      transform: sanitizeCanvasTransform(source.transform, { x: 334, y: 510, scale: 1 }),
    };
  }).filter(Boolean);
  const presentRewardData = {
    badges, bannerPoses, helmetSprites, torsoSprites, stickSprites, borderSprites,
  };
  const normalizePresentChoice = source => {
    const config = source && typeof source === 'object' ? source : {};
    const rewardType = str(config.rewardType, 40);
    const rewardId = str(config.rewardId, rewardType === 'reskins' ? 80 : 40);
    const reward = christmasPresentRewardFor(presentRewardData, rewardType, rewardId);
    return {
      message: str(config.message, 120) || 'A Christmas present for you',
      previewImage: okSpriteImage(config.previewImage) ? config.previewImage : '',
      rewardType: reward ? rewardType : '',
      rewardId: reward ? rewardId : '',
    };
  };
  const christmasPresent = normalizePresentChoice(d.christmasPresent);
  const presentSendIds = new Set();
  const christmasPresentSends = (Array.isArray(d.christmasPresentSends)
    ? d.christmasPresentSends : []).slice(0, 1000).map(source => {
    if (!source || typeof source !== 'object') return null;
    const id = str(source.id, 40) || crypto.randomUUID();
    if (presentSendIds.has(id)) return null;
    presentSendIds.add(id);
    const present = normalizePresentChoice(source);
    if (!present.previewImage || !present.rewardType) return null;
    const openedPlayerIds = [...new Set((Array.isArray(source.openedPlayerIds)
      ? source.openedPlayerIds : [])
      .map(value => str(value, 40))
      .filter(value => signupIds.has(value)))];
    const openedIds = new Set(openedPlayerIds);
    const pendingPlayerIds = [...new Set((Array.isArray(source.pendingPlayerIds)
      ? source.pendingPlayerIds : [])
      .map(value => str(value, 40))
      .filter(value => signupIds.has(value) && !openedIds.has(value)))];
    return {
      id,
      ...present,
      pendingPlayerIds,
      openedPlayerIds,
      sentAt: Number.isSafeInteger(source.sentAt) && source.sentAt > 0
        ? source.sentAt : 0,
    };
  }).filter(Boolean);
  const validBadgeIds = new Set([...badges.map(badge => badge.id), 'mhl-level']);
  const rawDefaults = rawBannerDefaults;
  const findSpriteId = (items, id) => items.some(item => item.id === id) ? str(id, 40) : '';
  const validLayerKeys = new Set([
    'background', 'badges', 'stick', 'torso', 'puck', 'helmet', 'border',
    ...bannerLayers.map(layer => 'custom:' + layer.id),
  ]);
  const layerOrderIds = new Set();
  const layerOrder = (Array.isArray(rawDefaults.layerOrder) ? rawDefaults.layerOrder : [])
    .slice(0, 57)
    .map(value => str(value, 60))
    .filter(value => validLayerKeys.has(value) && !layerOrderIds.has(value) && layerOrderIds.add(value));
  if (!layerOrder.includes('border')) layerOrder.unshift('border');
  const bannerDefaults = {
    badge: validBadgeIds.has(rawDefaults.badge) ? str(rawDefaults.badge, 40) : '',
    banner: findSpriteId(bannerSprites, rawDefaults.banner),
    poseId: defaultPose.id,
    background: findSpriteId(backgroundSprites, rawDefaults.background),
    helmet: findSpriteId(helmetSprites, rawDefaults.helmet),
    torso: findSpriteId(torsoSprites, rawDefaults.torso),
    stick: findSpriteId(stickSprites, rawDefaults.stick),
    puck: findSpriteId(puckSprites, rawDefaults.puck),
    border: findSpriteId(borderSprites, rawDefaults.border),
    badgeTransforms: Array.isArray(rawDefaults.badgeTransforms)
      ? rawDefaults.badgeTransforms.slice(0, 3).map(transform => sanitizeCanvasTransform(transform, { x: 50, y: 180, scale: 1 }))
      : [],
    statTransforms: Array.isArray(rawDefaults.statTransforms)
      ? rawDefaults.statTransforms.slice(0, 3).map(transform => sanitizeCanvasTransform(transform, { x: 50, y: 760, scale: 1 }))
      : [],
    statValueTransforms: Array.isArray(rawDefaults.statValueTransforms)
      ? rawDefaults.statValueTransforms.slice(0, 3).map(transform => sanitizeCanvasTransform(transform, { x: 50, y: 803, scale: 1 }))
      : [],
    playerNameTransform: sanitizeCanvasTransform(rawDefaults.playerNameTransform, { x: 424.5, y: 45, scale: 1 }),
    playerValueTransform: sanitizeCanvasTransform(rawDefaults.playerValueTransform, { x: 50, y: 120, scale: 1 }),
    layerOrder,
    canvasVersion: Number.isSafeInteger(Number(rawDefaults.canvasVersion)) ? Number(rawDefaults.canvasVersion) : 0,
  };
  const achievementConfig = normalizeAchievementConfig(d.achievementConfig, {
    badges: new Set(badges.map(item => item.id)),
    bannerPoses: new Set(bannerPoses.map(item => item.id)),
    bannerSprites: new Set(bannerSprites.map(item => item.id)),
    backgroundSprites: new Set(backgroundSprites.map(item => item.id)),
    helmetSprites: new Set(helmetSprites.map(item => item.id)),
    torsoSprites: new Set(torsoSprites.map(item => item.id)),
    stickSprites: new Set(stickSprites.map(item => item.id)),
    puckSprites: new Set(puckSprites.map(item => item.id)),
    borderSprites: new Set(borderSprites.map(item => item.id)),
  });
  signups.forEach(signup => {
    const config = signup.bannerConfig;
    if (config.poseReskins)
      config.poseReskins = Object.fromEntries(Object.entries(config.poseReskins).filter(([poseId]) => poseIds.has(poseId)));
    if (!poseIds.has(config.poseId))
      Object.assign(config, config.poseReskins && config.poseReskins[defaultPose.id], { poseId: defaultPose.id });
    signup.badgeSlots = [0, 1, 2].map(index => {
      const badgeId = signup.badgeSlots[index] || '';
      return validBadgeIds.has(badgeId) ? badgeId : '';
    });
  });
  const linkedSignupIds = new Set();
  for (const player of players) {
    if (!signupIds.has(player.signupId) || linkedSignupIds.has(player.signupId)) player.signupId = '';
    else linkedSignupIds.add(player.signupId);
  }
  const captains = new Set();
  for (const team of season2Teams) {
    if (!signupIds.has(team.captainSignupId) || captains.has(team.captainSignupId)) team.captainSignupId = '';
    else captains.add(team.captainSignupId);
  }
  assignCaptainTeamMemberships({ season2Teams, signups });
  const assistantCaptains = new Set();
  for (const team of season2Teams) {
    const assistant = signups.find(signup => signup.id === team.assistantCaptainSignupId);
    if (!assistant || assistant.team !== team.id || captains.has(assistant.id) ||
        assistantCaptains.has(assistant.id)) {
      team.assistantCaptainSignupId = '';
    } else {
      assistantCaptains.add(assistant.id);
    }
  }
  const draft = normalizeDraft(d.draft, season2Teams, signups);
  const signupById = new Map(signups.map(signup => [signup.id, signup]));
  if (draft.active)
    draft.picks.forEach(pick => { signupById.get(pick.signupId).team = pick.teamId; });
  syncSignupPlayers({ players, signups });
  const leagueTransferRequests = normalizeTransferRequests({
    season2Teams,
    signups,
    leagueTransferRequests: d.leagueTransferRequests,
  });
  return {
    site, teams, season2Teams, rounds, matches, season2Rounds, season2Matches, players, news, rules, signups, badges, draft, leagueTransferRequests,
    bannedSteamIds, playerListExclusions, season1PlayerIds, playerGroups,
    bannerPoses, bannerSprites, backgroundSprites, helmetSprites, torsoSprites, stickSprites, puckSprites, borderSprites,
    bannerLayers, bannerDefaults, achievementConfig,
    christmasPresent, christmasPresentSends,
    mhlPro: normalizeMhlPro(d.mhlPro),
    trackedStatsMigrationVersion: num(d.trackedStatsMigrationVersion),
  };
}

// team pages
const slugify = s => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
const normalizeTeamSlugs = teams => {
  const seenSlugs = new Set();
  for (const team of teams) {
    if (!team || typeof team !== 'object') continue;
    const base = slugify(team.slug) || slugify(team.name) || 'team';
    let slug = base, suffixNumber = 2;
    while (seenSlugs.has(slug)) {
      const suffix = '-' + suffixNumber++;
      slug = base.slice(0, 40 - suffix.length) + suffix;
    }
    seenSlugs.add(slug);
    team.slug = slug;
  }
};
const escHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// by slug, or by id (old links)
const findTeam = (teams, seg) => teams.find(team => team.slug === seg) || teams.find(team => team.id === seg);

function teamPageHtml(req, team, season = 'season1') {
  const html = fs.readFileSync(path.join(DIR, 'team.html'), 'utf8');
  const host = String(req.headers.host || '');
  const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
  const origin = /^[a-z0-9.:-]+$/i.test(host) ? `${proto}://${host}` : '';
  if (!team) {   // unknown team -> not found page, noindex
    return html.replace(/<title>[^<]*<\/title>/, '<title>Team not found | MHL</title>')
      .replace('</head>', '<meta name="robots" content="noindex"><script>window.__MHL_404=1</script></head>');
  }
  const url = `${origin}/team/${team.slug}${season === 'season2' ? '?season=season2' : ''}`;
  const title = `${team.name} | MHL${season === 'season2' ? ' Season 2' : ''}`;
  const desc = `${team.name} in the ${season === 'season2' ? 'Season 2' : 'Miniature Hockey League'}: record, roster, results and upcoming matches.`;
  const logo = findLogo();
  const image = origin && (team.logo || logo) ? origin + (team.logo || logo.url) : '';
  const extra = [
    origin ? `<link rel="canonical" href="${escHtml(url)}">` : '',
    origin ? `<meta property="og:url" content="${escHtml(url)}">` : '',
    image ? `<meta property="og:image" content="${escHtml(image)}">` : '',
    '<meta property="og:site_name" content="Miniature Hockey League">',
    '<meta name="twitter:card" content="summary">',
  ].join('');
  return html
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escHtml(title)}</title>`)
    .replace(/<meta name="description"[^>]*>/, () => `<meta name="description" content="${escHtml(desc)}">`)
    .replace(/<meta property="og:title"[^>]*>/, () => `<meta property="og:title" content="${escHtml(title)}">`)
    .replace(/<meta property="og:description"[^>]*>/, () => `<meta property="og:description" content="${escHtml(desc)}">`)
    .replace('</head>', () => extra + '</head>');
}

const cloneSandboxData = data => JSON.parse(JSON.stringify(data));
const writeData = d => {
  assignCaptainTeamMemberships(d);
  const sandbox = currentSandbox();
  if (sandbox) {
    sandbox.data = cloneSandboxData(d);
    return;
  }
  writeFileAtomically(DATA_FILE, JSON.stringify(d, null, 2));
};
const readData = () => {
  const sandbox = currentSandbox();
  const stored = sandbox
    ? cloneSandboxData(sandbox.data)
    : JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
  const data = { ...EMPTY, ...stored };
  data.mhlPro = normalizeMhlPro(stored.mhlPro);
  data.playerAchievementProgress = stored.playerAchievementProgress
    && typeof stored.playerAchievementProgress === 'object'
    && !Array.isArray(stored.playerAchievementProgress)
    ? stored.playerAchievementProgress : {};
  data.achievementConfig = normalizeAchievementConfig(
    stored.achievementConfig,
    achievementComponentIdsFor(data),
  );
  let changed = false;
  for (const signup of Array.isArray(data.signups) ? data.signups : []) {
    if (!signup || typeof signup !== 'object') continue;
    if (!Object.prototype.hasOwnProperty.call(signup, 'permanentBannerComponentIds')) continue;
    delete signup.permanentBannerComponentIds;
    changed = true;
  }
  if (!Array.isArray(stored.season2Teams)) {
    const teams = Array.isArray(stored.teams) ? stored.teams : [];
    data.season2Teams = teams.map(team => ({ ...team }));
    data.teams = teams.map(team => ({ ...team, captainSignupId: '' }));
    changed = true;
  }
  normalizeTeamSlugs(data.teams);
  normalizeTeamSlugs(data.season2Teams);
  if (assignCaptainTeamMemberships(data)) changed = true;
  if (migrateTrackedStats(data)) changed = true;
  if (ensureTrackedGameNumbers(data)) changed = true;
  if (!Array.isArray(data.leagueTransferRequests)) {
    data.leagueTransferRequests = [];
    changed = true;
  }
  if (changed) writeData(data);
  return data;
};
const createSandboxSession = () => {
  const token = crypto.randomBytes(32).toString('hex');
  const sandbox = {
    token,
    expiresAt: Date.now() + SANDBOX_SESSION_MS,
    featurePreview: true,
    data: JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')),
    accounts: { captains: [] },
    accountsById: new Map(),
    uploads: new Map(),
  };
  const data = sandboxContext.run(sandbox, () => readData());
  data.signups = Array.isArray(data.signups) ? data.signups : [];
  data.season2Teams = Array.isArray(data.season2Teams) ? data.season2Teams : [];
  data.site = { ...EMPTY.site, ...(data.site || {}) };
  data.site.teamCap = Math.max(1000000, Math.min(200000000, Number(data.site.teamCap) || 65000000));
  while (data.season2Teams.length < 6) {
    const number = data.season2Teams.length + 1;
    data.season2Teams.push({
      id: `sandbox-team-${number}-${token.slice(0, 6)}`,
      name: `Sandbox Team ${number}`,
      short: `S${number}`,
      color: ['#347c70', '#47659d', '#a34d78', '#53853d', '#626a84', '#ad683a'][number - 1],
      logo: '',
      photo: '',
      captainSignupId: '',
      slug: `sandbox-team-${number}-${token.slice(0, 6)}`,
    });
  }
  data.season2Teams.forEach(team => { team.captainSignupId = ''; });
  const usedSteamIds = new Set(data.signups.map(signup => signupSteamId(signup)).filter(Boolean));
  let nextSteamId = 76561199900000000n;
  const makeSignup = (id, name, captain, value) => {
    while (usedSteamIds.has(String(nextSteamId))) nextSteamId++;
    const steamId = String(nextSteamId++);
    usedSteamIds.add(steamId);
    const signupId = `sandbox-${token.slice(0, 8)}-${id}`;
    return {
      id: signupId,
      discord: name,
      steam: `https://steamcommunity.com/profiles/${steamId}`,
      steamId,
      name,
      hours: 500,
      position: 'Flexible',
      captain: captain ? 'Yes' : 'No',
      europeanLeagueAcknowledgement: true,
      team: '',
      photo: '',
      cardArtwork: '',
      skaterValue: value,
      goalieValue: value,
      bannerConfig: sanitizeBannerConfig({ poseId: data.bannerDefaults.poseId }),
    };
  };
  for (let index = 0; index < 6; index++) {
    const name = `Sandbox Captain ${index + 1}`;
    const signup = makeSignup(`captain-${index + 1}`, name, true, 0);
    const team = data.season2Teams[index];
    signup.team = team.id;
    team.captainSignupId = signup.id;
    data.signups.push(signup);
    const account = { key: `captain-${index + 1}`, id: signup.id, name, role: 'captain', teamId: team.id };
    sandbox.accounts.captains.push(account);
    sandbox.accountsById.set(signup.id, account);
  }
  normalizeTeamSlugs(data.season2Teams);
  const previousDraft = normalizeDraft(data.draft, data.season2Teams, data.signups);
  const order = previousDraft.order.filter(teamId =>
    teamId && data.season2Teams.some(team => team.id === teamId));
  for (const team of data.season2Teams)
    if (!order.includes(team.id)) order.push(team.id);
  data.draft = { ...previousDraft, order, manualOrder: true };
  syncSignupPlayers(data);
  sandboxContext.run(sandbox, () => writeData(data));
  sandboxSessions.set(token, sandbox);
  while (sandboxSessions.size > 20)
    sandboxSessions.delete(sandboxSessions.keys().next().value);
  return {
    token,
    accounts: sandbox.accounts,
    settings: {
      featurePreview: sandbox.featurePreview,
      showTeams: data.draft.showTeams,
      enableBuying: data.draft.enableBuying,
      draftActive: data.draft.active,
      teamCount: data.season2Teams.length > 6 ? 12 : 6,
      teamBudget: data.site.teamCap,
      firstCaptain: sandbox.accounts.captains.find(account =>
        data.season2Teams.find(team => team.id === data.draft.order[data.draft.nextIndex])?.captainSignupId === account.id
      )?.key || sandbox.accounts.captains[0].key,
    },
  };
};
const stripeObjectId = value =>
  typeof value === 'string' ? value : value && typeof value.id === 'string' ? value.id : '';
const stripeDate = seconds => {
  const timestamp = Number(seconds);
  return Number.isSafeInteger(timestamp) && timestamp > 0 && timestamp < 8_640_000_000_000
    ? new Date(timestamp * 1000).toISOString()
    : '';
};
const upsertMhlProMember = (mhlPro, subscription, fallbackMetadata = {}) => {
  const subscriptionId = stripeObjectId(subscription && subscription.id);
  if (!subscriptionId) return;
  const existing = mhlPro.members.find(member => member.subscriptionId === subscriptionId);
  const metadata = {
    ...fallbackMetadata,
    ...(subscription && subscription.metadata && typeof subscription.metadata === 'object'
      ? subscription.metadata : {}),
  };
  const tierKey = Object.prototype.hasOwnProperty.call(MHL_PRO_TIERS, metadata.mhl_pro_tier)
    ? metadata.mhl_pro_tier : existing && existing.tierKey;
  const steamId = /^\d{17}$/.test(String(metadata.mhl_pro_steam_id || ''))
    ? String(metadata.mhl_pro_steam_id)
    : existing && existing.steamId;
  const displayName = cleanMhlProDisplayName(metadata.mhl_pro_display_name) ||
    (existing && existing.displayName) || '';
  if (!tierKey || !steamId || !displayName) return;
  const status = MHL_PRO_STATUSES.has(subscription.status)
    ? subscription.status
    : existing && existing.status || 'incomplete';
  const now = new Date().toISOString();
  const member = {
    subscriptionId,
    customerId: stripeObjectId(subscription.customer) || (existing && existing.customerId) || '',
    steamId,
    signupId: str(metadata.mhl_pro_signup_id, 40) || (existing && existing.signupId) || '',
    tierKey,
    displayName,
    status,
    currentPeriodEnd: stripeDate(subscription.current_period_end) ||
      (existing && existing.currentPeriodEnd) || '',
    cancelAtPeriodEnd: subscription.cancel_at_period_end === true ||
      (subscription.cancel_at_period_end === undefined && existing && existing.cancelAtPeriodEnd === true),
    startedAt: stripeDate(subscription.created) || (existing && existing.startedAt) || now,
    updatedAt: now,
  };
  if (existing) Object.assign(existing, member);
  else mhlPro.members.push(member);
};
const processMhlProStripeEvent = event => {
  const data = readData();
  const mhlPro = normalizeMhlPro(data.mhlPro);
  if (mhlPro.processedEventIds.includes(event.id)) return;
  const object = event.data && event.data.object;
  if (event.type === 'checkout.session.completed' ||
      event.type === 'checkout.session.async_payment_succeeded') {
    if (object && object.mode === 'payment' && object.payment_status === 'paid' &&
        object.metadata && object.metadata.mhl_pro_kind === 'donation') {
      const amount = Number(object.amount_total);
      const displayName = cleanMhlProDisplayName(object.metadata.mhl_pro_display_name);
      const checkoutSessionId = str(object.id, 255);
      const paymentIntentId = stripeObjectId(object.payment_intent);
      const signupId = str(object.metadata.mhl_pro_signup_id, 40);
      if (isMhlProDonationAmount(amount) && object.currency === 'eur' &&
          displayName && checkoutSessionId &&
          !mhlPro.donations.some(donation =>
            donation.checkoutSessionId === checkoutSessionId ||
            (paymentIntentId && donation.paymentIntentId === paymentIntentId))) {
        mhlPro.donations.push({
          paymentIntentId,
          checkoutSessionId,
          customerId: stripeObjectId(object.customer),
          steamId: /^\d{17}$/.test(String(object.metadata.mhl_pro_steam_id || ''))
            ? String(object.metadata.mhl_pro_steam_id) : '',
          signupId,
          displayName,
          amount,
          currency: 'eur',
          paidAt: stripeDate(object.created) || stripeDate(event.created) || new Date().toISOString(),
        });
        addMhlProDonationTotal(mhlPro, signupId, amount);
      }
    } else if (object && object.mode === 'subscription' && object.subscription) {
      const subscriptionId = stripeObjectId(object.subscription);
      const metadata = object.metadata && typeof object.metadata === 'object' ? object.metadata : {};
      upsertMhlProMember(mhlPro, {
        id: subscriptionId,
        customer: object.customer,
        status: object.payment_status === 'paid' ? 'active' : 'incomplete',
        created: object.created,
      }, metadata);
    }
  } else if (event.type === 'customer.subscription.created' ||
      event.type === 'customer.subscription.updated' ||
      event.type === 'customer.subscription.deleted') {
    if (object) upsertMhlProMember(mhlPro, object);
  } else if (event.type === 'invoice.paid' || event.type === 'invoice.payment_failed') {
    const subscriptionId = stripeObjectId(object && object.subscription) ||
      stripeObjectId(object && object.parent && object.parent.subscription_details &&
        object.parent.subscription_details.subscription);
    const member = mhlPro.members.find(item => item.subscriptionId === subscriptionId);
    if (member) {
      member.status = event.type === 'invoice.paid' ? 'active' : 'past_due';
      member.updatedAt = new Date().toISOString();
    }
    if (event.type === 'invoice.paid') {
      const subscriptionDetails = object && object.parent && object.parent.subscription_details;
      const fallbackDetails = object && object.subscription_details;
      const metadata = subscriptionDetails && subscriptionDetails.metadata ||
        fallbackDetails && fallbackDetails.metadata || {};
      const invoiceId = stripeObjectId(object && object.id);
      const amount = Number(object && object.amount_paid);
      const steamId = member && member.steamId ||
        (/^\d{17}$/.test(String(metadata.mhl_pro_steam_id || ''))
          ? String(metadata.mhl_pro_steam_id) : '');
      const signupId = member && member.signupId || str(metadata.mhl_pro_signup_id, 40);
      const displayName = cleanMhlProDisplayName(
        member && member.displayName || metadata.mhl_pro_display_name);
      if (invoiceId && subscriptionId && object && object.currency === 'eur' &&
          Number.isSafeInteger(amount) && amount > 0 &&
          amount <= MHL_PRO_CUSTOM_DONATION_MAX_AMOUNT &&
          (steamId || signupId) && displayName &&
          !mhlPro.subscriptionPayments.some(payment => payment.invoiceId === invoiceId)) {
        mhlPro.subscriptionPayments.push({
          invoiceId,
          subscriptionId,
          steamId,
          signupId,
          displayName,
          amount,
          currency: 'eur',
          paidAt: stripeDate(object.status_transitions && object.status_transitions.paid_at) ||
            stripeDate(object.created) || stripeDate(event.created) || new Date().toISOString(),
        });
        addMhlProDonationTotal(mhlPro, signupId, amount);
      }
    }
  }
  mhlPro.processedEventIds.push(str(event.id, 255));
  mhlPro.processedEventIds = mhlPro.processedEventIds.slice(-5000);
  data.mhlPro = mhlPro;
  writeData(data);
};
const createSiteBackup = () => {
  const assets = [];
  for (const fileName of fs.readdirSync(UPLOAD_DIR)) {
    if (!/^[a-f0-9]{16}\.(png|jpg|webp|gif|mp4)$/i.test(fileName)) continue;
    const filePath = path.join(UPLOAD_DIR, fileName);
    if (!fs.statSync(filePath).isFile()) continue;
    const extension = path.extname(fileName).slice(1).toLowerCase();
    assets.push({
      path: 'uploads/' + fileName,
      contentType: extension === 'mp4' ? 'video/mp4' : IMG_TYPES[extension],
      base64: fs.readFileSync(filePath).toString('base64'),
    });
  }

  const logo = findLogo();
  if (logo) {
    assets.push({
      path: path.basename(logo.file),
      contentType: logo.type,
      base64: fs.readFileSync(logo.file).toString('base64'),
    });
  }

  return {
    format: 'mhl-site-backup',
    version: 1,
    exportedAt: new Date().toISOString(),
    data: readData(),
    assets,
  };
};
const appendStatsImportLog = (data, entry) => {
  const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
  const safeText = (value, maxLength) => String(value || '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .slice(0, maxLength);
  const status = ['imported', 'duplicate', 'failed'].includes(entry.status) ? entry.status : 'failed';
  const logs = Array.isArray(data.statsImportLogs)
    ? data.statsImportLogs.filter(item => item && typeof item === 'object' && !Array.isArray(item))
    : [];
  logs.unshift({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    source: entry.source === 'sftp' ? 'sftp' : 'push',
    server: safeText(entry.server, 80),
    fileName: safeText(entry.fileName, 255),
    fileHash: /^[a-f0-9]{64}$/i.test(entry.fileHash || '') ? entry.fileHash.toLowerCase() : '',
    status,
    reportCount: count(entry.reportCount),
    eventCount: count(entry.eventCount),
    accepted: count(entry.accepted),
    credited: count(entry.credited),
    unmatched: count(entry.unmatched),
    duplicates: count(entry.duplicates),
    error: safeText(entry.error, 240),
  });
  data.statsImportLogs = logs.slice(0, MAX_STATS_IMPORT_LOGS);
};
const writeStatsImportLog = entry => {
  const data = readData();
  appendStatsImportLog(data, entry);
  writeData(data);
};
const normalizeStatsReports = rawReports => {
  if (!Array.isArray(rawReports) || rawReports.length > 10_000)
    return { error: 'The stats payload is invalid.' };

  const reports = [];
  let totalEvents = 0;
  for (const rawReport of rawReports) {
    if (!rawReport || typeof rawReport !== 'object' || Array.isArray(rawReport))
      return { error: 'The stats payload is invalid.' };

    const rawGameId = String(rawReport.gameId ?? '').trim();
    const gameId = str(rawGameId, 120);
    const target = rawReport.target === undefined ? 'pug' : rawReport.target;
    const completed = rawReport.completed === undefined ? false : rawReport.completed;
    const blueScore = rawReport.blueScore === undefined ? -1 : rawReport.blueScore;
    const redScore = rawReport.redScore === undefined ? -1 : rawReport.redScore;
    const rawPlayers = rawReport.players === undefined ? [] : rawReport.players;
    const rawPlayedAt = rawReport.playedAt == null ? '' : rawReport.playedAt;
    let playedAt = '';
    if (rawPlayedAt !== '') {
      if (typeof rawPlayedAt !== 'string' || rawPlayedAt.length > 40) {
        return { error: 'A stats report has an invalid game date.' };
      }
      const timestamp = Date.parse(rawPlayedAt);
      if (!Number.isFinite(timestamp))
        return { error: 'A stats report has an invalid game date.' };
      playedAt = new Date(timestamp).toISOString();
    }
    if (rawGameId.length > 120 || !/^[a-zA-Z0-9._:-]{1,120}$/.test(gameId) ||
        !['pug', 'season2', 'both'].includes(target) ||
        typeof completed !== 'boolean' ||
        !Number.isSafeInteger(blueScore) || blueScore < -1 || blueScore > 99 ||
        !Number.isSafeInteger(redScore) || redScore < -1 || redScore > 99 ||
        (completed && (blueScore < 0 || redScore < 0)) ||
        !Array.isArray(rawPlayers) || rawPlayers.length > 128 ||
        !Array.isArray(rawReport.events) || rawReport.events.length > 2000) {
      return { error: 'The stats payload is invalid.' };
    }

    const players = [];
    const participantSteamIds = new Set();
    for (const rawPlayer of rawPlayers) {
      const steamId = str(rawPlayer && rawPlayer.steamId, 17);
      const team = rawPlayer && rawPlayer.team;
      if (!/^\d{17}$/.test(steamId) || !['Blue', 'Red'].includes(team) ||
          participantSteamIds.has(steamId)) {
        return { error: 'A stats report has an invalid player roster.' };
      }
      participantSteamIds.add(steamId);
      players.push({ steamId, team, name: str(rawPlayer && rawPlayer.name, 80) });
    }

    totalEvents += rawReport.events.length;
    if (totalEvents > 50_000)
      return { error: 'The stats payload contains too many events.' };

    const events = [];
    for (const raw of rawReport.events) {
      const rawEventId = String((raw && raw.eventId) ?? '').trim();
      const eventId = str(rawEventId, 180);
      const type = raw && raw.type;
      if (!eventId || rawEventId.length > 180 || !eventId.startsWith(gameId + ':'))
        return { error: 'A stats event has an invalid event ID.' };

      if (type === 'goal') {
        const scorerSteamId = str(raw.scorerSteamId, 17);
        const assist1SteamId = str(raw.assist1SteamId, 17);
        const assist2SteamId = str(raw.assist2SteamId, 17);
        const volleyGoal = raw.volleyGoal === undefined ? false : raw.volleyGoal;
        if (!/^\d{17}$/.test(scorerSteamId) ||
            (assist1SteamId && !/^\d{17}$/.test(assist1SteamId)) ||
            (assist2SteamId && !/^\d{17}$/.test(assist2SteamId)) ||
            typeof volleyGoal !== 'boolean') {
          return { error: 'A goal event has an invalid Steam ID.' };
        }
        events.push({ eventId, type, scorerSteamId, assist1SteamId, assist2SteamId, volleyGoal });
      } else if (type === 'save' || type === 'stickSave' || type === 'bodySave' ||
          type === 'pass' || type === 'shots') {
        const steamId = str(raw.steamId, 17);
        const count = Number(raw.count);
        if (!/^\d{17}$/.test(steamId) || !Number.isSafeInteger(count) || count < 1 || count > 1000)
          return { error: 'A player stat event is invalid.' };
        events.push({ eventId, type, steamId, count });
      } else if (type === 'game') {
        const steamId = str(raw.steamId, 17);
        const savePercentageBasisPoints = raw.savePercentageBasisPoints === undefined
          ? -1
          : raw.savePercentageBasisPoints;
        const goalsScored = raw.goalsScored === undefined ? 0 : raw.goalsScored;
        const savesInGame = raw.savesInGame === undefined ? 0 : raw.savesInGame;
        const shotsInGame = raw.shotsInGame === undefined ? 0 : raw.shotsInGame;
        const gameWinningGoals = raw.gameWinningGoals === undefined ? 0 : raw.gameWinningGoals;
        const goalsAgainst = raw.goalsAgainst === undefined ? -1 : raw.goalsAgainst;
        const blockedShots = raw.blockedShots === undefined ? -1 : raw.blockedShots;
        const hits = raw.hits === undefined ? -1 : raw.hits;
        const takeaways = raw.takeaways === undefined ? -1 : raw.takeaways;
        const giveaways = raw.giveaways === undefined ? -1 : raw.giveaways;
        const faceoffs = raw.faceoffs === undefined ? -1 : raw.faceoffs;
        const timeOnIce = raw.timeOnIce === undefined ? -1 : raw.timeOnIce;
        const distanceSkated = raw.distanceSkated === undefined ? -1 : raw.distanceSkated;
        const role = raw.role == null ? '' : raw.role;
        if (!/^\d{17}$/.test(steamId))
          return { error: 'A game summary event has an invalid Steam ID.' };
        if (!Number.isSafeInteger(savePercentageBasisPoints) ||
            savePercentageBasisPoints < -1 || savePercentageBasisPoints > 10000)
          return { error: 'A game summary event has an invalid save-percentage value.' };
        if (!Number.isSafeInteger(goalsScored) || goalsScored < 0 || goalsScored > 1000)
          return { error: 'A game summary event has an invalid goal count.' };
        if (!Number.isSafeInteger(savesInGame) || savesInGame < 0 || savesInGame > 1000)
          return { error: 'A game summary event has an invalid save count.' };
        if (!Number.isSafeInteger(shotsInGame) || shotsInGame < 0 || shotsInGame > 1000)
          return { error: 'A game summary event has an invalid shot count.' };
        if (!Number.isSafeInteger(gameWinningGoals) || gameWinningGoals < 0 || gameWinningGoals > 1000)
          return { error: 'A game summary event has an invalid game-winning goal count.' };
        const optionalCounts = [
          goalsAgainst, blockedShots, hits, takeaways, giveaways, faceoffs,
        ];
        if (optionalCounts.some(value =>
          !Number.isSafeInteger(value) || value < -1 || value > 1000))
          return { error: 'A game summary event has an invalid tracked stat count.' };
        const optionalMeasurements = [timeOnIce, distanceSkated];
        if (optionalMeasurements.some(value =>
          !Number.isFinite(value) || value < -1 || value > 1_000_000_000))
          return { error: 'A game summary event has an invalid tracked stat measurement.' };
        if (role !== '' && role !== 'goalie' && role !== 'skater')
          return { error: 'A game summary event has an invalid role.' };
        events.push({
          eventId, type, steamId, savePercentageBasisPoints, goalsScored, savesInGame,
          shotsInGame, gameWinningGoals, goalsAgainst, blockedShots, hits, takeaways,
          giveaways, faceoffs, timeOnIce, distanceSkated, role,
        });
      } else if (type === 'statAdjustment') {
        const steamId = str(raw.steamId, 17);
        const stat = raw.stat;
        const count = Number(raw.count);
        if (!/^\d{17}$/.test(steamId) ||
            !['save', 'stickSave', 'bodySave', 'pass', 'shots'].includes(stat) ||
            !Number.isSafeInteger(count) || count < 1 || count > 1000) {
          return { error: 'A player stat adjustment event is invalid.' };
        }
        events.push({ eventId, type, steamId, stat, count });
      } else if (type === 'win' || type === 'loss') {
        const steamId = str(raw.steamId, 17);
        if (!/^\d{17}$/.test(steamId))
          return { error: 'A result event has an invalid Steam ID.' };
        events.push({ eventId, type, steamId });
      } else {
        return { error: 'A stats event has an unknown type.' };
      }
    }

    // What the game server declared. Older mods and servers that have not said send nothing.
    const matchType = ['league', 'pug'].includes(rawReport.matchType) ? rawReport.matchType : '';

    reports.push({
      gameId, playedAt, target, completed, blueScore, redScore, players, events,
      ...(matchType ? { matchType } : {}),
    });
  }

  if (totalEvents === 0)
    return { error: 'The stats payload contains no events.' };
  return { reports };
};
const ensureTrackedPlayerProfiles = (data, reports) => {
  const trackedSteamIds = new Set();
  const namesBySteamId = new Map();
  const addTrackedSteamId = steamId => {
    if (/^\d{17}$/.test(steamId)) trackedSteamIds.add(steamId);
  };
  for (const report of reports) {
    for (const player of report.players || []) {
      if (player.name && !namesBySteamId.has(player.steamId))
        namesBySteamId.set(player.steamId, player.name);
    }
    for (const event of report.events) {
      if (event.type === 'goal') {
        addTrackedSteamId(event.scorerSteamId);
        addTrackedSteamId(event.assist1SteamId);
        addTrackedSteamId(event.assist2SteamId);
      } else {
        addTrackedSteamId(event.steamId);
      }
    }
  }

  const signupBySteamId = new Map();
  const duplicateSteamIds = new Set();
  for (const signup of data.signups) {
    const steamId = signupSteamId(signup);
    if (!/^\d{17}$/.test(steamId)) continue;
    if (signupBySteamId.has(steamId)) duplicateSteamIds.add(steamId);
    else signupBySteamId.set(steamId, signup);
  }

  const newSteamIds = [];
  for (const steamId of trackedSteamIds) {
    if (duplicateSteamIds.has(steamId))
      return { error: 'Duplicate Steam accounts are linked to MHL signups.' };
    if (signupBySteamId.has(steamId) || data.bannedSteamIds.includes(steamId))
      continue;
    newSteamIds.push(steamId);
  }
  if (data.signups.length + newSteamIds.length > 5000)
    return { error: 'The player list is currently full; tracked player profiles could not be created.' };

  for (const steamId of newSteamIds) {
    const signup = {
      id: crypto.randomUUID(),
      discord: '',
      steam: `https://steamcommunity.com/profiles/${steamId}`,
      steamId,
      name: str(namesBySteamId.get(steamId), 40) || `Player ${steamId.slice(-6)}`,
      hours: 0,
      position: 'Flexible',
      captain: 'No',
      europeanLeagueAcknowledgement: false,
      team: '',
      photo: '',
      cardArtwork: '',
      skaterValue: 0,
      goalieValue: 0,
      pugOnly: true,
      bannerConfig: sanitizeBannerConfig({ poseId: data.bannerDefaults.poseId }),
    };
    data.signups.push(signup);
    signupBySteamId.set(steamId, signup);
  }

  if (newSteamIds.length > 0) syncSignupPlayers(data);
  return { changed: newSteamIds.length > 0 };
};
const applyStatsReportsToBucket = (data, reports, seasonTwo) => {
  const profileResult = ensureTrackedPlayerProfiles(data, reports);
  if (profileResult.error) return profileResult;

  const signupBySteamId = new Map();
  for (const signup of data.signups) {
    const steamId = signupSteamId(signup);
    if (!/^\d{17}$/.test(steamId)) continue;
    if (signupBySteamId.has(steamId))
      return { error: 'Duplicate Steam accounts are linked to MHL signups.' };
    signupBySteamId.set(steamId, signup);
  }

  const statsKey = seasonTwo ? 'season2PlayerStats' : 'playerStats';
  const eventIdsKey = seasonTwo ? 'season2ModStatEventIds' : 'modStatEventIds';
  const playerStats = data[statsKey] && typeof data[statsKey] === 'object'
    ? data[statsKey]
    : {};
  data[statsKey] = playerStats;
  const trackedIds = Array.isArray(data[eventIdsKey])
    ? data[eventIdsKey].filter(id => typeof id === 'string')
    : [];
  const seen = new Set(trackedIds);
  let accepted = 0;
  let ignored = 0;
  let credited = 0;
  let unmatched = 0;
  let achievementProgressChanged = false;
  const countsFor = signupId => {
    if (!Object.prototype.hasOwnProperty.call(playerStats, signupId) ||
        !playerStats[signupId] || typeof playerStats[signupId] !== 'object')
      playerStats[signupId] = emptyTrackedStats();
    return playerStats[signupId];
  };
  const signupById = new Map(data.signups.map(signup => [signup.id, signup]));

  for (const report of reports) {
    const trackGameStats = !seasonTwo || report.target === 'season2';
    recordTrackedGameReports(data, report);
    let game = null;
    const gameStatsFor = signupId => {
      if (!trackGameStats) return null;
      if (!game) game = ensureTrackedStatsGame(data, report);
      if (!game.playerStats[signupId] || typeof game.playerStats[signupId] !== 'object')
        game.playerStats[signupId] = emptyTrackedStats();
      const signup = signupById.get(signupId);
      if (signup) game.playerNames[signupId] = str(signup.name, 80);
      return game.playerStats[signupId];
    };
    const increaseForSignup = (signupId, key, amount = 1) => {
      const stats = countsFor(signupId);
      const increase = value => key === 'timeOnIce' || key === 'distanceSkated'
        ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Number(value) || 0) + amount)
        : increaseTrackedStat(value, amount);
      stats[key] = increase(stats[key]);
      const gameStats = gameStatsFor(signupId);
      if (gameStats) gameStats[key] = increase(gameStats[key]);
    };
    const decreaseForSignup = (signupId, key, amount) => {
      const stats = countsFor(signupId);
      stats[key] = Math.max(0, num(stats[key], Number.MAX_SAFE_INTEGER) - amount);
      const gameStats = gameStatsFor(signupId);
      if (gameStats)
        gameStats[key] = Math.max(0, num(gameStats[key], Number.MAX_SAFE_INTEGER) - amount);
    };

    for (const event of report.events) {
      if (seen.has(event.eventId)) {
        ignored++;
        continue;
      }
      seen.add(event.eventId);
      accepted++;

      if (event.type === 'goal') {
        let eventCredited = false;
        const scorer = signupBySteamId.get(event.scorerSteamId);
        if (scorer) {
          increaseForSignup(scorer.id, 'goals');
          if (event.volleyGoal)
            increaseForSignup(scorer.id, 'volleyGoals');
          eventCredited = true;
        }
        const creditedAssists = new Set([event.assist1SteamId, event.assist2SteamId]
          .filter(steamId => steamId && steamId !== event.scorerSteamId));
        for (const steamId of creditedAssists) {
          const signup = signupBySteamId.get(steamId);
          if (signup) {
            increaseForSignup(signup.id, 'assists');
            eventCredited = true;
          }
        }
        if (eventCredited) credited++;
        else unmatched++;
      } else if (event.type === 'save' || event.type === 'stickSave' ||
          event.type === 'bodySave' || event.type === 'pass' || event.type === 'shots') {
        const signup = signupBySteamId.get(event.steamId);
        if (signup) {
          const key = event.type === 'stickSave'
            ? 'stickSaves'
            : event.type === 'bodySave'
              ? 'bodySaves'
              : event.type === 'pass'
                ? 'passes'
                : event.type === 'shots'
                  ? 'shots'
                : 'saves';
          increaseForSignup(signup.id, key, event.count);
          credited++;
        } else unmatched++;
      } else if (event.type === 'game') {
        const signup = signupBySteamId.get(event.steamId);
        if (signup) {
          increaseForSignup(signup.id, 'gameWinningGoals', event.gameWinningGoals);
          for (const key of [
            'goalsAgainst', 'blockedShots', 'hits', 'takeaways', 'giveaways', 'faceoffs',
            'timeOnIce', 'distanceSkated',
          ]) {
            if (event[key] >= 0) increaseForSignup(signup.id, key, event[key]);
          }
          increaseForSignup(signup.id, 'gamesPlayed');
          if (event.role === 'goalie')
            increaseForSignup(signup.id, 'goalieGames');
          else if (event.role === 'skater')
            increaseForSignup(signup.id, 'skaterGames');
          if (event.goalsScored >= 1)
            increaseForSignup(signup.id, 'gamesScoredIn');
          if (event.goalsScored >= 3)
            increaseForSignup(signup.id, 'gamesWith3Goals');
          if (event.goalsScored >= 5)
            increaseForSignup(signup.id, 'gamesWith5Goals');
          if (event.goalsScored >= 10)
            increaseForSignup(signup.id, 'gamesWith10Goals');
          if (event.goalsScored >= 2 && event.shotsInGame === event.goalsScored)
            increaseForSignup(signup.id, 'gamesWith100PercentGoalPercentage');
          if (event.savesInGame >= 10)
            increaseForSignup(signup.id, 'gamesWith10Saves');
          if (event.savesInGame >= 20)
            increaseForSignup(signup.id, 'gamesWith20Saves');
          if (event.savesInGame >= 30)
            increaseForSignup(signup.id, 'gamesWith30Saves');
          if (event.savePercentageBasisPoints >= 0) {
            increaseForSignup(signup.id, 'savePercentageTotalBasisPoints', event.savePercentageBasisPoints);
            increaseForSignup(signup.id, 'savePercentageGames');
            if (event.savePercentageBasisPoints === 10000) {
              increaseForSignup(signup.id, 'gamesWith100PercentSavePercentage');
            }
          }
          credited++;
        } else unmatched++;
      } else if (event.type === 'statAdjustment') {
        const signup = signupBySteamId.get(event.steamId);
        if (signup) {
          const key = event.stat === 'stickSave'
            ? 'stickSaves'
            : event.stat === 'bodySave'
              ? 'bodySaves'
              : event.stat === 'pass'
                ? 'passes'
                : event.stat === 'shots'
                  ? 'shots'
                : 'saves';
          decreaseForSignup(signup.id, key, event.count);
          credited++;
        } else unmatched++;
      } else {
        const signup = signupBySteamId.get(event.steamId);
        if (signup) {
          const key = event.type === 'win' ? 'wins' : 'losses';
          increaseForSignup(signup.id, key);
          credited++;
        } else unmatched++;
      }
    }

    if (trackGameStats && report.completed) {
      const completedGame = game || (data.trackedStatGames || [])
        .find(item => item && item.id === report.gameId);
      if (completedGame && completedGame.playerStats) {
        for (const [signupId, stats] of Object.entries(completedGame.playerStats)) {
          if (!stats || typeof stats !== 'object') continue;
          const progress = playerAchievementProgressFor(data, { id: signupId });
          const wasProcessed = progress.processedGameIds.includes(report.gameId);
          const lifetimeStats = trackedStatsFor(data, signupId);
          const result = applyCompletedGame({
            storedProgress: progress,
            gameId: report.gameId,
            gameStats: stats,
            lifetimeStats,
            mmr: mmrOf((data.signups || []).find(signup => signup.id === signupId)),
            lifetimeStatsBefore: seasonTwo
              ? lifetimeStats
              : trackedStatsBeforeGame(lifetimeStats, stats),
            config: data.achievementConfig,
            timestamp: Date.now(),
          });
          data.playerAchievementProgress[signupId] = result.progress;
          if (!wasProcessed && result.progress.processedGameIds.includes(report.gameId))
            achievementProgressChanged = true;
        }
      }
    }
  }

  if (accepted > 0) {
    data[statsKey] = playerStats;
    data[eventIdsKey] = [...seen];
    data.trackedStatGames = Array.isArray(data.trackedStatGames)
      ? trimTrackedStatGames(data.trackedStatGames, pendingTrackedGameIds(data))
      : [];
  }
  return {
    accepted, ignored, credited, unmatched, achievementProgressChanged,
    profilesChanged: profileResult.changed,
  };
};
const applyStatsReports = (data, reports) => {
  const combined = {
    accepted: 0,
    ignored: 0,
    credited: 0,
    unmatched: 0,
    achievementProgressChanged: false,
    profilesChanged: false,
  };
  for (const seasonTwo of [false, true]) {
    const target = seasonTwo ? 'season2' : 'pug';
    const bucketReports = reports.filter(report =>
      report.target === target || report.target === 'both');
    if (!bucketReports.length) continue;

    const result = applyStatsReportsToBucket(data, bucketReports, seasonTwo);
    if (result.error) return result;
    combined.accepted += result.accepted;
    combined.ignored += result.ignored;
    combined.credited += result.credited;
    combined.unmatched += result.unmatched;
    combined.achievementProgressChanged = combined.achievementProgressChanged
      || result.achievementProgressChanged;
    combined.profilesChanged = combined.profilesChanged || result.profilesChanged;
  }
  return combined;
};

// Who played on which side: { Blue, Red, everyoneLinked }, each side a list with the team of every linked player, '' for one without a team.
const season2LineUp = (data, players) => {
  const season2TeamIds = new Set((data.season2Teams || []).map(team => team.id));
  const linked = linkedSteamIds(data);
  const signupBySteamId = new Map();
  const twice = new Set();
  for (const signup of data.signups || []) {
    const steamId = signupSteamId(signup);
    if (signupBySteamId.has(steamId)) twice.add(steamId);
    signupBySteamId.set(steamId, signup);
  }
  const sides = { Blue: new Map(), Red: new Map() }, size = { Blue: new Set(), Red: new Set() };
  let everyoneLinked = true;
  for (const { steamId, team } of Array.isArray(players) ? players : []) {
    if (!sides[team]) continue;
    size[team].add(steamId);
    if (!linked.has(steamId)) { everyoneLinked = false; continue; }
    const signup = signupBySteamId.get(steamId);
    sides[team].set(steamId, signup && !twice.has(steamId) && season2TeamIds.has(signup.team) ? signup.team : '');
  }
  return { Blue: [...sides.Blue.values()], Red: [...sides.Red.values()], everyoneLinked, smallest: Math.min(size.Blue.size, size.Red.size) };
};
// The two teams of a Season 2 game, or null for a PUG: every linked player of a side is on the same team, the other side on another one, and
// there are at least two of them on each side. One linked player from elsewhere, or without a team, makes it a PUG. Who is not linked does not
// count, and neither does the number of players.
const season2TeamsForPlayers = (data, players) => {
  const { Blue, Red } = season2LineUp(data, players);
  if (Blue.length < 2 || Red.length < 2) return null;
  const [blueTeamId] = Blue, [redTeamId] = Red;
  if (!blueTeamId || !redTeamId || blueTeamId === redTeamId) return null;
  return Blue.every(id => id === blueTeamId) && Red.every(id => id === redTeamId) ? { blueTeamId, redTeamId } : null;
};
// Probably two teams with an open match against each other, but not certain: somebody from elsewhere helped out, or only one player of a side is
// linked. A person has to look at it, it must not become a PUG without notice. A PUG without doubt: one player on a side, both sides have players
// of the other team, or no side has two players of its team.
const unclearSeason2Teams = (data, players, playedAt) => {
  const { Blue, Red, smallest } = season2LineUp(data, players);
  if (smallest < 2 || season2TeamsForPlayers(data, players)) return null;
  const count = (side, teamId) => side.filter(id => id === teamId).length;
  const mostOf = side => { // the team with the most players of a side, all of them when it is a tie
    const ids = [...new Set(side)].filter(Boolean), most = Math.max(...ids.map(id => count(side, id)));
    return ids.filter(id => count(side, id) === most);
  };
  for (const blueTeamId of mostOf(Blue)) for (const redTeamId of mostOf(Red)) {
    if (blueTeamId === redTeamId || (Blue.includes(redTeamId) && Red.includes(blueTeamId))) continue;
    if (Math.max(count(Blue, blueTeamId), count(Red, redTeamId)) < 2) continue;
    if (findScheduledSeason2Slot(data, { blueTeamId, redTeamId, playedAt })) return { blueTeamId, redTeamId };
  }
  return null;
};

const processLiveTrackedReport = (data, report) => {
  data.season2TrackedMatches = Array.isArray(data.season2TrackedMatches)
    ? data.season2TrackedMatches
    : [];
  data.unclassifiedTrackedGames = Array.isArray(data.unclassifiedTrackedGames)
    ? data.unclassifiedTrackedGames
    : [];

  if (data.season2TrackedMatches.some(match => match.id === report.gameId))
    return { accepted: 0, ignored: report.events.length, changed: false };

  const profileResult = ensureTrackedPlayerProfiles(data, [report]);
  if (profileResult.error) return profileResult;

  let game = data.unclassifiedTrackedGames.find(entry => entry.id === report.gameId);
  if (!game) {
    game = {
      id: report.gameId,
      matchNumber: nextTrackedGameNumber(data),
      playedAt: report.playedAt,
      events: [],
      eventIds: [],
      players: [],
    };
    data.unclassifiedTrackedGames.push(game);
  }
  if (!Number.isSafeInteger(game.matchNumber) || game.matchNumber < 1)
    game.matchNumber = nextTrackedGameNumber(data);
  if (!Array.isArray(game.events)) game.events = [];
  const eventIds = new Set(Array.isArray(game.eventIds) ? game.eventIds : []);
  let addedEvents = 0;
  for (const event of report.events) {
    if (eventIds.has(event.eventId)) continue;
    if (game.events.length >= 50_000)
      return { error: 'A tracked game contains too many events.' };
    eventIds.add(event.eventId);
    game.events.push(event);
    addedEvents++;
  }
  game.eventIds = [...eventIds];
  if (report.playedAt) game.playedAt = report.playedAt;
  if (report.players.length) game.players = report.players;
  if (!report.completed) return { accepted: addedEvents, ignored: 0, changed: true };

  // Held for review as Season 2: two teams against each other, also when the game was marked as a PUG, and every game the server calls a league
  // game. When its players do not name the two teams, it waits with the teams unknown.
  const rosterTeams = season2TeamsForPlayers(data, game.players) || unclearSeason2Teams(data, game.players, game.playedAt);
  const leagueGame = report.matchType === 'league' || !!rosterTeams;
  const teams = leagueGame ? rosterTeams || { blueTeamId: '', redTeamId: '' } : null;
  const trackedTarget = teams ? 'season2' : 'pug';
  recordTrackedGameReports(data, {
    gameId: game.id,
    matchNumber: game.matchNumber,
    playedAt: game.playedAt || '',
    target: trackedTarget,
    events: game.events,
  });
  let result;
  if (teams) {
    const reports = [];
    for (let offset = 0; offset < game.events.length; offset += 2000) {
      reports.push({
        gameId: game.id,
        matchNumber: game.matchNumber,
        playedAt: game.playedAt || '',
        target: 'season2',
        completed: false,
        blueScore: report.blueScore,
        redScore: report.redScore,
        events: game.events.slice(offset, offset + 2000),
      });
    }
    reports.push({
      gameId: game.id,
      matchNumber: game.matchNumber,
      playedAt: game.playedAt || '',
      target: 'season2',
      completed: true,
      blueScore: report.blueScore,
      redScore: report.redScore,
      events: [],
    });
    data.season2TrackedMatches.unshift({
      id: game.id,
      matchNumber: game.matchNumber,
      status: 'pending',
      playedAt: game.playedAt || '',
      recordedAt: new Date().toISOString(),
      blueTeamId: teams.blueTeamId,
      redTeamId: teams.redTeamId,
      blueScore: report.blueScore,
      redScore: report.redScore,
      playerCount: game.players.length,
      players: game.players,
      reports,
    });
    result = { accepted: addedEvents, ignored: 0, credited: 0, unmatched: 0 };
  } else {
    result = applyStatsReports(data, [{
      gameId: game.id,
      matchNumber: game.matchNumber,
      playedAt: game.playedAt || '',
      target: 'pug',
      completed: true,
      blueScore: report.blueScore,
      redScore: report.redScore,
      events: game.events,
    }]);
    if (result.error) return result;
  }
  data.unclassifiedTrackedGames = data.unclassifiedTrackedGames
    .filter(entry => entry.id !== game.id);
  return { ...result, changed: true };
};

const findScheduledSeason2Slot = (data, trackedMatch) => {
  const playedAt = Date.parse(trackedMatch.playedAt || '');
  const roundsById = new Map((data.season2Rounds || []).map(round => [round.id, round]));
  const gameSlotFor = match => {
    const stage = normalizePlayoffStage(roundsById.get(match.round));
    const bestOf = stage === 'finals' ? 7 : stage === 'semifinals' ? 5 : 3;
    const games = Array.isArray(match.games) ? [...match.games] : [];
    while (games.length < bestOf) games.push({ as: null, bs: null });
    const gameIndex = games.findIndex((game, index) => index < bestOf &&
      game && game.as == null && game.bs == null);
    return gameIndex < 0 ? null : { match, gameIndex };
  };
  const priorFixtureIds = new Set((data.season2TrackedMatches || [])
    .filter(previous => previous.status === 'accepted' && previous.scheduleMatchId &&
      ((previous.blueTeamId === trackedMatch.blueTeamId && previous.redTeamId === trackedMatch.redTeamId) ||
       (previous.blueTeamId === trackedMatch.redTeamId && previous.redTeamId === trackedMatch.blueTeamId)))
    .filter(previous => {
      const fixture = (data.season2Matches || [])
        .find(match => match.id === previous.scheduleMatchId);
      return fixture && !matchSeriesComplete(fixture, data.season2Rounds);
    })
    .map(previous => previous.scheduleMatchId));
  if (priorFixtureIds.size === 1) {
    const priorMatch = (data.season2Matches || [])
      .find(match => match.id === [...priorFixtureIds][0]);
    if (priorMatch && !matchSeriesComplete(priorMatch, data.season2Rounds)) {
      const priorSlot = gameSlotFor(priorMatch);
      if (priorSlot) return priorSlot;
    }
  }

  const candidates = [];
  for (const [index, match] of (data.season2Matches || []).entries()) {
    const sameTeams = (match.a === trackedMatch.blueTeamId && match.b === trackedMatch.redTeamId) ||
      (match.a === trackedMatch.redTeamId && match.b === trackedMatch.blueTeamId);
    if (!sameTeams || matchSeriesComplete(match, data.season2Rounds)) continue;
    const scheduledAt = Date.parse(match.date || '');
    const distance = Number.isFinite(playedAt) && validScheduleDate(match.date) &&
      Number.isFinite(scheduledAt)
      ? Math.abs(scheduledAt - playedAt)
      : Number.POSITIVE_INFINITY;

    const slot = gameSlotFor(match);
    if (slot) candidates.push({ ...slot, distance, index });
  }
  candidates.sort((a, b) => a.distance - b.distance || a.index - b.index);
  if (!candidates.length) return null;
  return candidates[0];
};

const fillScheduledSeason2Result = (data, trackedMatch) => {
  const slot = findScheduledSeason2Slot(data, trackedMatch);
  if (!slot) return null;
  const { match, gameIndex } = slot;
  const blueIsA = match.a === trackedMatch.blueTeamId;
  const goals = Array.isArray(match.goals) ? match.goals : [];
  const goalNumbers = { a: 0, b: 0 };
  const events = Array.isArray(trackedMatch.reports)
    ? trackedMatch.reports.flatMap(report => report.events || [])
    : trackedMatch.report && Array.isArray(trackedMatch.report.events)
      ? trackedMatch.report.events
      : [];
  const signupBySteamId = new Map((data.signups || []).map(signup =>
    [signupSteamId(signup), signup]).filter(([steamId]) => steamId));
  const playerIdBySignup = new Map((data.players || [])
    .filter(player => player && player.signupId)
    .map(player => [player.signupId, player.id]));
  const teamBySteamId = new Map((trackedMatch.players || []).map(player => [
    player.steamId,
    player.team === 'Blue' ? trackedMatch.blueTeamId : trackedMatch.redTeamId,
  ]));
  const playerIdForSteam = steamId => {
    const signup = signupBySteamId.get(steamId);
    return signup ? playerIdBySignup.get(signup.id) || '' : '';
  };
  for (const event of events) {
    if (event.type !== 'goal') continue;
    const teamId = teamBySteamId.get(event.scorerSteamId);
    const side = teamId === match.a ? 'a' : teamId === match.b ? 'b' : '';
    if (!side) continue;
    const score = side === 'a'
      ? blueIsA ? trackedMatch.blueScore : trackedMatch.redScore
      : blueIsA ? trackedMatch.redScore : trackedMatch.blueScore;
    const goalNumber = goalNumbers[side]++;
    if (goalNumber >= score) continue;
    goals.push({
      g: gameIndex,
      t: side,
      n: goalNumber,
      s: playerIdForSteam(event.scorerSteamId),
      a1: playerIdForSteam(event.assist1SteamId),
      a2: playerIdForSteam(event.assist2SteamId),
    });
  }
  const games = Array.isArray(match.games) ? match.games : [];
  while (games.length <= gameIndex) games.push({ as: null, bs: null });
  games[gameIndex] = {
    as: blueIsA ? trackedMatch.blueScore : trackedMatch.redScore,
    bs: blueIsA ? trackedMatch.redScore : trackedMatch.blueScore,
  };
  match.games = games;
  match.goals = goals;
  trackedMatch.scheduleMatchId = match.id;
  trackedMatch.scheduleGameIndex = gameIndex;
  return match;
};

const trackedGameScoreForTeams = (data, game, blueTeamId, redTeamId) => {
  const signupById = new Map((data.signups || []).map(signup => [signup.id, signup]));
  const score = { blue: 0, red: 0, players: [] };
  for (const [signupId, stats] of Object.entries(game.playerStats || {})) {
    const signup = signupById.get(signupId);
    if (!signup || !stats || typeof stats !== 'object') continue;
    const teamId = signup.team;
    if (teamId !== blueTeamId && teamId !== redTeamId) continue;
    const goals = num(stats.goals, Number.MAX_SAFE_INTEGER);
    if (teamId === blueTeamId) score.blue = Math.min(Number.MAX_SAFE_INTEGER, score.blue + goals);
    else score.red = Math.min(Number.MAX_SAFE_INTEGER, score.red + goals);
    const steamId = signupSteamId(signup);
    if (steamId) score.players.push({ steamId, team: teamId === blueTeamId ? 'Blue' : 'Red' });
  }
  return score;
};

const addTrackedGameToSeason2Stats = (data, game) => {
  data.season2PlayerStats = data.season2PlayerStats &&
    typeof data.season2PlayerStats === 'object' && !Array.isArray(data.season2PlayerStats)
    ? data.season2PlayerStats
    : {};
  for (const [signupId, gameStats] of Object.entries(game.playerStats || {})) {
    if (!gameStats || typeof gameStats !== 'object' || Array.isArray(gameStats)) continue;
    const totals = data.season2PlayerStats[signupId] &&
      typeof data.season2PlayerStats[signupId] === 'object'
      ? data.season2PlayerStats[signupId]
      : emptyTrackedStats();
    for (const key of TRACKED_STAT_KEYS) {
      if (!Object.prototype.hasOwnProperty.call(gameStats, key)) continue;
      const current = trackedStatValue(key, totals[key]);
      const amount = trackedStatValue(key, gameStats[key]);
      totals[key] = key === 'timeOnIce' || key === 'distanceSkated'
        ? Math.min(Number.MAX_SAFE_INTEGER, current + amount)
        : increaseTrackedStat(current, amount);
    }
    data.season2PlayerStats[signupId] = totals;
  }
};

const fillScheduledSeason2TrackedGameScore = (data, trackedMatch, score) => {
  const slot = findScheduledSeason2Slot(data, trackedMatch);
  if (!slot) return null;
  const { match, gameIndex } = slot;
  const blueIsA = match.a === trackedMatch.blueTeamId;
  const games = Array.isArray(match.games) ? match.games : [];
  while (games.length <= gameIndex) games.push({ as: null, bs: null });
  games[gameIndex] = {
    as: blueIsA ? score.blue : score.red,
    bs: blueIsA ? score.red : score.blue,
  };
  match.games = games;
  trackedMatch.scheduleMatchId = match.id;
  trackedMatch.scheduleGameIndex = gameIndex;
  return match;
};

// Imported games count as PUGs at once. Each one is looked at once, when its end is imported for the first time, never again later: an old PUG must
// not become a league game because its players joined teams since then.
//   accepted at once   two teams (season2TeamsForPlayers), everybody linked, an open match in the schedule, played in the last 24 hours
//   waits for review   two teams, but one of the other three is missing or the score is a tie; or unclearSeason2Teams
//   PUG                everything else
const REVIEW_NEW_MS = 24 * 60 * 60 * 1000;
const newlyFinished = (data, reports) => {
  const known = new Set(Array.isArray(data.modStatEventIds) ? data.modStatEventIds : []);
  return reports.filter(report => report.completed && report.target === 'pug' && report.events.some(event => !known.has(event.eventId)))
    .sort((a, b) => String(a.playedAt || '').localeCompare(String(b.playedAt || ''))); // the games of a series in their order
};
// Adds the stats of a game that is counted as a PUG to Season 2 and enters its result. false when its stats are not there or are in Season 2 already.
const acceptImportedSeason2Game = (data, trackedMatch) => {
  const game = (data.trackedStatGames || []).find(item => item && item.id === trackedMatch.id);
  if (!game || game.target !== 'pug') return false;
  addTrackedGameToSeason2Stats(data, game);
  game.target = 'both';
  return true;
};
const autoClassifyTrackedStatGames = (data, finished) => {
  for (const report of finished) {
    const game = (data.trackedStatGames || []).find(item => item && item.id === report.gameId);
    if (!game || game.target !== 'pug' || (data.hiddenTrackedGameIds || []).includes(game.id)
        || (data.season2TrackedMatches || []).some(match => match.id === game.id)) continue;
    const exact = season2TeamsForPlayers(data, report.players);
    const teams = exact || unclearSeason2Teams(data, report.players, report.playedAt);
    if (!teams) continue;
    const trackedMatch = {
      id: game.id,
      matchNumber: game.matchNumber,
      status: 'pending',
      playedAt: game.playedAt || '',
      recordedAt: new Date().toISOString(),
      ...teams,
      blueScore: report.blueScore, // the final score, not the added-up goals of the players
      redScore: report.redScore,
      playerCount: report.players.length,
      players: report.players,
      source: 'stats-import', // its stats are in trackedStatGames, counted as a PUG
    };
    const recent = Math.abs(Date.now() - Date.parse(report.playedAt || '')) < REVIEW_NEW_MS;
    if (exact && recent && report.blueScore !== report.redScore && season2LineUp(data, report.players).everyoneLinked && findScheduledSeason2Slot(data, trackedMatch)
        && acceptImportedSeason2Game(data, trackedMatch)) {
      fillScheduledSeason2Result(data, trackedMatch);
      trackedMatch.status = 'accepted';
      trackedMatch.acceptedAt = new Date().toISOString();
      trackedMatch.source = 'auto-schedule';
      delete trackedMatch.players;
    }
    data.season2TrackedMatches = Array.isArray(data.season2TrackedMatches) ? data.season2TrackedMatches : [];
    data.season2TrackedMatches.unshift(trackedMatch);
  }
};

const prepareStatsImport = require('./stats-import-reports')({
  normalize: normalizeStatsReports, logGame: logTrackedGame,
  readGameLog: () => fs.existsSync(GAME_LOG_FILE) ? fs.readFileSync(GAME_LOG_FILE, 'utf8') : '',
  appendGameLog: text => fs.appendFileSync(GAME_LOG_FILE, text),
  gamesFinished: games => { botApi.recordGames(games); matchHistory.record(games); },
});
const importStatsReports = (rawReports, logContext = null) => {
  const normalized = prepareStatsImport(rawReports);
  if (normalized.error) {
    if (logContext) writeStatsImportLog({ ...logContext, status: 'failed', error: normalized.error });
    return { error: normalized.error };
  }

  const data = readData();
  const finished = newlyFinished(data, normalized.reports);
  const result = applyStatsReports(data, normalized.reports);
  if (!result.error) autoClassifyTrackedStatGames(data, finished);
  if (result.error) {
    if (logContext) {
      appendStatsImportLog(data, { ...logContext, status: 'failed', error: result.error });
      writeData(data);
    }
    throw new Error(result.error);
  }
  if (logContext) {
    const eventCount = normalized.reports.reduce((count, report) => count + report.events.length, 0);
    appendStatsImportLog(data, {
      ...logContext,
      status: result.accepted === 0 && result.ignored > 0 ? 'duplicate' : 'imported',
      reportCount: normalized.reports.length,
      eventCount,
      accepted: result.accepted,
      credited: result.credited,
      unmatched: result.unmatched,
      duplicates: result.ignored,
      error: normalized.note,
    });
    writeData(data);
  } else if (result.accepted > 0 || result.achievementProgressChanged || result.profilesChanged) {
    writeData(data);
  }
  return result;
};

const loadStatsSftpConfig = () => {
  const raw = (process.env.MHL_STATS_SFTP_CONFIG || '').trim();
  if (!raw) return null;

  let config;
  try {
    config = JSON.parse(raw);
  } catch {
    throw new Error('MHL_STATS_SFTP_CONFIG must contain valid JSON.');
  }

  if (!config || typeof config !== 'object' || Array.isArray(config) ||
      typeof config.host !== 'string' || !config.host.trim() ||
      typeof config.username !== 'string' || !config.username.trim() ||
      typeof config.hostKeyFingerprint !== 'string' ||
      !Array.isArray(config.sources) || config.sources.length < 1 || config.sources.length > 10) {
    throw new Error('MHL_STATS_SFTP_CONFIG is missing required connection or source settings.');
  }

  const port = config.port === undefined ? 22 : Number(config.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error('MHL_STATS_SFTP_CONFIG has an invalid port.');

  const fingerprint = config.hostKeyFingerprint.trim().replace(/^SHA256:/, '').replace(/=+$/, '');
  if (!/^[A-Za-z0-9+/]{43}$/.test(fingerprint))
    throw new Error('MHL_STATS_SFTP_CONFIG requires a SHA256 host key fingerprint.');

  const authNames = ['privateKeyBase64Env', 'passwordEnv']
    .filter(name => typeof config[name] === 'string' && config[name].trim());
  if (authNames.length !== 1)
    throw new Error('Configure exactly one SFTP authentication environment variable.');
  const authEnvName = config[authNames[0]].trim();
  if (!/^[A-Z_][A-Z0-9_]*$/.test(authEnvName) || !process.env[authEnvName])
    throw new Error('The configured SFTP authentication environment variable is missing.');

  let passphraseEnvName = '';
  if (config.passphraseEnv !== undefined) {
    if (authNames[0] !== 'privateKeyBase64Env' ||
        typeof config.passphraseEnv !== 'string' ||
        !/^[A-Z_][A-Z0-9_]*$/.test(config.passphraseEnv.trim()) ||
        !process.env[config.passphraseEnv.trim()]) {
      throw new Error('passphraseEnv requires an encrypted private key and a configured secret.');
    }
    passphraseEnvName = config.passphraseEnv.trim();
  }

  const sources = config.sources.map((source, index) => {
    if (!source || typeof source !== 'object' || Array.isArray(source) ||
        typeof source.name !== 'string' || !/^[A-Za-z0-9._-]{1,60}$/.test(source.name) ||
        typeof source.remotePath !== 'string' ||
        !source.remotePath.startsWith('/') ||
        !source.remotePath.toLowerCase().endsWith('.json') ||
        source.remotePath.length > 2048) {
      throw new Error('MHL_STATS_SFTP_CONFIG has an invalid source at index ' + index + '.');
    }
    return { name: source.name, remotePath: source.remotePath };
  });

  if (new Set(sources.map(source => source.name)).size !== sources.length)
    throw new Error('MHL_STATS_SFTP_CONFIG source names must be unique.');

  const pollSeconds = process.env.MHL_STATS_SFTP_POLL_SECONDS === undefined
    ? 60
    : Number(process.env.MHL_STATS_SFTP_POLL_SECONDS);
  if (!Number.isInteger(pollSeconds) || pollSeconds < 30 || pollSeconds > 3600)
    throw new Error('MHL_STATS_SFTP_POLL_SECONDS must be between 30 and 3600.');

  return {
    host: config.host.trim(),
    port,
    username: config.username.trim(),
    fingerprint,
    authName: authNames[0],
    authEnvName,
    passphraseEnvName,
    sources,
    pollSeconds,
  };
};

let statsSftpConfig = null;
try {
  statsSftpConfig = loadStatsSftpConfig();
} catch (error) {
  const message = error && error.message ? error.message : String(error);
  console.error('[MHL stats SFTP] Configuration invalid; polling disabled: ' + message);
}
const statsSftpHashes = new Map();
const statsSftpErrors = new Map();
const statsSftpMissing = new Set();
let statsSftpPollRunning = false;

const pollStatsSftpSource = async (config, source) => {
  let sftp = null;
  let connected = false;
  try {
    const SftpClient = require('ssh2-sftp-client');
    sftp = new SftpClient('MHL stats ' + source.name);
    const connectOptions = {
      host: config.host,
      port: config.port,
      username: config.username,
      readyTimeout: 20000,
      hostVerifier: key => {
        const actual = crypto.createHash('sha256')
          .update(Buffer.isBuffer(key) ? key : Buffer.from(key))
          .digest('base64')
          .replace(/=+$/, '');
        const expectedBuffer = Buffer.from(config.fingerprint);
        const actualBuffer = Buffer.from(actual);
        return actualBuffer.length === expectedBuffer.length
          && crypto.timingSafeEqual(actualBuffer, expectedBuffer);
      },
    };

    if (config.authName === 'privateKeyBase64Env') {
      const encodedKey = process.env[config.authEnvName].replace(/\s+/g, '');
      if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encodedKey))
        throw new Error('The configured SFTP private key is not valid base64.');
      const key = Buffer.from(encodedKey, 'base64');
      if (!key.length)
        throw new Error('The configured SFTP private key is empty.');
      connectOptions.privateKey = key;
      if (config.passphraseEnvName)
        connectOptions.passphrase = process.env[config.passphraseEnvName];
    } else {
      connectOptions.password = process.env[config.authEnvName];
    }

    await sftp.connect(connectOptions);
    connected = true;
    const exists = await sftp.exists(source.remotePath);
    if (!exists) {
      if (!statsSftpMissing.has(source.name)) {
        console.log('[MHL stats SFTP] Waiting for pending JSON from ' + source.name + '.');
        statsSftpMissing.add(source.name);
      }
      statsSftpErrors.delete(source.name);
      return;
    }
    statsSftpMissing.delete(source.name);

    const fileInfo = await sftp.stat(source.remotePath);
    if (!Number.isFinite(fileInfo.size) || fileInfo.size < 1 || fileInfo.size > 20_000_000)
      throw new Error('The pending JSON file has an invalid size.');

    const contents = await sftp.get(source.remotePath);
    const jsonText = Buffer.isBuffer(contents) ? contents.toString('utf8') : String(contents);
    const hash = crypto.createHash('sha256').update(jsonText).digest('hex');
    if (statsSftpHashes.get(source.name) === hash) {
      statsSftpErrors.delete(source.name);
      return;
    }

    const logContext = {
      source: 'sftp',
      server: source.name,
      fileName: path.basename(source.remotePath),
      fileHash: hash,
    };
    let payload;
    try {
      payload = JSON.parse(jsonText);
    } catch {
      writeStatsImportLog({ ...logContext, status: 'failed', error: 'The pending JSON file is not valid JSON.' });
      throw new Error('The pending JSON file is not valid JSON.');
    }
    const result = importStatsReports(payload && payload.reports, logContext);
    if (result.error) throw new Error(result.error);

    statsSftpHashes.set(source.name, hash);
    statsSftpErrors.delete(source.name);
    console.log('[MHL stats SFTP] ' + source.name + ': '
      + result.credited + ' credited, ' + result.unmatched + ' unmatched, '
      + result.ignored + ' duplicate event(s).');
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    if (statsSftpErrors.get(source.name) !== message) {
      console.error('[MHL stats SFTP] Could not import from ' + source.name + ': ' + message);
      statsSftpErrors.set(source.name, message);
    }
  } finally {
    if (connected && sftp) {
      try {
        await sftp.end();
      } catch (error) {
        const message = error && error.message ? error.message : String(error);
        if (statsSftpErrors.get(source.name) !== message) {
          console.error('[MHL stats SFTP] Could not close the connection for '
            + source.name + ': ' + message);
          statsSftpErrors.set(source.name, message);
        }
      }
    }
  }
};

const pollStatsSftpSources = async () => {
  if (!statsSftpConfig || statsSftpPollRunning) return;
  statsSftpPollRunning = true;
  try {
    for (const source of statsSftpConfig.sources)
      await pollStatsSftpSource(statsSftpConfig, source);
  } finally {
    statsSftpPollRunning = false;
  }
};

const handleStatsPush = async (req, res) => {
  const rejectBeforeBody = (status, message) => {
    req.resume();
    return send(res, status, { error: message });
  };

  let serverId = 'unknown';
  try {
    if (!MHL_STATS_PUSH_KEY)
      return rejectBeforeBody(503, 'Stats push is not configured.');
    if (!allowPublic(publicLimitKey('stats-import', req), 30, 60 * 1000))
      return rejectBeforeBody(429, 'Too many stats imports. Try again shortly.');

    const authorization = req.headers.authorization;
    const suppliedKey = typeof authorization === 'string' && authorization.startsWith('Bearer ')
      ? authorization.slice(7)
      : '';
    const expectedKeyBytes = Buffer.from(MHL_STATS_PUSH_KEY, 'utf8');
    const suppliedKeyBytes = Buffer.from(suppliedKey, 'utf8');
    if (suppliedKeyBytes.length !== expectedKeyBytes.length ||
        !crypto.timingSafeEqual(suppliedKeyBytes, expectedKeyBytes)) {
      return rejectBeforeBody(401, 'A valid stats push key is required.');
    }

    const contentType = String(req.headers['content-type'] || '')
      .split(';', 1)[0].trim().toLowerCase();
    if (contentType !== 'application/json')
      return rejectBeforeBody(400, 'Content-Type must be application/json.');

    serverId = req.headers['x-mhl-server'];
    if (typeof serverId !== 'string' || !['server1', 'server2', 'server3'].includes(serverId))
      return rejectBeforeBody(400, 'X-MHL-Server must identify server1, server2, or server3.');

    const fileHashHeader = req.headers['x-mhl-file-hash'];
    if (typeof fileHashHeader !== 'string' || !/^[a-f0-9]{64}$/i.test(fileHashHeader.trim()))
      return rejectBeforeBody(400, 'X-MHL-File-Hash must be a SHA-256 hex digest.');

    let rawBody;
    try {
      rawBody = await readRawLimited(req, MAX_STATS_IMPORT_BYTES);
    } catch (error) {
      if (error && error.statusCode === 413)
        return send(res, 413, { error: 'Stats JSON exceeds the 20 MB limit.' });
      throw error;
    }

    const actualHash = crypto.createHash('sha256').update(rawBody).digest('hex');
    if (actualHash !== fileHashHeader.trim().toLowerCase())
      return send(res, 400, { error: 'X-MHL-File-Hash does not match the request body.' });

    let payload;
    const logContext = {
      source: 'push',
      server: serverId,
      fileHash: actualHash,
    };
    try {
      payload = JSON.parse(rawBody.toString('utf8'));
    } catch {
      writeStatsImportLog({ ...logContext, status: 'failed', error: 'The request body is not valid JSON.' });
      return send(res, 400, { error: 'The request body is not valid JSON.' });
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      writeStatsImportLog({ ...logContext, status: 'failed', error: 'The stats payload is invalid.' });
      return send(res, 400, { error: 'The stats payload is invalid.' });
    }

    const result = importStatsReports(payload.reports, logContext);
    if (result.error)
      return send(res, 400, { error: result.error });
    if (result.accepted === 0 && result.ignored > 0)
      return send(res, 200, { status: 'duplicate' });
    const { profilesChanged, ...response } = result;
    return send(res, 200, { status: 'imported', ...response });
  } catch (error) {
    const message = error && error.message ? error.message : String(error);
    console.error('[stats-import] Failed to store stats for ' + serverId + ': ' + message);
    if (!res.headersSent)
      return send(res, 500, { error: 'Stats import failed. Please retry.' });
  }
};

const createPugJoin = require('./pug-join');
const pugJoin = createPugJoin({
  send: (...args) => send(...args), readBody: (...args) => readBody(...args), requestOrigin: req => requestOrigin(req), playerSession: req => playerSession(req),
  discordOf: steamId => botApi.discordOf(steamId), steamOf: discordId => botApi.steamOf(discordId), discordHere: req => discordLogin.whoIs(req),
  link: (steamId, discordId) => botApi.link(steamId, discordId, 'join'), loginReady: () => discordLogin.ready(), currentSandbox, allow: req => allowPublic(publicLimitKey('pug-join', req), 30, 10 * 60 * 1000),
});
const botApi = require('./bot-api')({
  savePugs: pugs => pugJoin.save(pugs), recording: () => replayRoutes.recording(),
  folder: path.join(DATA_DIR, 'bot'), apiKey: String(process.env.MHL_BOT_API_KEY || '').trim(), loginReady: () => discordLogin.ready(), signedIn: () => signedInSteamIds(),
});
const discordLogin = require('./discord-login')({
  settingsFile: process.env.MHL_DISCORD_LOGIN_FILE || '', link: (steamId, discordId) => botApi.link(steamId, discordId, 'login'),
  nameOf: steamId => (readData().signups.find(item => signupSteamId(item) === steamId) || {}).name || '',
  send: (...args) => send(...args), readBody: (...args) => readBody(...args), requestOrigin: req => requestOrigin(req), getCookie, playerSession: req => playerSession(req),
  currentSandbox, allow: req => allowPublic(publicLimitKey('discord-login', req), 30, 10 * 60 * 1000),
});
// A game has just ended: its stats are fetched now, not up to a minute later, so that its match page is there with its replay.
let statsSoon = () => {};
const autoPost = require('./auto-post')({ dataDir: DATA_DIR, send: (...args) => send(...args), readBody: (...args) => readBody(...args), isAdmin: req => isAdmin(req), sandboxed: () => !!currentSandbox() });
const replayRoutes = require('./replay-routes')({
  dataDir: DATA_DIR, env: process.env, readData: () => readData(), send: (...args) => send(...args),
  readBody: (...args) => readBody(...args), allowPublic, limitKey: publicLimitKey, safeEq,
  countEgress: (...args) => { if (typeof countEgress === 'function') countEgress(...args); }, steamIdOf: signup => signupSteamId(signup), playerSession: req => playerSession(req),
  scorersOf: (data, id) => topScorersOf(data, id), shotsOf: id => matchHistory.shots(id), onReplay: () => statsSoon(), sandboxed: () => !!currentSandbox(), isAdmin: req => isAdmin(req),
});
const clips = require('./clips')({
  dataDir: DATA_DIR, env: process.env, send: (...args) => send(...args), readBody: (...args) => readBody(...args), playerSession: req => playerSession(req), isAdmin: req => isAdmin(req),
  requestOrigin: req => requestOrigin(req), allowPublic, limitKey: publicLimitKey, countEgress: (...args) => { if (typeof countEgress === 'function') countEgress(...args); }, sandboxed: () => !!currentSandbox(),
  nameOf: steamId => (readData().signups.find(item => signupSteamId(item) === steamId) || {}).name || '',
  gameOf: id => {
    const entry = replayRoutes.store.list().find(item => item.id === id);
    if (!entry) return null;
    const teams = require('./replay-lists').sureTeams(readData())(entry), side = (team, name) => team ? team.name : name;
    return { title: teams ? `${side(teams.blue, 'Blue')} vs ${side(teams.red, 'Red')}` : entry.pugNumber ? `PUG #${entry.pugNumber}` : 'Blue vs Red' };
  },
});
const matchHistory = require('./match-history')({
  dataDir: DATA_DIR, gameLog: GAME_LOG_FILE, readData: () => readData(), steamIdOf: signup => signupSteamId(signup),
  replays: () => replayRoutes.store.list(), send: (...args) => send(...args), allowPublic, limitKey: publicLimitKey,
  sandboxed: () => !!currentSandbox(),
});
const scorerCard = scorerCards({ configOf: playerBannerConfigFor, badgesOf: badgeCollectionFor, slotsOf: equippedBadgeSlotsFor, unlocked: badgeIsUnlocked });
const cardsMade = new WeakMap(); // per copy of the data: a player is often the best of several games
const topScorersOf = (data, id) => {
  if (!cardsMade.has(data)) cardsMade.set(data, new Map());
  const profile = player => playerProfiles(data, signupSteamId).get(player.steamId);
  const made = cardsMade.get(data), best = matchHistory.topScorers(id);
  const shown = player => {
    if (!player) return null;
    if (!made.has(player.steamId)) {
      const signup = data.signups.find(item => signupSteamId(item) === player.steamId);
      made.set(player.steamId, signup ? { name: signup.name, ...(profile(player) ? { profile: profile(player) } : {}), ...scorerCard(data, signup) } : {});
    }
    const card = made.get(player.steamId), known = Object.entries({ goals: player.goals, assists: player.assists, saves: player.saves }).filter(([, value]) => value > 0);
    return { ...card, name: card.name || player.name || 'Unknown player', ...Object.fromEntries(known) };
  };
  return { blue: shown(best.blue), red: shown(best.red) };
};
const handleRequest = async (req, res) => {
  const url = new URL(req.url, 'http://x');
  let p = url.pathname;
  if (p.length > 1 && p.endsWith('/')) p = p.replace(/\/+$/, '');   // /matches/ -> /matches
  if (req.headers['x-forwarded-proto'] === 'https') res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  try {
    if (p === '/healthz') return send(res, 200, 'ok', 'text/plain');
    if (require('./viewer-files')(req, res, url.pathname)) return;
    if (await replayRoutes.handle(req, res, p, url)) return;
    if (await clips.handle(req, res, p, url)) return;
    if (await autoPost(req, res, p)) return;
    if (matchHistory.handle(req, res, p, url)) return;
    if (await botApi.handleBot({ req, res, pathname: p, url, send, readBody, directory: () => botDirectory(readData()), readData, steamIdOf: signupSteamId, factsOf: matchHistory.facts })) return;
    if (await botApi.handlePlayer({ req, res, pathname: p, send, readBody, playerSession, currentSandbox, requestOrigin,
      allow: () => allowPublic(publicLimitKey('discord-link', req), 20, 10 * 60 * 1000) })) return;
    if (await pugJoin.handle(req, res, p)) return;
    if (createPugJoin.PAGE.test(p) && (req.method === 'GET' || req.method === 'HEAD')) p = '/pug';
    if (await discordLogin.handle({ req, res, pathname: p, url })) return;
    if (p === '/api/admin/website-testing/session' && req.method === 'POST') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Admin sign-in required.' });
      let body = {};
      try { body = JSON.parse(await readBody(req, 2_000) || '{}'); } catch {
        return send(res, 400, { error: 'The sandbox request is invalid.' });
      }
      const previousToken = str(body.replaceToken, 64);
      if (previousToken) sandboxSessions.delete(previousToken);
      return send(res, 200, createSandboxSession());
    }
    if (p === '/api/sandbox/reset' && req.method === 'POST') {
      const sandbox = currentSandbox();
      if (!sandbox) return send(res, 401, { error: 'A sandbox session is required.' });
      sandboxSessions.delete(sandbox.token);
      return send(res, 200, createSandboxSession());
    }
    if (p === '/api/admin/website-testing/state' && req.method === 'GET') {
      const sandbox = currentSandbox();
      if (!sandbox) return send(res, 400, { error: 'A sandbox session is required.' });
      const data = readData();
      const draft = normalizeDraft(data.draft, data.season2Teams, data.signups);
      const firstTeam = data.season2Teams.find(team => team.id === draft.order[0]);
      const firstCaptain = sandbox.accounts.captains.find(account =>
        firstTeam && firstTeam.captainSignupId === account.id);
      const pendingRequests = (data.leagueTransferRequests || [])
        .filter(request => (
          ['buy', 'sell'].includes(request.type) && request.status === 'pending_admin'
        ) || (
          request.type === 'trade' && ['pending_recipient', 'pending_admin'].includes(request.status)
        ))
        .map(request => {
          if (request.type === 'trade') {
            const fromTeam = data.season2Teams.find(team => team.id === request.fromTeamId);
            const toTeam = data.season2Teams.find(team => team.id === request.toTeamId);
            const playerNames = ids => ids.map(id =>
              data.signups.find(item => item.id === id)?.name || 'Unknown player');
            return {
              id: request.id,
              type: request.type,
              status: request.status,
              fromTeamName: fromTeam ? fromTeam.name : 'Unknown team',
              toTeamName: toTeam ? toTeam.name : 'Unknown team',
              offeredPlayers: playerNames(request.offeredPlayerIds),
              targetPlayers: playerNames(request.targetPlayerIds),
              message: request.message || '',
            };
          }
          const signupId = request.type === 'sell' ? request.playerId : request.signupId;
          const signup = data.signups.find(item => item.id === signupId);
          return {
            id: request.id,
            type: request.type,
            status: request.status,
            playerName: signup ? signup.name : 'Unknown player',
            teamName: data.season2Teams.find(team => team.id === request.fromTeamId)?.name || 'Unknown team',
            value: request.type === 'sell' ? signup ? draftPrice(signup) : 0 : request.price,
          };
        });
      return send(res, 200, {
        pendingRequests,
        captains: sandbox.accounts.captains.map(({ key, id, name }) => ({ key, id, name })),
        settings: {
          featurePreview: sandbox.featurePreview,
          showTeams: draft.showTeams,
          enableBuying: draft.enableBuying,
          draftActive: draft.active,
          teamCount: data.season2Teams.length,
          teamBudget: data.site.teamCap,
          firstCaptain: firstCaptain ? firstCaptain.key : 'captain-1',
        },
      });
    }
    if (p === '/api/admin/website-testing/feature-preview' && req.method === 'POST') {
      const sandbox = currentSandbox();
      if (!sandbox) return send(res, 400, { error: 'A sandbox session is required.' });
      let body;
      try { body = JSON.parse(await readBody(req, 2_000) || '{}'); } catch {
        return send(res, 400, { error: 'The sandbox feature-preview setting is invalid.' });
      }
      if (typeof body.enabled !== 'boolean')
        return send(res, 400, { error: 'Choose whether sandbox feature preview is enabled.' });
      sandbox.featurePreview = body.enabled;
      return send(res, 200, { ok: true, featurePreview: sandbox.featurePreview });
    }
    if (p === '/api/admin/website-testing/settings' && req.method === 'POST') {
      const sandbox = currentSandbox();
      if (!sandbox) return send(res, 400, { error: 'A sandbox session is required.' });
      let body;
      try { body = JSON.parse(await readBody(req, 2_000) || '{}'); } catch {
        return send(res, 400, { error: 'The sandbox settings are invalid.' });
      }
      const teamCount = Number(body.teamCount);
      const teamBudget = Number(body.teamBudget);
      const firstCaptain = String(body.firstCaptain || '');
      if (![6, 12].includes(teamCount) ||
          !Number.isSafeInteger(teamBudget) || teamBudget < 1000000 || teamBudget > 200000000 ||
          !sandbox.accounts.captains.some(account => account.key === firstCaptain) ||
          typeof body.showTeams !== 'boolean' || typeof body.enableBuying !== 'boolean' ||
          typeof body.draftActive !== 'boolean' || typeof body.featurePreview !== 'boolean') {
        return send(res, 400, { error: 'Choose valid sandbox draft settings.' });
      }
      sandbox.featurePreview = body.featurePreview;
      const data = readData();
      const removedTeamIds = new Set(data.season2Teams.slice(teamCount).map(team => team.id));
      data.season2Teams = data.season2Teams.slice(0, teamCount);
      while (data.season2Teams.length < teamCount) {
        const number = data.season2Teams.length + 1;
        const teamId = `sandbox-team-${number}-${sandbox.token.slice(0, 6)}`;
        data.season2Teams.push({
          id: teamId,
          name: `Sandbox Team ${number}`,
          short: `S${number}`,
          color: ['#347c70', '#47659d', '#a34d78', '#53853d', '#626a84', '#ad683a'][(number - 1) % 6],
          logo: '',
          photo: '',
          captainSignupId: '',
          slug: teamId,
        });
      }
      for (const signup of data.signups)
        if (removedTeamIds.has(signup.team)) signup.team = '';
      data.leagueTransferRequests = (data.leagueTransferRequests || [])
        .filter(request => !removedTeamIds.has(request.fromTeamId) && !removedTeamIds.has(request.toTeamId));
      for (const team of data.season2Teams) team.captainSignupId = '';
      sandbox.accounts.captains.forEach((account, index) => {
        const signup = data.signups.find(item => item.id === account.id);
        const team = data.season2Teams[index];
        if (signup && team) {
          signup.team = team.id;
          team.captainSignupId = signup.id;
        }
      });
      const draft = normalizeDraft(data.draft, data.season2Teams, data.signups);
      draft.order = draft.order.filter(teamId =>
        teamId && data.season2Teams.some(team => team.id === teamId));
      for (const team of data.season2Teams)
        if (!draft.order.includes(team.id)) draft.order.push(team.id);
      const firstCaptainAccount = sandbox.accounts.captains.find(account => account.key === firstCaptain);
      const firstTeam = data.season2Teams.find(team => team.captainSignupId === firstCaptainAccount.id);
      if (firstTeam) {
        draft.order = [firstTeam.id, ...draft.order.filter(teamId => teamId !== firstTeam.id)];
        draft.nextIndex = 0;
      }
      draft.showTeams = body.showTeams;
      draft.enableBuying = body.enableBuying;
      const wasActive = draft.active;
      draft.active = body.draftActive;
      draft.turnStartedAt = draft.active
        ? wasActive ? draft.turnStartedAt || Date.now() : Date.now()
        : 0;
      draft.manualOrder = true;
      data.draft = draft;
      data.site.teamCap = teamBudget;
      normalizeTeamSlugs(data.season2Teams);
      syncSignupPlayers(data);
      writeData(data);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/stats-import' && req.method === 'POST')
      return handleStatsPush(req, res);
    if (p === '/api/mhl-pro/stripe-webhook' && req.method === 'POST') {
      if (!stripeClient || !STRIPE_WEBHOOK_SECRET)
        return send(res, 503, { error: 'MHL Pro webhooks are not configured.' });
      let rawBody;
      try {
        rawBody = await readRawLimited(req, 1_000_000);
      } catch (error) {
        if (error.statusCode === 413)
          return send(res, 413, { error: 'Stripe webhook payload is too large.' });
        console.error('[mhl-pro] Could not read Stripe webhook payload:', error.message);
        return send(res, 400, { error: 'Stripe webhook payload could not be read.' });
      }
      let event;
      try {
        event = stripeClient.webhooks.constructEvent(
          rawBody,
          String(req.headers['stripe-signature'] || ''),
          STRIPE_WEBHOOK_SECRET,
        );
      } catch (error) {
        console.warn('[mhl-pro] Rejected Stripe webhook signature:', error.message);
        return send(res, 400, { error: 'Stripe webhook signature is invalid.' });
      }
      try {
        processMhlProStripeEvent(event);
      } catch (error) {
        console.error('[mhl-pro] Could not apply verified Stripe event:', error.message);
        return send(res, 500, { error: 'Verified Stripe event could not be saved.' });
      }
      return send(res, 200, { received: true });
    }
    if (p === '/auth/steam' && req.method === 'GET') {
      const origin = requestOrigin(req);
      if (!origin) return send(res, 503, 'Steam sign-in requires a valid HTTPS site origin.', 'text/plain; charset=utf-8');
      if (!allowPublic(publicLimitKey('steam-login', req), 20, 60 * 60 * 1000)) {
        return send(res, 429, 'Too many Steam sign-in attempts. Please try again later.', 'text/plain; charset=utf-8');
      }
      if (steamStates.size >= 10000) steamStates.delete(steamStates.keys().next().value);
      const state = crypto.randomBytes(24).toString('hex');
      const realm = origin + '/';
      const returnTo = `${origin}/auth/steam/callback?state=${state}`;
      const requestedReturnPath = url.searchParams.get('return');
      if (requestedReturnPath === '/mhl-pro-admin') {
        const adminToken = getCookie(req, 'mhl_session');
        const proofToken = getCookie(req, 'mhl_proof');
        const proof = proofToken && mhlProAdminPasswordProofs.get(proofToken);
        if (!isAdmin(req) || !proof || proof.adminToken !== adminToken || proof.expires <= Date.now())
          return send(res, 401, 'Re-enter the admin password before Steam sign-in.', 'text/plain; charset=utf-8');
      }
      const returnPath = ['/sign-up', '/replays', '/mhl-pro', '/mhl-pro-panel', '/mhl-pro-admin', '/link-discord'].includes(requestedReturnPath) || createPugJoin.PAGE.test(requestedReturnPath || '')
        ? requestedReturnPath : '/player-login';
      steamStates.set(state, { returnTo, realm, returnPath, expires: Date.now() + STEAM_STATE_MS });
      const login = new URL(STEAM_OPENID);
      login.searchParams.set('openid.ns', 'http://specs.openid.net/auth/2.0');
      login.searchParams.set('openid.mode', 'checkid_setup');
      login.searchParams.set('openid.realm', realm);
      login.searchParams.set('openid.return_to', returnTo);
      login.searchParams.set('openid.identity', 'http://specs.openid.net/auth/2.0/identifier_select');
      login.searchParams.set('openid.claimed_id', 'http://specs.openid.net/auth/2.0/identifier_select');
      const secure = origin.startsWith('https://') ? '; Secure' : '';
      return send(res, 302, 'Redirecting to Steam', 'text/plain; charset=utf-8', {
        Location: login.toString(),
        'Set-Cookie': `mhl_steam_state=${state}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${STEAM_STATE_MS / 1000}${secure}`,
      });
    }
    if (p === '/auth/steam/callback' && req.method === 'GET') {
      const origin = requestOrigin(req);
      const state = url.searchParams.get('state') || '';
      const stateCookie = getCookie(req, 'mhl_steam_state');
      const pending = state && stateCookie === state ? steamStates.get(state) : null;
      if (!origin || !pending || pending.expires < Date.now()) return steamFailure(res);
      steamStates.delete(state);

      const params = url.searchParams;
      const claimed = params.get('openid.claimed_id') || '';
      const identity = params.get('openid.identity') || '';
      const endpoint = params.get('openid.op_endpoint') || '';
      const nonce = params.get('openid.response_nonce') || '';
      const signed = new Set((params.get('openid.signed') || '').split(','));
      const idMatch = claimed.match(/^https?:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/i);
      const nonceDate = nonce.slice(0, 20);
      const nonceTime = Date.parse(nonceDate);
      const requiredSigned = ['op_endpoint', 'claimed_id', 'identity', 'return_to', 'response_nonce'];
      if (params.get('openid.ns') !== 'http://specs.openid.net/auth/2.0' ||
          params.get('openid.mode') !== 'id_res' ||
          endpoint !== STEAM_OPENID || !idMatch || identity !== claimed ||
          params.get('openid.return_to') !== pending.returnTo ||
          !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(nonceDate) ||
          !Number.isFinite(nonceTime) || Math.abs(Date.now() - nonceTime) > 10 * 60 * 1000 ||
          nonce.length > 256 || requiredSigned.some(field => !signed.has(field)) ||
          steamNonces.has(nonce)) return steamFailure(res, pending.returnPath === '/mhl-pro-admin');

      if (steamNonces.size >= 10000) steamNonces.delete(steamNonces.keys().next().value);
      steamNonces.set(nonce, Date.now() + 10 * 60 * 1000);
      const verification = new URLSearchParams();
      for (const [key, value] of params) if (key.startsWith('openid.')) verification.append(key, value);
      verification.set('openid.mode', 'check_authentication');
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      let verified = false;
      try {
        const check = await fetch(STEAM_OPENID, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: verification.toString(),
          signal: controller.signal,
        });
        const result = await check.text();
        verified = check.ok && /^is_valid:true\s*$/m.test(result);
      } catch {
        verified = false;
      } finally {
        clearTimeout(timeout);
      }
      if (!verified) return steamFailure(res, pending.returnPath === '/mhl-pro-admin');

      const steamId = idMatch[1];
      if (pending.returnPath === '/mhl-pro-admin') {
        const proofToken = getCookie(req, 'mhl_proof');
        const proof = proofToken && mhlProAdminPasswordProofs.get(proofToken);
        const adminToken = proof && proof.adminToken;
        const adminExpires = adminToken && sessions.get(adminToken);
        const secure = origin.startsWith('https://') ? '; Secure' : '';
        const clearState = `mhl_steam_state=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`;
        const clearProof = `mhl_proof=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`;
        if (!adminToken || !proof || proof.expires <= Date.now() ||
            !adminExpires || adminExpires <= Date.now()) {
          return send(res, 303, 'Returning to admin sign-in', 'text/plain; charset=utf-8', {
            Location: '/admin?mhlpro=reauth',
            'Set-Cookie': [clearState, clearProof],
          });
        }
        mhlProAdminPasswordProofs.delete(proofToken);
        if (steamId !== MHL_PRO_ADMIN_STEAM_ID) {
          return send(res, 303, 'This Steam account is not authorized for MHL Pro administration.', 'text/plain; charset=utf-8', {
            Location: '/admin?mhlpro=denied',
            'Set-Cookie': [clearState, clearProof],
          });
        }
        const elevatedToken = crypto.randomBytes(32).toString('hex');
        mhlProAdminSessions.set(elevatedToken, {
          adminToken,
          expires: Date.now() + MHL_PRO_ADMIN_SESSION_MS,
        });
        return send(res, 303, 'MHL Pro admin sign-in complete', 'text/plain; charset=utf-8', {
          Location: '/admin?mhlpro=success',
          'Set-Cookie': [
            `mhl_pro_admin=${elevatedToken}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${MHL_PRO_ADMIN_SESSION_MS / 1000}${secure}`,
            clearState,
            clearProof,
          ],
        });
      }

      const token = crypto.randomBytes(32).toString('hex');
      const { profileUrl, lookupFailed } = await steamProfileUrl(steamId);
      try {
        savePlayerSession(token, { steamId, profileUrl, lookupFailed });
      } catch (error) {
        console.error('[player-session] Could not persist Steam sign-in:', error.message);
        return send(res, 500, { error: 'Could not save your Steam sign-in. Please try again.' });
      }
      const secure = origin.startsWith('https://') ? '; Secure' : '';
      return send(res, 303, 'Signed in with Steam', 'text/plain; charset=utf-8', {
        Location: pending.returnPath === '/link-discord' ? discordLogin.steamDone(req, steamId) : `${pending.returnPath}?steam=connected`,
        'Set-Cookie': [
          playerSessionCookie(token, secure),
          `mhl_steam_state=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`,
        ],
      });
    }
    if (p === '/api/player/game-login' && req.method === 'POST') {
      if (!STEAM_API_KEY)
        return send(res, 503, { error: 'In-game Steam sign-in is not configured on this website.' });
      if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json'))
        return send(res, 415, { error: 'The in-game sign-in request must use JSON.' });
      if (!allowPublic(publicLimitKey('steam-game-login', req), 20, 60 * 60 * 1000))
        return send(res, 429, { error: 'Too many in-game sign-in attempts. Please try again later.' });

      let payload;
      try {
        payload = JSON.parse(await readBody(req, 12000) || '{}');
      } catch {
        return send(res, 400, { error: 'The in-game sign-in request is invalid.' });
      }
      const ticket = payload && typeof payload.ticket === 'string' ? payload.ticket : '';
      const returnPath = payload && payload.returnPath;
      if (ticket.length < 64 || ticket.length > 8192 || ticket.length % 2 !== 0 ||
          !/^[a-f0-9]+$/i.test(ticket) ||
          !['/', '/player-login', '/player-banner'].includes(returnPath))
        return send(res, 400, { error: 'The in-game sign-in request is invalid.' });

      let steamId;
      try {
        steamId = await authenticateGameSteamTicket(ticket);
      } catch (error) {
        console.error('[steam-game-login] Steam ticket validation failed:', error.message);
        return send(res, 503, { error: 'Steam sign-in could not be verified right now. Please try again.' });
      }
      if (!steamId)
        return send(res, 401, { error: 'Steam could not verify the game sign-in. Please try again.' });

      if (steamGameLoginCodes.size >= 10000)
        steamGameLoginCodes.delete(steamGameLoginCodes.keys().next().value);
      const code = crypto.randomBytes(32).toString('hex');
      steamGameLoginCodes.set(code, {
        steamId,
        returnPath,
        expires: Date.now() + STEAM_GAME_LOGIN_CODE_MS,
      });
      return send(res, 200, { code });
    }
    if (p === '/api/player/game-banner' && req.method === 'POST') {
      if (!STEAM_API_KEY)
        return send(res, 503, { error: 'In-game Steam account verification is not configured on this website.' });
      if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json'))
        return send(res, 415, { error: 'The in-game banner request must use JSON.' });
      if (!allowPublic(publicLimitKey('steam-game-banner', req), 30, 60 * 60 * 1000))
        return send(res, 429, { error: 'Too many in-game banner requests. Please try again later.' });

      let payload;
      try {
        payload = JSON.parse(await readBody(req, 65536) || '{}');
      } catch {
        return send(res, 400, { error: 'The in-game banner request is invalid.' });
      }
      const ticket = payload && typeof payload.ticket === 'string' ? payload.ticket : '';
      if (ticket.length < 64 || ticket.length > 8192 || ticket.length % 2 !== 0 ||
          !/^[a-f0-9]+$/i.test(ticket) ||
          !['load', 'save', 'achievements'].includes(payload.action))
        return send(res, 400, { error: 'The in-game banner request is invalid.' });

      let steamId;
      try {
        steamId = await authenticateGameSteamTicket(ticket);
      } catch (error) {
        console.error('[steam-game-banner] Steam account verification failed:', error.message);
        return send(res, 503, { error: 'Your Steam account could not be verified right now. Please try again.' });
      }
      if (!steamId)
        return send(res, 401, { error: 'Steam could not verify the account running the game. Please try again.' });

      const { profileUrl, lookupFailed } = await steamProfileUrl(steamId);
      const player = { steamId, profileUrl, lookupFailed };
      const data = readData();
      const signup = signupForPlayer(data, player);
      if (!signup) {
        const matches = data.signups.filter(item =>
          (player.steamId && item.steamId === player.steamId) ||
          (steamKey(player.profileUrl) && steamKey(item.steam) === steamKey(player.profileUrl)));
        if (matches.length > 1)
          return send(res, 409, { error: 'More than one signup is linked to this Steam profile. Please ask league staff for help.' });
        if (lookupFailed)
          return send(res, 503, { error: 'Steam could not resolve your profile link right now. Please try again later.' });
        return send(res, 404, { error: 'Could not find one signup linked to this Steam profile.' });
      }

      if (payload.action === 'achievements')
        return send(res, 200, playerAchievementsPayloadFor(data, signup));
      if (payload.action === 'load')
        return send(res, 200, { signup: playerBannerSignupPayload(data, signup, { own: true }) });

      const changes = payload.bannerConfig;
      if (!changes || typeof changes !== 'object' || Array.isArray(changes))
        return send(res, 400, { error: 'The in-game banner configuration is invalid.' });
      if (payload.badgeSlots !== undefined)
        changes.badgeSlots = payload.badgeSlots;
      const saved = savePlayerBannerConfig(data, signup, changes);
      if (saved.error)
        return send(res, saved.status, { error: saved.error });
      return send(res, 200, { ok: true, ...saved });
    }
    if (p === '/api/player/game-login/consume' && req.method === 'POST') {
      const origin = requestOrigin(req);
      if (!origin || req.headers.origin !== origin)
        return send(res, 403, { error: 'The in-game sign-in request must come from this website.' });
      if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json'))
        return send(res, 415, { error: 'The in-game sign-in request must use JSON.' });

      let payload;
      try {
        payload = JSON.parse(await readBody(req, 1024) || '{}');
      } catch {
        return send(res, 400, { error: 'The in-game sign-in code is invalid.' });
      }
      const code = payload && typeof payload.code === 'string' ? payload.code : '';
      const pending = /^[a-f0-9]{64}$/.test(code) ? steamGameLoginCodes.get(code) : null;
      if (!pending || pending.expires <= Date.now())
        return send(res, 401, { error: 'This in-game sign-in has expired. Please reopen the page from Puck.' });
      steamGameLoginCodes.delete(code);

      const { profileUrl, lookupFailed } = await steamProfileUrl(pending.steamId);
      const token = crypto.randomBytes(32).toString('hex');
      try {
        savePlayerSession(token, {
          steamId: pending.steamId,
          profileUrl,
          lookupFailed,
        });
      } catch (error) {
        console.error('[player-session] Could not persist in-game Steam sign-in:', error.message);
        return send(res, 500, { error: 'Could not save your Steam sign-in. Please try again.' });
      }
      const secure = origin.startsWith('https://') ? '; Secure' : '';
      return send(res, 200, { ok: true, returnPath: pending.returnPath }, 'application/json', {
        'Set-Cookie': playerSessionCookie(token, secure),
      });
    }
    if (p === '/api/player/me' && req.method === 'GET') {
      const player = playerSession(req);
      const playerToken = currentSandbox() ? null : getCookie(req, 'mhl_player');
      const sessionCookie = player && playerToken
        ? { 'Set-Cookie': playerSessionCookie(playerToken, requestOrigin(req).startsWith('https://') ? '; Secure' : '') }
        : {};
      return send(res, 200, {
        authenticated: !!player,
        steamId: player ? player.steamId : '',
        profileUrl: player ? player.profileUrl : '',
        profileLookupFailed: !!(player && player.lookupFailed),
      }, 'application/json', sessionCookie);
    }
    if (p === '/api/mhl-pro' && req.method === 'GET') {
      const data = readData();
      const player = playerSession(req);
      const signup = player && signupForPlayer(data, player);
      const tierKey = !signup ? '' :
        isInPlayerGroup(data, signup, 'mhl-pro-elite') ? 'elite' :
          isInPlayerGroup(data, signup, 'mhl-pro-deluxe') ? 'deluxe' :
            isInPlayerGroup(data, signup, 'mhl-pro') ? 'pro' : 'free';
      const membership = player && data.mhlPro.members.find(item =>
        item.steamId === player.steamId &&
        ['active', 'trialing', 'past_due', 'incomplete', 'unpaid'].includes(item.status));
      return send(res, 200, {
        paymentsReady: mhlProPaymentsReady(),
        currency: 'eur',
        donationAmounts: MHL_PRO_DONATION_AMOUNTS,
        customDonationMinimum: MHL_PRO_CUSTOM_DONATION_MIN_AMOUNT,
        customDonationMaximum: MHL_PRO_CUSTOM_DONATION_MAX_AMOUNT,
        donationPerks: data.mhlPro.donationPerks,
        tiers: Object.fromEntries(Object.entries(MHL_PRO_TIERS).map(([key, defaults]) => [
          key,
          {
            name: data.mhlPro.tiers[key].name,
            amount: defaults.amount,
            perks: data.mhlPro.tiers[key].perks,
          },
        ])),
        player: {
          signedIn: !!player,
          linkedSignup: !!signup,
          displayName: signup ? signup.name : '',
          tierKey,
        },
        membership: membership ? {
          tierKey: membership.tierKey,
          tierName: data.mhlPro.tiers[membership.tierKey].name,
          status: membership.status,
          cancelAtPeriodEnd: membership.cancelAtPeriodEnd,
          canManage: !!membership.customerId && mhlProPaymentsReady(),
        } : null,
      });
    }
    if (p === '/api/mhl-pro/panel' && req.method === 'GET') {
      const data = readData();
      const player = playerSession(req);
      const signup = player && signupForPlayer(data, player);
      const sandboxPreview = isSandboxFeaturePreview(req);
      const canManageGroups = sandboxPreview || !!mhlProAdminSession(req);
      const groups = MHL_PRO_PLAYER_GROUPS.map(group => ({
        id: group.id,
        name: group.id === 'mhl-pro' ? 'MHL Pro'
          : group.id === 'mhl-pro-deluxe' ? 'MHL Pro Deluxe'
            : group.id === 'mhl-pro-elite' ? 'MHL Pro Elite' : 'Donators',
      }));
      const memberGroups = signup ? groups
        .filter(group => sandboxPreview || isInPlayerGroup(data, signup, group.id))
        .map(group => group.name) : [];
      const hasAccess = canManageGroups || memberGroups.length > 0;
      if (!hasAccess)
        return send(res, 200, { canAccess: false });

      const steamId = signup ? signupSteamId(signup) : '';
      const donationTotal = signup
        ? lifetimeDonationsCentsForSignup(data, signup) : 0;
      const anthemEligible = canUsePlayerAnthems(data, signup, req);
      const playerAnthems = steamId ? data.mhlPro.playerAnthems
        .filter(item => item.steamId === steamId) : [];
      const activeAnthem = steamId ? selectedPlayerAnthemFor(data, steamId) : null;
      const anthemUploadLimit = playerAnthemUploadLimitFor(data, signup, req);
      const canReplaceAnthem = anthemUploadLimit === 1 && playerAnthems.length === 1;
      const canUploadAnthems = playerAnthems.length < anthemUploadLimit || canReplaceAnthem;
      const anthemView = (anthem, owner) => {
        const authorSignup = data.signups.find(item =>
          item.id === anthem.signupId || signupSteamId(item) === anthem.steamId);
        const view = {
          id: anthem.id,
          displayName: anthem.displayName,
          author: authorSignup ? cleanMhlProDisplayName(authorSignup.name) : 'MHL Pro Player',
          trimStart: anthem.trimStart,
          trimEnd: anthem.trimEnd,
          visibility: anthem.visibility,
          active: !!activeAnthem && anthem.id === activeAnthem.id,
          updatedAt: anthem.updatedAt,
          mediaUrl: `/api/mhl-pro/anthems/${anthem.id}/media`,
          previewUrl: anthem.previewFile ? `/api/mhl-pro/anthems/${anthem.id}/cover` : '',
        };
        if (!owner) delete view.visibility;
        return view;
      };
      const response = {
        canAccess: true,
        canManageGroups,
        sandboxPreview,
        player: signup ? {
          displayName: signup.name,
          steamId,
          groups: memberGroups,
          donationTotal,
        } : null,
        anthemEligible,
        anthemUploadLimit,
        canUploadAnthems,
        canReplaceAnthem,
        anthem: activeAnthem ? {
          url: anthemEligible
            ? `/api/mod/player-anthem/asset/${activeAnthem.id}` : '',
        } : null,
        myAnthems: playerAnthems
          .slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .map(anthem => anthemView(anthem, true)),
        publishedAnthems: data.mhlPro.playerAnthems
          .filter(anthem => anthem.visibility === 'public')
          .slice().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
          .map(anthem => anthemView(anthem, false)),
      };
      if (canManageGroups) {
        response.groups = groups;
        const groupPlayers = sandboxPreview
          ? data.signups.filter(item => currentSandbox().accountsById.has(item.id))
          : data.signups;
        response.players = groupPlayers.map(item => ({
          steamId: signupSteamId(item),
          displayName: str(item.discord || item.name, 80),
        })).filter(item => item.steamId);
        response.groupMembers = Object.fromEntries(groups.map(group => [
          group.id,
          response.players.filter(item => {
            const member = groupPlayers.find(candidate => signupSteamId(candidate) === item.steamId);
            return member && isInPlayerGroup(data, member, group.id);
          }),
        ]));
      }
      return send(res, 200, response);
    }
    if (p === '/api/mhl-pro/panel/anthems' && req.method === 'POST') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam before managing your anthem.' });
      const origin = requestOrigin(req);
      if (!origin || req.headers.origin !== origin)
        return send(res, 403, { error: 'Manage your anthem from the MHL Pro Panel.' });
      const data = readData();
      const signup = signupForPlayer(data, player);
      const steamId = signup && signupSteamId(signup);
      if (!signup || !steamId)
        return send(res, 403, { error: 'Link your Steam account to a player signup before managing an anthem.' });
      if (!canUsePlayerAnthems(data, signup, req))
        return send(res, 403, { error: 'MHL Pro members can use published player anthems.' });
      const initialPlayerAnthems = data.mhlPro.playerAnthems
        .filter(anthem => anthem.steamId === steamId);
      const initialUploadLimit = playerAnthemUploadLimitFor(data, signup, req);
      if (!initialUploadLimit)
        return send(res, 403, { error: 'Personal anthem uploads are available to MHL Pro Deluxe, Elite, and players with at least €15 in linked lifetime donations.' });
      if (initialPlayerAnthems.length >= initialUploadLimit &&
          !(initialUploadLimit === 1 && initialPlayerAnthems.length === 1))
        return send(res, 409, {
          error: `Your membership allows up to ${initialUploadLimit} personal anthem${initialUploadLimit === 1 ? '' : 's'}. Remove one before adding another.`,
        });

      const contentType = String(req.headers['content-type'] || '');
      if (!/^multipart\/form-data\s*;/i.test(contentType))
        return send(res, 400, { error: 'Upload your anthem using the panel form.' });
      let parts;
      try {
        const buffer = await readRawLimited(req, 23_000_000);
        parts = parseMultipart(buffer, contentType);
      } catch (error) {
        if (error && error.statusCode === 413)
          return send(res, 413, { error: 'The upload is too large. MP4 files must be up to 20 MB and artwork up to 2 MB.' });
        return send(res, 400, { error: error.message || 'The upload form could not be read.' });
      }
      const video = parts.get('video');
      if (!video || video.buffer.length < 12 ||
          video.buffer.length > 20_000_000 ||
          video.contentType !== 'video/mp4' ||
          video.buffer.slice(4, 8).toString('ascii') !== 'ftyp')
        return send(res, 400, { error: 'The uploaded file is not a valid MP4 video.' });
      const displayName = cleanMhlProAnthemName(parts.get('displayName')?.buffer.toString('utf8'));
      if (!displayName) return send(res, 400, { error: 'Enter a display name for your anthem.' });
      const visibility = parts.get('visibility')?.buffer.toString('utf8');
      if (visibility !== 'private' && visibility !== 'public')
        return send(res, 400, { error: 'Choose whether your anthem is private or public.' });
      const trimStart = Number(parts.get('trimStart')?.buffer.toString('utf8'));
      const trimEnd = Number(parts.get('trimEnd')?.buffer.toString('utf8'));
      if (!Number.isFinite(trimStart) || !Number.isFinite(trimEnd) ||
          trimStart < 0 || trimEnd <= trimStart || trimEnd - trimStart > 15 ||
          trimEnd > 86_400)
        return send(res, 400, { error: 'Choose an anthem segment that is no longer than 15 seconds.' });
      const preview = parts.get('preview');
      const previewExt = preview && sniff(preview.buffer);
      if (preview && (preview.buffer.length > 2_000_000 ||
          !['png', 'jpg', 'webp'].includes(previewExt) ||
          preview.contentType !== IMG_TYPES[previewExt]))
        return send(res, 400, { error: 'Artwork must be a PNG, JPG, or WEBP image up to 2 MB.' });
      const currentData = readData();
      const currentSignup = signupForPlayer(currentData, player);
      if (!currentSignup || signupSteamId(currentSignup) !== steamId)
        return send(res, 403, { error: 'Link your Steam account to a player signup before managing an anthem.' });
      if (!canUsePlayerAnthems(currentData, currentSignup, req))
        return send(res, 403, { error: 'MHL Pro members can use published player anthems.' });
      const currentPlayerAnthems = currentData.mhlPro.playerAnthems
        .filter(anthem => anthem.steamId === steamId);
      const uploadLimit = playerAnthemUploadLimitFor(currentData, currentSignup, req);
      if (!uploadLimit)
        return send(res, 403, { error: 'Personal anthem uploads are available to MHL Pro Deluxe, Elite, and players with at least €15 in linked lifetime donations.' });
      if (currentPlayerAnthems.length >= uploadLimit &&
          !(uploadLimit === 1 && currentPlayerAnthems.length === 1))
        return send(res, 409, {
          error: `Your membership allows up to ${uploadLimit} personal anthem${uploadLimit === 1 ? '' : 's'}. Remove one before adding another.`,
        });
      const replacedAnthem = uploadLimit === 1 && currentPlayerAnthems.length === 1
        ? currentPlayerAnthems[0] : null;
      const replacedFile = replacedAnthem && replacedAnthem.file;
      const replacedPreviewFile = replacedAnthem && replacedAnthem.previewFile;
      const id = replacedAnthem ? replacedAnthem.id : crypto.randomBytes(8).toString('hex');
      const file = crypto.randomBytes(8).toString('hex') + '.mp4';
      const previewFile = preview ? crypto.randomBytes(8).toString('hex') + '.' + previewExt : '';
      const storedFiles = [];
      try {
        storeUpload(file, video.buffer);
        storedFiles.push(file);
        if (preview) {
          storeUpload(previewFile, preview.buffer);
          storedFiles.push(previewFile);
        }
      } catch (error) {
        storedFiles.forEach(removePlayerAnthemFile);
        return send(res, error.statusCode || 500, { error: error.message });
      }
      const updatedAt = new Date().toISOString();
      const replacement = {
        id,
        steamId,
        signupId: currentSignup.id,
        file,
        previewFile,
        displayName,
        visibility,
        trimStart,
        trimEnd,
        active: true,
        createdAt: replacedAnthem ? replacedAnthem.createdAt : updatedAt,
        updatedAt,
      };
      if (replacedAnthem)
        Object.assign(replacedAnthem, replacement);
      else
        currentData.mhlPro.playerAnthems.push(replacement);
      setPlayerAnthemSelection(currentData, steamId, id);
      try {
        writeData(currentData);
      } catch (error) {
        storedFiles.forEach(removePlayerAnthemFile);
        throw error;
      }
      if (replacedAnthem) {
        removePlayerAnthemFile(replacedFile);
        removePlayerAnthemFile(replacedPreviewFile);
      }
      return send(res, 200, { ok: true, id, replaced: !!replacedAnthem });
    }
    const anthemActionMatch = p.match(/^\/api\/mhl-pro\/panel\/anthems\/([a-f0-9]{16})(?:\/(active|visibility))?$/);
    if (anthemActionMatch && ['POST', 'DELETE'].includes(req.method)) {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam before managing your anthem.' });
      const origin = requestOrigin(req);
      if (!origin || req.headers.origin !== origin)
        return send(res, 403, { error: 'Manage your anthem from the MHL Pro Panel.' });
      const data = readData();
      const signup = signupForPlayer(data, player);
      const steamId = signup && signupSteamId(signup);
      if (!signup || !steamId)
        return send(res, 403, { error: 'Link your Steam account to a player signup before managing an anthem.' });
      const id = anthemActionMatch[1];
      const action = anthemActionMatch[2] || '';
      const anthem = data.mhlPro.playerAnthems.find(item =>
        item.id === id);
      if (!anthem) return send(res, 404, { error: 'Player anthem not found.' });
      if (action === 'active' && req.method === 'POST') {
        if (anthem.steamId !== steamId && anthem.visibility !== 'public')
          return send(res, 404, { error: 'Player anthem not found.' });
        if (!canUsePlayerAnthems(data, signup, req))
          return send(res, 403, { error: 'MHL Pro members can use published player anthems.' });
        setPlayerAnthemSelection(data, steamId, id);
        writeData(data);
        return send(res, 200, { ok: true });
      }
      if (req.method === 'DELETE' && action)
        return send(res, 404, { error: 'Player anthem action not found.' });
      if (anthem.steamId !== steamId)
        return send(res, 404, { error: 'Player anthem not found.' });
      if (req.method === 'DELETE') {
        data.mhlPro.playerAnthems = data.mhlPro.playerAnthems
          .filter(item => item.id !== id);
        const affectedSelections = data.mhlPro.playerAnthemSelections
          .filter(item => item.anthemId === id);
        data.mhlPro.playerAnthemSelections = data.mhlPro.playerAnthemSelections
          .filter(item => item.anthemId !== id);
        for (const selection of affectedSelections) {
          if (selection.steamId !== steamId) continue;
          const nextActive = data.mhlPro.playerAnthems
            .filter(item => item.steamId === steamId)
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
          if (nextActive) setPlayerAnthemSelection(data, steamId, nextActive.id);
        }
        writeData(data);
        removePlayerAnthemFile(anthem.file);
        removePlayerAnthemFile(anthem.previewFile);
        return send(res, 200, { ok: true });
      }
      if (action === 'visibility') {
        let body;
        try {
          body = JSON.parse(await readBody(req, 5000));
        } catch {
          return send(res, 400, { error: 'The visibility request is invalid.' });
        }
        if (body.visibility !== 'private' && body.visibility !== 'public')
          return send(res, 400, { error: 'Choose whether your anthem is private or public.' });
        anthem.visibility = body.visibility;
        if (body.visibility === 'private')
          data.mhlPro.playerAnthemSelections = data.mhlPro.playerAnthemSelections
            .filter(item => item.anthemId !== id || item.steamId === steamId);
      } else {
        return send(res, 404, { error: 'Player anthem action not found.' });
      }
      if (action === 'visibility') anthem.updatedAt = new Date().toISOString();
      writeData(data);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/mhl-pro/panel/anthem' && req.method === 'DELETE') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam before managing your anthem.' });
      const origin = requestOrigin(req);
      if (!origin || req.headers.origin !== origin)
        return send(res, 403, { error: 'Manage your anthem from the MHL Pro Panel.' });
      const data = readData();
      const signup = signupForPlayer(data, player);
      const steamId = signup && signupSteamId(signup);
      if (!signup || !steamId)
        return send(res, 403, { error: 'Link your Steam account to a player signup before managing an anthem.' });
      const removed = data.mhlPro.playerAnthems.filter(item => item.steamId === steamId);
      data.mhlPro.playerAnthems = data.mhlPro.playerAnthems
        .filter(item => item.steamId !== steamId);
      const removedIds = new Set(removed.map(anthem => anthem.id));
      data.mhlPro.playerAnthemSelections = data.mhlPro.playerAnthemSelections
        .filter(item => !removedIds.has(item.anthemId));
      writeData(data);
      removed.forEach(anthem => {
        removePlayerAnthemFile(anthem.file);
        removePlayerAnthemFile(anthem.previewFile);
      });
      return send(res, 200, { ok: true });
    }
    const anthemAssetMatch = p.match(/^\/api\/mhl-pro\/anthems\/([a-f0-9]{16})\/(media|cover)$/);
    if (anthemAssetMatch && req.method === 'GET') {
      const [, id, assetType] = anthemAssetMatch;
      const data = readData();
      const anthem = data.mhlPro.playerAnthems.find(item => item.id === id);
      const player = playerSession(req);
      const signup = player && signupForPlayer(data, player);
      const owner = !!signup && signupSteamId(signup) === (anthem && anthem.steamId);
      if (!anthem || (anthem.visibility === 'private' && !owner))
        return send(res, 404, { error: 'Player anthem not found.' });
      const file = assetType === 'media' ? anthem.file : anthem.previewFile;
      if (!file || (assetType === 'media'
        ? !PLAYER_ANTHEM_FILE_RE.test(file)
        : !PLAYER_ANTHEM_PREVIEW_FILE_RE.test(file)))
        return send(res, 404, { error: 'Player anthem asset not found.' });
      const buffer = readPlayerAnthemAsset(file);
      if (!buffer) return send(res, 404, { error: 'Player anthem asset not found.' });
      if (assetType === 'media') return sendMp4Buffer(req, res, buffer);
      const ext = path.extname(file).slice(1);
      return send(res, 200, buffer, IMG_TYPES[ext], {
        'Cache-Control': 'private, no-store',
        'Content-Length': buffer.length,
      });
    }
    const anthemMatch = p.match(/^\/api\/mod\/player-anthem\/(\d{17})$/);
    if (anthemMatch && req.method === 'GET') {
      const steamId = anthemMatch[1];
      const data = readData();
      const signup = data.signups.find(item => signupSteamId(item) === steamId);
      if (!signup) return send(res, 404, { error: 'Player anthem not found.' });
      const eligible = canUsePlayerAnthems(data, signup, req);
      const anthem = selectedPlayerAnthemFor(data, steamId);
      if (!eligible || !anthem || !PLAYER_ANTHEM_FILE_RE.test(anthem.file))
        return send(res, 404, { error: 'Player anthem not found.' });
      return send(res, 200, {
        url: `/api/mod/player-anthem/asset/${anthem.id}`,
        trimStartSeconds: anthem.trimStart,
        trimEndSeconds: anthem.trimEnd,
      });
    }
    const modAnthemAssetMatch = p.match(/^\/api\/mod\/player-anthem\/asset\/(\d{17}|[a-f0-9]{16})$/);
    if (modAnthemAssetMatch && req.method === 'GET') {
      const anthemKey = modAnthemAssetMatch[1];
      const data = readData();
      const anthem = /^\d{17}$/.test(anthemKey)
        ? selectedPlayerAnthemFor(data, anthemKey)
        : data.mhlPro.playerAnthems.find(item => item.id === anthemKey);
      const isPlayerLookup = /^\d{17}$/.test(anthemKey);
      const signup = isPlayerLookup
        ? data.signups.find(item => signupSteamId(item) === anthemKey)
        : anthem && data.signups.find(item =>
          item.id === anthem.signupId || signupSteamId(item) === anthem.steamId);
      if (!anthem || !PLAYER_ANTHEM_FILE_RE.test(anthem.file))
        return send(res, 404, { error: 'Player anthem not found.' });
      if (isPlayerLookup && (!signup || !canUsePlayerAnthems(data, signup, req)))
        return send(res, 404, { error: 'Player anthem not found.' });
      if (!isPlayerLookup && anthem.visibility !== 'public' &&
          (!signup || !canUsePlayerAnthems(data, signup, req)))
        return send(res, 404, { error: 'Player anthem not found.' });
      const buffer = readPlayerAnthemAsset(anthem.file);
      if (!buffer) return send(res, 404, { error: 'Player anthem not found.' });
      return sendMp4Buffer(req, res, buffer);
    }
    if (p === '/api/mhl-pro/panel/groups' && req.method === 'POST') {
      const sandboxPreview = isSandboxFeaturePreview(req);
      if (!mhlProAdminSession(req) && !sandboxPreview)
        return send(res, 401, { error: 'MHL Pro administrator access is required.' });
      const origin = requestOrigin(req);
      if (!origin || req.headers.origin !== origin)
        return send(res, 403, { error: 'Manage player groups from Admin > MHL Pro.' });
      let payload;
      try {
        payload = JSON.parse(await readBody(req, 10_000) || '{}');
      } catch {
        return send(res, 400, { error: 'The group update request is invalid.' });
      }
      const group = MHL_PRO_PLAYER_GROUPS.find(item => item.id === payload.groupId);
      const steamId = String(payload.steamId || '');
      const action = payload.action;
      if (!group || !/^\d{17}$/.test(steamId) || !['add', 'remove'].includes(action))
        return send(res, 400, { error: 'Choose a valid group, player, and action.' });
      const data = readData();
      if (!data.signups.some(item => signupSteamId(item) === steamId &&
          (!sandboxPreview || currentSandbox().accountsById.has(item.id))))
        return send(res, 404, { error: 'That Steam account is not linked to an MHL player.' });
      const override = data.mhlPro.groupOverrides[group.id];
      override.includedSteamIds = override.includedSteamIds.filter(id => id !== steamId);
      override.excludedSteamIds = override.excludedSteamIds.filter(id => id !== steamId);
      if (action === 'add') override.includedSteamIds.push(steamId);
      else override.excludedSteamIds.push(steamId);
      writeData(data);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/mhl-pro/checkout' && req.method === 'POST') {
      if (!mhlProPaymentsReady())
        return send(res, 503, { error: 'MHL Pro payments are not connected yet.' });
      const origin = requestOrigin(req);
      if (!origin || req.headers.origin !== origin)
        return send(res, 403, { error: 'Start checkout from the MHL Pro page.' });
      if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json'))
        return send(res, 415, { error: 'Checkout details must use JSON.' });
      if (!allowPublic(publicLimitKey('mhl-pro-checkout', req), 8, 10 * 60 * 1000))
        return send(res, 429, { error: 'Too many checkout attempts. Please try again later.' });
      let payload;
      try {
        payload = JSON.parse(await readBody(req, 4096) || '{}');
      } catch {
        return send(res, 400, { error: 'Checkout details are invalid.' });
      }
      const data = readData();
      const displayNameFromBody = cleanMhlProDisplayName(payload && payload.displayName);
      const player = playerSession(req);
      const signup = player && signupForPlayer(data, player);
      const kind = payload && payload.kind;
      let mode, amount, productName, tierKey = '', displayName = displayNameFromBody;
      let steamId = '', signupId = '';
      if (kind === 'donation') {
        amount = Number(payload.amount);
        const validFixedAmount = MHL_PRO_DONATION_AMOUNTS.includes(amount);
        const validCustomAmount = payload.customAmount === true &&
          isMhlProDonationAmount(amount) &&
          amount >= MHL_PRO_CUSTOM_DONATION_MIN_AMOUNT;
        if (!validFixedAmount && !validCustomAmount)
          return send(res, 400, { error: 'Choose a listed amount or enter a custom amount of at least €1.00.' });
        if (signup) {
          displayName = cleanMhlProDisplayName(signup.name);
          steamId = player.steamId;
          signupId = signup.id;
        }
        if (!displayName)
          return send(res, 400, { error: 'Enter the name to show in the Donators group.' });
        mode = 'payment';
        productName = `MHL donation €${(amount / 100).toFixed(2)}`;
      } else if (kind === 'subscription') {
        tierKey = str(payload.tierKey, 20);
        if (!Object.prototype.hasOwnProperty.call(MHL_PRO_TIERS, tierKey))
          return send(res, 400, { error: 'Choose a valid MHL Pro tier.' });
        if (!player)
          return send(res, 401, { error: 'Sign in with Steam before starting a monthly subscription.' });
        if (!signup)
          return send(res, 403, { error: 'A linked MHL signup is required for a monthly subscription.' });
        if (data.mhlPro.members.some(member =>
          member.steamId === player.steamId &&
          ['active', 'trialing', 'past_due', 'incomplete', 'unpaid'].includes(member.status)))
          return send(res, 409, { error: 'You already have a monthly subscription. Use Manage subscription first.' });
        amount = MHL_PRO_TIERS[tierKey].amount;
        productName = data.mhlPro.tiers[tierKey].name;
        displayName = cleanMhlProDisplayName(signup.name);
        steamId = player.steamId;
        signupId = signup.id;
        mode = 'subscription';
      } else {
        return send(res, 400, { error: 'Choose a one-time donation or monthly subscription.' });
      }
      const metadata = {
        mhl_pro_kind: kind,
        mhl_pro_display_name: displayName,
        mhl_pro_amount: String(amount),
        mhl_pro_tier: tierKey,
        mhl_pro_steam_id: steamId,
        mhl_pro_signup_id: signupId,
      };
      const originUrl = mhlProPublicOrigin();
      const sessionOptions = {
        mode,
        integration_identifier: `mhl-pro-${Array.from(
          crypto.randomBytes(8),
          byte => String.fromCharCode(97 + (byte % 26)),
        ).join('')}`,
        line_items: [{
          price_data: {
            currency: 'eur',
            product_data: { name: productName },
            unit_amount: amount,
            ...(mode === 'subscription' ? { recurring: { interval: 'month' } } : {}),
          },
          quantity: 1,
        }],
        success_url: `${originUrl}/mhl-pro?payment=success`,
        cancel_url: `${originUrl}/mhl-pro?payment=cancelled`,
        metadata,
        ...(mode === 'payment'
          ? { payment_intent_data: { metadata } }
          : { client_reference_id: signupId, subscription_data: { metadata } }),
      };
      try {
        const session = await stripeClient.checkout.sessions.create(sessionOptions, {
          idempotencyKey: `mhlpro_${crypto.randomUUID()}`,
        });
        if (!session.url) {
          console.error('[mhl-pro] Stripe checkout returned no hosted URL.');
          return send(res, 502, { error: 'Stripe could not start checkout. Please try again later.' });
        }
        return send(res, 200, { url: session.url });
      } catch (error) {
        console.error(
          '[mhl-pro] Stripe checkout creation failed:',
          error.type || error.name || 'Stripe API error',
          error.code || '',
          error.message || 'No error message',
          error.requestId || '',
        );
        return send(res, 502, { error: 'Stripe could not start checkout. Please try again later.' });
      }
    }
    if (p === '/api/mhl-pro/portal' && req.method === 'POST') {
      if (!mhlProPaymentsReady())
        return send(res, 503, { error: 'MHL Pro payments are not connected yet.' });
      const origin = requestOrigin(req);
      if (!origin || req.headers.origin !== origin)
        return send(res, 403, { error: 'Open subscription management from the MHL Pro page.' });
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to manage your subscription.' });
      const data = readData();
      const membership = data.mhlPro.members.find(item =>
        item.steamId === player.steamId && item.customerId &&
        ['active', 'trialing', 'past_due', 'incomplete', 'unpaid'].includes(item.status));
      if (!membership)
        return send(res, 404, { error: 'No manageable MHL Pro subscription was found for this Steam account.' });
      try {
        const session = await stripeClient.billingPortal.sessions.create({
          customer: membership.customerId,
          return_url: `${mhlProPublicOrigin()}/mhl-pro`,
        });
        if (!session.url) {
          console.error('[mhl-pro] Stripe customer portal returned no hosted URL.');
          return send(res, 502, { error: 'Stripe could not open subscription management. Please try again later.' });
        }
        return send(res, 200, { url: session.url });
      } catch (error) {
        console.error('[mhl-pro] Stripe customer portal creation failed:', error.type || error.name || 'Stripe API error');
        return send(res, 502, { error: 'Stripe could not open subscription management. Please try again later.' });
      }
    }
    if (p === '/api/captain/schedule' && req.method === 'GET') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to manage your team schedule.' });
      const data = readData();
      const team = captainPanelTeamForPlayer(data, player);
      if (!team) return send(res, 403, { error: 'This Steam account is not assigned as a team captain or assistant captain.' });
      const teamsById = new Map(data.season2Teams.map(item => [item.id, item]));
      const roundsById = new Map(data.season2Rounds.map(item => [item.id, item]));
      const matches = data.season2Matches
        .filter(match => (match.a === team.id || match.b === team.id) &&
          !matchSeriesComplete(match, data.season2Rounds))
        .map(match => ({
          id: match.id,
          date: match.date,
         round: (roundsById.get(match.round) || {}).name || 'Match',
         scheduleWindowStart: (roundsById.get(match.round) || {}).scheduleWindowStart || '',
         scheduleWindowEnd: (roundsById.get(match.round) || {}).scheduleWindowEnd || '',
          teamA: (teamsById.get(match.a) || {}).name || 'Unknown team',
          teamB: (teamsById.get(match.b) || {}).name || 'Unknown team',
        }));
      return send(res, 200, { team: { id: team.id, name: team.name }, matches });
    }
    if (p === '/api/captain/schedule' && req.method === 'PUT') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to manage your team schedule.' });
      const data = readData();
      const team = captainPanelTeamForPlayer(data, player);
      if (!team) return send(res, 403, { error: 'This Steam account is not assigned as a team captain or assistant captain.' });
      let changes;
      try {
        changes = JSON.parse(await readBody(req, 2_000) || '{}');
      } catch {
        return send(res, 400, { error: 'Schedule changes must be valid JSON.' });
      }
      if (!changes || typeof changes !== 'object' || Array.isArray(changes) ||
          typeof changes.matchId !== 'string' || typeof changes.date !== 'string' ||
          changes.matchId.length > 40 || changes.date.length > 25) {
        return send(res, 400, { error: 'Choose a valid match and date.' });
      }
      const date = changes.date.trim();
      if (!date || !validScheduleDate(date))
        return send(res, 400, { error: 'Enter a valid date and time.' });
      const match = data.season2Matches.find(item => item.id === changes.matchId);
      if (!match || (match.a !== team.id && match.b !== team.id))
        return send(res, 404, { error: 'That match is not on your team schedule.' });
      if (matchSeriesComplete(match, data.season2Rounds))
        return send(res, 409, { error: 'Completed matches can no longer be rescheduled.' });
      const round = data.season2Rounds.find(item => item.id === match.round);
      const scheduleWindow = scheduleWindowForRound(round);
      if (!scheduleWindow)
        return send(res, 409, { error: 'The admin has not set a valid scheduling window for this round.' });
      if (!isAllowedCaptainScheduleSlot(date, scheduleWindow))
        return send(res, 400, { error: 'Choose a quarter-hour time within this round’s scheduling window.' });
      match.date = date;
      writeData(data);
      if (!currentSandbox()) botApi.captainSetDate(match.id, date);
      return send(res, 200, { ok: true, date });
    }
    if (p === '/api/captain/assistant' && req.method === 'PUT') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to manage your assistant captain.' });
      const data = readData();
      const team = captainTeamForPlayer(data, player);
      if (!team) return send(res, 403, { error: 'Only the team captain can select an assistant captain.' });
      let body;
      try {
        body = JSON.parse(await readBody(req, 2_000) || '{}');
      } catch {
        return send(res, 400, { error: 'Assistant captain changes must be valid JSON.' });
      }
      if (!body || typeof body !== 'object' || Array.isArray(body) ||
          typeof body.signupId !== 'string' || body.signupId.length > 40)
        return send(res, 400, { error: 'Choose a valid assistant captain.' });
      const signupId = str(body.signupId, 40);
      if (signupId) {
        const assistant = data.signups.find(signup => signup.id === signupId);
        if (!assistant || assistant.team !== team.id || assistant.id === team.captainSignupId)
          return send(res, 409, { error: 'Choose a player on your team roster who is not the captain.' });
        if (!assistant.steamId && !steamKey(assistant.steam))
          return send(res, 409, { error: 'The assistant captain must have a linked Steam account.' });
        if (data.season2Teams.some(item => item !== team &&
            (item.captainSignupId === signupId || item.assistantCaptainSignupId === signupId)))
          return send(res, 409, { error: 'That player already has a captain role on another team.' });
      }
      team.assistantCaptainSignupId = signupId;
      writeData(data);
      return send(res, 200, { ok: true, assistantCaptainSignupId: signupId });
    }
    if (p === '/api/captain/transfers' && req.method === 'GET') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to manage team transfers.' });
      const data = readData();
      const team = captainPanelTeamForPlayer(data, player);
      if (!team) return send(res, 403, { error: 'This Steam account is not assigned as a team captain or assistant captain.' });
      const signup = signupForPlayer(data, player);
      const canManageTeam = !!signup && team.captainSignupId === signup.id;
      if (!canManageTeam)
        return send(res, 200, { team: { id: team.id, name: team.name }, canManageTeam: false });
      normalizeTransferRequests(data);
      const publicSignup = signup => ({
        id: signup.id,
        name: signup.name,
        discord: signup.discord || '',
        position: signup.position,
        photo: signup.photo || '',
        teamId: signup.team || '',
        skaterValue: signupValues(signup).skaterValue,
        goalieValue: signupValues(signup).goalieValue,
      });
      const publicRequestSignup = signup => ({
        ...publicSignup(signup),
        banner: playerBannerSignupPayload(data, signup),
      });
      const roster = data.signups
        .filter(signup => signup.team === team.id && draftPrice(signup) > 0)
        .map(publicRequestSignup);
      const assistantOptions = data.signups
        .filter(signup => signup.team === team.id && signup.id !== team.captainSignupId &&
          (signup.steamId || steamKey(signup.steam)))
        .map(signup => ({ id: signup.id, name: signup.name, position: signup.position }));
      const teams = data.season2Teams.map(item => ({
        id: item.id,
        name: item.name,
        short: item.short || '',
        color: item.color || '',
        logo: item.logo || '',
        remainingBudget: transferRemainingBudget(data, item.id),
        players: data.signups
          .filter(signup => signup.team === item.id && draftPrice(signup) > 0)
          .map(publicSignup),
      }));
      const requests = data.leagueTransferRequests.filter(request =>
        request.status === 'pending_recipient'
          ? request.toTeamId === team.id || request.fromTeamId === team.id
          : request.fromTeamId === team.id ||
            (request.type === 'sell' && request.requestedBy &&
              data.signups.find(signup => signup.id === request.requestedBy)?.team === team.id))
        .filter(request => !['accepted', 'rejected', 'cancelled', 'declined'].includes(request.status))
        .map(request => {
          const fromTeam = data.season2Teams.find(item => item.id === request.fromTeamId);
          const toTeam = data.season2Teams.find(item => item.id === request.toTeamId);
          const requestedSignup = data.signups.find(signup =>
            signup.id === (request.type === 'buy' ? request.signupId : request.playerId));
          return {
            ...request,
            fromTeamName: fromTeam ? fromTeam.name : 'Unknown team',
            toTeamName: toTeam ? toTeam.name : '',
            playerName: data.signups.find(signup => signup.id === request.playerId)?.name || '',
            signupName: data.signups.find(signup => signup.id === request.signupId)?.name || '',
            player: requestedSignup ? publicRequestSignup(requestedSignup) : null,
            targetPlayers: request.targetPlayerIds.map(id =>
              data.signups.find(signup => signup.id === id)).filter(Boolean).map(publicRequestSignup),
            offeredPlayers: request.offeredPlayerIds.map(id =>
              data.signups.find(signup => signup.id === id)).filter(Boolean).map(publicRequestSignup),
          };
        });
      return send(res, 200, {
        team: { id: team.id, name: team.name, remainingBudget: transferRemainingBudget(data, team.id) },
        canManageTeam: true,
        assistantCaptainSignupId: team.assistantCaptainSignupId || '',
        assistantOptions,
        roster,
        teams,
        iceCap: num(data.site && data.site.iceCap, Number.MAX_SAFE_INTEGER),
        teamCap: num(data.site && data.site.teamCap, Number.MAX_SAFE_INTEGER),
        requests,
      });
    }
    if (p === '/api/captain/transfers/sell' && req.method === 'POST') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to request a sale.' });
      const data = readData();
      const team = captainTeamForPlayer(data, player);
      if (!team) return send(res, 403, { error: 'This Steam account is not assigned as a team captain.' });
      let body; try { body = JSON.parse(await readBody(req, 2_000) || '{}'); } catch { return send(res, 400, { error: 'Invalid request.' }); }
      const signup = data.signups.find(item => item.id === str(body.playerId, 40));
      if (!signup || signup.team !== team.id) return send(res, 404, { error: 'That player is not on your team.' });
      if (draftPrice(signup) <= 0)
        return send(res, 409, { error: 'Players must have a value above 0 to be available for transfers.' });
      normalizeTransferRequests(data);
      if (data.leagueTransferRequests.some(request =>
        request.type === 'sell' && request.playerId === signup.id &&
        ['pending_admin', 'pending_recipient'].includes(request.status)))
        return send(res, 409, { error: 'That player already has an active sell request.' });
      const now = new Date().toISOString();
      const captainSignup = signupForPlayer(data, player);
      const request = {
        id: crypto.randomUUID(), type: 'sell', fromTeamId: team.id, toTeamId: '', requestedBy: captainSignup ? captainSignup.id : '',
        targetPlayerIds: [], offeredPlayerIds: [], playerId: signup.id, message: '', status: 'pending_admin',
        createdAt: now, updatedAt: now,
      };
      data.leagueTransferRequests.push(request);
      appendTransferNotification(
        data,
        team.captainSignupId,
        request.id,
        'Sell request submitted',
        `Your request to sell ${signup.name} was sent to league admins.`,
      );
      writeData(data);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/captain/transfers/buy' && req.method === 'POST') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to request a player.' });
      const data = readData();
      const team = captainTeamForPlayer(data, player);
      if (!team) return send(res, 403, { error: 'This Steam account is not assigned as a team captain.' });
      const draft = normalizeDraft(data.draft, data.season2Teams, data.signups);
      if (!draft.enableBuying) return send(res, 403, { error: 'Player buying is not enabled.' });
      let body;
      try { body = JSON.parse(await readBody(req, 2_000) || '{}'); }
      catch { return send(res, 400, { error: 'Invalid buy request.' }); }
      const signup = data.signups.find(item => item.id === str(body.signupId, 40));
      if (!signup) return send(res, 404, { error: 'That player could not be found.' });
      if (signup.pugOnly || signup.team || data.season2Teams.some(item => item.captainSignupId === signup.id))
        return send(res, 409, { error: 'That player is no longer available to buy.' });
      if (data.leagueTransferRequests.some(request =>
        request.type === 'buy' && request.signupId === signup.id && request.status === 'pending_admin'))
        return send(res, 409, { error: 'That player already has a pending buy request.' });
      const price = draftPrice(signup);
      if (price <= 0)
        return send(res, 409, { error: 'Players must have a value above 0 to be bought.' });
      if (price > draftBudget(data, draft, team.id))
        return send(res, 409, { error: 'That player costs more than your team’s remaining budget.' });
      const captainSignup = signupForPlayer(data, player);
      const now = new Date().toISOString();
      const request = {
        id: crypto.randomUUID(), type: 'buy', fromTeamId: team.id, toTeamId: '',
        requestedBy: captainSignup ? captainSignup.id : '', targetPlayerIds: [], offeredPlayerIds: [],
        playerId: '', signupId: signup.id, price, message: '', status: 'pending_admin',
        createdAt: now, updatedAt: now,
      };
      data.leagueTransferRequests.push(request);
      appendTransferNotification(
        data,
        team.captainSignupId,
        request.id,
        'Buy request submitted',
        `Your request to buy ${signup.name} was sent to league admins.`,
      );
      writeData(data);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/captain/transfers/cancel' && req.method === 'POST') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to cancel a transfer.' });
      const data = readData();
      const team = captainTeamForPlayer(data, player);
      if (!team) return send(res, 403, { error: 'This Steam account is not assigned as a team captain.' });
      const body = JSON.parse(await readBody(req, 2_000) || '{}');
      normalizeTransferRequests(data);
      const request = data.leagueTransferRequests.find(item => item.id === str(body.requestId, 40));
      if (!request || request.fromTeamId !== team.id ||
          !['pending_admin', 'pending_recipient'].includes(request.status))
        return send(res, 404, { error: 'That transfer request could not be cancelled.' });
      if (request.status === 'pending_admin' && request.type === 'trade')
        return send(res, 409, { error: 'This trade has already moved to league review.' });
      const previousStatus = request.status;
      request.status = 'cancelled';
      request.updatedAt = new Date().toISOString();
      if (request.type === 'trade' && previousStatus === 'pending_recipient') {
        const fromTeam = data.season2Teams.find(item => item.id === request.fromTeamId);
        appendTransferNotificationToCaptain(
          data,
          request.toTeamId,
          request.id,
          'Trade request cancelled',
          `${fromTeam ? fromTeam.name : 'The other team'} cancelled its trade proposal.`,
        );
      }
      writeData(data);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/captain/transfers/trade' && req.method === 'POST') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to send a trade request.' });
      const data = readData();
      const fromTeam = captainTeamForPlayer(data, player);
      if (!fromTeam) return send(res, 403, { error: 'This Steam account is not assigned as a team captain.' });
      let body; try { body = JSON.parse(await readBody(req, 10_000) || '{}'); } catch { return send(res, 400, { error: 'Invalid trade request.' }); }
      const targetIds = Array.isArray(body.targetPlayerIds) ? [...new Set(body.targetPlayerIds.map(id => str(id, 40)).filter(Boolean))].slice(0, 20) : [];
      const offeredIds = Array.isArray(body.offeredPlayerIds) ? [...new Set(body.offeredPlayerIds.map(id => str(id, 40)).filter(Boolean))].slice(0, 20) : [];
      if (!targetIds.length || !offeredIds.length)
        return send(res, 400, { error: 'Select at least one requested player and one offered player.' });
      const targets = targetIds.map(id => data.signups.find(signup => signup.id === id)).filter(Boolean);
      const offered = offeredIds.map(id => data.signups.find(signup => signup.id === id)).filter(Boolean);
      if (targets.length !== targetIds.length || offered.length !== offeredIds.length)
        return send(res, 404, { error: 'One or more selected players could not be found.' });
      if ([...targets, ...offered].some(signup => draftPrice(signup) <= 0))
        return send(res, 409, { error: 'Players must have a value above 0 to be traded.' });
      const targetTeamIds = new Set(targets.map(signup => signup.team).filter(Boolean));
      if (targetTeamIds.size !== 1)
        return send(res, 400, { error: 'Requested players must all be on the same team.' });
      const toTeamId = [...targetTeamIds][0];
      if (!toTeamId || toTeamId === fromTeam.id)
        return send(res, 400, { error: 'Choose players from another team.' });
      if (!offered.every(signup => signup.team === fromTeam.id))
        return send(res, 400, { error: 'Offered players must all be on your team.' });
      const teamCap = num(data.site && data.site.teamCap, Number.MAX_SAFE_INTEGER);
      const fromAfterIds = new Set(data.signups.filter(signup => signup.team === fromTeam.id).map(signup => signup.id));
      offered.forEach(signup => fromAfterIds.delete(signup.id));
      targets.forEach(signup => fromAfterIds.add(signup.id));
      const toAfterIds = new Set(data.signups.filter(signup => signup.team === toTeamId).map(signup => signup.id));
      targets.forEach(signup => toAfterIds.delete(signup.id));
      offered.forEach(signup => toAfterIds.add(signup.id));
      const fromAfterValue = teamRosterValue(data, fromTeam.id, fromAfterIds);
      const toAfterValue = teamRosterValue(data, toTeamId, toAfterIds);
      if (fromAfterValue > teamCap || toAfterValue > teamCap)
        return send(res, 409, { error: 'This trade would exceed either team’s team budget.' });
      normalizeTransferRequests(data);
      const now = new Date().toISOString();
      const captainSignup = signupForPlayer(data, player);
      const request = {
        id: crypto.randomUUID(), type: 'trade', fromTeamId: fromTeam.id, toTeamId,
        requestedBy: captainSignup ? captainSignup.id : '',
        targetPlayerIds: targetIds, offeredPlayerIds: offeredIds,
        playerId: '', message: str(body.message, 500), status: 'pending_recipient',
        createdAt: now, updatedAt: now,
      };
      data.leagueTransferRequests.push(request);
      const toTeam = data.season2Teams.find(item => item.id === toTeamId);
      const offeredNames = offered.map(signup => signup.name).join(', ');
      const targetNames = targets.map(signup => signup.name).join(', ');
      appendTransferNotification(
        data,
        fromTeam.captainSignupId,
        request.id,
        'Trade request sent',
        `Your offer of ${offeredNames} for ${targetNames} is awaiting ${toTeam ? toTeam.name : 'the other team'}'s captain.`,
      );
      appendTransferNotificationToCaptain(
        data,
        toTeamId,
        request.id,
        'New trade request',
        `${fromTeam.name} offered ${offeredNames} for ${targetNames}.${request.message ? ` Message: ${request.message}` : ''}`,
      );
      writeData(data);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/captain/transfers/respond' && req.method === 'POST') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to respond to a trade.' });
      const data = readData();
      const team = captainTeamForPlayer(data, player);
      if (!team) return send(res, 403, { error: 'This Steam account is not assigned as a team captain.' });
      const body = JSON.parse(await readBody(req, 2_000) || '{}');
      normalizeTransferRequests(data);
      const request = data.leagueTransferRequests.find(item => item.id === str(body.requestId, 40));
      if (!request || request.type !== 'trade' || request.toTeamId !== team.id || request.status !== 'pending_recipient')
        return send(res, 404, { error: 'That trade request could not be found.' });
      if (body.action === 'accept') {
        const players = [...request.targetPlayerIds, ...request.offeredPlayerIds]
          .map(id => data.signups.find(signup => signup.id === id));
        if (players.some(signup => !signup || draftPrice(signup) <= 0))
          return send(res, 409, { error: 'Players must have a value above 0 to be traded.' });
        request.status = 'pending_admin';
      }
      else if (body.action === 'decline') request.status = 'declined';
      else return send(res, 400, { error: 'Choose accept or decline.' });
      request.updatedAt = new Date().toISOString();
      appendTransferNotification(
        data,
        data.season2Teams.find(item => item.id === request.fromTeamId)?.captainSignupId,
        request.id,
        body.action === 'accept' ? 'Trade accepted by captain' : 'Trade declined',
        body.action === 'accept'
          ? `${team.name} accepted your trade proposal. It is now awaiting league review.`
          : `${team.name} declined your trade proposal.`,
      );
      writeData(data);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/draft' && req.method === 'GET') {
      const data = readData();
      const draft = normalizeDraft(data.draft, data.season2Teams, data.signups);
      if (draft.active && !draft.turnStartedAt) {
        draft.turnStartedAt = Date.now();
        data.draft = draft;
        writeData(data);
      }
      advanceExpiredDraftTurn(data, draft);
      const player = playerSession(req);
      const signup = player && signupForPlayer(data, player);
      const captainTeam = signup && data.season2Teams.find(team => team.captainSignupId === signup.id);
      const captainPanelTeam = captainPanelTeamForPlayer(data, player);
      const turn = currentDraftTurn(data, draft);
      const eligibleOrder = draft.order.filter(teamId =>
        data.season2Teams.some(team => team.id === teamId && team.captainSignupId));
      const round = Math.floor(draft.picks.length / Math.max(1, eligibleOrder.length)) + 1;
      const pendingBuys = new Set((data.leagueTransferRequests || [])
        .filter(request => request.type === 'buy' && request.status === 'pending_admin')
        .map(request => request.signupId));
      const publicSignup = item => ({
        id: item.id,
        name: item.name,
        discord: item.discord || '',
        team: item.team || '',
        hours: Number(item.hours) || 0,
        photo: item.photo || '',
        skaterValue: signupValues(item).skaterValue,
        goalieValue: signupValues(item).goalieValue,
      });
      const teams = data.season2Teams.map(team => ({
        id: team.id,
        name: team.name,
        logo: team.logo || '',
        remainingBudget: draftBudget(data, draft, team.id),
        captain: publicSignup(data.signups.find(item => item.id === team.captainSignupId) || {
          id: '', name: '', photo: '', skaterValue: 0, goalieValue: 0,
        }),
        players: data.signups.filter(item => item.team === team.id).map(publicSignup),
      }));
      const picks = draft.picks.map((pick, index) => {
        const item = data.signups.find(entry => entry.id === pick.signupId);
        return item ? { ...publicSignup(item), teamId: pick.teamId, price: pick.price,
          round: Math.floor(index / Math.max(1, eligibleOrder.length)) + 1 } : null;
      }).filter(Boolean);
      const nextTeam = turn && turn.team || Array.from({ length: draft.order.length }, (_, offset) => {
        const teamId = draft.order[(draft.nextIndex + offset) % Math.max(1, draft.order.length)];
        return data.season2Teams.find(team => team.id === teamId && team.captainSignupId);
      }).find(Boolean);
      const complete = draft.active && (!turn || teams.every(team => team.remainingBudget === 0)
        || data.signups.filter(item => !item.pugOnly).every(item => item.team || data.season2Teams.some(team => team.captainSignupId === item.id)
          || pendingBuys.has(item.id) || draft.picks.some(pick => pick.signupId === item.id)));
      return send(res, 200, {
        active: draft.active,
        showTeams: draft.showTeams,
        enableBuying: draft.enableBuying,
        canControlDraft: !!player && player.steamId === MHL_PRO_ADMIN_STEAM_ID,
        turnStartedAt: draft.turnStartedAt,
        captainTeamId: captainTeam ? captainTeam.id : '',
        captainPanelTeamId: captainPanelTeam ? captainPanelTeam.id : '',
        currentTeamId: turn ? turn.team.id : '',
        currentTeamName: nextTeam ? nextTeam.name : '',
        round,
        captainSignupIds: data.season2Teams.map(team => team.captainSignupId).filter(Boolean),
        pendingBuySignupIds: [...pendingBuys],
        pickedSignupIds: draft.picks.map(pick => pick.signupId),
        teamBudgets: Object.fromEntries(teams.map(team => [team.id, team.remainingBudget])),
        teams,
        picks,
        complete,
      });
    }
    if (p === '/api/draft/control' && req.method === 'POST') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with the authorized Steam account.' });
      if (player.steamId !== MHL_PRO_ADMIN_STEAM_ID)
        return send(res, 403, { error: 'This Steam account cannot control the draft.' });
      const body = JSON.parse(await readBody(req) || '{}');
      if (!['next', 'previous'].includes(body.action))
        return send(res, 400, { error: 'Choose Next pick or Previous Pick.' });
      const data = readData();
      const draft = normalizeDraft(data.draft, data.season2Teams, data.signups);
      if (!draft.active) return send(res, 409, { error: 'The draft is not active.' });
      const eligibleIndexes = eligibleDraftTurnIndexes(data, draft);
      if (eligibleIndexes.length < 2)
        return send(res, 409, { error: 'There is no other eligible captain turn.' });
      const turn = currentDraftTurn(data, draft);
      if (!turn) return send(res, 409, { error: 'The draft has no eligible affordable players remaining.' });
      const currentIndex = eligibleIndexes.indexOf(turn.index);
      const direction = body.action === 'next' ? 1 : -1;
      const targetPosition = (currentIndex + direction + eligibleIndexes.length) % eligibleIndexes.length;
      draft.nextIndex = eligibleIndexes[targetPosition];
      draft.turnStartedAt = Date.now();
      data.draft = draft;
      writeData(data);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/draft/pick' && req.method === 'POST') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with the Steam account assigned as captain.' });
      const data = readData();
      const draft = normalizeDraft(data.draft, data.season2Teams, data.signups);
      if (!draft.active) return send(res, 409, { error: 'The draft is not active.' });
      if (!draft.turnStartedAt) {
        draft.turnStartedAt = Date.now();
        data.draft = draft;
        writeData(data);
      }
      advanceExpiredDraftTurn(data, draft);
      const captainSignup = signupForPlayer(data, player);
      const captainTeam = captainSignup && data.season2Teams.find(team => team.captainSignupId === captainSignup.id);
      if (!captainTeam) return send(res, 403, { error: 'This Steam account is not assigned as a team captain.' });
      const { signupId } = JSON.parse(await readBody(req) || '{}');
      const selectedId = str(signupId, 40);
      if (!selectedId) return send(res, 400, { error: 'Choose a player to draft.' });
      const turn = currentDraftTurn(data, draft);
      if (!turn) return send(res, 409, { error: 'The draft has no affordable players remaining.' });
      if (turn.team.id !== captainTeam.id) return send(res, 409, { error: 'It is not your team’s turn to pick.' });
      const signup = data.signups.find(item => item.id === selectedId);
      if (!signup) return send(res, 404, { error: 'That signup could not be found.' });
      if (signup.pugOnly) return send(res, 409, { error: 'PUG-only players cannot be drafted unless they submit a Season 2 signup.' });
      if (signup.team) return send(res, 409, { error: 'That player is already assigned to a team.' });
      if (data.season2Teams.some(team => team.captainSignupId === signup.id)) return send(res, 409, { error: 'Team captains cannot be drafted.' });
      if (draft.picks.some(pick => pick.signupId === signup.id)) return send(res, 409, { error: 'That player has already been drafted.' });
      const price = draftPrice(signup), budget = draftBudget(data, draft, captainTeam.id);
      if (price <= 0)
        return send(res, 409, { error: 'Players must have a value above 0 to be drafted.' });
      if (price > budget) return send(res, 409, { error: 'That player costs more than your team’s remaining budget.' });
      signup.team = captainTeam.id;
      draft.picks.push({ teamId: captainTeam.id, signupId: signup.id, price });
      draft.nextIndex = (turn.index + 1) % draft.order.length;
      draft.turnStartedAt = Date.now();
      data.draft = draft;
      syncSignupPlayers(data);
      writeData(data);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/player/badges' && req.method === 'PUT') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam before editing your badges.' });
      const data = readData();
      const profileKey = steamKey(player.profileUrl);
      const matches = data.signups.filter(signup =>
        (player.steamId && signup.steamId === player.steamId) ||
        (profileKey && steamKey(signup.steam) === profileKey));
      if (matches.length !== 1) return send(res, matches.length ? 409 : 404, { error: 'Could not find one signup linked to this Steam profile.' });
      const changes = JSON.parse(await readBody(req) || '{}');
      if (!Array.isArray(changes.badgeSlots) || changes.badgeSlots.length !== 3 ||
          changes.badgeSlots.some(id => typeof id !== 'string' || id.length > 40)) {
        return send(res, 400, { error: 'Choose up to three valid badge slots.' });
      }
      const badgeSlots = changes.badgeSlots.map(id => id.trim());
      const chosen = badgeSlots.filter(Boolean);
      const signup = matches[0];
      const availableBadges = badgeCollectionFor(data, signup);
      for (const id of chosen) {
        const badge = availableBadges.find(item => item.id === id);
        if (!badge || !badge.unlocked)
          return send(res, 400, { error: 'One or more selected badges are no longer available.' });
      }
      signup.badgeSlots = badgeSlots;
      writeData(data);
      return send(res, 200, { ok: true, badgeSlots: equippedBadgeSlotsFor(data, signup) });
    }
    if (p === '/api/player/achievements' && req.method === 'GET') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to view achievements.' });
      const data = readData();
      const signup = signupForPlayer(data, player);
      if (!signup) return send(res, 404, { error: 'Could not find one signup linked to this Steam profile.' });
      return send(res, 200, playerAchievementsPayloadFor(data, signup));
    }
    if (p === '/api/player/achievements/read' && req.method === 'POST') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to update achievement notifications.' });
      const data = readData();
      const signup = signupForPlayer(data, player);
      if (!signup) return send(res, 404, { error: 'Could not find one signup linked to this Steam profile.' });
      const progress = playerAchievementProgressFor(data, signup);
      progress.notifications.forEach(notification => { notification.read = true; });
      writeData(data);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/player/notifications' && req.method === 'GET') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to view your notifications.' });
      const data = readData();
      const signup = signupForPlayer(data, player);
      if (!signup) return send(res, 404, { error: 'Could not find one signup linked to this Steam profile.' });
      const unlocked = unlockedBannerComponentsFor(data, signup);
      const campaignChanged = deliverBannerCampaignsForSignup(data, signup, unlocked);
      const state = signup.bannerNotificationState;
      const observed = new Set(state.observedUnlocks);
      let changed = campaignChanged;
      if (!state.initialized) {
        unlocked.forEach(component => observed.add(component.key));
        state.initialized = true;
        changed = true;
        state.observedUnlocks = [...observed].slice(-MAX_OBSERVED_BANNER_UNLOCKS);
        changed = recordBadgeStageUnlocksForSignup(data, signup, false) || changed;
      } else {
        changed = recordBadgeStageUnlocksForSignup(data, signup, true) || changed;
      }
      if (changed) {
        writeData(data);
      }
      return send(res, 200, {
        notifications: state.notifications,
        unreadCount: state.notifications.filter(notification => !notification.read).length,
      });
    }
    if (p === '/api/player/notifications/read' && req.method === 'POST') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to update your notifications.' });
      const data = readData();
      const signup = signupForPlayer(data, player);
      if (!signup) return send(res, 404, { error: 'Could not find one signup linked to this Steam profile.' });
      const changes = JSON.parse(await readBody(req) || '{}');
      let notifications;
      if (changes.markAll === true) {
        notifications = signup.bannerNotificationState.notifications;
      } else {
        const id = str(changes.id, 80);
        const notification = signup.bannerNotificationState.notifications.find(item => item.id === id);
        if (!notification) return send(res, 404, { error: 'That notification could not be found.' });
        notifications = [notification];
      }
      const changed = notifications.some(notification => !notification.read);
      notifications.forEach(notification => { notification.read = true; });
      if (changed) writeData(data);
      return send(res, 200, {
        ok: true,
        unreadCount: signup.bannerNotificationState.notifications.filter(notification => !notification.read).length,
      });
    }
    if (p === '/api/player/christmas-present' && req.method === 'GET') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to receive a present.' });
      const data = readData();
      const signup = signupForPlayer(data, player);
      if (!signup) return send(res, 404, { error: 'Link one player signup to receive a present.' });
      const sends = Array.isArray(data.christmasPresentSends) ? data.christmasPresentSends : [];
      const present = sends.find(item => item
        && Array.isArray(item.pendingPlayerIds)
        && item.pendingPlayerIds.includes(signup.id)
        && christmasPresentOwnedBy(data, signup, item.rewardType, item.rewardId));
      if (!present) return send(res, 200, { present: null });
      return send(res, 200, {
        present: {
          id: present.id,
          message: present.message,
          previewImage: present.previewImage,
        },
      });
    }
    if (p === '/api/player/christmas-present/open' && req.method === 'POST') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to open a present.' });
      let changes;
      try { changes = JSON.parse(await readBody(req, 2_000) || '{}'); } catch {
        return send(res, 400, { error: 'The present request is invalid.' });
      }
      const presentId = str(changes.id, 40);
      if (!presentId) return send(res, 400, { error: 'Choose a present to open.' });
      const data = readData();
      const signup = signupForPlayer(data, player);
      if (!signup) return send(res, 404, { error: 'Link one player signup to open a present.' });
      const sends = Array.isArray(data.christmasPresentSends) ? data.christmasPresentSends : [];
      const present = sends.find(item => item && item.id === presentId);
      if (!present) return send(res, 404, { error: 'This present is no longer available.' });
      const alreadyOpened = present.openedPlayerIds.includes(signup.id);
      if (!alreadyOpened && !present.pendingPlayerIds.includes(signup.id))
        return send(res, 404, { error: 'This present is not assigned to your player.' });
      if (!christmasPresentOwnedBy(data, signup, present.rewardType, present.rewardId))
        return send(res, 404, { error: 'This present is only available to players who already have the selected item.' });
      if (!alreadyOpened) {
        present.pendingPlayerIds = present.pendingPlayerIds.filter(id => id !== signup.id);
        present.openedPlayerIds.push(signup.id);
        writeData(data);
      }
      return send(res, 200, {
        ok: true,
        editorUrl: christmasPresentEditorUrlFor(data, present.rewardType, present.rewardId),
      });
    }
    if (p === '/api/admin/christmas-present/send' && req.method === 'POST') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
      const data = readData();
      const config = data.christmasPresent || EMPTY.christmasPresent;
      const item = christmasPresentRewardFor(data, config.rewardType, config.rewardId);
      if (!okSpriteImage(config.previewImage) || !item)
        return send(res, 400, { error: 'Choose a preview PNG and an existing player-banner item to link to.' });
      data.christmasPresentSends = Array.isArray(data.christmasPresentSends)
        ? data.christmasPresentSends : [];
      if (data.christmasPresentSends.length >= 1000)
        return send(res, 409, { error: 'The present send history is full. Remove old send records first.' });
      const present = {
        id: crypto.randomUUID(),
        message: config.message || 'A Christmas present for you',
        previewImage: config.previewImage,
        rewardType: config.rewardType,
        rewardId: config.rewardId,
        pendingPlayerIds: [...new Set(data.signups
          .filter(signup => christmasPresentOwnedBy(data, signup, config.rewardType, config.rewardId))
          .map(signup => signup.id))],
        openedPlayerIds: [],
        sentAt: Date.now(),
      };
      data.christmasPresentSends.push(present);
      writeData(data);
      return send(res, 200, {
        ok: true,
        recipientCount: present.pendingPlayerIds.length,
        present,
      });
    }
    if (p === '/api/player/signup' && req.method === 'GET') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to find your signup.' });
      const profileKey = steamKey(player.profileUrl);
      const data = readData();
      const matches = data.signups.filter(signup =>
        (player.steamId && signup.steamId === player.steamId) ||
        (profileKey && steamKey(signup.steam) === profileKey));
      if (!matches.length) {
        if (player.lookupFailed) {
          return send(res, 503, { error: 'Steam could not resolve your profile link right now. Please sign out and try again later; do not create another signup yet.' });
        }
        const help = STEAM_API_KEY
          ? 'No signup was found for this Steam profile. Make a separate signup first, using this Steam profile link.'
          : 'No signup was found for this Steam profile. If your signup uses a custom Steam /id/ link, staff must configure STEAM_API_KEY to match it.';
        return send(res, 404, { error: help });
      }
      if (matches.length > 1) return send(res, 409, { error: 'More than one signup is linked to this Steam profile. Please ask league staff for help.' });
      const signup = matches[0];
      return send(res, 200, {
        profileUrl: player.profileUrl,
        donationsStatEnabled: DONATIONS_STAT_ENABLED,
        signup: playerBannerSignupPayload(data, signup, { own: true }),
      });
    }
    if (p === '/api/player/pug-profile' && ['POST', 'PUT'].includes(req.method)) {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam to link your player profile.' });
      let changes;
      try { changes = JSON.parse(await readBody(req, 2_000) || '{}'); } catch {
        return send(res, 400, { error: 'Player details are invalid.' });
      }
      const name = str(changes.name, 40);
      const position = changes.position;
      if (!name || !['Goalie', 'Attacker', 'Defender', 'Flexible'].includes(position))
        return send(res, 400, { error: 'Enter your in-game name and position.' });
      const data = readData();
      if (data.bannedSteamIds.includes(player.steamId))
        return send(res, 403, { error: 'This Steam account cannot be linked. Contact league staff if you believe this is a mistake.' });
      const profileKey = steamKey(player.profileUrl);
      const matches = data.signups.filter(signup =>
        (player.steamId && signup.steamId === player.steamId) ||
        (profileKey && steamKey(signup.steam) === profileKey));
      if (matches.length > 1)
        return send(res, 409, { error: 'More than one player is linked to this Steam profile. Please ask league staff for help.' });
      const existing = matches[0];
      if (existing && !existing.pugOnly)
        return send(res, 409, { error: 'This Steam account already has a Season 2 signup.' });
      if (!existing && data.signups.length >= 5000)
        return send(res, 409, { error: 'The player list is currently full. Please contact league staff.' });
      const signup = existing || {
        id: crypto.randomUUID(),
        discord: '',
        steam: player.profileUrl,
        steamId: player.steamId,
        name,
        hours: 0,
        position,
        captain: 'No',
        europeanLeagueAcknowledgement: false,
        team: '',
        photo: '',
        cardArtwork: '',
        skaterValue: 0,
        goalieValue: 0,
        pugOnly: true,
        bannerConfig: sanitizeBannerConfig({ poseId: data.bannerDefaults.poseId }),
      };
      signup.name = name;
      signup.position = position;
      signup.pugOnly = true;
      if (!existing) data.signups.push(signup);
      syncSignupPlayers(data);
      writeData(data);
      return send(res, existing ? 200 : 201, { ok: true, signupId: signup.id });
    }
    if (p === '/api/player/signup' && req.method === 'PUT') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam before editing your signup.' });
      const data = readData();
      const profileKey = steamKey(player.profileUrl);
      const matches = data.signups.filter(signup =>
        (player.steamId && signup.steamId === player.steamId) ||
        (profileKey && steamKey(signup.steam) === profileKey));
      if (matches.length !== 1) return send(res, matches.length ? 409 : 404, { error: 'Could not find one signup linked to this Steam profile.' });
      const signup = matches[0];
      const changes = JSON.parse(await readBody(req) || '{}');
      const discord = str(changes.discord, 80), name = str(changes.name, 40);
      const hours = Number(changes.hours);
      if (!discord || !name || !Number.isSafeInteger(hours) || hours < 0 || hours > 100000 ||
          !['Goalie', 'Attacker', 'Defender', 'Flexible'].includes(changes.position) ||
          !['Yes', 'No', 'Maybe'].includes(changes.captain)) {
        return send(res, 400, { error: 'Complete all fields with valid answers before saving.' });
      }
      const discordKey = discord.toLowerCase();
      if (data.signups.some(other => other !== signup &&
          ((player.steamId && other.steamId === player.steamId) ||
            String(other.discord || '').trim().toLowerCase() === discordKey ||
            (profileKey && steamKey(other.steam) === profileKey)))) {
        return send(res, 409, { error: 'Those details match another signup. Please ask league staff for help.' });
      }
      signup.discord = discord;
      signup.name = name;
      signup.hours = hours;
      signup.position = changes.position;
      signup.captain = changes.captain;
      signup.steam = player.profileUrl;
      signup.steamId = player.steamId;
      if (changes.photo !== undefined) signup.photo = okImage(changes.photo) ? changes.photo : '';
      syncSignupPlayers(data);
      writeData(data);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/player/banner-config' && req.method === 'PUT') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam before editing your player banner.' });
      const data = readData();
      const profileKey = steamKey(player.profileUrl);
      const matches = data.signups.filter(signup =>
        (player.steamId && signup.steamId === player.steamId) ||
        (profileKey && steamKey(signup.steam) === profileKey));
      if (matches.length !== 1) return send(res, matches.length ? 409 : 404, { error: 'Could not find one signup linked to this Steam profile.' });
      const changes = JSON.parse(await readBody(req) || '{}');
      const signup = matches[0];
      const saved = savePlayerBannerConfig(data, signup, changes);
      if (saved.error)
        return send(res, saved.status, { error: saved.error });
      return send(res, 200, { ok: true, ...saved });
    }
    if (p === '/api/player/card-artwork' && req.method === 'PUT') {
      const player = playerSession(req);
      if (!player) return send(res, 401, { error: 'Sign in with Steam before editing your player card.' });
      const data = readData();
      const profileKey = steamKey(player.profileUrl);
      const matches = data.signups.filter(signup =>
        (player.steamId && signup.steamId === player.steamId) ||
        (profileKey && steamKey(signup.steam) === profileKey));
      if (matches.length !== 1) return send(res, matches.length ? 409 : 404, { error: 'Could not find one signup linked to this Steam profile.' });
      const changes = JSON.parse(await readBody(req) || '{}');
      if (typeof changes.cardArtwork !== 'string' || (changes.cardArtwork && !okImage(changes.cardArtwork)))
        return send(res, 400, { error: 'Choose a valid uploaded portrait image.' });
      matches[0].cardArtwork = changes.cardArtwork || '';
      writeData(data);
      return send(res, 200, { ok: true, cardArtwork: matches[0].cardArtwork });
    }
    if (p === '/api/player/logout' && req.method === 'POST') {
      const token = getCookie(req, 'mhl_player');
      if (token && /^[a-f0-9]{64}$/.test(token)) removePlayerSession(token);
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return send(res, 200, { ok: true }, 'application/json', {
        'Set-Cookie': `mhl_player=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`,
      });
    }
    if (p === '/api/mod/public-roster' && req.method === 'GET') {
      if (!allowPublic(publicLimitKey('mod-public-roster', req), 60, 60 * 1000)) {
        return send(res, 429, { error: 'Too many roster requests. Try again shortly.' });
      }

      const data = readData();
      let campaignsChanged = false;
      data.signups.forEach(signup => {
        if (deliverBannerCampaignsForSignup(data, signup)) campaignsChanged = true;
      });
      if (campaignsChanged) writeData(data);
      const roster = modRosterSnapshot(data);
      if (roster.error) return send(res, 409, { error: roster.error });
      return send(res, 200, roster);
    }
    if (p === '/api/mod/public-achievements' && req.method === 'GET') {
      if (!allowPublic(publicLimitKey('mod-public-achievements', req), 60, 60 * 1000)) {
        return send(res, 429, { error: 'Too many achievement requests. Try again shortly.' });
      }

      const steamId = url.searchParams.get('steamId') || '';
      if (!/^7656\d{13}$/.test(steamId))
        return send(res, 400, { error: 'A Steam ID is required.' });
      const data = readData();
      const signup = signupForPlayer(data, {
        steamId,
        profileUrl: `https://steamcommunity.com/profiles/${steamId}`,
      });
      if (!signup) return send(res, 404, { error: 'No signup is linked to this Steam profile.' });
      return send(res, 200, publicAchievementsPayloadFor(data, signup));
    }
    if (p === '/api/mod/roster' && req.method === 'GET') {
      if (!allowPublic(publicLimitKey('mod-roster', req), 30, 60 * 1000)) {
        return send(res, 429, { error: 'Too many roster requests. Try again shortly.' });
      }
      if (MHL_MOD_API_KEY.length < 32) {
        return send(res, 503, { error: 'The mod roster API is not configured.' });
      }

      const authorization = String(req.headers.authorization || '');
      const apiKey = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
      if (!apiKey || apiKey.length > 256 || !safeEq(apiKey, MHL_MOD_API_KEY)) {
        return send(res, 401, { error: 'A valid mod API key is required.' });
      }

      const data = readData();
      let campaignsChanged = false;
      data.signups.forEach(signup => {
        if (deliverBannerCampaignsForSignup(data, signup)) campaignsChanged = true;
      });
      if (campaignsChanged) writeData(data);
      const roster = modRosterSnapshot(data);
      if (roster.error) return send(res, 409, { error: roster.error });
      return send(res, 200, roster);
    }
    if (p === '/api/mod/stats' && req.method === 'POST') {
      if (!allowPublic(publicLimitKey('mod-stats', req), 120, 60 * 1000)) {
        return send(res, 429, { error: 'Too many stats requests. Try again shortly.' });
      }
      if (MHL_MOD_API_KEY.length < 32) {
        return send(res, 503, { error: 'The mod stats API is not configured.' });
      }

      const authorization = String(req.headers.authorization || '');
      const apiKey = authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
      if (!apiKey || apiKey.length > 256 || !safeEq(apiKey, MHL_MOD_API_KEY)) {
        return send(res, 401, { error: 'A valid mod API key is required.' });
      }

      const payload = JSON.parse(await readBody(req, 500_000) || '{}');
      if (!payload || typeof payload !== 'object' || Array.isArray(payload))
        return send(res, 400, { error: 'The stats payload is invalid.' });
      botApi.recordGames([payload]);
      try { logTrackedGame(payload); } catch (error) {
        console.error('[games] Could not store a game report:', error);
        return send(res, 500, { error: 'The game report could not be stored.' });
      }
      if (payload.listOnly === true) return send(res, 200, { stored: true });
      const normalized = normalizeStatsReports([{
        gameId: payload.gameId,
        playedAt: payload.playedAt,
        target: payload.target,
        matchType: payload.matchType,
        completed: payload.completed,
        blueScore: payload.blueScore,
        redScore: payload.redScore,
        players: payload.players,
        events: payload.events,
      }]);
      if (normalized.error) return send(res, 200, { stored: true, statsError: normalized.error });

      const data = readData();
      const report = normalized.reports[0];
      const hasBufferedGame = (data.unclassifiedTrackedGames || [])
        .some(game => game.id === report.gameId);
      const result = report.players.length || hasBufferedGame
        ? processLiveTrackedReport(data, report)
        : applyStatsReports(data, normalized.reports);
      if (result.error) return send(res, 200, { stored: true, statsError: result.error });
      if (result.changed || result.accepted > 0 ||
          result.achievementProgressChanged || result.profilesChanged) writeData(data);
      const { changed, profilesChanged, ...response } = result;
      return send(res, 200, response);
    }
    if (p === '/api/admin/tracked-match/dismiss' && req.method === 'POST') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
      const payload = JSON.parse(await readBody(req, 2_000) || '{}');
      const gameId = str(payload && payload.gameId, 120);
      if (!/^[a-zA-Z0-9._:-]{1,120}$/.test(gameId))
        return send(res, 400, { error: 'Choose a valid tracked match.' });

      const data = readData();
      const exists = (data.trackedStatGames || []).some(game => game && game.id === gameId) ||
        (data.season2TrackedMatches || []).some(match => match && match.id === gameId);
      if (!exists) return send(res, 404, { error: 'That tracked match was not found.' });
      data.hiddenTrackedGameIds = Array.isArray(data.hiddenTrackedGameIds)
        ? data.hiddenTrackedGameIds
        : [];
      if (!data.hiddenTrackedGameIds.includes(gameId))
        data.hiddenTrackedGameIds.push(gameId);
      writeData(data);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/tracked-match/move-to-season2' && req.method === 'POST') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
      const payload = JSON.parse(await readBody(req, 2_000) || '{}');
      const gameId = str(payload && payload.gameId, 120);
      const blueTeamId = str(payload && payload.blueTeamId, 80);
      const redTeamId = str(payload && payload.redTeamId, 80);
      if (!/^[a-zA-Z0-9._:-]{1,120}$/.test(gameId))
        return send(res, 400, { error: 'Choose a valid tracked match.' });

      const data = readData();
      const game = (data.trackedStatGames || []).find(item => item && item.id === gameId);
      if (!game) return send(res, 404, { error: 'That tracked match was not found.' });
      const existing = (data.season2TrackedMatches || []).find(match => match.id === gameId);
      if (existing) return send(res, 409, { error: 'That match is already in Season 2.' });
      if (game.target !== 'pug')
        return send(res, 409, { error: 'That match is already tracked in Season 2.' });
      const validTeams = new Set((data.season2Teams || []).map(team => team.id));
      if (!validTeams.has(blueTeamId) || !validTeams.has(redTeamId) || blueTeamId === redTeamId)
        return send(res, 400, { error: 'Choose two different Season 2 teams.' });

      const score = trackedGameScoreForTeams(data, game, blueTeamId, redTeamId);
      if (!score.players.some(player => player.team === 'Blue') ||
          !score.players.some(player => player.team === 'Red'))
        return send(res, 409, { error: 'The tracked game has no linked players on both selected teams.' });
      // The result is the final score. The added-up goals are only for games nobody has reported a final score of.
      const teamBySteamId = new Map((data.signups || []).map(signup => [signupSteamId(signup), signup.team]));
      const gameLog = fs.existsSync(GAME_LOG_FILE) ? fs.readFileSync(GAME_LOG_FILE, 'utf8') : '';
      Object.assign(score, finalScoreFor(readFinalScores(gameLog, game.id).get(game.id), blueTeamId, redTeamId, steamId => teamBySteamId.get(steamId)));
      const trackedMatch = {
        id: game.id,
        matchNumber: game.matchNumber,
        status: 'accepted',
        playedAt: game.playedAt || '',
        recordedAt: game.recordedAt || new Date().toISOString(),
        acceptedAt: new Date().toISOString(),
        blueTeamId,
        redTeamId,
        blueScore: score.blue,
        redScore: score.red,
        playerCount: score.players.length,
        source: 'admin-transfer',
      };
      data.season2TrackedMatches = Array.isArray(data.season2TrackedMatches)
        ? data.season2TrackedMatches
        : [];
      addTrackedGameToSeason2Stats(data, game);
      game.target = 'both';
      fillScheduledSeason2TrackedGameScore(data, trackedMatch, score);
      data.season2TrackedMatches.unshift(trackedMatch);
      writeData(data);
      return send(res, 200, { ok: true, trackedMatch });
    }
    if (p === '/api/admin/season2-tracked-match/teams' && req.method === 'POST') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
      const payload = JSON.parse(await readBody(req, 2_000) || '{}');
      const gameId = str(payload && payload.gameId, 120);
      const blueTeamId = str(payload && payload.blueTeamId, 80);
      const redTeamId = str(payload && payload.redTeamId, 80);
      const data = readData();
      const trackedMatch = (data.season2TrackedMatches || [])
        .find(match => match && match.id === gameId);
      if (!trackedMatch)
        return send(res, 404, { error: 'That Season 2 tracked match was not found.' });
      if (trackedMatch.status === 'accepted')
        return send(res, 409, { error: 'Accepted Season 2 matches cannot change teams.' });
      const validTeams = new Set((data.season2Teams || []).map(team => team.id));
      if (!validTeams.has(blueTeamId) || !validTeams.has(redTeamId) || blueTeamId === redTeamId)
        return send(res, 400, { error: 'Choose two different Season 2 teams.' });
      trackedMatch.blueTeamId = blueTeamId;
      trackedMatch.redTeamId = redTeamId;
      writeData(data);
      return send(res, 200, { ok: true, trackedMatch });
    }
    if (p === '/api/admin/season2-tracked-match/accept' && req.method === 'POST') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
      const payload = JSON.parse(await readBody(req, 2_000) || '{}');
      const gameId = str(payload && payload.gameId, 120);
      if (!/^[a-zA-Z0-9._:-]{1,120}$/.test(gameId))
        return send(res, 400, { error: 'Choose a valid tracked match.' });

      const data = readData();
      const trackedMatch = (Array.isArray(data.season2TrackedMatches)
        ? data.season2TrackedMatches
        : []).find(match => match.id === gameId);
      if (!trackedMatch) return send(res, 404, { error: 'That Season 2 tracked match was not found.' });
      if (trackedMatch.status === 'accepted') {
        const { report, ...acceptedMatch } = trackedMatch;
        const fixture = (data.season2Matches || [])
          .find(match => match.id === trackedMatch.scheduleMatchId) || null;
        return send(res, 200, { ok: true, trackedMatch: acceptedMatch, fixture });
      }
      const validTeams = new Set((data.season2Teams || []).map(team => team.id));
      if (!validTeams.has(trackedMatch.blueTeamId) ||
          !validTeams.has(trackedMatch.redTeamId) ||
          trackedMatch.blueTeamId === trackedMatch.redTeamId) {
        return send(res, 409, { error: 'Choose two different Season 2 teams before accepting this match.' });
      }

      if (trackedMatch.source === 'stats-import') {
        if (!acceptImportedSeason2Game(data, trackedMatch))
          return send(res, 409, { error: 'The stats of this match are no longer there, so it cannot be accepted.' });
      } else {
        const normalized = normalizeStatsReports(Array.isArray(trackedMatch.reports)
          ? trackedMatch.reports
          : [trackedMatch.report]);
        if (normalized.error)
          return send(res, 409, { error: 'The pending tracked match data is invalid and cannot be accepted.' });
        const result = applyStatsReports(data, normalized.reports);
        if (result.error) return send(res, 409, { error: result.error });
      }

      const fixture = fillScheduledSeason2Result(data, trackedMatch);
      trackedMatch.status = 'accepted';
      trackedMatch.acceptedAt = new Date().toISOString();
      delete trackedMatch.report;
      delete trackedMatch.reports;
      delete trackedMatch.players;
      writeData(data);
      const { report, ...acceptedMatch } = trackedMatch;
      return send(res, 200, { ok: true, trackedMatch: acceptedMatch, fixture });
    }
    if (p === '/api/admin/banner-notifications/send' && req.method === 'POST') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
      const payload = JSON.parse(await readBody(req, 10_000) || '{}');
      if (!payload || typeof payload !== 'object' || Array.isArray(payload))
        return send(res, 400, { error: 'The notification request is invalid.' });
      const category = str(payload.category, 20);
      const collection = BANNER_NOTIFICATION_COLLECTIONS[category];
      const itemId = str(payload.itemId, 40);
      if (!collection || !itemId)
        return send(res, 400, { error: 'Choose a valid banner item.' });

      const data = readData();
      const item = (data[collection] || []).find(entry => entry.id === itemId);
      if (!item) return send(res, 404, { error: 'That banner item could not be found.' });
      if (item.notificationCampaignId)
        return send(res, 409, { error: 'A notification has already been sent for this item.' });
      const title = str(item.notificationTitle, 120);
      const description = String(item.notificationDescription ?? '').trim().slice(0, 500);
      if (!title || !description)
        return send(res, 400, { error: 'Add a notification title and description before sending.' });

      const campaign = {
        campaignId: crypto.randomUUID(),
        title,
        description,
      };
      item.notificationTitle = title;
      item.notificationDescription = description;
      item.notificationCampaignId = campaign.campaignId;
      item.notificationSentAt = new Date().toISOString();
      let recipientCount = 0;
      data.signups.forEach(signup => {
        signup.bannerNotificationState = sanitizeBannerNotificationState(signup.bannerNotificationState);
        const component = unlockedBannerComponentsFor(data, signup).find(entry =>
          entry.category === category && entry.componentId === itemId);
        if (component && appendBannerCampaignNotification(signup, component, campaign))
          recipientCount++;
      });
      writeData(data);
      return send(res, 200, {
        ok: true,
        campaignId: campaign.campaignId,
        sentAt: item.notificationSentAt,
        recipientCount,
      });
    }
    if (p === '/api/admin/import-stats' && req.method === 'POST') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });

      const payload = JSON.parse(await readBody(req, MAX_STATS_IMPORT_BYTES) || '{}');
      const normalized = normalizeStatsReports(payload && payload.reports);
      if (normalized.error) return send(res, 400, { error: normalized.error });

      const data = readData();
      const finished = newlyFinished(data, normalized.reports);
      const result = applyStatsReports(data, normalized.reports);
      if (result.error) return send(res, 409, { error: result.error });
      autoClassifyTrackedStatGames(data, finished);
      if (result.accepted > 0 || result.achievementProgressChanged || result.profilesChanged)
        writeData(data);
      const { profilesChanged, ...response } = result;
      return send(res, 200, response);
    }
    if (p === '/api/admin/reports/resolve' && req.method === 'POST') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
      const payload = JSON.parse(await readBody(req, 2_000) || '{}');
      const reportId = str(payload && payload.reportId, 40);
      const data = readData();
      const report = (Array.isArray(data.trackedGameReports) ? data.trackedGameReports : [])
        .find(item => item && item.id === reportId);
      if (!report) return send(res, 404, { error: 'That report could not be found.' });
      if (report.status !== 'resolved') {
        report.status = 'resolved';
        report.resolvedAt = new Date().toISOString();
        const reports = data.trackedGameReports;
        const unresolved = reports.filter(item => item.status !== 'resolved');
        const resolved = reports.filter(item => item.status === 'resolved').slice(0, 500);
        data.trackedGameReports = [...unresolved, ...resolved];
        data.trackedStatGames = trimTrackedStatGames(
          data.trackedStatGames,
          pendingTrackedGameIds(data),
        );
        writeData(data);
      }
      return send(res, 200, { ok: true });
    }
    if (p === '/api/admin/backup' && req.method === 'GET') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
      const backup = createSiteBackup();
      if (!mhlProAdminSession(req)) {
        backup.data.mhlPro = {
          donationPerks: backup.data.mhlPro.donationPerks,
          tiers: backup.data.mhlPro.tiers,
        };
        backup.assets = backup.assets.filter(asset => asset.contentType !== 'video/mp4');
      }
      return send(res, 200, backup, 'application/json; charset=utf-8', {
        'Content-Disposition': 'attachment; filename="mhl-site-backup.json"',
      });
    }
    if (p === '/api/admin/stats-import-logs' && req.method === 'GET') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
      const logs = readData().statsImportLogs;
      return send(res, 200, {
        logs: Array.isArray(logs) ? logs.slice(0, MAX_STATS_IMPORT_LOGS) : [],
      });
    }
    if (p === '/api/admin/schedule-times' && req.method === 'GET') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
      const matches = readData().season2Matches.map(({ id, date }) => ({ id, date }));
      return send(res, 200, { matches });
    }
    if (p === '/api/admin/draft-countdown' && req.method === 'POST') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
      let payload;
      try {
        payload = JSON.parse(await readBody(req, 2_000) || '{}');
      } catch {
        return send(res, 400, { error: 'The draft countdown settings are invalid.' });
      }
      const data = readData();
      data.site = data.site && typeof data.site === 'object' ? { ...data.site } : { ...EMPTY.site };
      if (payload && payload.stop === true) {
        data.site.draftCountdown = { startsAt: 0, streamUrl: '' };
      } else {
        const startsAt = payload && payload.startsAt;
        if (!Number.isSafeInteger(startsAt) || startsAt < Date.now() - 60 * 60 * 1000)
          return send(res, 400, { error: 'Choose a draft time that has not ended more than an hour ago.' });
        const streamUrl = normalizeTwitchUrl(payload && payload.streamUrl);
        if (!streamUrl)
          return send(res, 400, { error: 'Enter a valid HTTPS Twitch stream link.' });
        data.site.draftCountdown = { startsAt, streamUrl };
      }
      writeData(data);
      return send(res, 200, { ok: true, draftCountdown: data.site.draftCountdown });
    }
    if (p === '/api/games' && req.method === 'GET') {
      return send(res, 200, trackedGamesList(readData()));
    }
    if (p === '/api/data' && req.method === 'GET') {
      // logoUrl: pages swap the wordmark for the logo when there is one
      const logo = findLogo();
      const data = readData();
      const hasMhlProAdminAccess = isAdmin(req) && !!mhlProAdminSession(req);
      data.site = data.site && typeof data.site === 'object' ? { ...data.site } : { ...EMPTY.site };
      data.site.podiumStat = normalizePodiumStat(data.site.podiumStat);
      data.site.statsPointRequirements = normalizeStatsPointRequirements(data.site.statsPointRequirements);
      data.site.twitchUrl = normalizeTwitchUrl(data.site.twitchUrl);
      data.site.draftCountdown = normalizeDraftCountdown(data.site.draftCountdown);
      data.rounds = Array.isArray(data.rounds)
        ? data.rounds.map(round => ({ ...round, playoffStage: normalizePlayoffStage(round) }))
        : [];
      data.season2Rounds = Array.isArray(data.season2Rounds)
        ? data.season2Rounds.map(round => ({ ...round, playoffStage: normalizePlayoffStage(round) }))
        : [];
      data.draft = normalizeDraft(data.draft, data.season2Teams, data.signups);
      const signupsById = new Map(data.signups.map(signup => [signup.id, signup]));
      if (data.draft.active)
        data.draft.picks.forEach(pick => { signupsById.get(pick.signupId).team = pick.teamId; });
      if (syncSignupPlayers(data)) writeData(data);
      const signupById = new Map(data.signups.map(signup => [signup.id, signup]));
      data.activePlayerCount = data.players.length;
      attachTrackedStats(data);
      data.players = data.players.map(player => {
        const signup = signupById.get(player.signupId);
        return signup ? { ...player, badges: badgeCollectionFor(data, signup) } : player;
      });
      if (!hasMhlProAdminAccess) {
        data.mhlPro = {
          donationPerks: data.mhlPro.donationPerks,
          tiers: data.mhlPro.tiers,
        };
      }
      if (!isAdmin(req)) {
        const hiddenSignupIds = new Set(data.playerListExclusions || []);
        const pendingBuySignupIds = new Set(data.leagueTransferRequests
          .filter(request => request.type === 'buy' && request.status === 'pending_admin')
          .map(request => request.signupId));
        delete data.leagueTransferRequests;
        data.players = data.players.filter(player => !hiddenSignupIds.has(player.signupId));
        data.signups = data.signups
          .filter(signup => !pendingBuySignupIds.has(signup.id))
          .map(({ steam, steamId, bannerNotificationState, ...signup }) => signup);
        data.teams = data.teams.map(({ captainSignupId, assistantCaptainSignupId, ...team }) => team);
        data.season2Teams = data.season2Teams.map(({ captainSignupId, assistantCaptainSignupId, ...team }) => team);
        data.players = data.players.map(({ steam, ...player }) => player);
        for (const collection of Object.values(BANNER_NOTIFICATION_COLLECTIONS)) {
          data[collection] = data[collection].map(({
            notificationTitle,
            notificationDescription,
            notificationCampaignId,
            notificationSentAt,
            ...item
          }) => item);
        }
        data.badges = data.badges.map(({ manualPlayerIds, ...badge }) => badge);
        delete data.playerGroups;
        delete data.bannedSteamIds;
        delete data.playerListExclusions;
        delete data.hiddenTrackedGameIds;
        delete data.playerAchievementProgress;
        delete data.trackedStatGames;
        delete data.season2TrackedMatches;
        delete data.christmasPresent;
        delete data.christmasPresentSends;
      } else {
        data.trackedStatGames = trimTrackedStatGames(
          data.trackedStatGames,
          pendingTrackedGameIds(data),
        );
        data.season2TrackedMatches = Array.isArray(data.season2TrackedMatches)
          ? data.season2TrackedMatches.map(({ report, players, ...match }) => match)
          : [];
      }
      delete data.unclassifiedTrackedGames;
      if (!isAdmin(req)) {
        delete data.trackedGameReports;
        delete data.trackedGameSequence;
      }
      data.signups = data.signups.map(signup => ({ ...signup, ...signupValues(signup) }));
      const {
        playerStats, modStatEventIds, season2PlayerStats, season2ModStatEventIds,
        statsImportLogs, ...responseData
      } = data;
      return send(res, 200, {
        ...responseData,
        hasLogo: !!logo,
        logoUrl: logo ? logo.url : '',
        adminAccess: isAdmin(req),
        mhlProAdminAccess: hasMhlProAdminAccess,
        donationsStatEnabled: DONATIONS_STAT_ENABLED,
        // when this copy was taken; the admin page sends it back on save
        loadedAt: Date.now(),
      });
    }
    if (p === '/api/me') return send(res, 200, { admin: isAdmin(req) });

    if (p === '/api/admin/mhl-pro/reauth' && req.method === 'POST') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Sign in to the admin view first.' });
      const adminToken = getCookie(req, 'mhl_session');
      const ip = clientIp(req);
      const failure = fails.get(ip) || { n: 0, until: 0 };
      if (failure.until > Date.now())
        return send(res, 429, { error: 'Too many attempts. Try again in a few minutes.' });
      let payload;
      try {
        payload = JSON.parse(await readBody(req, 2_000) || '{}');
      } catch {
        return send(res, 400, { error: 'The password request is invalid.' });
      }
      if (!(await checkPassword(payload && payload.password || ''))) {
        failure.n++;
        if (failure.n >= 5) { failure.until = Date.now() + 5 * 60000; failure.n = 0; }
        fails.set(ip, failure);
        return send(res, 401, { error: 'Wrong password' });
      }
      fails.delete(ip);
      for (const [proofToken, proof] of mhlProAdminPasswordProofs)
        if (proof.adminToken === adminToken) mhlProAdminPasswordProofs.delete(proofToken);
      const proofToken = crypto.randomBytes(32).toString('hex');
      mhlProAdminPasswordProofs.set(proofToken, {
        adminToken,
        expires: Date.now() + STEAM_STATE_MS,
      });
      for (const [token, session] of mhlProAdminSessions)
        if (session.adminToken === adminToken) mhlProAdminSessions.delete(token);
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return send(res, 200, { ok: true }, 'application/json', {
        'Set-Cookie': [
          `mhl_pro_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`,
          `mhl_proof=${proofToken}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${STEAM_STATE_MS / 1000}${secure}`,
        ],
      });
    }

    if (p === '/api/login' && req.method === 'POST') {
      const ip = clientIp(req);
      const f = fails.get(ip) || { n: 0, until: 0 };
      if (f.until > Date.now()) return send(res, 429, { error: 'Too many attempts. Try again in a few minutes.' });
      const { password } = JSON.parse(await readBody(req) || '{}');
      if (!(await checkPassword(password ?? ''))) {
        f.n++; if (f.n >= 5) { f.until = Date.now() + 5 * 60000; f.n = 0; }
        fails.set(ip, f);
        return send(res, 401, { error: 'Wrong password' });
      }
      fails.delete(ip);
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, Date.now() + SESSION_MS);
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return send(res, 200, { ok: true }, 'application/json', { 'Set-Cookie': `mhl_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MS / 1000}${secure}` });
    }
    if (p === '/api/logout' && req.method === 'POST') {
      const t = getCookie(req, 'mhl_session');
      if (t) {
        sessions.delete(t);
        for (const [proofToken, proof] of mhlProAdminPasswordProofs)
          if (proof.adminToken === t) mhlProAdminPasswordProofs.delete(proofToken);
        for (const [token, session] of mhlProAdminSessions)
          if (session.adminToken === t) mhlProAdminSessions.delete(token);
      }
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return send(res, 200, { ok: true }, 'application/json', {
        'Set-Cookie': [
          `mhl_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`,
          `mhl_pro_admin=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${secure}`,
          `mhl_proof=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`,
        ],
      });
    }
    if (p === '/api/admin/league-requests/respond' && req.method === 'POST') {
      if (!isAdmin(req) && !currentSandbox())
        return send(res, 401, { error: 'Admin sign-in or a sandbox session is required.' });
      const data = readData();
      normalizeTransferRequests(data);
      const body = JSON.parse(await readBody(req, 2_000) || '{}');
      const request = data.leagueTransferRequests.find(item => item.id === str(body.requestId, 40));
      if (!request || request.status !== 'pending_admin')
        return send(res, 404, { error: 'That league request could not be found.' });
      if (body.action === 'accept') {
        if (request.type === 'buy') {
          const signup = data.signups.find(item => item.id === request.signupId);
          const team = data.season2Teams.find(item => item.id === request.fromTeamId);
          if (!signup || signup.pugOnly || !team || signup.team ||
              draftPrice(signup) <= 0 ||
              data.season2Teams.some(item => item.captainSignupId === signup.id) ||
              data.leagueTransferRequests.some(item => item.id !== request.id && item.type === 'buy'
                && item.signupId === signup.id && item.status === 'pending_admin'))
            return send(res, 409, { error: 'The player is no longer available to buy.' });
          const draft = normalizeDraft(data.draft, data.season2Teams, data.signups);
          const availableBeforeReservation = draftBudget(data, draft, team.id) + request.price;
          if (draftPrice(signup) > availableBeforeReservation)
            return send(res, 409, { error: 'The team no longer has enough budget for this player.' });
          signup.team = team.id;
        } else if (request.type === 'sell') {
          const signup = data.signups.find(item => item.id === request.playerId);
          if (!signup) return send(res, 404, { error: 'The player could not be found.' });
          if (draftPrice(signup) <= 0)
            return send(res, 409, { error: 'Players must have a value above 0 to be available for transfers.' });
          signup.team = '';
        } else {
          const offered = request.offeredPlayerIds.map(id => data.signups.find(signup => signup.id === id)).filter(Boolean);
          const targets = request.targetPlayerIds.map(id => data.signups.find(signup => signup.id === id)).filter(Boolean);
          if (offered.length !== request.offeredPlayerIds.length || targets.length !== request.targetPlayerIds.length)
            return send(res, 409, { error: 'The trade players are no longer available.' });
          if ([...offered, ...targets].some(signup => draftPrice(signup) <= 0))
            return send(res, 409, { error: 'Players must have a value above 0 to be traded.' });
          if (!offered.every(signup => signup.team === request.fromTeamId) ||
              !targets.every(signup => signup.team === request.toTeamId))
            return send(res, 409, { error: 'The trade no longer matches the team rosters.' });
          const teamCap = num(data.site && data.site.teamCap, Number.MAX_SAFE_INTEGER);
          const fromAfterIds = new Set(data.signups
            .filter(signup => signup.team === request.fromTeamId)
            .map(signup => signup.id));
          offered.forEach(signup => fromAfterIds.delete(signup.id));
          targets.forEach(signup => fromAfterIds.add(signup.id));
          const toAfterIds = new Set(data.signups
            .filter(signup => signup.team === request.toTeamId)
            .map(signup => signup.id));
          targets.forEach(signup => toAfterIds.delete(signup.id));
          offered.forEach(signup => toAfterIds.add(signup.id));
          const fromValue = teamRosterValue(data, request.fromTeamId, fromAfterIds);
          const toValue = teamRosterValue(data, request.toTeamId, toAfterIds);
          if (fromValue > teamCap || toValue > teamCap)
            return send(res, 409, { error: 'The trade would now exceed either team’s team budget.' });
          offered.forEach(signup => { signup.team = request.toTeamId; });
          targets.forEach(signup => { signup.team = request.fromTeamId; });
        }
        request.status = 'accepted';
        syncSignupPlayers(data);
      } else if (body.action === 'reject') {
        request.status = 'rejected';
      } else {
        return send(res, 400, { error: 'Choose accept or reject.' });
      }
      request.updatedAt = new Date().toISOString();
      const approved = request.status === 'accepted';
      const resultLabel = approved ? 'approved' : 'rejected';
      const fromTeam = data.season2Teams.find(item => item.id === request.fromTeamId);
      const toTeam = data.season2Teams.find(item => item.id === request.toTeamId);
      const requestKind = request.type === 'buy' ? 'Buy' : request.type === 'sell' ? 'Sale' : 'Trade';
      const description = request.type === 'buy'
        ? `Your request to buy ${data.signups.find(item => item.id === request.signupId)?.name || 'a player'} was ${resultLabel} by league admins.`
        : request.type === 'sell'
        ? `Your request to sell ${data.signups.find(item => item.id === request.playerId)?.name || 'a player'} was ${resultLabel} by league admins.`
        : `Your trade proposal with ${toTeam ? toTeam.name : 'the other team'} was ${resultLabel} by league admins.`;
      appendTransferNotification(
        data,
        fromTeam ? fromTeam.captainSignupId : request.requestedBy,
        request.id,
        `${requestKind} ${resultLabel} by league`,
        description,
      );
      if (request.type === 'trade') {
        appendTransferNotificationToCaptain(
          data,
          request.toTeamId,
          request.id,
          `${requestKind} ${resultLabel} by league`,
          `The trade proposal from ${fromTeam ? fromTeam.name : 'the other team'} was ${resultLabel} by league admins.`,
        );
      }
      writeData(data);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/data' && req.method === 'PUT') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
      const incoming = JSON.parse(await readBody(req, 10_000_000));
      const clearAllAssignments = !!(incoming && incoming.draft && incoming.draft.clearAllAssignments);
      const trackedStatsEdits = incoming && incoming.trackedStatsEdits;
      const season2TrackedStatsEdits = incoming && incoming.season2TrackedStatsEdits;
      const trackedGameStatsEdits = incoming && incoming.trackedGameStatsEdits;
      const achievementPlayerEdits = incoming && incoming.achievementPlayerEdits;
      for (const edits of [trackedStatsEdits, season2TrackedStatsEdits]) {
        if (edits !== undefined &&
            (!edits || typeof edits !== 'object' || Array.isArray(edits) ||
             Object.keys(edits).length > 5000)) {
          return send(res, 400, { error: 'Tracked stat edits are invalid.' });
        }
      }
      if (trackedGameStatsEdits !== undefined &&
          (!trackedGameStatsEdits || typeof trackedGameStatsEdits !== 'object' ||
           Array.isArray(trackedGameStatsEdits) ||
           Object.keys(trackedGameStatsEdits).length > 5000)) {
        return send(res, 400, { error: 'Tracked game stat edits are invalid.' });
      }
      if (achievementPlayerEdits !== undefined &&
          (!achievementPlayerEdits || typeof achievementPlayerEdits !== 'object' ||
           Array.isArray(achievementPlayerEdits) ||
           Object.keys(achievementPlayerEdits).length > 5000)) {
        return send(res, 400, { error: 'Achievement player edits are invalid.' });
      }
      const incomingTeamSets = [
        new Set((Array.isArray(incoming && incoming.teams) ? incoming.teams : [])
          .filter(team => team && typeof team === 'object')
          .map(team => team.id)),
        new Set((Array.isArray(incoming && incoming.season2Teams)
          ? incoming.season2Teams
          : Array.isArray(incoming && incoming.teams) ? incoming.teams : [])
          .filter(team => team && typeof team === 'object')
          .map(team => team.id)),
      ];
      const validTeamPointAdjustment = team => !Object.prototype.hasOwnProperty.call(
        team, 'standingsPointsAdjustment',
      ) || (Number.isSafeInteger(team.standingsPointsAdjustment) &&
        Math.abs(team.standingsPointsAdjustment) <= 1000000);
      for (const teams of [incoming && incoming.teams, incoming && incoming.season2Teams]) {
        if (!Array.isArray(teams)) continue;
        if (teams.some(team => team && typeof team === 'object' &&
            !validTeamPointAdjustment(team))) {
          return send(res, 400, { error: 'Team standings point adjustments must be whole numbers from -1,000,000 to 1,000,000.' });
        }
      }
      const validPointOverride = value => value == null ||
        (Number.isSafeInteger(value) && value >= 0 && value <= 1000);
      for (const matches of [incoming && incoming.matches, incoming && incoming.season2Matches]) {
        if (!Array.isArray(matches)) continue;
        if (matches.some(match => match && typeof match === 'object' &&
            (!validPointOverride(match.pointsA) || !validPointOverride(match.pointsB)))) {
          return send(res, 400, { error: 'Standings point overrides must be whole numbers from 0 to 1,000.' });
        }
      }
      const matchSeasons = [
        [incoming && incoming.rounds, incoming && incoming.matches, incomingTeamSets[0]],
        [incoming && incoming.season2Rounds, incoming && incoming.season2Matches, incomingTeamSets[1]],
      ];
      for (const [seasonRounds, seasonMatches, validTeamIds] of matchSeasons) {
        const playoffCounts = Object.fromEntries(PLAYOFF_STAGES.map(stage => [stage, 0]));
        const rounds = Array.isArray(seasonRounds) ? seasonRounds : [];
        const matches = Array.isArray(seasonMatches) ? seasonMatches : [];
        const stagesByRound = new Map(rounds.map(round => [round && round.id, normalizePlayoffStage(round)]));
        for (const match of matches) {
          if (!match || !validTeamIds.has(match.a) || !validTeamIds.has(match.b) || match.a === match.b) continue;
          const stage = stagesByRound.get(match.round);
          if (!stage) continue;
          if (playoffCounts[stage] >= PLAYOFF_MATCH_LIMITS[stage]) {
            const limit = PLAYOFF_MATCH_LIMITS[stage];
            return send(res, 400, { error: `Maximum of ${limit} ${limit === 1 ? 'match' : 'matches'} allowed in ${PLAYOFF_STAGE_LABELS[stage]}.` });
          }
          playoffCounts[stage]++;
        }
      }
      const current = readData();
      const incomingSite = incoming && incoming.site && typeof incoming.site === 'object'
        ? incoming.site
        : {};
      const hasIncomingTwitchUrl = Object.prototype.hasOwnProperty.call(incomingSite, 'twitchUrl');
      if (hasIncomingTwitchUrl && String(incomingSite.twitchUrl || '').trim() &&
          !normalizeTwitchUrl(incomingSite.twitchUrl)) {
        return send(res, 400, { error: 'Enter a valid HTTPS Twitch channel link.' });
      }
      const hasMhlProAdminAccess = !!mhlProAdminSession(req);
      if (!hasMhlProAdminAccess && incoming.mhlPro &&
          typeof incoming.mhlPro === 'object' && !Array.isArray(incoming.mhlPro)) {
        const currentMhlPro = normalizeMhlPro(current.mhlPro);
        const requestedMhlPro = normalizeMhlPro(incoming.mhlPro);
        const currentConfig = JSON.stringify({
          donationPerks: currentMhlPro.donationPerks,
          tiers: currentMhlPro.tiers,
        });
        const requestedConfig = JSON.stringify({
          donationPerks: requestedMhlPro.donationPerks,
          tiers: requestedMhlPro.tiers,
        });
        if (requestedConfig !== currentConfig)
          return send(res, 403, { error: 'Re-authenticate in the MHL Pro tab to edit its settings.' });
      }
      const currentExclusions = new Set(Array.isArray(current.playerListExclusions) ? current.playerListExclusions : []);
      // The admin page only knows the sign-ups that existed when it loaded its data
      // (loadedAt). A registration that happened after that is kept exactly as stored,
      // so saving from an older admin page can't undo a registration it never saw.
      const adminLoadedAt = Number.isSafeInteger(incoming.loadedAt) ? incoming.loadedAt : 0;
      const storedSignupsById = new Map(current.signups.map(signup => [signup.id, signup]));
      const registeredSinceLoad = signup => !!adminLoadedAt && !!signup &&
        Number.isSafeInteger(signup.registeredAt) && signup.registeredAt > adminLoadedAt;
      const rawIncomingSignups = (Array.isArray(incoming.signups) ? incoming.signups : current.signups)
        .map(signup => {
          const stored = signup && typeof signup === 'object' && storedSignupsById.get(signup.id);
          return registeredSinceLoad(stored) ? stored : signup;
        });
      const incomingSignupIds = new Set(rawIncomingSignups
        .filter(signup => signup && typeof signup === 'object')
        .map(signup => signup.id));
      // The admin page never drops a sign-up (Remove marks it PUG-only instead), so a
      // sign-up missing from this save was created after the page loaded: keep it unchanged.
      const unseenSignups = current.signups.filter(signup => !incomingSignupIds.has(signup.id));
      const unseenSignupIds = new Set(unseenSignups.map(signup => signup.id));
      const requestedSignups = [...rawIncomingSignups, ...unseenSignups];
      const requestedSignupIds = new Set(requestedSignups
        .filter(signup => signup && typeof signup === 'object')
        .map(signup => signup.id));
      const removedExcludedSignupIds = new Set([...currentExclusions]
        .filter(signupId => !requestedSignupIds.has(signupId)));
      const incomingPlayers = Array.isArray(incoming.players) ? incoming.players : [];
      const preservedPlayers = current.players.filter(player => unseenSignupIds.has(player.signupId));
      const preservedPlayerIds = new Set(preservedPlayers.map(player => player.id));
      const clean = sanitize({
        ...incoming,
        site: {
          ...current.site,
          ...incomingSite,
          twitchUrl: hasIncomingTwitchUrl ? incomingSite.twitchUrl : current.site.twitchUrl,
        },
        achievementConfig: incoming.achievementConfig || current.achievementConfig,
        signups: requestedSignups,
        players: [
          ...incomingPlayers.filter(player =>
            !(player && (removedExcludedSignupIds.has(player.signupId)
              || preservedPlayerIds.has(player.id)
              || unseenSignupIds.has(player.signupId)))),
          ...preservedPlayers,
        ],
      });
      if (!hasMhlProAdminAccess ||
          !incoming.mhlPro || typeof incoming.mhlPro !== 'object' || Array.isArray(incoming.mhlPro))
        clean.mhlPro = normalizeMhlPro(current.mhlPro);
      clean.mhlPro.members = current.mhlPro.members;
      clean.mhlPro.donations = current.mhlPro.donations;
      clean.mhlPro.subscriptionPayments = current.mhlPro.subscriptionPayments;
      clean.mhlPro.donationTotals = current.mhlPro.donationTotals;
      clean.mhlPro.processedEventIds = current.mhlPro.processedEventIds;
      clean.mhlPro.groupOverrides = current.mhlPro.groupOverrides;
      clean.mhlPro.playerAnthems = current.mhlPro.playerAnthems;
      for (const collection of Object.values(BANNER_NOTIFICATION_COLLECTIONS)) {
        const existingById = new Map((current[collection] || []).map(item => [item.id, item]));
        (clean[collection] || []).forEach(item => {
          const existing = existingById.get(item.id);
          if (!existing || !existing.notificationCampaignId) return;
          item.notificationTitle = existing.notificationTitle;
          item.notificationDescription = existing.notificationDescription;
          item.notificationCampaignId = existing.notificationCampaignId;
          item.notificationSentAt = existing.notificationSentAt;
        });
      }
      const existingBans = Array.isArray(current.bannedSteamIds)
        ? current.bannedSteamIds.filter(value => /^\d{17}$/.test(String(value)))
        : [];
      clean.bannedSteamIds = [...new Set([...existingBans, ...clean.bannedSteamIds])];
      if (!Array.isArray(incoming.badges)) clean.badges = current.badges;
      clean.playerStats = current.playerStats && typeof current.playerStats === 'object' ? { ...current.playerStats } : {};
      clean.modStatEventIds = Array.isArray(current.modStatEventIds) ? current.modStatEventIds : [];
      clean.season2PlayerStats = current.season2PlayerStats && typeof current.season2PlayerStats === 'object'
        ? { ...current.season2PlayerStats }
        : {};
      clean.season2ModStatEventIds = Array.isArray(current.season2ModStatEventIds)
        ? current.season2ModStatEventIds
        : [];
      clean.playerAchievementProgress = current.playerAchievementProgress
        && typeof current.playerAchievementProgress === 'object'
        ? JSON.parse(JSON.stringify(current.playerAchievementProgress))
        : {};
      clean.statsImportLogs = Array.isArray(current.statsImportLogs)
        ? current.statsImportLogs.slice(0, MAX_STATS_IMPORT_LOGS)
        : [];
      clean.trackedStatGames = trimTrackedStatGames(
        current.trackedStatGames,
        pendingTrackedGameIds(current),
      );
      clean.trackedGameReports = Array.isArray(current.trackedGameReports)
        ? current.trackedGameReports
        : [];
      clean.trackedGameSequence = Number.isSafeInteger(current.trackedGameSequence)
        ? current.trackedGameSequence
        : 0;
      clean.season2TrackedMatches = Array.isArray(current.season2TrackedMatches)
        ? current.season2TrackedMatches
        : [];
      clean.hiddenTrackedGameIds = Array.isArray(current.hiddenTrackedGameIds)
        ? current.hiddenTrackedGameIds
        : [];
      clean.season2Teams.forEach(team => {
        if (clean.signups.some(signup => signup.id === team.captainSignupId && signup.pugOnly))
          team.captainSignupId = '';
      });
      clean.unclassifiedTrackedGames = Array.isArray(current.unclassifiedTrackedGames)
        ? current.unclassifiedTrackedGames
        : [];
      const currentSignupIds = new Set(current.signups.map(signup => signup.id));
      const validAchievementPlayerEdits = Object.entries(achievementPlayerEdits || {}).every(
        ([signupId, edit]) => currentSignupIds.has(signupId)
          && edit && typeof edit === 'object' && !Array.isArray(edit)
          && Number.isSafeInteger(edit.level) && edit.level >= 1
          && edit.level <= Math.floor(Number.MAX_SAFE_INTEGER / 10000)
          && Number.isSafeInteger(edit.xpIntoLevel)
          && edit.xpIntoLevel >= 0 && edit.xpIntoLevel < 10000,
      );
      if (!validAchievementPlayerEdits)
        return send(res, 400, { error: 'Achievement player edits are invalid.' });
      const validStatEdits = edits => Object.entries(edits || {}).every(([signupId, stats]) =>
        currentSignupIds.has(signupId) && stats && typeof stats === 'object' && !Array.isArray(stats) &&
        Object.keys(stats).every(key => TRACKED_STAT_KEYS.has(key)) &&
        Object.entries(stats).every(([key, value]) => key === 'timeOnIce' || key === 'distanceSkated'
          ? Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER
          : Number.isSafeInteger(value) && value >= 0));
      if (!validStatEdits(trackedStatsEdits) || !validStatEdits(season2TrackedStatsEdits)) {
        return send(res, 400, { error: 'Tracked stat edits are invalid.' });
      }

      const trackedGamesById = new Map(clean.trackedStatGames
        .filter(game => game && typeof game.id === 'string')
        .map(game => [game.id, game]));
      for (const [gameId, playerEdits] of Object.entries(trackedGameStatsEdits || {})) {
        const game = trackedGamesById.get(gameId);
        if (!game) return send(res, 409, { error: 'A tracked game has expired. Reload the admin page and try again.' });
        if (!playerEdits || typeof playerEdits !== 'object' || Array.isArray(playerEdits) ||
            Object.keys(playerEdits).length > 5000) {
          return send(res, 400, { error: 'Tracked game stat edits are invalid.' });
        }
        for (const [signupId, stats] of Object.entries(playerEdits)) {
          if (!game.playerStats || !Object.prototype.hasOwnProperty.call(game.playerStats, signupId) ||
              !game.playerStats[signupId] || typeof game.playerStats[signupId] !== 'object' ||
              Array.isArray(game.playerStats[signupId]) ||
              !stats || typeof stats !== 'object' || Array.isArray(stats) ||
              Object.keys(stats).some(key => !TRACKED_STAT_KEYS.has(key)) ||
              Object.entries(stats).some(([key, value]) => key === 'timeOnIce' || key === 'distanceSkated'
                ? !Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER
                : !Number.isSafeInteger(value) || value < 0)) {
            return send(res, 400, { error: 'Tracked game stat edits are invalid.' });
          }
        }
      }

      for (const [gameId, playerEdits] of Object.entries(trackedGameStatsEdits || {})) {
        const game = trackedGamesById.get(gameId);
        const targets = game.target === 'both' ? [false, true] : [game.target === 'season2'];
        for (const [signupId, stats] of Object.entries(playerEdits)) {
          const previousGameStats = game.playerStats[signupId];
          if (currentSignupIds.has(signupId)) {
            for (const seasonTwo of targets) {
              const bucket = seasonTwo ? clean.season2PlayerStats : clean.playerStats;
              const currentStats = trackedStatsFor(current, signupId, seasonTwo);
              delete currentStats.goalPercentage;
              delete currentStats.donations;
              for (const [key, value] of Object.entries(stats)) {
                const previousValue = trackedStatValue(key, previousGameStats[key]);
                const currentValue = trackedStatValue(key, currentStats[key]);
                const difference = value - previousValue;
                currentStats[key] = difference >= 0
                  ? Math.min(Number.MAX_SAFE_INTEGER, currentValue + difference)
                  : Math.max(0, currentValue + difference);
              }
              bucket[signupId] = currentStats;
            }
          }
          game.playerStats[signupId] = { ...previousGameStats, ...stats };
        }
      }

      const applyTrackedStatEdits = (edits, seasonTwo) => {
        const bucket = seasonTwo ? clean.season2PlayerStats : clean.playerStats;
        for (const [signupId, stats] of Object.entries(edits || {})) {
          const trackedStats = trackedStatsFor(current, signupId, seasonTwo);
          delete trackedStats.goalPercentage;
          delete trackedStats.donations;
          bucket[signupId] = { ...trackedStats, ...stats };
        }
      };
      applyTrackedStatEdits(trackedStatsEdits, false);
      applyTrackedStatEdits(season2TrackedStatsEdits, true);
      const byId = new Map(current.signups.map(signup => [signup.id, signup]));
      const incomingSignups = new Map(requestedSignups
        .filter(signup => signup && typeof signup === 'object')
        .map(signup => [signup.id, signup]));
      clean.signups.forEach(signup => {
        const previous = byId.get(signup.id);
        const rawSignup = incomingSignups.get(signup.id);
        if (previous && (!rawSignup || !Object.prototype.hasOwnProperty.call(rawSignup, 'badgeSlots')))
          signup.badgeSlots = previous.badgeSlots;
        if (previous && (!rawSignup || !Object.prototype.hasOwnProperty.call(rawSignup, 'cardArtwork')))
          signup.cardArtwork = previous.cardArtwork || '';
        if (previous && (!rawSignup || !Object.prototype.hasOwnProperty.call(rawSignup, 'bannerConfig')))
          signup.bannerConfig = previous.bannerConfig || sanitizeBannerConfig(null);
        if (previous)
          signup.bannerNotificationState = sanitizeBannerNotificationState(previous.bannerNotificationState);
      });
      clean.signups = clean.signups.slice(0, 5000);
      const remainingSignupIds = new Set(clean.signups.map(signup => signup.id));
      for (const signupId of Object.keys(clean.playerAchievementProgress))
        if (!remainingSignupIds.has(signupId)) delete clean.playerAchievementProgress[signupId];
      for (const [signupId, edit] of Object.entries(achievementPlayerEdits || {})) {
        if (!remainingSignupIds.has(signupId)) continue;
        const progress = ensureProgress(clean.playerAchievementProgress[signupId]);
        progress.xp = (edit.level - 1) * 10000 + edit.xpIntoLevel;
        clean.playerAchievementProgress[signupId] = progress;
      }
      for (const signupId of Object.keys(clean.playerStats))
        if (!remainingSignupIds.has(signupId)) delete clean.playerStats[signupId];
      for (const signupId of Object.keys(clean.season2PlayerStats))
        if (!remainingSignupIds.has(signupId)) delete clean.season2PlayerStats[signupId];
      const badgeIds = new Set(clean.badges.map(badge => badge.id));
      badgeIds.add('mhl-level');
      for (const signup of clean.signups) {
        signup.badgeSlots = [0, 1, 2].map(index => {
          const badgeId = (signup.badgeSlots || [])[index] || '';
          return badgeIds.has(badgeId) ? badgeId : '';
        });
      }
      const currentDraft = normalizeDraft(current.draft, current.season2Teams, current.signups);
      if (clearAllAssignments) {
        clean.signups.forEach(signup => { signup.team = ''; });
        clean.draft = normalizeDraft({
          ...clean.draft,
          active: false,
          picks: [],
          nextIndex: 0,
          turnStartedAt: 0,
        }, clean.season2Teams, clean.signups);
      } else {
        const keepCurrentOrder = currentDraft.active || currentDraft.picks.length > 0;
        const retainedPicks = currentDraft.picks.filter(pick =>
          clean.signups.some(signup => signup.id === pick.signupId && signup.team === pick.teamId));
        clean.draft = normalizeDraft({
          ...clean.draft,
          manualOrder: keepCurrentOrder ? true : clean.draft.manualOrder,
          order: keepCurrentOrder ? currentDraft.order : clean.draft.order,
          picks: retainedPicks,
          nextIndex: currentDraft.nextIndex,
          turnStartedAt: currentDraft.active
            ? currentDraft.turnStartedAt
            : clean.draft.active ? Date.now() : 0,
        }, clean.season2Teams, clean.signups);
      }
      const signupsById = new Map(clean.signups.map(signup => [signup.id, signup]));
      if (clean.draft.active)
        clean.draft.picks.forEach(pick => { signupsById.get(pick.signupId).team = pick.teamId; });
      syncSignupPlayers(clean);
      writeData(clean);
      // delete uploads nothing uses anymore
      const used = new Set([...clean.teams, ...clean.season2Teams].flatMap(t => [t.logo, t.photo])
        .concat(
          clean.signups.flatMap(signup => [signup.photo, signup.cardArtwork]),
          clean.badges.flatMap(badge => [
            badge.image,
            ...(Array.isArray(badge.stages) ? badge.stages.map(stage => stage.image) : []),
          ]),
          clean.achievementConfig.levelBadgeImage,
          (clean.achievementConfig.levelBadgeStages || []).map(stage => stage.image),
          (clean.bannerPoses || []).map(pose => pose.previewImage),
          (clean.bannerSprites || []).map(sprite => sprite.image),
          (clean.backgroundSprites || []).map(sprite => sprite.image),
          (clean.helmetSprites || []).map(sprite => sprite.image),
          (clean.torsoSprites || []).map(sprite => sprite.image),
          (clean.stickSprites || []).map(sprite => sprite.image),
          (clean.puckSprites || []).map(sprite => sprite.image),
          (clean.borderSprites || []).map(sprite => sprite.image),
          (clean.bannerLayers || []).map(layer => layer.image),
          clean.mhlPro.playerAnthems.flatMap(anthem => [anthem.file, anthem.previewFile]),
        )
        .map(url => path.basename(url || '')));
      // Files uploaded in the last hour are left alone: a player's photo is uploaded a moment
      // before their sign-up is saved, and an admin save in between must not delete it.
      // Anything still unused is cleaned up by a later save.
      for (const f of fs.readdirSync(UPLOAD_DIR)) {
        if (used.has(f)) continue;
        const file = path.join(UPLOAD_DIR, f);
        fs.stat(file, (error, stat) => {
          if (!error && Date.now() - stat.mtimeMs > UPLOAD_CLEANUP_GRACE_MS) fs.unlink(file, () => {});
        });
      }
      const logo = findLogo();
      attachTrackedStats(clean);
      const {
        playerStats, modStatEventIds, season2PlayerStats, season2ModStatEventIds,
        ...responseData
      } = clean;
      return send(res, 200, {
        ...responseData,
        hasLogo: !!logo,
        logoUrl: logo ? logo.url : '',
        adminAccess: true,
        mhlProAdminAccess: hasMhlProAdminAccess,
        loadedAt: Date.now(),
      });
    }
    if (p === '/api/sign-up' && req.method === 'POST') {
      if (!allowPublic(publicLimitKey('signup', req), 5, 60 * 60 * 1000)) {
        return send(res, 429, { error: 'You have submitted several signups recently. Please try again later.' });
      }
      const signup = JSON.parse(await readBody(req) || '{}');
      const discord = str(signup.discord, 80), name = str(signup.name, 40);
      const steam = steamProfile(signup.steam);
      const player = playerSession(req);
      const profileSteamId = steamIdFromProfileUrl(steam);
      const manualSteamId = /^\d{17}$/.test(String(signup.steamId || '')) ? String(signup.steamId) : '';
      const submittedSteamId = profileSteamId || manualSteamId;
      const steamId = player
        ? (submittedSteamId === player.steamId ? player.steamId : '')
        : submittedSteamId;
      const hours = Number(signup.hours);
      if (!discord || !name || !steam || !Number.isSafeInteger(hours) || hours < 0 || hours > 100000 ||
          !['Goalie', 'Attacker', 'Defender', 'Flexible'].includes(signup.position) ||
          !['Yes', 'No', 'Maybe'].includes(signup.captain) ||
          signup.europeanLeagueAcknowledgement !== true) {
        return send(res, 400, { error: 'Complete all fields with valid answers before submitting.' });
      }
      if (!submittedSteamId) {
        return send(res, 400, { error: 'This Steam link does not contain a Steam ID. Please enter your 17-digit Steam ID.' });
      }
      if (player && submittedSteamId !== player.steamId) {
        return send(res, 400, { error: 'The Steam ID must match the Steam account you are signed in with.' });
      }
      const data = readData();
      if (data.bannedSteamIds.includes(submittedSteamId)) {
        return send(res, 403, { error: 'This Steam account is banned from signing up. Contact league staff if you believe this is a mistake.' });
      }
      const discordKey = discord.toLowerCase(), profileKey = steamKey(steam);
      if (player && player.lookupFailed && profileKey === steamKey(player.profileUrl)) {
        return send(res, 503, { error: 'Steam could not resolve your profile link right now. Please try Steam sign-in again or enter your profile URL manually.' });
      }
      const existingPugOnly = data.signups.find(existing => existing.pugOnly &&
        ((steamId && signupSteamId(existing) === steamId) ||
          (profileKey && steamKey(existing.steam) === profileKey)));
      if (data.signups.some(existing => existing !== existingPugOnly &&
          ((steamId && signupSteamId(existing) === steamId) ||
          String(existing.discord || '').trim().toLowerCase() === discordKey ||
          (profileKey && steamKey(existing.steam) === profileKey)))) {
        return send(res, 409, { error: 'You have already signed up. Sign in on Player Login using the Steam account on your signup; if it cannot find your signup, ask staff via Discord.' });
      }
      if (!existingPugOnly && data.signups.length >= 5000) return send(res, 409, { error: 'Signups are currently full. Please contact the league administrator.' });
      const entry = {
        id: existingPugOnly ? existingPugOnly.id : crypto.randomUUID(),
        discord,
        steam,
        steamId,
        name,
        hours,
        position: signup.position,
        captain: signup.captain,
        europeanLeagueAcknowledgement: true,
        team: '',
        photo: okImage(signup.photo) ? signup.photo : '',
        cardArtwork: okImage(signup.cardArtwork) ? signup.cardArtwork : '',
        skaterValue: 0,
        goalieValue: 0,
        pugOnly: false,
        registeredAt: Date.now(),
        bannerConfig: existingPugOnly
          ? existingPugOnly.bannerConfig
          : sanitizeBannerConfig({ poseId: data.bannerDefaults.poseId }),
      };
      if (existingPugOnly) Object.assign(existingPugOnly, entry);
      else data.signups.push(entry);
      writeData(data);
      return send(res, existingPugOnly ? 200 : 201, { ok: true });
    }
    if (p === '/api/admin/badge-upload' && req.method === 'POST') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
      let buf;
      try { buf = await readRaw(req, 8_000_000); } catch { return send(res, 413, { error: 'Badge image too large (max 8 MB)' }); }
      if (!hasValidBadgePng(buf)) return send(res, 400, { error: 'Badges must be valid PNG images.' });
      const name = crypto.randomBytes(8).toString('hex') + '.png';
      try { storeUpload(name, buf); } catch (error) {
        return send(res, error.statusCode || 500, { error: error.message });
      }
      return send(res, 200, { url: '/uploads/' + name });
    }
    if (p === '/api/upload' && req.method === 'POST') {
      if (!isAdmin(req)) return send(res, 401, { error: 'Not logged in' });
      let buf;
      try { buf = await readRaw(req, 8_000_000); } catch { return send(res, 413, { error: 'Image too large (max 8 MB)' }); }
      const ext = sniff(buf);
      if (!ext) return send(res, 400, { error: 'Use a PNG, JPG, WEBP or GIF image' });
      const name = crypto.randomBytes(8).toString('hex') + '.' + ext;
      try { storeUpload(name, buf); } catch (error) {
        return send(res, error.statusCode || 500, { error: error.message });
      }
      return send(res, 200, { url: '/uploads/' + name });
    }
    if (p === '/api/sign-up-upload' && req.method === 'POST') {
      if (!allowPublic(publicLimitKey('signup-upload', req), 10, 60 * 60 * 1000)) {
        return send(res, 429, { error: 'Too many profile picture uploads. Please try again later.' });
      }
      let buf;
      try { buf = await readRaw(req, 5_000_000); } catch { return send(res, 413, { error: 'Image too large (max 5 MB)' }); }
      const ext = sniff(buf);
      if (!ext) return send(res, 400, { error: 'Use a PNG, JPG, WEBP or GIF image' });
      const name = crypto.randomBytes(8).toString('hex') + '.' + ext;
      try { storeUpload(name, buf); } catch (error) {
        return send(res, error.statusCode || 500, { error: error.message });
      }
      return send(res, 200, { url: '/uploads/' + name });
    }
    if (req.method === 'GET' && UPLOAD_RE.test(p)) {
      const sandboxImage = sandboxUpload(p);
      if (sandboxImage)
        return send(res, 200, sandboxImage, IMG_TYPES[p.split('.').pop()], {
          'Cache-Control': 'no-store',
        });
      const f = uploadFile(p);
      if (!fs.existsSync(f)) return send(res, 404, { error: 'Not found' });
      return send(res, 200, fs.readFileSync(f), IMG_TYPES[p.split('.').pop()], { 'Cache-Control': 'public, max-age=31536000, immutable' });
    }
    // the logo is optional, 404 until it's added
    if (req.method === 'GET' && (/^\/logo\.(png|webp|jpg)$/.test(p) || p === '/favicon.ico')) {
      const logo = findLogo();
      if (!logo || (p !== '/favicon.ico' && p !== logo.url)) return send(res, 404, 'Not found', 'text/plain');
      const logoFile = readStatic(logo.file);
      const logoHeaders = { 'Cache-Control': 'no-cache', ETag: logoFile.etag };
      if (notModified(req, res, logoFile, logoHeaders)) return;
      return send(res, 200, logoFile.body, logo.type, logoHeaders);
    }
    // same html for every team, just with the right title and preview tags
    const tm = p.match(/^\/team\/([^/]+)$/);
    if (tm && (req.method === 'GET' || req.method === 'HEAD')) {
      let seg = ''; try { seg = decodeURIComponent(tm[1]).toLowerCase(); } catch {}
      const season = new URL(req.url, 'http://localhost').searchParams.get('season') === 'season2' ? 'season2' : 'season1';
      const data = readData();
      const team = /^[a-z0-9-]{1,40}$/.test(seg)
        ? findTeam(season === 'season2' ? data.season2Teams : data.teams, seg)
        : null;
      if (!team) {
        const html = teamPageHtml(req, null, season);
        return currentSandbox()
          ? sendSandboxHtml(res, 404, html, { 'Cache-Control': 'no-cache' })
          : send(res, 404, html, HTML, { 'Cache-Control': 'no-cache' });
      }
      if (seg !== team.slug) {
        const query = new URLSearchParams(url.searchParams);
        if (season === 'season2') query.set('season', 'season2');
        else query.delete('season');
        const queryString = query.toString();
        res.writeHead(301, {
          Location: '/team/' + team.slug + (queryString ? '?' + queryString : ''),
          'Cache-Control': 'no-cache',
        });
        return res.end();
      }
      const html = teamPageHtml(req, team, season);
      return currentSandbox()
        ? sendSandboxHtml(res, 200, html, { 'Cache-Control': 'no-cache' })
        : send(res, 200, html, HTML, { 'Cache-Control': 'no-cache' });
    }
    if (p === '/sandbox-runtime.js' && req.method === 'GET' && currentSandbox())
      return send(res, 200, SANDBOX_RUNTIME.replace(
        '__FEATURE_PREVIEW__',
        String(currentSandbox().featurePreview === true),
      ), JS, { 'Cache-Control': 'no-store' });
    const s = STATIC[p];
    if (s && req.method === 'GET') {
      const extra = { 'Cache-Control': staticCacheControl(p, s[1]) };
      if (p === '/admin') extra['X-Robots-Tag'] = 'noindex';
      const file = readStatic(path.join(DIR, s[0]));
      if (currentSandbox()) return sendSandboxHtml(res, 200, file.body, extra);
      if (p !== '/admin') {
        extra.ETag = file.etag;
        if (notModified(req, res, file, extra)) return;
      }
      return send(res, 200, file.body, s[1], extra);
    }
    if (p.startsWith('/api/')) return send(res, 404, { error: 'Not found' });
    send(res, 404, '<!doctype html><meta charset="utf-8"><title>Not found | MHL</title><p style="font:18px Montserrat,system-ui;padding:40px">Page not found. <a href="/">Back to the MHL home page</a></p>', HTML);
  } catch (e) {
    if (e.statusCode === 500) {
      console.error('[player-session] Could not read session storage:', e.message);
      return send(res, 500, { error: 'Could not verify the player sign-in. Please try again.' });
    }
    send(res, 400, { error: 'Bad request' });
  }
};
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const token = String(req.headers['x-mhl-sandbox-token'] || url.searchParams.get('sandbox') || '');
  if (!token) return handleRequest(req, res);
  const sandbox = sandboxSessions.get(token);
  if (!sandbox || sandbox.expiresAt <= Date.now()) {
    sandboxSessions.delete(token);
    return send(res, 401, { error: 'This testing sandbox has expired. Reopen Website Testing View.' });
  }
  if (!req.headers['x-mhl-sandbox-actor'] && url.searchParams.has('actor'))
    req.headers['x-mhl-sandbox-actor'] = url.searchParams.get('actor') || '';
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  if (pathname === '/api/login' || pathname === '/api/logout')
    return send(res, 409, { error: 'Admin authentication changes are disabled in the testing sandbox.' });
  if (pathname.startsWith('/auth/steam') || pathname === '/api/mhl-pro/checkout' ||
      pathname === '/api/mhl-pro/portal') {
    return send(res, 409, { error: 'External sign-in and payments are disabled in the testing sandbox.' });
  }
  sandbox.expiresAt = Date.now() + SANDBOX_SESSION_MS;
  return sandboxContext.run(sandbox, () => handleRequest(req, res));
});
server.listen(PORT, () => {
  console.log(`MHL site running on http://localhost:${PORT}  (admin: /admin)  data: ${DATA_DIR}`);
  if (!MHL_STATS_PUSH_KEY)
    console.warn('[stats-import] Disabled: MHL_STATS_PUSH_KEY is unset.');
});

if (statsSftpConfig) {
  console.log('[MHL stats SFTP] Polling ' + statsSftpConfig.sources.length
    + ' source(s) every ' + statsSftpConfig.pollSeconds + ' seconds.');
  const runPoll = () => pollStatsSftpSources().catch(error => {
    console.error('[MHL stats SFTP] Poll failed:', error && error.message ? error.message : error);
  });
  setTimeout(runPoll, 5000).unref();
  setInterval(runPoll, statsSftpConfig.pollSeconds * 1000).unref();
  let again = [];
  statsSoon = () => { again.forEach(clearTimeout); again = [500, 5000, 15000].map(ms => setTimeout(runPoll, ms)); again.forEach(timer => timer.unref()); };
} else {
  console.log('[MHL stats SFTP] Disabled; MHL_STATS_SFTP_CONFIG is not set.');
}

// shut down cleanly on redeploy
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });
