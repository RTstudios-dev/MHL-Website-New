# The big update

Not live yet. This branch is for reading, comparing and trying out.

**Please do not merge it into `main` and do not copy the files to the server by hand.** It goes live only with the deploy guide
(`BIG-UPDATE.md`, ask ethoUnreal): the guide makes a backup, checks that nobody changed the live site in the meantime, and has a way back for every step.

The first commit holds r_607's `server.js`, `admin.html` and `standings.js` from the live server, which were not on GitHub. The second one is the update.

## What is new

- **Replays page:** last 10, your last 10, top 10, Match History, league games, live PUGs with a delay.
- **3D viewer** over the whole window: r_607's rinks and in-game scoreboard, list of goals, saves and shots, line-ups, settings, following a player, goal replay in slow motion. Hits are estimates.
- **Clips:** 5 to 30 seconds, made as MP4 in the visitor's browser, to download or to share as a link. Staff can delete them.
- **Chat:** the public all-chat of a game beside its replay. No team chat, private messages or commands. Staff can hide a message or a whole game.
- **Match page** with player stats and maps of the shots.
- **Clickable player names**, and linking Discord with Steam.
- **PUG bot:** its routes on the website.

## Start it on your own computer

Node 18 or newer:

    npm install
    DATA_DIR=./local-data ADMIN_PASSWORD=choose-one PORT=3000 node server.js

Then open http://localhost:3000. It uses its own `local-data` folder; do not commit that folder. On Windows set the three variables first (`set DATA_DIR=...`), then `node server.js`.

## Missing on purpose

- **The files of the 3D viewer:** rinks, Puck's models, the logo on the puck and the scoreboard's font. They are private and must never be in this repository.
  The server finds them through `MHL_VIEWER_SCENES` and `MHL_VIEWER_MODELS`. Without them the pages work, but a replay does not open in 3D.
- Keys, passwords, recordings and player data.
- The sources and tests of the viewer: `replay-viewer.js`, `replay-analysis.js` and `match-maps.js` are built files, so please do not edit them by hand.
