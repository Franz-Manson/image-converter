// 会话读取。多个接口都要用，抽出来免得重复写。

import { parseCookies } from "./utils.js";

/** 根据 cookie 里的 session token 取出当前用户，没有就返回 null */
export async function getSessionUser(request, env) {
  if (!env.DB) return null;
  const cookies = parseCookies(request);
  const token = cookies.session;
  if (!token) return null;

  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.name, u.picture, u.plan, u.plan_since, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token = ?`
  )
    .bind(token)
    .first();

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;
  return row;
}
