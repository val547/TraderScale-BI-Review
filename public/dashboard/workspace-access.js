(() => {
  const paths = ["/#overview", "/#revenue", "/#accounts", "/competition-accounts.html", "/#pipeline", "/#affiliates", "/#competitors",
    "/#reports", "/#health", "/#settings", "/#risk-radar", "", "/user-management.html"];
  const order = [0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 8, 9, 12];
  const symbols = ["⌂", "↗", "▤", "▣", "▱", "♧", "⌕", "▧", "▤", "⚙", "◇", "▦", "♙"];
  async function request(path, body) {
    const opt = body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
    const response = await fetch(path, { ...opt, cache: "no-store", credentials: "same-origin" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(data.error || (response.status === 401 ? "Your session expired. Sign in again." : "This action is unavailable."));
    return data;
  }
  const escape = (value) => String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[char]);
  function links(caps, current, prefix = "") {
    return order.filter(index => caps.m[index] > 0 && paths[index]).map(index => {
      const label = escape(caps.modules[index]);
      return `<a href="${paths[index]}" class="${current === index ? prefix : ""}"${current === index ? ' aria-current="page"' : ""}>${symbols[index]}　${label}</a>`;
    }).join("");
  }
  window.BIWorkspaceAccess = { request, escape, links, paths };
})();