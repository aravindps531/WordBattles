-- Rooms: private groups of players with their own games.
-- Everything that existed before moves into a "Family" room owned by the first player (the admin).

CREATE TABLE rooms (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  owner_id    TEXT,
  created_at  INTEGER NOT NULL
);

CREATE TABLE room_members (
  room_id    TEXT NOT NULL,
  player_id  TEXT NOT NULL,
  joined_at  INTEGER NOT NULL,
  PRIMARY KEY (room_id, player_id)
);
CREATE INDEX idx_room_members_player ON room_members(player_id);

INSERT INTO rooms (id, name, owner_id, created_at)
VALUES ('family', 'Family', (SELECT id FROM players ORDER BY created_at LIMIT 1), CAST(strftime('%s', 'now') AS INTEGER) * 1000);

INSERT INTO room_members (room_id, player_id, joined_at)
SELECT 'family', id, created_at FROM players;

ALTER TABLE games ADD COLUMN room_id TEXT NOT NULL DEFAULT 'family';
CREATE INDEX idx_games_room ON games(room_id);

-- Names only need to be unique within a room now, so drop the site-wide UNIQUE on players.name.
CREATE TABLE players_new (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  token       TEXT NOT NULL UNIQUE,
  created_at  INTEGER NOT NULL
);
INSERT INTO players_new (id, name, token, created_at) SELECT id, name, token, created_at FROM players;
DROP TABLE players;
ALTER TABLE players_new RENAME TO players;
