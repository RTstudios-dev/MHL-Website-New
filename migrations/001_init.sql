-- MHL stats schema. Applied automatically at startup (see stats-db.js).

CREATE TABLE players (
  steam_id   text PRIMARY KEY CHECK (steam_id ~ '^[0-9]{17}$'),
  name       text NOT NULL DEFAULT '',
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE seasons (
  id   text PRIMARY KEY,
  name text NOT NULL
);
INSERT INTO seasons (id, name) VALUES ('pug', 'Season 1 and pick-up games'), ('season2', 'Season 2');

CREATE TABLE matches (
  id         text PRIMARY KEY,
  played_at  timestamptz,
  target     text NOT NULL DEFAULT 'pug' CHECK (target IN ('pug', 'season2', 'both')),
  completed  boolean NOT NULL DEFAULT false,
  blue_score smallint NOT NULL DEFAULT -1,
  red_score  smallint NOT NULL DEFAULT -1,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX matches_recent ON matches (played_at DESC NULLS LAST, id);

-- One row per player per match. Counters are added up from match_events as they arrive.
CREATE TABLE match_players (
  match_id    text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  steam_id    text NOT NULL REFERENCES players (steam_id),
  team        text CHECK (team IN ('Blue', 'Red')),
  result      text CHECK (result IN ('win', 'loss')),
  goals       integer NOT NULL DEFAULT 0,
  volley_goals integer NOT NULL DEFAULT 0,
  assists     integer NOT NULL DEFAULT 0,
  saves       integer NOT NULL DEFAULT 0,
  stick_saves integer NOT NULL DEFAULT 0,
  body_saves  integer NOT NULL DEFAULT 0,
  passes      integer NOT NULL DEFAULT 0,
  shots       integer NOT NULL DEFAULT 0,
  summary     jsonb,              -- end-of-game figures: hits, time on ice, save percentage, ...
  PRIMARY KEY (match_id, steam_id)
);
CREATE INDEX match_players_by_player ON match_players (steam_id, match_id);

CREATE TABLE match_events (
  event_id    text PRIMARY KEY,   -- the mod's ID; makes re-sending a report harmless
  match_id    text NOT NULL REFERENCES matches (id) ON DELETE CASCADE,
  type        text NOT NULL,
  steam_id    text NOT NULL,      -- scorer for goals
  assist1_steam_id text,
  assist2_steam_id text,
  amount      integer NOT NULL DEFAULT 1,
  occurred_at timestamptz,        -- when it happened in game (goals, mod 1.x with timestamps)
  recorded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX match_events_by_match ON match_events (match_id, recorded_at);
CREATE INDEX match_events_by_player ON match_events (steam_id, type);

-- Season totals as the website shows them, including admin edits.
CREATE TABLE player_season_stats (
  season_id    text NOT NULL REFERENCES seasons (id),
  signup_id    text NOT NULL,
  steam_id     text,
  stats        jsonb NOT NULL,
  goals        integer GENERATED ALWAYS AS (COALESCE((stats->>'goals')::numeric, 0)::integer) STORED,
  assists      integer GENERATED ALWAYS AS (COALESCE((stats->>'assists')::numeric, 0)::integer) STORED,
  saves        integer GENERATED ALWAYS AS (COALESCE((stats->>'saves')::numeric, 0)::integer) STORED,
  wins         integer GENERATED ALWAYS AS (COALESCE((stats->>'wins')::numeric, 0)::integer) STORED,
  games_played integer GENERATED ALWAYS AS (COALESCE((stats->>'gamesPlayed')::numeric, 0)::integer) STORED,
  PRIMARY KEY (season_id, signup_id)
);
CREATE INDEX season_goals ON player_season_stats (season_id, goals DESC);
CREATE INDEX season_assists ON player_season_stats (season_id, assists DESC);
CREATE INDEX season_saves ON player_season_stats (season_id, saves DESC);
CREATE INDEX season_wins ON player_season_stats (season_id, wins DESC);

-- The stats part of the site's data, restored into the site at startup.
CREATE TABLE site_stats_state (
  id         integer PRIMARY KEY CHECK (id = 1),
  revision   bigint NOT NULL,
  state      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
