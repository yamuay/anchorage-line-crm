-- 管理画面のログイン失敗の回数（接続元IPごと）。パスワードの総当たりを止める（STEP-003）
-- 失敗したときだけ書き込む。コードも初回に CREATE TABLE IF NOT EXISTS するので、この適用を忘れても動く
CREATE TABLE IF NOT EXISTS login_failures (
  ip       TEXT PRIMARY KEY,
  count    INTEGER NOT NULL,
  first_at INTEGER NOT NULL   -- この回の数え始め（ミリ秒）
);
