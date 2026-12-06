// GET /api/auth/me
// 作用：告诉前端「当前这个人是谁」。没登录就返回 user: null，不报错。

import { parseCookies, json, requireDB } from "../../_lib/utils.js";

export async function onRequestGet({ request, env }) {
  try {
    requireDB(env);
  } catch (e) {
    return e instanceof Response ? e : json({ user: null, error: "db_not_bound" }, 500);
  }

  const cookies = parseCookies(request);
  const token = cookies.session;
  if (!token) return json({ user: null });

  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.picture, u.plan, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token = ?`
  )
    .bind(token)
    .first();

  if (!row) return json({ user: null });

  if (new Date(row.expires_at).getTime() < Date.now()) {
    await env.DB.prepare(`DELETE FROM sessions WHERE token = ?`).bind(token).run();
    return json({ user: null });
  }

  return json({
    user: {
      id: row.id,
      email: row.email,
      name: row.name,
      picture: row.picture,
      plan: row.plan || "free",
    },
  });
}
