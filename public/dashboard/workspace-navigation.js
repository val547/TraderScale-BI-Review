(() => {
  const { request, escape, paths } = window.BIWorkspaceAccess;
  const pages = { overview: 0, revenue: 1, accounts: 2, pipeline: 4, payouts: 4, affiliates: 5, competitors: 6, health: 8, settings: 9,
    "risk-radar": 10, "profitable-risk": 10, "payout-consistency": 4, "payout-exposure": 4,
    "affiliate-pnl": 5, "affiliate-value": 5, "cohort-pnl": 7, "challenge-outcomes": 7, "product-migration": 7,
    "growth-concentration": 7, "free-coupon-campaign": 7, "client-profit": 7, pricing: 1, journey: 7, ltv: 7, rebuy: 7, marketing: 7, reports: 7, updates: 7 };
  function refresh(caps) {
    const show = (page) => caps.m[pages[page]] > 0;
    const current = () => location.hash.slice(1) || "overview";
    const button = (path, label, icon) => `<a class="nav-item" href="${path}"><span aria-hidden="true">${icon}</span><span>${escape(label)}</span></a>`;
    const competitionAnchor = document.querySelector('.nav-item[data-page="accounts"]');
    const usersAnchor = document.querySelector('.nav-item[data-page="settings"]');
    function enforce() {
      document.querySelectorAll("[data-page]").forEach(element => {
        if (Object.hasOwn(pages, element.dataset.page) && !show(element.dataset.page)) element.hidden = true;
      });
      document.querySelectorAll(".workspace button[data-action*='export'], .workspace button[data-action*='download']").forEach(element => {
        const index = pages[current()];
        const action = caps.actions.findIndex(([label, module]) => module === index && label.startsWith("Export "));
        if (action >= 0 && !caps.a[action]) element.hidden = true;
      });
      if (!show(current())) {
        const fallback = [0, 1, 2, 3, 4, 5, 6, 7, 10, 8, 9, 12].find(index => caps.m[index] > 0);
        if (fallback !== undefined && paths[fallback]) location.replace(paths[fallback]);
        else {
          const el = document.getElementById("workspace");
          if (el && el.dataset.restricted !== "true") {
            el.dataset.restricted = "true";
            el.textContent = "Your account has no workspace access.";
          }
        }
      }
    }
    if (caps.m[3] && competitionAnchor) competitionAnchor.insertAdjacentHTML("afterend", button(paths[3], caps.modules[3], "▣"));
    if (caps.m[12] && usersAnchor) usersAnchor.insertAdjacentHTML("afterend", button(paths[12], caps.modules[12], "♙"));
    enforce();
    window.addEventListener("hashchange", enforce);
    const content = document.getElementById("page-content");
    if (content) new MutationObserver(enforce).observe(content, { childList: true });
  }
  request("/api/bi/access").then(refresh).catch(() => {});
})();