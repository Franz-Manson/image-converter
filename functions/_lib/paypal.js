// PayPal REST API 封装（Orders v2）
// 只用两个接口：创建订单、捕获订单。够跑通一次性付款。
//
// 环境变量：
//   PAYPAL_ENV           sandbox | live
//   PAYPAL_CLIENT_ID
//   PAYPAL_CLIENT_SECRET
//   PRO_PRICE            默认 9.00
//   PUBLIC_ORIGIN        默认 https://imageshift.shop

export function baseUrl(env) {
  return (env.PAYPAL_ENV || "sandbox") === "live"
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";
}

/** 用 Client ID + Secret 换一个短期 access token */
export async function getAccessToken(env) {
  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) {
    throw new Error("PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET 未配置");
  }
  const basic = btoa(`${env.PAYPAL_CLIENT_ID}:${env.PAYPAL_CLIENT_SECRET}`);
  const res = await fetch(`${baseUrl(env)}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });
  if (!res.ok) {
    throw new Error(`PayPal 换取 token 失败（${res.status}）：${(await res.text()).slice(0, 200)}`);
  }
  const data = await res.json();
  return data.access_token;
}

/** 创建订单，返回 { id, approveUrl } */
export async function createOrder(env, { description }) {
  const token = await getAccessToken(env);
  const origin = env.PUBLIC_ORIGIN || "https://imageshift.shop";
  const amount = env.PRO_PRICE || "9.00";

  const res = await fetch(`${baseUrl(env)}/v2/checkout/orders`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      intent: "CAPTURE",
      purchase_units: [
        {
          description,
          amount: { currency_code: "USD", value: amount },
        },
      ],
      application_context: {
        brand_name: "ImageShift",
        shipping_preference: "NO_SHIPPING",
        user_action: "PAY_NOW",
        return_url: `${origin}/api/paypal/capture`,
        cancel_url: `${origin}/pricing?paid=cancelled`,
      },
    }),
  });

  if (!res.ok) {
    throw new Error(`PayPal 创建订单失败（${res.status}）：${(await res.text()).slice(0, 300)}`);
  }

  const data = await res.json();
  const approve = (data.links || []).find(l => l.rel === "approve" || l.rel === "payer-action");
  if (!approve) throw new Error("PayPal 未返回 approve 链接");

  return { id: data.id, approveUrl: approve.href, amount };
}

/** 捕获订单，返回 PayPal 的原始响应 */
export async function captureOrder(env, orderId) {
  const token = await getAccessToken(env);
  const res = await fetch(`${baseUrl(env)}/v2/checkout/orders/${orderId}/capture`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: "{}",
  });

  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text.slice(0, 300) };
  }
  return { ok: res.ok, status: res.status, data };
}
