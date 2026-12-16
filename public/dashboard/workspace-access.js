(() => {
  const paths = ["/#overview", "/#revenue", "/#accounts", "/competition-accounts.html", "/#pipeline", "/#affiliates", "/#competitors",
    "/#reports", "/#health", "/#settings", "/#risk-radar", "", "/user-management.html"];
  async function request(path, body) {
    const opt = body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
    const response = await fetch(path, { ...opt, cache: "no-store", credentials: "same-origin" });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Error(data.error || (response.status === 401 ? "Your session expired. Sign in again." : "This action is unavailable."));
    return data;
  }
  const escape = (value) => String(value ?? "").replace(/[&<>"']/g, char => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" })[char]);
  const icons = [
  "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.65\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z\"/></svg>",
  "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.65\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M4 4v16h16M8 15l4-5 4 2 5-7\"/><path d=\"M17 5h4v4\"/></svg>",
  "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.65\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><ellipse cx=\"12\" cy=\"5\" rx=\"8\" ry=\"3\"/><path d=\"M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0\"/></svg>",
  null,
  "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.65\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M20 8V5H5a2 2 0 0 0 0 4h16v11H5a3 3 0 0 1-3-3V7a2 2 0 0 1 2-2\"/><path d=\"M21 12h-6v5h6\"/><path d=\"M17.5 14.5h.01\"/></svg>",
  "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.65\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.87\"/><circle cx=\"9\" cy=\"7\" r=\"4\"/><path d=\"M16 3.13a4 4 0 0 1 0 7.75\"/></svg>",
  "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.65\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><circle cx=\"10.5\" cy=\"10.5\" r=\"6.5\"/><path d=\"m16 16 5 5\"/></svg>",
  "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.65\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"M14 2H5v20h14V7z\"/><path d=\"M14 2v6h5M8 12h8M8 16h6\"/></svg>",
  "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.65\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><ellipse cx=\"12\" cy=\"5\" rx=\"8\" ry=\"3\"/><path d=\"M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0\"/></svg>",
  "<svg width=\"20\" height=\"20\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"1.65\" stroke-linecap=\"round\" stroke-linejoin=\"round\" aria-hidden=\"true\"><path d=\"m9 3-.5 3-2 .9L4 5.5 2 9l2.5 2v2L2 15l2 3.5L6.5 17l2 .9.5 3.1h4l.5-3.1 2-.9 2.5 1.5 2-3.5-2.5-2v-2L20 9l-2-3.5L15.5 7l-2-.9L13 3z\"/><circle cx=\"11\" cy=\"12\" r=\"3\"/></svg>",
  null,
  null,
  null
];
  function renderSidebar(container, caps, current, preview = false) {
    if (!container) return;
    const links = order => order.filter(index => caps.m[index] > 0).map(index => {
      const active = index === current;
      const href = preview ? "" : ` href="${paths[index]}"`;
      const glyph = icons[index] ?? (index === 3 ? "▣" : "♙");
      const status = index === 8 ? '<span class="nav-status-dot"></span>' : "";
      return `<a class="nav-item${active ? " active" : ""}"${href}${active ? ' aria-current="page"' : ""}>${glyph}<span>${escape(caps.modules[index])}</span>${status}</a>`;
    }).join("");
    container.innerHTML = "<a class=\"brand\" href=\"/#overview\" aria-label=\"TraderScale BI home\"><svg class=\"brand-mark\" width=\"33\" height=\"36\" viewBox=\"0 0 33 36\" aria-hidden=\"true\"><rect x=\"1\" y=\"23\" width=\"7\" height=\"12\" rx=\"1.4\" fill=\"#fb894e\"/><rect x=\"11\" y=\"13\" width=\"7\" height=\"22\" rx=\"1.4\" fill=\"#f47735\"/><path d=\"M21 6 28 0h4v35H21z\" fill=\"#ee6825\"/></svg><span><span class=\"brand-name\">TRADERSCALE</span><span class=\"brand-subtitle\">Business intelligence</span></span></a><div class=\"nav-group-label\">WORKSPACE</div>" +
      `<nav class="nav-list">${links([0, 1, 2, 3, 4, 5, 6, 7])}</nav><div class="nav-spacer"></div>` +
      `<nav class="nav-list nav-secondary">${links([8, 9, 12])}</nav>` +
      '<div class="sidebar-version"><span class="version-dot"></span> Production warehouse</div>' +
      '<a class="sidebar-release" href="/?release-history=1#overview"><span>v1.1</span><time datetime="2026-11-27">27 Nov 2026</time></a>' +
      '<div class="profile"><div class="avatar">RV</div><div><div class="profile-name">TraderScale</div><div class="profile-role">Production workspace</div></div><span class="owner-dot"></span></div>';
  }
  window.BIWorkspaceAccess = { request, escape, renderSidebar, paths };
})();