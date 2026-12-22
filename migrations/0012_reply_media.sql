-- 1人あての返信・予約送信に付ける画像・動画（ALTER を含むため、実行は1回だけ。手順は README）
-- 機能の入り切り。reply_media が 'on' のときだけ、新しい添付を受け付ける（行が無ければ止まっている）
CREATE TABLE IF NOT EXISTS flags (name TEXT PRIMARY KEY, value TEXT NOT NULL);
ALTER TABLE scheduled_messages ADD COLUMN media TEXT; -- JSON [{type:'image'|'video', url, preview}]
