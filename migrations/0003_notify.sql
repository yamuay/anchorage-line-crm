-- お客様からの新着メッセージ通知
ALTER TABLE users ADD COLUMN notify INTEGER DEFAULT 0;   -- 1=この人のLINEに新着通知を送る
ALTER TABLE users ADD COLUMN notified_at INTEGER;        -- このお客様について最後に通知した時刻（既読にすると空に戻る）
