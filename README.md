# MHL website

Site for the Miniature Hockey League. Plain Node, with an optional SFTP client dependency.

## Running it

You need Node 18+. In this folder:

    npm install
    node server.js

Then go to http://localhost:3000, admin is at http://localhost:3000/admin.
Opening the html files directly won't work, everything loads from the server.

The admin password is in `.admin-password` (made on first start). You can also set `ADMIN_PASSWORD` instead.
Don't upload `.admin-password` anywhere, it's already in `.gitignore`.

## Pages

- `/` home
- `/league` for Matches, Standings, and Teams
- `/matches`, `/standings`, `/teams`, and `/team/<name>` for each team
- `/players`
- `/season-2`, `/sign-up`, `/player-login`, and `/season-2-players`
- `/news`
- `/rules`
- `/admin`
- `/mhl-pro` MHL Pro support page (direct URL only)
- `/mhl-pro-panel` member anthem management; its navigation link appears for eligible MHL Pro members and linked donors, and in the all-feature Website Testing View

Player Steam sign-in is available from the top-right button; it is not a navigation tab.
Sign Up is available as a highlighted button beside the Discord invite.

## Admin

Remember to press **Save changes**, nothing goes live until you do.

- Settings: choose whether Season 1 or Season 2 is active. The home page fixtures, results ticker and its round labels, standings, and top scorers follow that selection.
- Website Testing View: run the actual player-facing pages in an isolated sandbox with six captain accounts and the signups copied from current site data. **Show all feature-gated UI and controls** is enabled by default so sandbox accounts can preview and exercise member/admin affordances such as the MHL Pro Panel; disable it to verify normal access restrictions. Preview uploads, group changes from Sandbox controls, and other data writes stay in the temporary sandbox and never modify live data. Open the preview in a full browser tab; press **Ctrl+Shift+S** to show or hide its sandbox controls. Switch captains, preview viewport ratios, change team count, budget, first captain, and draft settings, approve or deny sandbox buy requests, or reset the sandbox. Switching captains reloads the page with that captain’s account data. Sandbox sessions expire after four hours, and external Steam sign-in and payment actions are disabled.
- Teams: name, short code (shows on the scoreboards), colour, logo, team photo, page address, and Season 2 captain.
  Fill the numbered draft-order dropdowns manually; blank slots are skipped. Assign captains to the selected teams, then start/stop the draft with the button at the top of Teams and press **Save changes**. The adjacent **Show Season 2 Teams** toggle controls the public team-budget and roster board; **Enable Buying** lets captains submit budget-checked player purchase requests for league review. Team captains cannot be drafted. Steam-authenticated captains pick on the public Season 2 Player Sign Ups board in order; captains are redirected there when their turn starts, their remaining budget is pinned at the top of the page, and pick turns update automatically. Each pick deducts the higher of the player's Skater and Goalie Values, regardless of position. Teams that cannot afford the cheapest remaining player are skipped. Remaining budgets also appear on the regular Teams page. Admins can clear all Season 2 team assignments from the Season 2 Player Sign Ups tab; this also stops the draft and removes its saved picks.
  If you change the page address later, old links to that team stop working.
- Matches: regular rounds are optional. Add Quarter Finals, Semi Finals, and Finals as playoff stages from the Matches tab. Quarter Finals are best-of-3, Semi Finals best-of-5, and Finals best-of-7.
  The public Matches page and Admin > Schedule have separate Season 1 and Season 2 match sets, including independent rounds, results, and goal logs. Both seasons use the current teams and player roster.
  For each Season 2 round, set when captain scheduling opens and closes. Captains see a calendar with only dates in that window and start times in 15-minute increments; the window is entered in the admin’s local time zone, and captains see slots in their own local time.
  Playoff stages allow up to 4 Quarter Finals matches, 2 Semi Finals matches, and 1 Finals match.
  The admin preview and public Matches page show who advances, and Finals show the champion and finalist.
  Playoff matches do not affect regular-season records or form. Once playoff matches are recorded, both standings tables order teams by playoff finish; teams tied at a finish keep their regular-season order, and non-playoff teams follow.
  It shows you the result and points before saving regular-season matches.
  Under each match there is a **Goals** list with a row for every goal in the scores.
  Pick who scored and up to two assists, the player totals count themselves.
  Goals from a game that does not count (a tie or a game after the series is decided) are not counted.
- Players: name, team, number, position. Their goal and assist totals add up from the matches. Admins can remove a player from the Players list without deleting their separate Season 2 signup.
- News: pinned posts stay on top, the newest one also shows on the home page.
- Rules: shown in the same order as in the admin.
- Player Banners: admins can add shared Border PNGs in Admin > Player Banners; border files such as `Gold_border.png` are available with every pose. Players can equip an unlocked border from the Borders tab in the banner editor; borders render above the other banner components.
- Player notifications: signed-in players receive a notification for each newly unlocked badge stage, titled “You unlocked a new stage of [badge title].” Admins can also send notification campaigns for badge, pose, helmet, torso, stick, and border unlocks. Notifications are saved per signup; opening one marks it read and takes the player to the matching component in the banner editor. Badge-stage unlocks are checked while the player is using the site.
- Season 2 Player Sign Ups: signups include position and Steam profile. Players can use a numeric `/profiles/<SteamID>` URL or a custom `/id/` URL; the form requests the 17-digit Steam ID separately when the profile URL does not contain it. Admins can enter a manual Steam ID for existing signups whose profile URL does not contain one. Steam links are admin-only; after signing up, players can choose to visit the Season 2 Player Sign Ups page. Admins can edit signup answers, assign a team, set separate Skater and Goalie Values in euros, and set the Ice Cap and Team Cap amounts. Admins can remove a signup separately from its Players-list entry, permanently ban a signup's 17-digit Steam ID from future signups, and restore players hidden from the Players list. Bans are permanent and do not remove an existing signup. Every signup automatically appears as an editable player slot, including unassigned players; admins can hide that slot from Players without deleting the signup. The Players tab lets admins edit its team, position, in-game name, Discord username, jersey number, and values. The caps appear between the signed-in player's entry and the public signup list. Team budgets and assigned Season 2 player values are shown in Teams. Buy requests reserve the requesting team’s budget and hide that signup from the public list until an admin accepts or rejects the request. Captains manage requests in the Captain Panel. Duplicate Discord usernames or Steam profiles are rejected; players can use Player Login with the Steam account on their existing signup, or ask staff for help.
- Badges: create ordered stages with an individual PNG (any resolution, up to 8 MB), description, and lifetime-total requirements for goals, volley goals, assists, saves, configured points, and game milestones. The collection shows the next stage’s description while a player is progressing; admins can set a separate final-stage description, shown once the final stage is owned (including single-stage badges). Manual and audience auto-grants unlock stage 1; later stages use their configured stat requirements. Players can equip up to three distinct unlocked badges from Player Login; locked badges remain in their collection. Admins can expand or minimise each Player Banners component section while editing.
- The Player Stats page lists every Season 2 signup, including unassigned players, and shows each player's W:L record. Goals and volley goals can be sorted separately; volley goals also appear in player profiles and banner stats. Wins can be sorted in either direction. Points are position-specific: skaters earn points from goals and assists, while goalies earn points from saves and assists. Admins can edit linked players' goals, volley goals, assists, saves, stick saves, body saves, passes, wins, and losses in the Players tab; later game-mod events continue adding to those totals. Admins can set independent goals-per-point, assists-per-point, and saves-per-point requirements in Admin > Settings; defaults are 1 goal, 1 assist, and 2 saves per point. The game mod records linked-player stats for any position when both the MHL mod (Workshop ID `3788905426`) and StatsTooltip (Workshop ID `3608968085`) are active on the authoritative server, the game has started, and at least six players are in the game. Once these requirements are met during a game, tracking remains enabled for that game even if the player count later drops. A completed eligible game counts once toward games played and records each player's goals for games-scored-in, 3+, 5+, and 10+ goal milestones, and games with 10+, 20+, and 30+ saves. Goalie games with a 100% save percentage are counted separately. Goals, assists, and saves per game use eligible games played as their denominator; average save percentage is the arithmetic mean of per-game save percentages for games with shots faced. Wins and losses use the final team score; meeting the existing eligibility requirements within the final minute still counts the result.
- The game mod uses `GET /api/mod/roster` for linked Steam IDs and player values, and `POST /api/mod/stats` for authenticated goal (including volley-goal), assist, save, stick-save, body-save, pass, game-summary, win, and loss events. A volley goal is credited when the scorer's stick hits the puck while it is airborne and that player is credited with the resulting goal. The Player Login profile has a tracked-game-stats section with totals, per-game rates, and game milestones; its summary row uses those same tracked totals. Its Players tab displays current server players as website-styled A4 cards, four across, and refreshes their equipped badges and portrait from the roster. The Ice Cap rows are removed from the in-game leaderboard when the local player disconnects from the server. Eligible game events are uploaded in batches during play and flushed when the game ends. Counter updates are checkpointed with the five-second upload batch; goal and game-end events are saved immediately. Unsent events are persisted as `MHLGameStatsPending.json` in the `MHL Stats` folder beside the game's data folder (for example, `C:\Program Files (x86)\Steam\steamapps\common\Puck\MHL Stats`) and retried. This is a pending-only outbox, not an archive: a report is removed as soon as the website confirms it, including when all its event IDs were already imported manually or through server push. Failed/unuploaded reports are retained. Admins can select this file in Admin > Players; the page reads and previews it before import. Imports use the same event-ID deduplication as live uploads and credit only linked signups. Both mod endpoints require `Authorization: Bearer <MHL_MOD_API_KEY>`. On headless game servers, set `MHL_MOD_API_KEY` in the server process environment to the same secret used by the website; the in-game key editor requires Steamworks to be initialized. The public roster includes linked Steam IDs, names, positions, teams, values, tracked stats, optional profile-picture paths, and images for equipped unlocked badges; it does not include Steam profile URLs or other signup details. Stats responses report how many events were credited or unmatched.
- Mod game summaries also track game-winning goals, goals against, blocked shots, hits, takeaways, giveaways, faceoffs won, time on ice, and distance skated. These stats appear in the Player Stats page, home-page player search profiles, and signed-in Player Login profiles; admins can edit them in Admin > Players, and players can equip them as banner stats. Time on ice and distance skated preserve fractional values.
- The website can optionally poll pending stats JSON files over SFTP. Configure `MHL_STATS_SFTP_CONFIG` with the SFTP host, port, username, pinned SHA-256 host-key fingerprint, one authentication environment-variable name, and a `sources` array containing each selected server's name and full JSON path. Use either `privateKeyBase64Env` (recommended) or `passwordEnv`; store the referenced secret in the hosting provider's environment settings, not in this file. `MHL_STATS_SFTP_POLL_SECONDS` is optional (default 60; allowed range 30-3600). The poller is read-only: it does not delete or alter remote files, and repeated imports are deduplicated by event ID. The mod may remove a pending file after a successful direct API upload, so SFTP polling only sees files that remain pending.
- Server scripts can push stats JSON files to `POST /api/stats-import`. The endpoint is enabled by the `MHL_STATS_PUSH_KEY` environment variable; when it is unset, the endpoint returns 503 and the website continues running. It validates the server identifier and file SHA-256 header, uses the existing event-ID deduplication, and stores accepted stats in the site's persistent data.
- Admin > Reports lists completed games where a linked player recorded more than 7 goals or more than 17 saves, including the player and stable match number. Reports remain until an admin resolves them; unresolved reports also keep their game visible in Admin > Matches beyond the normal 20-game Pug history limit.
- Admin > Logs lists the latest 500 automatic stats JSON imports from server push and SFTP, including local display time, source/server, filename when available, import status, event counts, and file hash. Manual admin imports and live mod uploads are not included. Log records are kept in the persistent site data and are available only to admins.
- Player Profile: the top-right Steam button becomes the player's profile picture when signed in. The profile page keeps its account summary separate from the editable in-game player card. The player stats show a W:L record. That card uses an A4 portrait layout with the player's name, evenly spaced profile picture and three editable badge slots, and an independently uploaded square-cropped portrait with clear inset spacing; the portrait controls sit below the card. Team, value, and vertically stacked goals, assists, and saves appear underneath the artwork. The collection below it shows locked and unlocked badges. This does not change Admin login.
- MHL Pro: edit the public tier names and add, remove, or reorder tier perk bullet points; manually add or remove linked players from MHL Pro groups; and review Stripe-confirmed monthly members and donations. Group management is available in Admin > MHL Pro. Opening that tab requires re-entering the admin password and completing a fresh Steam sign-in with Steam ID `76561198980566127`; this elevated access expires after 15 minutes. Other admins cannot read or edit private member/donation records. Players in MHL Pro, Deluxe, Elite, or Donators can access the member panel. MHL Pro members can equip an anthem from the published library. Deluxe members can save one personal MP4 anthem and replace it at any time; Elite members can save up to 10. Players with at least €15 in linked lifetime donations retain access to one personal anthem. Uploads support MP4 files up to 20 MB, preview artwork, and a maximum 15-second trim; each anthem can be kept private or published in the shared MHL Pro anthem library. The mod plays the selected trim when they score. YouTube links are not supported. The collapsible Season 2 Draft Panel uses the same dark boxed-card style as the rest of the site. The lifetime Donations statistic is temporarily hidden outside Admin > MHL Pro; payment records, calculated totals, and existing banner requirements are retained. Set `DONATIONS_STAT_ENABLED` in `server.js` to `true` to restore the statistic. Monthly subscriptions require Steam sign-in linked to an MHL signup; guest donations cannot be attributed to a player. Payment records are written only after verified Stripe webhooks. See Stripe setup below.
- Settings: season name and Discord link (leave it empty to hide the Discord button). Admins can download a self-contained JSON backup containing saved site data, stats, uploaded images, and the league logo; website source code and server secrets are not included.
- The backup's `data` field contains the saved site database. Each item in `assets` has a relative `path`, `contentType`, and base64-encoded file contents; restore `uploads/...` files under `DATA_DIR` and the logo beside `server.js`.

Public Season 2 signups are saved in the same persistent `data.json` as the rest of the site. Optional profile pictures and player-card portrait images are stored in `uploads/`, alongside team images, and are retained when admin changes are saved. Existing signups without position, team, or Steam profile remain unassigned/blank.

On Season 2 Player Sign Ups, signups without a team assigned on their profile stay in the player list; zero-value players are grouped at the bottom under **Unvalued Players**. The toggleable Season 2 team board includes only players whose profile team matches that team, and marks assigned captains with a single-color gold crown.

Existing single signup Values are carried into both the Skater and Goalie Values until an admin changes them. A displayed value of zero appears as a dash on the public board.

Website Steam sign-in uses OpenID and never collects player passwords. It is not required to submit a signup. When a player opens an MHL page from Puck, the mod sends a short-lived Steam auth ticket to the site; the site verifies it with Steam and creates the same 12-hour player session before opening the requested page. The site does not trust a Steam ID supplied by the game. Enable this handoff by setting a Steam Web API key as `STEAM_API_KEY` on the website host; never put this key in the mod. This key is also used to resolve existing custom Steam `/id/` links for Player Login. Admin login remains separate.

### Sandbox feature-preview contract

When adding a player-facing feature, use `window.MHLSandboxFeaturePreview` in client-side entitlement checks and `isSandboxFeaturePreview(req)` in server-side feature gates so the Website Testing View can expose the full UI to its synthetic accounts. Keep every write inside the sandbox data/upload helpers, restrict preview management to sandbox-created accounts, and never enable real external actions such as payments or Steam sign-in. Add or extend a sandbox integration test for each new gated feature.

## Points

- 2-0 win: 3 points for the winner, 0 for the loser
- 2-1 win: 2 points for the winner, 1 for the loser

Tied games don't count, and games after a series is decided are ignored.
If teams have the same points it goes by games won, then head to head, then series won, then goal difference, then goals scored.
These points and tiebreakers apply to regular-season rounds only; playoff series determine advancement and final finish separately.

## Logo

The logo is `logo.webp`. It shows in the menu, as the browser tab icon and in link previews. To change it, replace the file (`logo.png` or `logo.jpg` also work, keep just one).

The faded rink picture behind the pages is `bg.webp`. Swap the file to change it, or change how strong it is with the `opacity` on `body::before` in `site.css`.

## Files

- `server.js` - the server (data, login, uploads)
- `standings.js` - points and table maths, used by both the site and the admin
- `site.css`, `site.js` - shared look and code for the public pages
- `bg.webp` - the background picture
- `*.html` - the pages, `admin.html` is the admin
- `data.json` - all the content
- `uploads/` - team logos and photos
- `hash-password.js` - makes the password hash for hosting

## Hosting

The host needs Node 18+ and a **persistent disk**. Without one, every redeploy wipes the teams, results and photos.

1. Make a password hash: `node hash-password.js`, type a long password, copy the `scrypt$...` line it prints.
   Keep the password somewhere safe, it can't be recovered from the hash.
2. Put this folder in a private GitHub repo.
3. On Railway/Render/etc. make a web service from the repo. No build command, start command is `node server.js`.
   Mount the disk at `/data`. (Fly.io or a VPS: use the Dockerfile.)
4. Set these env vars:
   - `NODE_ENV=production`
   - `ADMIN_PASSWORD_HASH=` the line from step 1
   - `STEAM_API_KEY=` a Steam Web API key for Steam profile lookup and in-game player sign-in (keep it on the website host)
   - `MHL_MOD_API_KEY=` a separate random key of at least 32 characters for the game mod (never use the admin password)
   - `DATA_DIR=/data`
   - `TRUST_PROXY=1`

Check `https://your-site/healthz` says `ok` and that you can log in at `/admin`.

### MHL Pro payments

The `/mhl-pro` page is intentionally not linked from the public navigation. Stripe checkout stays disabled until all three server environment variables below are set:

- `STRIPE_SECRET_KEY=` the Stripe secret API key for the account
- `STRIPE_WEBHOOK_SECRET=` the signing secret for the webhook endpoint below
- `MHL_PRO_PUBLIC_ORIGIN=https://your-site` the public site origin only (no path or trailing slash)

In Stripe Dashboard, create a webhook endpoint at `https://your-site/api/mhl-pro/stripe-webhook` and subscribe it to:

- `checkout.session.completed`
- `checkout.session.async_payment_succeeded`
- `customer.subscription.created`
- `customer.subscription.updated`
- `customer.subscription.deleted`
- `invoice.paid`
- `invoice.payment_failed`

Copy the endpoint's signing secret into `STRIPE_WEBHOOK_SECRET`. Keep both Stripe secrets in the hosting provider's secret/environment settings, never in the repository. Test with Stripe test-mode keys and a test webhook before switching to live keys.

The site creates Checkout prices server-side in EUR: €1, €5, €10, or €20 preset donations, custom donations from €1 (with no configured cap, subject to Stripe's processing limit), and €2.50, €5, or €10 per month for memberships. The amount is not taken from a browser-supplied price. Card details are entered on Stripe's hosted Checkout page, not stored by MHL. For monthly subscribers, enable and configure Stripe Customer Portal in the Dashboard (including the subscription cancellation and payment-method actions you want to offer); the MHL Pro page opens that portal for signed-in members.

To receive subscriptions, a player must sign in with Steam and have that Steam account linked to an MHL signup. One-time donations can be made without signing in; the donor supplies the display name for the Donators list. To associate a one-time donation with a player, make it while signed in to the linked Steam account. Admins can update the tier names and the donation/monthly perk lists from Admin > MHL Pro. The lifetime Donations statistic and its Player Banner requirements are temporarily disabled outside Admin > MHL Pro; existing payment records, calculated totals, and requirement settings are preserved. The public donation and membership checkouts remain available. A payment appears in admin only after its signed Stripe webhook is verified and processed. Existing GBP payment records retain their original currency and are not added to EUR totals.

Generate a mod API key with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Set the same value as `MHL_MOD_API_KEY` in the website host environment and in the host game's MHL tab. Keep it private; the mod sends only linked player IDs needed for the roster and eligible game stats.

To pull pending files from SFTP instead, add `MHL_STATS_SFTP_CONFIG` in Railway as a JSON value, for example:

    {
      "host": "sftp.example.com",
      "port": 22,
      "username": "mhl-stats-reader",
      "hostKeyFingerprint": "SHA256:HOST_KEY_FINGERPRINT",
      "privateKeyBase64Env": "MHL_STATS_SFTP_KEY_BASE64",
      "passphraseEnv": "MHL_STATS_SFTP_KEY_PASSPHRASE",
      "sources": [
        { "name": "server1", "remotePath": "/srv/puck/server1/MHL Stats/MHLGameStatsPending.json" },
        { "name": "server2", "remotePath": "/srv/puck/server2/MHL Stats/MHLGameStatsPending.json" },
        { "name": "server3", "remotePath": "/srv/puck/server3/MHL Stats/MHLGameStatsPending.json" }
      ]
    }

Create a read-only SFTP account/key and add the base64-encoded private key as the `MHL_STATS_SFTP_KEY_BASE64` Railway variable. For an encrypted private key, also set `passphraseEnv` to the name of a separate Railway secret containing its passphrase. If the SFTP account uses password authentication instead, set `passwordEnv` to the name of a Railway secret containing that password. Pin the SFTP server's SHA-256 host-key fingerprint from WinSCP; the poller rejects unverified hosts. The site logs polling, missing files, and per-source errors. It starts polling 5 seconds after startup, then repeats at the configured interval.

SFTP polling is optional. If `MHL_STATS_SFTP_CONFIG` or a referenced secret is missing or invalid, the website logs the problem and continues running with SFTP polling disabled.

On the first start it copies `data.json` and `uploads/` onto the disk, after that the disk is what counts.
So content changes go through `/admin` on the live site, and code/design changes get pushed to GitHub (redeploying doesn't touch the content).

Back up `data.json` and `uploads/` from the disk together. MHL Pro anthem videos and cover art live in `uploads/`, with their metadata in `data.json`.

## Stats database

Optional. Set `DATABASE_URL` and game stats are also kept in PostgreSQL. Without it the site works as before, from `data.json` alone.

The rest of the site (teams, signups, news, uploads) stays in `data.json`.

### Local setup

    npm install
    POSTGRES_PASSWORD=choose-one docker compose up -d
    DATABASE_URL=postgres://mhl:choose-one@localhost:5432/mhl node server.js

Tables are created on startup from `migrations/`.

### On the host

1. Add a PostgreSQL service and set `DATABASE_URL` on the website to its private connection string. Never put it in the repository or in the mod.
2. Deploy. On first start the current season totals are copied to the database.
3. Once, import the match history that `data.json` already holds: `node scripts/import-stats.js /data/data.json`. It can be run again safely.

Stats files still waiting on a game server are imported as before, in Admin > Players.

### How it behaves

- Reports are written to `DATA_DIR/.stats-db/` first and moved into the database in the background. While the database is down they wait there and are retried. Ones it refuses go to `.stats-db/failed/`.
- At startup the database copy of the stats replaces the one in `data.json` only if it is newer, or if `data.json` has lost its stats. The previous file is kept as `data.json.before-stats-restore-*`.
- To restore an old `data.json` backup on purpose, start once with `STATS_DB_OVERWRITE_FROM_JSON=1`.
- Run one website instance per database.

### Read API

| Path | Access | Returns |
|---|---|---|
| `/api/stats/leaderboard?season=pug\|season2&sort=goals\|assists\|saves\|wins\|games_played&limit=100` | public | season totals by player |
| `/api/stats/players/:id` | public | one player's season totals |
| `/api/stats/matches?limit=50&offset=0` | admin | recent matches |
| `/api/stats/matches/:id` | admin | players, per-match stats and goals with times |

The public paths use signup IDs, never Steam IDs. The home, Player Stats, Player Login and Player Banner pages read their tracked stats from this API and fall back to the values in `/api/data` when the database is not available. Totals reach the database a few seconds after they change. Badge progress and stat ranks are still worked out by the server from `data.json`.

### Tests

    TEST_DATABASE_URL=postgres://... npm test

Use a throwaway database: its `public` schema is dropped.

## Security

Only admins can change league data. Player anthem uploads are limited to eligible members and validated as MP4 files (maximum 20 MB).
5 wrong passwords locks login for 5 minutes. Admin and player logins last 12 hours. MHL Pro admin access is bound to the current admin session and expires after 15 minutes; it requires the admin password again plus verified Steam OpenID for Steam ID `76561198980566127`. Player sessions are stored under `DATA_DIR/.player-sessions/`, so they survive server restarts when `DATA_DIR` is on persistent storage. If you run multiple server instances, they must share the same `DATA_DIR`; otherwise a sign-in may not be recognized by another instance.
