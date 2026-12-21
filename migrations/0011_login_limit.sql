-- 管理画面のログイン失敗の回数（接続元ごと。IPv6 は /64 ごと）。パスワードの総当たりを止める（STEP-003）
-- 失敗したときだけ書き込み、期限の切れた行は cron で消す。
-- deploy の前に本番 D1 へ適用する（適用しないと、制限なしで動く）:
--   npx wrangler d1 execute anchorage-line-crm --remote --file=migrations/0011_login_limit.sql
CREATE TABLE IF NOT EXISTS login_failures (
  ip       TEXT PRIMARY KEY,  -- 接続元のキー
  count    INTEGER NOT NULL,
  first_at INTEGER NOT NULL   -- この回の数え始め（ミリ秒）
);
CREATE INDEX IF NOT EXISTS login_failures_first_at ON login_failures (first_at);
