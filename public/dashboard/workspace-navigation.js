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
      if (document.querySelector(".sidebar a[aria-current=page]") && document.querySelector(".workspace-section-open")) return;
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

    const host = document.querySelector(".main-shell");
    const sections = { competition: 3, users: 12 };
    const frames = new Map();
    const sectionLinks = new Map();
    function sectionUrl(section) {
      const url = new URL(location.href);
      if (section) url.searchParams.set("section", section);
      else url.searchParams.delete("section");
      return url;
    }
    async function loadSection(frame, path) {
      try {
        const response = await fetch(path, { cache: "no-store", credentials: "same-origin" });
        if (!response.ok || response.redirected) throw Error("Workspace access is unavailable.");
        const page = new DOMParser().parseFromString(await response.text(), "text/html");
        page.getElementById("workspace-sidebar")?.remove();
        page.body.classList.add("workspace-embedded");
        const layout = page.createElement("style");
        layout.textContent = "body.workspace-embedded > main { margin-left: 0 }";
        page.head.append(layout);
        const stylesheet = page.querySelector('link[href="/workspace-section.css"]');
        if (stylesheet) {
          const themeResponse = await fetch(stylesheet.getAttribute("href"), { credentials: "same-origin" }).catch(() => null);
          if (themeResponse?.ok && !themeResponse.redirected) {
          const theme = page.createElement("style");
          theme.textContent = await themeResponse.text();
          stylesheet.replaceWith(theme);
          }
        }
        frame.srcdoc = "<!doctype html>" + page.documentElement.outerHTML;
      } catch {
        frame.srcdoc = '<!doctype html><p>Unable to load this section. <a href="' + path + '" target="_top">Open the section directly</a>.</p>';
      }
    }
    function syncSection() {
      const section = new URLSearchParams(location.search).get("section");
      const active = sectionLinks.has(section);
      host.classList.toggle("workspace-section-open", active);
      if (active && !frames.has(section)) {
        const frame = document.createElement("iframe");
        frame.title = caps.modules[sections[section]];
        frame.className = "workspace-section-frame";
        loadSection(frame, paths[sections[section]]);
        host.append(frame);
        frames.set(section, frame);
      }
      for (const [name, frame] of frames) frame.hidden = name !== section;
      for (const [name, link] of sectionLinks) {
        link.href = sectionUrl(name);
        link.classList.toggle("active", name === section);
        if (name === section) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
      }
      for (const item of document.querySelectorAll(".sidebar [data-page][aria-current]")) {
        item.classList.toggle("active", !active);
      }
    }
    for (const [section, id] of Object.entries(sections)) {
      const link = document.querySelector('.sidebar a[href="' + paths[id] + '"]');
      if (!link) continue;
      sectionLinks.set(section, link);
      link.addEventListener("click", event => {
        if (event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (location.href !== link.href) history.pushState(null, "", link.href);
        syncSection();
        document.querySelector(".sidebar-close")?.click();
      });
    }
    document.addEventListener("click", event => {
      if (host.classList.contains("workspace-section-open") &&
          event.target.closest(".sidebar [data-page], .sidebar .brand")) {
        history.pushState(null, "", sectionUrl());
        syncSection();
      }
    }, true);
    window.addEventListener("popstate", syncSection);
    window.addEventListener("hashchange", syncSection);
    syncSection();
    enforce();
    window.addEventListener("hashchange", enforce);
    const content = document.getElementById("page-content");
    if (content) new MutationObserver(enforce).observe(content, { childList: true });
  }
  request("/api/bi/access").then(refresh).catch(() => {});
})();