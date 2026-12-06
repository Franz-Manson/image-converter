// POST /api/paypal/webhook
// 作用：PayPal 后台直接通知我们资金状态变化，不依赖用户的浏览器。
// 这是兜底路径：主路径是用户跳回来时的 /api/paypal/capture。
//
// 处理四种事件：
//   PAYMENT.CAPTURE.COMPLETED  收款成功 → 订单 captured，用户升级 pro
//   PAYMENT.CAPTURE.DENIED     付款被拒 → 订单 failed
//   PAYMENT.CAPTURE.REFUNDED   已退款   → 全额退款则订单 refunded，用户降回 free
//   PAYMENT.CAPTURE.REVERSED   已撤单   → 同退款处理（拒付/争议）
//
// 安全：必须验签。否则任何人构造一个 POST 就能给自己升级成 Pro。
// 需要环境变量 PAYPAL_WEBHOOK_ID（PayPal 后台创建 webhook 后获得）。
//
// 约定：所有「已处理」的分支都返回 200。返回非 2xx 会让 PayPal 反复重试。
// 只有真正的服务器错误（数据库挂掉）才返回 5xx，让 PayPal 重试是对的。

import { json, requireDB } from "../../_lib/utils.js";
import { baseUrl, getAccessToken } from "../../_lib/paypal.js";

const COMPLETED = "PAYMENT.CAPTURE.COMPLETED";
const DENIED = "PAYMENT.CAPTURE.DENIED";
const REFUNDED = "PAYMENT.CAPTURE.REFUNDED";
const REVERSED = "PAYMENT.CAPTURE.REVERSED";

export async function onRequestPost({ request, env }) {
  try {
    requireDB(env);
  } catch (e) {
    return e instanceof Response ? e : json({ error: "db_not_bound" }, 500);
  }

  // 没配 webhook id 就拒绝，避免接口被裸用
  if (!env.PAYPAL_WEBHOOK_ID) {
    return json(
      { error: "webhook_not_configured", message: "PAYPAL_WEBHOOK_ID 未配置" },
      503
    );
  }

  const raw = await request.text();
  let event;
  try {
    event = JSON.parse(raw);
  } catch {
    return json({ error: "invalid_json" }, 400);
  }

  // 1. 验签（所有事件都要过）
  const verified = await verifySignature(env, request, event);
  if (!verified.ok) {
    return json({ error: "signature_verification_failed", detail: verified.detail }, 401);
  }

  // 2. 按事件类型分发
  try {
    switch (event.event_type) {
      case COMPLETED:
        return await handleCompleted(env, event);
      case DENIED:
        return await handleDenied(env, event);
      case REFUNDED:
      case REVERSED:
        return await handleRefunded(env, event);
      default:
        return json({ ok: true, ignored: event.event_type });
    }
  } catch (err) {
    // 数据库异常：返回 500，让 PayPal 稍后重试
    return json(
      { error: "handler_failed", detail: String(err?.message || err) },
      500
    );
  }
}

/* ---------------- 事件处理 ---------------- */

/** 收款成功：订单 captured，用户升级 pro */
export async function handleCompleted(env, event) {
  const row = await locateOrder(env, event);
  if (!row) return json({ ok: true, ignored: "unknown_order" });

  const captureId = event.resource?.id || null;

  // 已经处理过：补一次 capture_id 就好了，别的不要动
  if (row.status === "captured") {
    if (captureId && !row.capture_id) {
      await env.DB.prepare(`UPDATE orders SET capture_id = ? WHERE id = ?`)
        .bind(captureId, row.id)
        .run();
      return json({ ok: true, ignored: "already_captured", backfilled_capture: true });
    }
    return json({ ok: true, ignored: "already_captured" });
  }

  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE orders SET status = 'captured', captured_at = ?, capture_id = ? WHERE id = ?`
    ).bind(now, captureId, row.id),
    env.DB.prepare(`UPDATE users SET plan = 'pro', plan_since = ? WHERE id = ?`).bind(
      now,
      row.user_id
    ),
  ]);

  return json({ ok: true, upgraded: row.user_id, order: row.id });
}

/** 付款被拒：订单标 failed，不动套餐 */
export async function handleDenied(env, event) {
  const row = await locateOrder(env, event);
  if (!row) return json({ ok: true, ignored: "unknown_order" });

  // 已经收到过钱的订单不会被「拒绝」事件降级，避免乱序事件把用户权益打掉
  if (row.status === "captured") {
    return json({ ok: true, ignored: "capture_already_completed" });
  }
  if (row.status === "failed") {
    return json({ ok: true, ignored: "already_failed" });
  }

  await env.DB.prepare(`UPDATE orders SET status = 'failed' WHERE id = ?`)
    .bind(row.id)
    .run();

  return json({ ok: true, order: row.id, status: "failed" });
}

/**
 * 退款 / 撤单
 * 全额退款 → 订单 refunded + 用户降回 free（前提是没有别的有效订单）
 * 部分退款 → 只记录退款时间，用户保留 pro
 */
export async function handleRefunded(env, event) {
  const row = await locateOrder(env, event);
  if (!row) return json({ ok: true, ignored: "unknown_order" });

  const now = new Date().toISOString();
  const refunded = Number(event.resource?.amount?.value ?? 0);
  const paid = Number(row.amount ?? 0);

  // 金额缺失或无法比较时，按全额退款处理——宁可多降级，也不要留着白嫖的 pro
  const isFullRefund =
    event.event_type === REVERSED || !paid || refunded >= paid - 0.01;

  if (!isFullRefund) {
    // 部分退款：记一笔，权益不变
    await env.DB.prepare(
      `UPDATE orders SET refunded_at = ? WHERE id = ?`
    ).bind(now, row.id).run();
    return json({
      ok: true,
      order: row.id,
      partial_refund: true,
      refunded_amount: refunded,
      plan: "unchanged",
    });
  }

  await env.DB.prepare(
    `UPDATE orders SET status = 'refunded', refunded_at = ? WHERE id = ?`
  ).bind(now, row.id).run();

  // 这个人还有没有别的已付款、未退款的订单？
  const other = await env.DB.prepare(
    `SELECT COUNT(*) AS c FROM orders WHERE user_id = ? AND status = 'captured'`
  ).bind(row.user_id).first();

  if (other && other.c > 0) {
    return json({
      ok: true,
      order: row.id,
      status: "refunded",
      plan: "kept",
      reason: "has_other_captured_order",
    });
  }

  await env.DB.prepare(
    `UPDATE users SET plan = 'free', plan_since = NULL WHERE id = ?`
  ).bind(row.user_id).run();

  return json({
    ok: true,
    order: row.id,
    status: "refunded",
    downgraded: row.user_id,
  });
}

/* ---------------- 工具 ---------------- */

/**
 * 找到事件对应的订单。
 * 优先用 supplementary_data 里的订单号；退款事件有时只带捕获 ID，那就用捕获 ID 反查。
 */
async function locateOrder(env, event) {
  const rel = event.resource?.supplementary_data?.related_ids || {};
  const cols = `id, user_id, amount, status, capture_id`;

  if (rel.order_id) {
    const row = await env.DB.prepare(
      `SELECT ${cols} FROM orders WHERE id = ?`
    ).bind(rel.order_id).first();
    if (row) return row;
  }

  const captureId =
    rel.capture_id || (event.event_type === COMPLETED ? event.resource?.id : null);

  if (captureId) {
    const row = await env.DB.prepare(
      `SELECT ${cols} FROM orders WHERE capture_id = ?`
    ).bind(captureId).first();
    if (row) return row;
  }

  return null;
}

/** 调用 PayPal 的验签接口 */
async function verifySignature(env, request, event) {
  const headers = {
    transmission_id: request.headers.get("paypal-transmission-id"),
    transmission_time: request.headers.get("paypal-transmission-time"),
    cert_url: request.headers.get("paypal-cert-url"),
    auth_algo: request.headers.get("paypal-auth-algo"),
    transmission_sig: request.headers.get("paypal-transmission-sig"),
  };

  for (const [k, v] of Object.entries(headers)) {
    if (!v) return { ok: false, detail: `missing header: ${k}` };
  }

  try {
    const token = await getAccessToken(env);
    const res = await fetch(`${baseUrl(env)}/v1/notifications/verify-webhook-signature`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...headers,
        webhook_id: env.PAYPAL_WEBHOOK_ID,
        webhook_event: event,
      }),
    });

    const data = await res.json();
    if (data.verification_status === "SUCCESS") return { ok: true };
    return { ok: false, detail: `status=${data.verification_status || res.status}` };
  } catch (err) {
    return { ok: false, detail: String(err.message || err) };
  }
}
