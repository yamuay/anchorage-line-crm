-- 友だち
CREATE TABLE IF NOT EXISTS users (
  user_id      TEXT PRIMARY KEY,
  display_name TEXT,
  followed_at  INTEGER,          -- epoch ms
  blocked      INTEGER DEFAULT 0,
  store        TEXT,             -- ohashi / hakata / arae / nagahama
  member       INTEGER DEFAULT 0, -- 1=メンバー
  rich_menu    TEXT,             -- 現在のメニューキー
  note         TEXT,
  updated_at   INTEGER
);
-- タグ
CREATE TABLE IF NOT EXISTS user_tags (
  user_id TEXT NOT NULL,
  tag     TEXT NOT NULL,
  PRIMARY KEY (user_id, tag)
);
-- シナリオ登録（ステップ配信の進行状況）
CREATE TABLE IF NOT EXISTS enrollments (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     TEXT NOT NULL,
  scenario    TEXT NOT NULL,
  step        INTEGER NOT NULL DEFAULT 0,  -- 次に送るメッセージ番号
  next_at     INTEGER NOT NULL,            -- epoch ms
  status      TEXT NOT NULL DEFAULT 'active', -- active / done / cancelled
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_enr_due ON enrollments(status, next_at);
CREATE INDEX IF NOT EXISTS idx_enr_user ON enrollments(user_id, status);
-- 送受信ログ
CREATE TABLE IF NOT EXISTS events (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id   TEXT,
  kind      TEXT,   -- follow / unfollow / message / postback / sent / admin
  detail    TEXT,
  at        INTEGER
);
CREATE INDEX IF NOT EXISTS idx_events_user ON events(user_id, at);
-- 発行したクーポン
CREATE TABLE IF NOT EXISTS coupons (
  token      TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  kind       TEXT NOT NULL,   -- trial / join
  issued_at  INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at    INTEGER
);
CREATE INDEX IF NOT EXISTS idx_coupons_user ON coupons(user_id, kind);
-- リッチメニューのキー → LINE側のrichMenuId（setup-richmenus.mjs が登録）
CREATE TABLE IF NOT EXISTS richmenus (
  key          TEXT PRIMARY KEY,
  rich_menu_id TEXT NOT NULL
);
