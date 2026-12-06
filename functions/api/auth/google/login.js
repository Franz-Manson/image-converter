// GET /api/auth/google/login
// 作用：把用户送到 Google 的授权页。
// 关键点：必须带 state 参数，并在 cookie 里存一份，回调时比对，防 CSRF。

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);

  // 站点正式域名。因为 Google 后台只登记了 imageshift.shop 这一个回调地址，
  // 即使有人从 pages.dev 访问，也必须用正式域名发起，否则 Google 会拒绝。
  const origin = env.PUBLIC_ORIGIN || "https://imageshift.shop";

  if (!env.GOOGLE_CLIENT_ID) {
    return new Response("GOOGLE_CLIENT_ID 未配置", { status: 500 });
  }

  const state = crypto.randomUUID();
  const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  authUrl.searchParams.set("client_id", env.GOOGLE_CLIENT_ID);
  authUrl.searchParams.set("redirect_uri", `${origin}/api/auth/google/callback`);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid email profile");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("prompt", "select_account");

  const headers = new Headers({
    Location: authUrl.toString(),
    "Cache-Control": "no-store",
  });
  headers.append(
    "Set-Cookie",
    `oauth_state=${state}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600`
  );

  return new Response(null, { status: 302, headers });
}
