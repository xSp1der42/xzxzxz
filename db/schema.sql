-- MOMENTO: схема базы данных (PostgreSQL 14+).
-- Файл идемпотентен: можно Apply повторно.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS gifts (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  public_slug        varchar(24)  NOT NULL UNIQUE,
  editor_token_hash  char(64)     NOT NULL,
  editor_token_hint  varchar(8)   NOT NULL,
  status             varchar(16)  NOT NULL DEFAULT 'draft'
                     CHECK (status IN ('draft', 'published', 'hidden')),
  mom_name           varchar(80)  NOT NULL DEFAULT '',
  sender_name        varchar(80)  NOT NULL DEFAULT '',
  title              varchar(140) NOT NULL DEFAULT '',
  greeting           text         NOT NULL DEFAULT '',
  final_message      text         NOT NULL DEFAULT '',
  theme              varchar(32)  NOT NULL DEFAULT 'rose'
                     CHECK (theme IN ('rose', 'cream', 'garden', 'vintage', 'minimal')),
  created_at         timestamptz  NOT NULL DEFAULT now(),
  updated_at         timestamptz  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS gifts_editor_token_hash_idx ON gifts (editor_token_hash);
CREATE INDEX IF NOT EXISTS gifts_public_slug_idx ON gifts (public_slug);

CREATE TABLE IF NOT EXISTS categories (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gift_id        uuid NOT NULL REFERENCES gifts(id) ON DELETE CASCADE,
  title          varchar(120) NOT NULL,
  description    text NOT NULL DEFAULT '',
  cover_photo_id uuid,
  position       integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS categories_gift_idx ON categories (gift_id, position);

CREATE TABLE IF NOT EXISTS photos (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        varchar(12) NOT NULL DEFAULT 'image'
              CHECK (kind IN ('image', 'gif', 'video')),
  gift_id     uuid NOT NULL REFERENCES gifts(id) ON DELETE CASCADE,
  category_id uuid REFERENCES categories(id) ON DELETE SET NULL,
  storage_key varchar(128) NOT NULL UNIQUE,
  mime_type   varchar(32)  NOT NULL,
  byte_size   integer NOT NULL,
  width       integer NOT NULL,
  height      integer NOT NULL,
  caption     text NOT NULL DEFAULT '',
  position    integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS photos_gift_idx ON photos (gift_id, position);
CREATE INDEX IF NOT EXISTS photos_category_idx ON photos (category_id, position);

-- Совместимость с базами, созданными до появления видео и GIF.
ALTER TABLE photos ADD COLUMN IF NOT EXISTS kind varchar(12) NOT NULL DEFAULT 'image';
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'photos_kind_check' AND conrelid = 'public.photos'::regclass
  ) THEN
    ALTER TABLE photos ADD CONSTRAINT photos_kind_check CHECK (kind IN ('image', 'gif', 'video'));
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'categories_cover_photo_fk' AND conrelid = 'public.categories'::regclass
  ) THEN
    ALTER TABLE categories
      ADD CONSTRAINT categories_cover_photo_fk
      FOREIGN KEY (cover_photo_id) REFERENCES photos(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS letters (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gift_id   uuid NOT NULL REFERENCES gifts(id) ON DELETE CASCADE,
  title     varchar(140) NOT NULL,
  body      text NOT NULL DEFAULT '',
  design    varchar(24) NOT NULL DEFAULT 'classic'
            CHECK (design IN ('classic', 'rose', 'vintage', 'airy')),
  position  integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS letters_gift_idx ON letters (gift_id, position);

CREATE TABLE IF NOT EXISTS memories (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gift_id   uuid NOT NULL REFERENCES gifts(id) ON DELETE CASCADE,
  title     varchar(140) NOT NULL,
  story     text NOT NULL DEFAULT '',
  memory_date date,
  photo_id  uuid REFERENCES photos(id) ON DELETE SET NULL,
  position  integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS memories_gift_idx ON memories (gift_id, position);

-- Обновление updated_at у подарка при любом изменении связанных данных.
CREATE OR REPLACE FUNCTION momento_touch_gift() RETURNS trigger AS $$
DECLARE
  target uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    target := OLD.gift_id;
  ELSE
    target := NEW.gift_id;
  END IF;
  UPDATE gifts SET updated_at = now() WHERE id = target;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS categories_touch_gift ON categories;
CREATE TRIGGER categories_touch_gift
  AFTER INSERT OR UPDATE OR DELETE ON categories
  FOR EACH ROW EXECUTE FUNCTION momento_touch_gift();

DROP TRIGGER IF EXISTS photos_touch_gift ON photos;
CREATE TRIGGER photos_touch_gift
  AFTER INSERT OR UPDATE OR DELETE ON photos
  FOR EACH ROW EXECUTE FUNCTION momento_touch_gift();

DROP TRIGGER IF EXISTS letters_touch_gift ON letters;
CREATE TRIGGER letters_touch_gift
  AFTER INSERT OR UPDATE OR DELETE ON letters
  FOR EACH ROW EXECUTE FUNCTION momento_touch_gift();

DROP TRIGGER IF EXISTS memories_touch_gift ON memories;
CREATE TRIGGER memories_touch_gift
  AFTER INSERT OR UPDATE OR DELETE ON memories
  FOR EACH ROW EXECUTE FUNCTION momento_touch_gift();
