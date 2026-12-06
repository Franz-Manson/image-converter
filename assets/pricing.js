// 定价页交互：判断登录状态与套餐，处理购买点击，显示付款结果。

(async function () {
  const buyBtn = document.getElementById("buy-pro");
  const freeBtn = document.getElementById("free-plan-btn");
  const banner = document.getElementById("paid-banner");

  function showBanner(text, kind) {
    if (!banner) return;
    banner.textContent = text;
    banner.className = "paid-banner " + (kind || "ok");
    banner.hidden = false;
  }

  // 1. 先看付款结果（PayPal 会把用户带回 /pricing?paid=1 或 ?paid=failed）
  const params = new URLSearchParams(location.search);
  const paid = params.get("paid");
  if (paid === "1") {
    showBanner("Payment received. Pro is active on this account — open the converter and drop several images at once.", "ok");
  } else if (paid === "failed") {
    showBanner("Payment did not complete (" + (params.get("reason") || "unknown") + "). Nothing was charged. You can try again.", "bad");
  } else if (paid === "cancelled") {
    showBanner("Payment cancelled. Nothing was charged.", "bad");
  }

  // 2. 读当前用户
  let user = null;
  try {
    const res = await fetch("/api/auth/me", { headers: { Accept: "application/json" } });
    if (res.ok) {
      const data = await res.json();
      user = data.user;
    }
  } catch {
    // 接口挂了就按未登录处理，不阻断页面
  }

  const isPro = user && user.plan === "pro";

  if (isPro) {
    buyBtn.textContent = "You have Pro";
    buyBtn.disabled = true;
    buyBtn.classList.add("owned");
    if (freeBtn) freeBtn.textContent = "Free plan";
    return;
  }

  if (!user) {
    buyBtn.textContent = "Sign in to buy";
  }

  // 3. 点击购买
  buyBtn.addEventListener("click", async () => {
    // 未登录：直接送去 Google，登录后回到本页
    if (!user) {
      location.href = "/api/auth/google/login";
      return;
    }

    buyBtn.disabled = true;
    const original = buyBtn.textContent;
    buyBtn.textContent = "Opening PayPal…";

    try {
      const res = await fetch("/api/paypal/create-order", { method: "POST" });
      const data = await res.json();

      if (res.status === 401) {
        location.href = "/api/auth/google/login";
        return;
      }
      if (!res.ok || !data.approve_url) {
        throw new Error(data.message || "Could not create the order");
      }
      location.href = data.approve_url;
    } catch (err) {
      buyBtn.disabled = false;
      buyBtn.textContent = original;
      showBanner("Could not start checkout: " + err.message, "bad");
    }
  });
})();
