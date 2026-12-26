-- Poker: one cash table per room. Seats, chip balances and the current hand live together in
-- `state`, so every change to chips is a single atomic write guarded by `version`.
CREATE TABLE poker_tables (
  room_id     TEXT PRIMARY KEY,
  state       TEXT NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1,
  updated_at  INTEGER NOT NULL
);

-- Finished hands, for looking back. Includes hidden cards: the server strips those before sending.
CREATE TABLE poker_hands (
  room_id  TEXT NOT NULL,
  hand_no  INTEGER NOT NULL,
  data     TEXT NOT NULL,
  PRIMARY KEY (room_id, hand_no)
);

-- Each room's owner decides whether it has a poker table. Family starts with one.
ALTER TABLE rooms ADD COLUMN poker INTEGER NOT NULL DEFAULT 0;
UPDATE rooms SET poker = 1 WHERE id = 'family';
