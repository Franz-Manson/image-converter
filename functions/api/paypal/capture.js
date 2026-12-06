// GET /api/paypal/capture?token=ORDER_ID
// 作用：PayPal 付款完成后把用户送回这里，我们立刻向 PayPal 确认并扣款。
// 注意：这个接口是「真的去扣钱」的地方，所以要先确认订单在我们自己的 orders 表里。

import { requireDB } from "../../_lib/utils.js";
import { captureOrder } from "../../_lib/paypal.js";

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const origin = env.PUBLIC_ORIGIN || "https://imageshift.shop";
  const orderId = url.searchParams.get("token");

  if (!orderId) {
    return Response.redirect(`${origin}/pricing?paid=failed&reason=no_token`, 302);
  }

  try {
    requireDB(env);
  } catch {
    return Response.redirect(`${origin}/pricing?paid=failed&reason=db`, 302);
  }

  // 1. 只处理我们自己记录的订单，防止被人随便构造一个订单号打进来
  const row = await env.DB.prepare(
    `SELECT id, user_id, status FROM orders WHERE id = ?`
  )
    .bind(orderId)
    .first();

  if (!row) {
    return Response.redirect(`${origin}/pricing?paid=failed&reason=unknown_order`, 302);
  }

  // 2. 已经处理过就直接当成功（用户刷新页面会重复请求）
  if (row.status === "captured") {
    return Response.redirect(`${origin}/pricing?paid=1`, 302);
  }

  // 3. 向 PayPal 捕获
  const result = await captureOrder(env, orderId);
  const paypalStatus = result.data && result.data.status;

  const ok = result.ok && (paypalStatus === "COMPLETED" || paypalStatus === "APPROVED");
  if (!ok) {
    await env.DB.prepare(`UPDATE orders SET status = 'failed' WHERE id = ?`).bind(orderId).run();
    return Response.redirect(`${origin}/pricing?paid=failed&reason=capture`, 302);
  }

  // 4. 记账 + 升级套餐
  // 顺手存下捕获 ID：退款事件有时只带捕获 ID 不带订单号，靠它反查
  const captureId =
    result.data?.purchase_units?.[0]?.payments?.captures?.[0]?.id || null;
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE orders SET status = 'captured', captured_at = ?, capture_id = ? WHERE id = ?`
    ).bind(now, captureId, orderId),
    env.DB.prepare(`UPDATE users SET plan = 'pro', plan_since = ? WHERE id = ?`).bind(
      now,
      row.user_id
    ),
  ]);

  return Response.redirect(`${origin}/pricing?paid=1`, 302);
}
