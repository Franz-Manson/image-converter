// POST /api/paypal/create-order
// 作用：给当前登录用户创建一个 PayPal 订单，把订单号写进 orders 表，返回付款链接。
// 未登录返回 401，前端据此把用户送去 Google 登录。

import { json, requireDB } from "../../_lib/utils.js";
import { getSessionUser } from "../../_lib/session.js";
import { createOrder } from "../../_lib/paypal.js";

export async function onRequestPost({ request, env }) {
  try {
    requireDB(env);
  } catch (e) {
    return e instanceof Response ? e : json({ error: "db_not_bound" }, 500);
  }

  const user = await getSessionUser(request, env);
  if (!user) {
    return json({ error: "not_logged_in", message: "请先登录再购买" }, 401);
  }

  // 已经是 Pro 的用户不用再买
  if (user.plan === "pro") {
    return json({ error: "already_pro", message: "你已经是 Pro 用户" }, 400);
  }

  try {
    const order = await createOrder(env, {
      description: "ImageShift Pro — lifetime (early bird)",
    });

    const now = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO orders (id, user_id, amount, currency, status, created_at)
       VALUES (?, ?, ?, 'USD', 'created', ?)`
    )
      .bind(order.id, user.id, order.amount, now)
      .run();

    return json({ order_id: order.id, approve_url: order.approveUrl, amount: order.amount });
  } catch (err) {
    return json({ error: "paypal_error", message: String(err.message || err) }, 502);
  }
}
