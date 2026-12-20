-- IF-THEN 自動化ルール（「◯◯したら△△する」）
CREATE TABLE IF NOT EXISTS rules (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  trigger    TEXT NOT NULL,            -- postback / tag / link
  match      TEXT NOT NULL,            -- ボタンのキー（r=…）／タグ名／リンクのコード
  actions    TEXT NOT NULL,            -- JSON {tagsAdd:[], tagsRemove:[], start:[], text:''}
  enabled    INTEGER NOT NULL DEFAULT 1,
  fired      INTEGER NOT NULL DEFAULT 0, -- 動いた回数
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rules_trigger ON rules(trigger, match);
