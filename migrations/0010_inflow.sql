-- 流入リンク（広告などから友だち追加した人を、LINEログインで見分けてタグを付ける）
ALTER TABLE links ADD COLUMN kind TEXT;               -- NULL=クリック計測 / inflow=流入リンク
CREATE TABLE IF NOT EXISTS inflows (
  user_id    TEXT PRIMARY KEY,                       -- 最初に通った流入リンクだけ残す
  link_id    INTEGER NOT NULL,
  added      INTEGER NOT NULL DEFAULT 0,             -- 1=このログインで友だち追加（ブロック解除）した
  at         INTEGER NOT NULL,
  applied_at INTEGER                                 -- タグ・シナリオを付けた時刻（友だち追加の前に来たら、追加時に付ける）
);
CREATE INDEX IF NOT EXISTS idx_inflows_link ON inflows(link_id);
-- 博多の広告用（行き先が空のときは、このアカウントの友だち追加URL）
INSERT OR IGNORE INTO links (code, url, label, tag, kind, created_at) VALUES ('metahkt1', '', 'Meta広告（博多）', '流入_Meta博多', 'inflow', 0);
INSERT OR IGNORE INTO links (code, url, label, tag, kind, created_at) VALUES ('gglhkt01', '', 'Google広告（博多）', '流入_Google博多', 'inflow', 0);
