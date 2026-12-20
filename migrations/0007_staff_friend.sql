-- スタッフと友だちのひも付け（ALTER を含むため、実行は1回だけ）
ALTER TABLE staff ADD COLUMN user_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_user ON staff(user_id);
