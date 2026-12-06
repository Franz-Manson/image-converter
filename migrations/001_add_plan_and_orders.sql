-- 迁移 001：加套餐字段 + 订单表
-- 用法：wrangler d1 execute imageshift-auth --remote --file=migrations/001_add_plan_and_orders.sql

-- 用户表加套餐字段。默认 free，付款成功后改成 pro。
ALTER TABLE users ADD COLUMN plan TEXT NOT NULL DEFAULT 'free';
ALTER TABLE users ADD COLUMN plan_since TEXT;

-- 订单表。每发起一次付款就插一行，付成功改状态。
-- 这张表是「账」，出问题时靠它回溯钱去哪了。
CREATE TABLE IF NOT EXISTS orders (
  id          TEXT PRIMARY KEY,     -- PayPal 订单号
  user_id     INTEGER NOT NULL,
  amount      TEXT NOT NULL,
  currency    TEXT NOT NULL,
  status      TEXT NOT NULL,        -- created / captured / failed
  created_at  TEXT NOT NULL,
  captured_at TEXT,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_orders_user ON orders(user_id);
