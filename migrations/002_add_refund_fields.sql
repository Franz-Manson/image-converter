-- 迁移 002：支持退款 / 拒付 / 撤销
-- 用法：wrangler d1 execute imageshift-auth --remote --file=migrations/002_add_refund_fields.sql
--
-- capture_id：PayPal 的「捕获 ID」。退款事件有时只带捕获 ID，不带订单号，
--             有这一列才能在那种情况下反查到订单。
-- refunded_at：退款/撤销发生时间，用于对账。

ALTER TABLE orders ADD COLUMN capture_id TEXT;
ALTER TABLE orders ADD COLUMN refunded_at TEXT;

CREATE INDEX IF NOT EXISTS idx_orders_capture ON orders(capture_id);
