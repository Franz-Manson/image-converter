-- ImageShift 登录系统的数据库结构
-- 用法：Cloudflare 控制台 → D1 → 选中数据库 → 控制台(Console) → 整段粘贴 → 执行

-- 用户表：一个 Google 账号对应一行
CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  google_sub  TEXT UNIQUE NOT NULL,   -- Google 给的唯一 ID，改邮箱也不会变
  email       TEXT,
  name        TEXT,
  picture     TEXT,
  created_at  TEXT NOT NULL
);

-- 会话表：登录一次插一行，登出或过期就删掉
CREATE TABLE IF NOT EXISTS sessions (
  token       TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL,
  expires_at  TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
