-- トーク履歴（受信・送信の両方）
CREATE TABLE IF NOT EXISTS messages (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id   TEXT NOT NULL,
  direction TEXT NOT NULL,       -- in=お客様から / out=こちらから
  kind      TEXT NOT NULL,       -- text / image / video / sticker / template / flex / imagemap / postback / other
  body      TEXT,                -- 本文、またはメッセージのJSON
  media_url TEXT,
  source    TEXT NOT NULL,       -- chat / scenario / reply / broadcast / proline
  at        INTEGER NOT NULL,    -- epoch ms
  read      INTEGER NOT NULL DEFAULT 0,
  ext_id    TEXT UNIQUE          -- 元のID（line:… / proline:…）。二重登録を防ぐ
);
CREATE INDEX IF NOT EXISTS idx_messages_user ON messages(user_id, at);
CREATE INDEX IF NOT EXISTS idx_messages_unread ON messages(direction, read);
