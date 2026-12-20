-- アンカレ・ステップの追加機能（ALTER を含むため、実行は1回だけ）
ALTER TABLE broadcasts ADD COLUMN send_at INTEGER;   -- 予約送信の日時
ALTER TABLE broadcasts ADD COLUMN track TEXT;        -- クリック計測の設定JSON {mode:'count'|'person', tag, scenario}
ALTER TABLE users ADD COLUMN handled_at INTEGER;     -- 未返信一覧で「対応済み」にした時刻
-- クリック計測用の短いURL
CREATE TABLE IF NOT EXISTS links (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  code         TEXT NOT NULL UNIQUE,
  url          TEXT NOT NULL,
  label        TEXT,
  broadcast_id INTEGER,
  tag          TEXT,              -- クリックした人に付けるタグ
  scenario     TEXT,              -- クリックした人に始めるシナリオ
  clicks       INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL,
  last_at      INTEGER
);
CREATE INDEX IF NOT EXISTS idx_links_broadcast ON links(broadcast_id);
CREATE TABLE IF NOT EXISTS link_clicks (
  link_id INTEGER NOT NULL,
  user_id TEXT NOT NULL,
  n       INTEGER NOT NULL DEFAULT 1,
  at      INTEGER NOT NULL,       -- 最初のクリック
  PRIMARY KEY (link_id, user_id)
) WITHOUT ROWID;
-- 1人あての予約送信
CREATE TABLE IF NOT EXISTS scheduled_messages (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    TEXT NOT NULL,
  text       TEXT,
  image      TEXT,
  send_at    INTEGER NOT NULL,
  status     TEXT NOT NULL DEFAULT 'waiting', -- waiting / sending / sent / error / cancelled
  error      TEXT,
  by_name    TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scheduled_due ON scheduled_messages(status, send_at);
CREATE INDEX IF NOT EXISTS idx_scheduled_user ON scheduled_messages(user_id, id);
-- 返信の定型文
CREATE TABLE IF NOT EXISTS templates (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
-- キーワード応答の追加・変更（body が空のものは、組み込みのキーワードの一致方法だけを変える）
CREATE TABLE IF NOT EXISTS keyword_rules (
  keyword    TEXT PRIMARY KEY,
  match      TEXT NOT NULL DEFAULT 'exact',   -- exact / partial
  body       TEXT,
  updated_at INTEGER NOT NULL
);
-- スタッフごとのログイン（オーナーは ADMIN_PASSWORD でも入れる）
CREATE TABLE IF NOT EXISTS staff (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  login      TEXT NOT NULL UNIQUE,
  name       TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'staff',   -- owner / staff
  salt       TEXT NOT NULL,
  hash       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
