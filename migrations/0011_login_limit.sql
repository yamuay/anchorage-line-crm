-- 管理画面のログイン失敗の回数（接続元ごと。IPv6 は /64 ごと）。パスワードの総当たりを止める（STEP-003）
-- パスワードを確かめるたびに 1 回分の枠を取り（1 行書く）、正しければ返す（もう 1 行書く）。期限の切れた行と count 0 の行は cron で消す。
-- deploy の前に本番 D1 へ適用する（適用しないと表が無いので、パスワード付きの管理画面の要求はすべて 503 になり入れない）:
--   npx wrangler d1 execute anchorage-line-crm --remote --file=migrations/0011_login_limit.sql
CREATE TABLE IF NOT EXISTS login_failures (
  ip       TEXT PRIMARY KEY,  -- 接続元のキー
  count    INTEGER NOT NULL,
  first_at INTEGER NOT NULL   -- この回の数え始め（ミリ秒）
);
CREATE INDEX IF NOT EXISTS login_failures_first_at ON login_failures (first_at);
