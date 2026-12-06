// 共享工具函数。
// 以 _ 开头的文件不会被 Cloudflare Pages 当成路由，只作为模块被 import。

/** 从请求头解析 cookie，返回普通对象 */
export function parseCookies(request) {
  const raw = request.headers.get("Cookie") || "";
  const out = {};
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

/** 生成一个足够随机的 token */
export function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

/** 返回 JSON 响应 */
export function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

/** 302 跳转，可附带 Set-Cookie */
export function redirect(location, cookie) {
  const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
  if (cookie) headers.append("Set-Cookie", cookie);
  return new Response(null, { status: 302, headers });
}

/** 构造 Set-Cookie 字符串 */
export function sessionCookie(value, maxAgeSeconds) {
  return `session=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;
}

/** 清理 session cookie */
export function clearSessionCookie() {
  return `session=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

/** 检查 D1 绑定是否配置好，未配置时给出人能看懂的提示 */
export function requireDB(env) {
  if (!env.DB) {
    throw new Response(
      JSON.stringify({
        error: "D1 database is not bound",
        hint: "在 Cloudflare Pages 项目的 Settings → Bindings 中添加 D1 数据库，变量名必须是 DB",
      }),
      { status: 500, headers: { "Content-Type": "application/json; charset=utf-8" } }
    );
  }
}
