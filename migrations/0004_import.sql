-- 索引を必要な行だけにして、履歴1件あたりの書き込み行数を減らす（無料プランは1日10万行まで）
DROP INDEX IF EXISTS idx_messages_unread;
CREATE INDEX IF NOT EXISTS idx_messages_in ON messages(user_id, at) WHERE direction='in';
CREATE INDEX IF NOT EXISTS idx_messages_unread2 ON messages(user_id) WHERE direction='in' AND read=0;
-- プロラインの履歴を毎日少しずつ取り込むための進み具合（中身はR2の import/proline/ に置く）
CREATE TABLE IF NOT EXISTS import_chunks (
  key          TEXT PRIMARY KEY,
  n            INTEGER NOT NULL,                 -- 入っている履歴の件数
  status       TEXT NOT NULL DEFAULT 'pending',  -- pending / done / error
  inserted     INTEGER,
  rows_written INTEGER,                          -- 索引を含む書き込み行数
  attempts     INTEGER NOT NULL DEFAULT 0,
  error        TEXT,
  done_at      INTEGER
);
