// POST /api/auth/logout
// 作用：删掉服务端会话 + 清掉浏览器 cookie。

import { parseCookies, json, clearSessionCookie, requireDB } from "../../_lib/utils.js";

export async function onRequestPost({ request, env }) {
  const cookie = clearSessionCookie();

  try {
    requireDB(env);
    const cookies = parseCookies(request);
    if (cookies.session) {
      await env.DB.prepare(`DELETE FROM sessions WHERE token = ?`).bind(cookies.session).run();
    }
  } catch (e) {
    // 即使数据库不可用，也要把浏览器这边清掉，否则用户会觉得「退不出去」
  }

  return json({ ok: true }, 200, { "Set-Cookie": cookie });
}
