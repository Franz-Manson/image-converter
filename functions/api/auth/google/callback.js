// GET /api/auth/google/callback
// 作用：接收 Google 带回来的授权码，换成 token，读到用户信息，写进 D1，建立会话。
// 这是整条链路里唯一使用 client_secret 的地方，所以必须跑在服务端。

import { parseCookies, randomToken, sessionCookie, requireDB } from "../../../_lib/utils.js";

const SESSION_DAYS = 30;

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const origin = env.PUBLIC_ORIGIN || "https://imageshift.shop";
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const errorParam = url.searchParams.get("error");

  // 用户点了「取消」
  if (errorParam) {
    return Response.redirect(`${origin}/?login=cancelled`, 302);
  }

  // 1. 校验 state（防 CSRF）
  const cookies = parseCookies(request);
  if (!code || !state || !cookies.oauth_state || cookies.oauth_state !== state) {
    return new Response("登录校验失败：state 不匹配或已过期，请重新登录。", {
      status: 400,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return new Response("服务端缺少 GOOGLE_CLIENT_ID 或 GOOGLE_CLIENT_SECRET", { status: 500 });
  }

  requireDB(env);

  // 2. 用授权码换 token
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${origin}/api/auth/google/callback`,
      grant_type: "authorization_code",
    }),
  });

  if (!tokenRes.ok) {
    const detail = await tokenRes.text();
    return new Response(`向 Google 换取 token 失败（${tokenRes.status}）：${detail.slice(0, 300)}`, {
      status: 502,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  const token = await tokenRes.json();

  // 3. 用 access_token 取用户信息
  const infoRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
    headers: { Authorization: `Bearer ${token.access_token}` },
  });

  if (!infoRes.ok) {
    return new Response(`读取 Google 用户信息失败（${infoRes.status}）`, { status: 502 });
  }

  const profile = await infoRes.json();
  const sub = profile.sub;
  const email = profile.email || null;
  const name = profile.name || null;
  const picture = profile.picture || null;

  if (!sub) {
    return new Response("Google 未返回用户唯一标识（sub）", { status: 502 });
  }

  // 4. 写库：有这个人就更新，没有就插入
  const now = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO users (google_sub, email, name, picture, created_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(google_sub) DO UPDATE SET
       email = excluded.email,
       name = excluded.name,
       picture = excluded.picture`
  )
    .bind(sub, email, name, picture, now)
    .run();

  const row = await env.DB.prepare(`SELECT id FROM users WHERE google_sub = ?`)
    .bind(sub)
    .first();

  if (!row) {
    return new Response("用户写入后未能读取，请检查 users 表结构", { status: 500 });
  }

  // 5. 建会话
  const sessionToken = randomToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86400 * 1000).toISOString();

  await env.DB.prepare(
    `INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`
  )
    .bind(sessionToken, row.id, expires, now)
    .run();

  // 6. 种 cookie 并回首页
  const headers = new Headers({
    Location: `${origin}/?login=ok`,
    "Cache-Control": "no-store",
  });
  headers.append("Set-Cookie", sessionCookie(sessionToken, SESSION_DAYS * 86400));
  headers.append("Set-Cookie", `oauth_state=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);

  return new Response(null, { status: 302, headers });
}
