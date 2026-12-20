-- 一斉配信：下書きと配信（1行 = 1つの内容）
CREATE TABLE IF NOT EXISTS broadcasts (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  status      TEXT NOT NULL,        -- draft / preparing / sending / paused / done / cancelled
  title       TEXT,
  bubbles     TEXT NOT NULL,        -- 吹き出しのJSON（最大5つ）
  target      TEXT,                 -- 送信先のキー
  total       INTEGER DEFAULT 0,    -- 送信先の人数
  error       TEXT,
  nonce       TEXT UNIQUE,          -- 送信ボタンの二度押しを防ぐ
  source      TEXT UNIQUE,          -- proline:… 元のID。二重に取り込まない
  original_at INTEGER,              -- プロラインで送った日時
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_broadcasts_status ON broadcasts(status, id);
-- 配信先1人ごとの状況
CREATE TABLE IF NOT EXISTS broadcast_recipients (
  broadcast_id INTEGER NOT NULL,
  user_id      TEXT NOT NULL,
  status       INTEGER NOT NULL DEFAULT 0, -- 0=待ち 1=送信中 2=送信済み 3=失敗 4=ブロックのため対象外
  PRIMARY KEY (broadcast_id, user_id)
) WITHOUT ROWID;
