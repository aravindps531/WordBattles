-- Private rooms belong to someone outside the site owner's circle. The admin page shows that they
-- exist and how busy they are, never who is in them or anyone's link.
ALTER TABLE rooms ADD COLUMN private INTEGER NOT NULL DEFAULT 0;
ALTER TABLE rooms ADD COLUMN admin_label TEXT;      -- the admin's own note, e.g. "Ravi's family"
ALTER TABLE rooms ADD COLUMN link_replaced_at INTEGER; -- shown to the owner, so a replaced link is never a secret

-- One-time links: to set up a new private room, or to give its owner a new personal link.
CREATE TABLE room_invites (
  code        TEXT PRIMARY KEY,
  room_id     TEXT,             -- NULL: sets up a new room. Otherwise: a new link for that room's owner.
  label       TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  used_at     INTEGER
);
