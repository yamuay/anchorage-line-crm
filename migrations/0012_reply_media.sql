-- 1人あての返信・予約送信：画像・動画の添付と、二重送信・送り漏れの防止（ALTER を含むため、実行は1回だけ。必ずデプロイの前に流す）
-- 今すぐの返信も、この表に1行作ってから送る。status に unknown（届いたか確認できない）が増える
ALTER TABLE scheduled_messages ADD COLUMN media TEXT;         -- JSON [{type:'image'|'video', url, preview}]
ALTER TABLE scheduled_messages ADD COLUMN payload TEXT;       -- LINEに送る内容そのもの（JSON）。最初に送る前に決め、送り直しと記録に同じものを使う
ALTER TABLE scheduled_messages ADD COLUMN retry_key TEXT;     -- X-Line-Retry-Key。同じ操作から2行できないようにするためにも使う
ALTER TABLE scheduled_messages ADD COLUMN first_at INTEGER;   -- 最初に処理を始めた時刻（変えない）
ALTER TABLE scheduled_messages ADD COLUMN pushed_at INTEGER;  -- 最初にLINEへ送り始めた時刻（変えない）。再送キーの期限の起点
ALTER TABLE scheduled_messages ADD COLUMN claimed_at INTEGER; -- いまの処理が送り始めた時刻
ALTER TABLE scheduled_messages ADD COLUMN claim TEXT;         -- いまの処理の印。結果を書けるのは、この印を持つ処理だけ
CREATE UNIQUE INDEX IF NOT EXISTS idx_scheduled_retry ON scheduled_messages(retry_key);
