-- Thêm cột lưu trữ (archive) để ẩn các lớp thi cũ khỏi danh sách đang hoạt động
ALTER TABLE classes
  ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_classes_user_archived
  ON classes (user_id, is_archived);
