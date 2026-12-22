-- 1人あての予約送信に付ける画像・動画（ALTER を含むため、実行は1回だけ。デプロイの前に流す）
ALTER TABLE scheduled_messages ADD COLUMN media TEXT; -- JSON [{type:'image'|'video', url, preview}]
