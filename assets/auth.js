// 登录状态组件。
// 每个页面在 header 里放一个 <span id="auth-slot"></span>，这个脚本会自动填内容。

(async function () {
  const slot = document.getElementById("auth-slot");
  if (!slot) return;

  function render(user) {
    if (user) {
      const initial = (user.name || user.email || "?").charAt(0).toUpperCase();
      slot.innerHTML = `
        <span class="auth-user" title="${escapeAttr(user.email || "")}">
          ${user.picture
            ? `<img src="${escapeAttr(user.picture)}" alt="" referrerpolicy="no-referrer">`
            : `<span class="auth-avatar">${initial}</span>`}
          <span class="auth-name">${escapeHtml(user.name || user.email || "Signed in")}</span>
        </span>
        <button class="auth-btn" id="auth-signout" type="button">Sign out</button>
      `;
      slot.querySelector("#auth-signout").addEventListener("click", async () => {
        await fetch("/api/auth/logout", { method: "POST" });
        location.reload();
      });
    } else {
      slot.innerHTML = `<a class="auth-btn auth-login" href="/api/auth/google/login">Sign in with Google</a>`;
    }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, c => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[c]));
  }
  function escapeAttr(s) { return escapeHtml(s); }

  try {
    const res = await fetch("/api/auth/me", { headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error("bad status");
    const data = await res.json();
    render(data.user);
  } catch {
    // 接口不可用时不显示任何东西，避免页面上出现一句红色报错吓到用户
    slot.innerHTML = "";
  }

  // 登录回来后在地址栏带提示，去掉它，保持 URL 干净
  const params = new URLSearchParams(location.search);
  if (params.has("login")) {
    params.delete("login");
    const qs = params.toString();
    history.replaceState({}, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
  }
})();
