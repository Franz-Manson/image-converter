// POST /api/paypal/webhook
// 作用：PayPal 后台直接通知我们「钱收到了」，不依赖用户的浏览器。
// 这是兜底路径：主路径是用户跳回来时的 /api/paypal/capture。
//
// 安全：必须验签。否则任何人构造一个 POST 就能给自己升级成 Pro。
// 需要环境变量 PAYPAL_WEBHOOK_ID（在 PayPal 后台创建 webhook 后获得）。

import { json, requireDB } from "../../_lib/utils.js";
import { baseUrl, getAccessToken } from "../../_lib/paypal.js";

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

  // 1. 验签
  const verified = await verifySignature(env, request, event);
  if (!verified.ok) {
    return json({ error: "signature_verification_failed", detail: verified.detail }, 401);
  }

  // 2. 只处理「收款成功」
  if (event.event_type !== "PAYMENT.CAPTURE.COMPLETED") {
    return json({ ok: true, ignored: event.event_type });
  }

  // 订单号藏在 supplementary_data 里
  const orderId =
    event.resource?.supplementary_data?.related_ids?.order_id || null;
  if (!orderId) {
    return json({ ok: true, ignored: "no_order_id" });
  }

  const row = await env.DB.prepare(
    `SELECT id, user_id, status FROM orders WHERE id = ?`
  )
    .bind(orderId)
    .first();

  // 不是我们的订单，或者已经处理过 → 直接 200，避免 PayPal 重试
  if (!row) return json({ ok: true, ignored: "unknown_order" });
  if (row.status === "captured") return json({ ok: true, ignored: "already_captured" });

  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE orders SET status = 'captured', captured_at = ? WHERE id = ?`
    ).bind(now, orderId),
    env.DB.prepare(
      `UPDATE users SET plan = 'pro', plan_since = ? WHERE id = ?`
    ).bind(now, row.user_id),
  ]);

  return json({ ok: true, upgraded: row.user_id, order: orderId });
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
