// 本地逻辑测试：不联网、不验签，直接跑事件处理函数 + 真 SQL。
// 用法：node tests/webhook-logic.test.mjs
//
// 目的：验证「收款 / 重复收款 / 全额退款 / 部分退款 / 拒付 / 多订单只退其一」
// 六种情况下，orders.status 和 users.plan 是否真的按预期变化。

import { DatabaseSync } from "node:sqlite";
import {
  handleCompleted,
  handleDenied,
  handleRefunded,
} from "../functions/api/paypal/webhook.js";

/* ---------- 把 node:sqlite 包装成 Cloudflare D1 的调用形状 ---------- */
class Stmt {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }
  bind(...p) {
    return new Stmt(this.db, this.sql, p);
  }
  async first() {
    const r = this.db.prepare(this.sql).get(...this.params);
    return r === undefined ? null : r;
  }
  async run() {
    this.db.prepare(this.sql).run(...this.params);
    return { success: true };
  }
}
class FakeDB {
  constructor(db) {
    this.db = db;
  }
  prepare(sql) {
    return new Stmt(this.db, sql);
  }
  async batch(stmts) {
    for (const s of stmts) await s.run();
    return stmts.map(() => ({ success: true }));
  }
}

/* ---------- 建库 ---------- */
function freshDB() {
  const raw = new DatabaseSync(":memory:");
  raw.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      email TEXT, name TEXT, picture TEXT,
      plan TEXT NOT NULL DEFAULT 'free',
      plan_since TEXT
    );
    CREATE TABLE orders (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      amount TEXT NOT NULL,
      currency TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      captured_at TEXT,
      capture_id TEXT,
      refunded_at TEXT
    );
    INSERT INTO users (id, email, plan) VALUES (1, 'a@test.com', 'free');
    INSERT INTO users (id, email, plan) VALUES (2, 'b@test.com', 'free');
  `);
  return { raw, DB: new FakeDB(raw) };
}

function state(raw, userId, orderId) {
  const u = raw.prepare(`SELECT plan FROM users WHERE id = ?`).get(userId);
  const o = raw
    .prepare(`SELECT status, capture_id, refunded_at FROM orders WHERE id = ?`)
    .get(orderId);
  return { plan: u?.plan, status: o?.status, capture: o?.capture_id };
}

function newOrder(raw, id, userId, amount = "9.00") {
  raw
    .prepare(
      `INSERT INTO orders (id, user_id, amount, currency, status, created_at)
       VALUES (?, ?, ?, 'USD', 'created', ?)`
    )
    .run(id, userId, amount, new Date().toISOString());
}

/* ---------- 断言 ---------- */
let pass = 0;
let fail = 0;
function check(name, got, want) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) {
    pass++;
    console.log(`  ✅ ${name}`);
  } else {
    fail++;
    console.log(`  ❌ ${name}`);
    console.log(`     期望: ${JSON.stringify(want)}`);
    console.log(`     实际: ${JSON.stringify(got)}`);
  }
}

const completed = (orderId, captureId) => ({
  event_type: "PAYMENT.CAPTURE.COMPLETED",
  resource: { id: captureId, supplementary_data: { related_ids: { order_id: orderId } } },
});
const denied = (orderId) => ({
  event_type: "PAYMENT.CAPTURE.DENIED",
  resource: { id: "CAPX", supplementary_data: { related_ids: { order_id: orderId } } },
});
/** 退款事件：orderId / captureId 可分别置空，用来测「只带捕获 ID」的情况 */
const refunded = (orderId, captureId, value, type = "PAYMENT.CAPTURE.REFUNDED") => ({
  event_type: type,
  resource: {
    id: "REF1",
    amount: value === null ? undefined : { value: String(value), currency_code: "USD" },
    supplementary_data: { related_ids: { order_id: orderId, capture_id: captureId } },
  },
});

/* ---------- 场景 ---------- */

console.log("\n场景 1：收款成功 → 用户升级");
{
  const { raw, DB } = freshDB();
  newOrder(raw, "O1", 1);
  await handleCompleted({ DB }, completed("O1", "CAP1"));
  check("订单 captured 且存下捕获 ID", state(raw, 1, "O1"), {
    plan: "pro",
    status: "captured",
    capture: "CAP1",
  });
}

console.log("\n场景 2：重复收款事件 → 幂等，不重复升级");
{
  const { raw, DB } = freshDB();
  newOrder(raw, "O1", 1);
  await handleCompleted({ DB }, completed("O1", "CAP1"));
  const res = await handleCompleted({ DB }, completed("O1", "CAP1"));
  const body = await res.json();
  check("第二次返回 already_captured", body.ignored, "already_captured");
  check("状态未被破坏", state(raw, 1, "O1"), {
    plan: "pro",
    status: "captured",
    capture: "CAP1",
  });
}

console.log("\n场景 3：全额退款 → 降回 free");
{
  const { raw, DB } = freshDB();
  newOrder(raw, "O1", 1);
  await handleCompleted({ DB }, completed("O1", "CAP1"));
  const res = await handleRefunded({ DB }, refunded("O1", "CAP1", 9.0));
  const body = await res.json();
  check("返回 downgraded", body.downgraded, 1);
  const s = state(raw, 1, "O1");
  check("用户降回 free", s.plan, "free");
  check("订单标为 refunded", s.status, "refunded");
}

console.log("\n场景 4：部分退款（4.50）→ 保留 pro");
{
  const { raw, DB } = freshDB();
  newOrder(raw, "O1", 1);
  await handleCompleted({ DB }, completed("O1", "CAP1"));
  const res = await handleRefunded({ DB }, refunded("O1", "CAP1", 4.5));
  const body = await res.json();
  check("标记为部分退款", body.partial_refund, true);
  const s = state(raw, 1, "O1");
  check("用户仍是 pro", s.plan, "pro");
  check("订单仍是 captured", s.status, "captured");
}

console.log("\n场景 5：退款事件只带捕获 ID，不带订单号");
{
  const { raw, DB } = freshDB();
  newOrder(raw, "O1", 1);
  await handleCompleted({ DB }, completed("O1", "CAP1"));
  const res = await handleRefunded({ DB }, refunded(null, "CAP1", 9.0));
  const body = await res.json();
  check("靠捕获 ID 反查到了订单", body.order, "O1");
  check("用户降回 free", state(raw, 1, "O1").plan, "free");
}

console.log("\n场景 6：拒付（还没收过钱）→ 订单 failed，套餐不动");
{
  const { raw, DB } = freshDB();
  newOrder(raw, "O1", 1);
  await handleDenied({ DB }, denied("O1"));
  const s = state(raw, 1, "O1");
  check("订单 failed", s.status, "failed");
  check("用户仍 free", s.plan, "free");
}

console.log("\n场景 7：先收到钱，又来一条「拒绝」事件 → 不乱序降级");
{
  const { raw, DB } = freshDB();
  newOrder(raw, "O1", 1);
  await handleCompleted({ DB }, completed("O1", "CAP1"));
  const res = await handleDenied({ DB }, denied("O1"));
  const body = await res.json();
  check("忽略该事件", body.ignored, "capture_already_completed");
  check("订单仍 captured", state(raw, 1, "O1").status, "captured");
}

console.log("\n场景 8：有两笔有效订单，只退其中一笔 → 保留 pro");
{
  const { raw, DB } = freshDB();
  newOrder(raw, "O1", 2);
  newOrder(raw, "O2", 2);
  await handleCompleted({ DB }, completed("O1", "CAP1"));
  await handleCompleted({ DB }, completed("O2", "CAP2"));
  const res = await handleRefunded({ DB }, refunded("O1", "CAP1", 9.0));
  const body = await res.json();
  check("保留套餐", body.plan, "kept");
  check("用户仍是 pro", state(raw, 2, "O1").plan, "pro");
}

console.log("\n场景 9：撤单（REVERSED，无金额字段）→ 视为全额退款");
{
  const { raw, DB } = freshDB();
  newOrder(raw, "O1", 1);
  await handleCompleted({ DB }, completed("O1", "CAP1"));
  await handleRefunded({ DB }, refunded("O1", "CAP1", null, "PAYMENT.CAPTURE.REVERSED"));
  check("用户降回 free", state(raw, 1, "O1").plan, "free");
}

console.log("\n场景 10：陌生订单号 → 直接忽略，不报错");
{
  const { raw, DB } = freshDB();
  const res = await handleCompleted({ DB }, completed("NOT_MINE", "CAPX"));
  const body = await res.json();
  check("忽略未知订单", body.ignored, "unknown_order");
}

console.log(`\n===== 结果：通过 ${pass} 项，失败 ${fail} 项 =====`);
process.exit(fail === 0 ? 0 : 1);
