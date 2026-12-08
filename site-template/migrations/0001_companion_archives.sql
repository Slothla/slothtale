-- Upgrade the supplied v0.20.2 schema without changing existing rows or byte totals.
-- Apply once with: npx wrangler d1 migrations apply mz-db --remote
-- Wrangler/D1 runs one migration atomically. Keep a D1 export before upgrading.
PRAGMA defer_foreign_keys=ON;
DROP TRIGGER IF EXISTS add_bytes;
DROP TRIGGER IF EXISTS update_bytes;
DROP TRIGGER IF EXISTS chat_needs_card;
DROP TRIGGER IF EXISTS changed_chat_needs_card;
DROP TRIGGER IF EXISTS card_in_use;
DROP TRIGGER IF EXISTS accept_blob;
DROP TRIGGER IF EXISTS replace_blob;
DROP TRIGGER IF EXISTS companion_needs_card;
DROP TRIGGER IF EXISTS changed_companion_needs_card;
DROP TRIGGER IF EXISTS deleted_card_drops_companion;
CREATE TABLE objects_v021 (
  kind TEXT NOT NULL CHECK(kind IN ('cards','chats','companion')),
  id TEXT NOT NULL,
  owner TEXT NOT NULL REFERENCES members(email),
  rev INTEGER NOT NULL,
  title TEXT NOT NULL,
  preview TEXT NOT NULL DEFAULT '',
  characterRef TEXT NOT NULL DEFAULT '',
  lastAt TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  withdrawn INTEGER NOT NULL DEFAULT 0,
  visibility TEXT NOT NULL CHECK(visibility IN ('private','public')),
  hidden INTEGER NOT NULL DEFAULT 0,
  updatedAt INTEGER NOT NULL,
  blobKey TEXT,
  PRIMARY KEY(kind,id)
);
INSERT INTO objects_v021 (kind,id,owner,rev,title,preview,characterRef,lastAt,size,deleted,withdrawn,visibility,hidden,updatedAt,blobKey)
 SELECT kind,id,owner,rev,title,preview,characterRef,lastAt,size,deleted,withdrawn,visibility,hidden,updatedAt,blobKey FROM objects;
DROP TABLE objects;
ALTER TABLE objects_v021 RENAME TO objects;
CREATE INDEX IF NOT EXISTS object_delta ON objects(owner,kind,updatedAt);
CREATE INDEX IF NOT EXISTS object_clock ON objects(updatedAt);
CREATE INDEX IF NOT EXISTS catalog ON objects(kind,visibility,hidden,deleted);
CREATE INDEX IF NOT EXISTS chat_card ON objects(owner,kind,characterRef,deleted);

CREATE TRIGGER IF NOT EXISTS add_bytes AFTER INSERT ON objects
BEGIN UPDATE members SET bytes=bytes+NEW.size WHERE email=NEW.owner; END;
CREATE TRIGGER IF NOT EXISTS update_bytes AFTER UPDATE OF size ON objects
BEGIN UPDATE members SET bytes=bytes+NEW.size-OLD.size WHERE email=NEW.owner; END;

-- These triggers run inside the same transaction as the version check.
CREATE TRIGGER IF NOT EXISTS chat_needs_card BEFORE INSERT ON objects
WHEN NEW.kind='chats' AND NOT EXISTS
 (SELECT 1 FROM objects WHERE kind='cards' AND id=NEW.characterRef AND owner=NEW.owner AND deleted=0)
BEGIN SELECT RAISE(ABORT,'card required'); END;
CREATE TRIGGER IF NOT EXISTS changed_chat_needs_card BEFORE UPDATE ON objects
WHEN NEW.kind='chats' AND NEW.deleted=0 AND NOT EXISTS
 (SELECT 1 FROM objects WHERE kind='cards' AND id=NEW.characterRef AND owner=NEW.owner AND deleted=0)
BEGIN SELECT RAISE(ABORT,'card required'); END;
CREATE TRIGGER IF NOT EXISTS card_in_use BEFORE UPDATE OF deleted ON objects
WHEN NEW.kind='cards' AND NEW.deleted=1 AND EXISTS
 (SELECT 1 FROM objects WHERE kind='chats' AND owner=NEW.owner AND characterRef=NEW.id AND deleted=0)
BEGIN SELECT RAISE(ABORT,'card in use'); END;

-- A staged R2 blob or superseded revision survives a Worker interruption
-- only until a later authenticated request can finish its cleanup.
CREATE TABLE IF NOT EXISTS garbage (
  blobKey TEXT PRIMARY KEY,
  due INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS garbage_due ON garbage(due);
CREATE TRIGGER IF NOT EXISTS accept_blob AFTER INSERT ON objects
BEGIN DELETE FROM garbage WHERE blobKey=NEW.blobKey; END;
CREATE TRIGGER IF NOT EXISTS replace_blob AFTER UPDATE OF blobKey ON objects
BEGIN
  DELETE FROM garbage WHERE blobKey=NEW.blobKey;
  INSERT OR IGNORE INTO garbage(blobKey,due) SELECT OLD.blobKey,0 WHERE OLD.blobKey IS NOT NULL;
END;

-- v0.21: companion archives are private, owned by the owner of the linked card.
CREATE TRIGGER IF NOT EXISTS companion_needs_card BEFORE INSERT ON objects
WHEN NEW.kind='companion' AND NOT EXISTS
 (SELECT 1 FROM objects WHERE kind='cards' AND id=NEW.id AND owner=NEW.owner AND deleted=0)
BEGIN SELECT RAISE(ABORT,'card required'); END;
CREATE TRIGGER IF NOT EXISTS changed_companion_needs_card BEFORE UPDATE ON objects
WHEN NEW.kind='companion' AND NEW.deleted=0 AND NOT EXISTS
 (SELECT 1 FROM objects WHERE kind='cards' AND id=NEW.id AND owner=NEW.owner AND deleted=0)
BEGIN SELECT RAISE(ABORT,'card required'); END;
CREATE TRIGGER IF NOT EXISTS deleted_card_drops_companion AFTER UPDATE OF deleted ON objects
WHEN NEW.kind='cards' AND NEW.deleted=1 AND OLD.deleted=0
BEGIN
 UPDATE objects SET deleted=1,rev=rev+1,size=0,blobKey=NULL,preview='',
  updatedAt=MAX(NEW.updatedAt+1,COALESCE((SELECT MAX(updatedAt)+1 FROM objects),0))
 WHERE kind='companion' AND id=NEW.id AND owner=NEW.owner AND deleted=0;
END;
