-- 画面で編集したステップ配信シナリオ（STEP-004）。行がないものは src/config の組み込みの内容で配信する
CREATE TABLE IF NOT EXISTS scenarios (
  id         TEXT PRIMARY KEY,            -- 組み込みと同じ番号なら上書き、n1 などは画面で作ったもの
  data       TEXT,                        -- 内容のJSON。NULL は組み込みのまま（停止・再開だけを変えたもの）
  enabled    INTEGER NOT NULL DEFAULT 1,
  rev        TEXT NOT NULL,               -- 保存のたびに変わる。同時に編集したときの上書きを防ぐ
  updated_at INTEGER NOT NULL,
  updated_by TEXT
);
