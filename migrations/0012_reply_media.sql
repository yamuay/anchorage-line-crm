-- 1人あての予約送信：画像・動画の添付と、二重送信・送り漏れの防止（ALTER を含むため、実行は1回だけ。デプロイの前に流す）
ALTER TABLE scheduled_messages ADD COLUMN media TEXT;         -- JSON [{type:'image'|'video', url, preview}]
ALTER TABLE scheduled_messages ADD COLUMN retry_key TEXT;     -- LINE の X-Line-Retry-Key。同じ操作の予約を2つ作らないためにも使う
ALTER TABLE scheduled_messages ADD COLUMN claimed_at INTEGER; -- 「送信中」にした時刻。途中で止まったら、同じ retry_key で送り直す
CREATE UNIQUE INDEX IF NOT EXISTS idx_scheduled_retry ON scheduled_messages(retry_key);
