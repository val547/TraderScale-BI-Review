(() => {
  const { request, escape, renderSidebar } = window.BIWorkspaceAccess;
  const $ = (id) => document.getElementById(id);
  const url = "/api/bi/competition";
  let requestedPeriod = "";
  let data, tab = "overview", segment = "", page = 1;
  const pageSize = 30;
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  const rulesWithUnknownCoverage = {
    "asset-risk": "Concurrent risk and stop-loss history is unavailable.",
    "short-trade": "Verified deal duration, allocation and net USD profit are unavailable.",
    hedge: "Published Breaches signals. Full competition coverage is unverified.",
    expert: "Published Breaches signals. Verified execution-origin coverage is unconfirmed.",
  };
  const setOptions = (element, values, empty) => {
    const current = element.value;
    element.replaceChildren(...(empty ? [new Option(empty, "")] : []), ...values.map(value => new Option(value, value)));
    if (Array.from(element.options).some(option => option.value === current)) element.value = current;
  };
  const scope = (row) => (!$("competition").value || row.Competition === $("competition").value) &&
    (!$("status").value || row.Status === $("status").value) && (!$("country").value || row.Country === $("country").value);
  const rowFlags = (key) => byAccount.get(key) || [];
  let byAccount = new Map();

  function selectTab(next, reset = false) {
    tab = next;
    if (reset) { segment = ""; $("rulefilter").value = ""; }
    page = 1;
    document.querySelectorAll("[data-tab]").forEach(button => {
      button.classList.toggle("active", button.dataset.tab === tab);
      button.setAttribute("aria-selected", String(button.dataset.tab === tab));
    });
    $("overview").hidden = tab !== "overview";
    $("review-history").hidden = tab !== "queue";
    render();
  }

  function render() {
    const rows = data.rows.filter(scope);
    const scopeIds = new Set(rows.map(row => row.key));
    const allFlags = data.flags.filter(flag => scopeIds.has(flag.account));
    const count = (key, rule) => new Set(allFlags.filter(flag => flag.key === key && (!rule || flag.rule === rule)).map(flag => flag.account)).size;
    const restricted = count("geography", "Blocked country");
    const metrics = [
      ["Competition accounts", rows.length, "All registrations", "", ""],
      ["Active accounts", rows.filter(row => row.Status === "ACTIVE").length, "Currently active", "green", "active"],
      ["Duplicate identities", count("identity"), "Exact or similar names", "orange", "identity"],
      ["Blocked countries", restricted, "Breach candidates", "red", "blocked"],
      ["Breached accounts", rows.filter(row => row.Status === "BREACHED").length, "Current warehouse status", "red", "breached"],
      ["Profits identified for deduction", data.shortTradeCoverage && data.tradingEvidence ?
        money.format(allFlags.reduce((sum, flag) => sum + (data.profitCents[flag.id] || 0), 0) / 100) : "Unavailable", "Short profitable trades", "", "short-trade"],
    ];
    $("metrics").innerHTML = metrics.map(([title, value, description, tint, filter], index) =>
      `<div role="button" tabindex="0" class="metric ${index === 0 ? "active" : ""}" data-m="${filter}"><label>${title}</label><strong class="${tint}">${value}</strong><small>${description}</small><span class="link">View accounts →</span></div>`).join("");
    $("coverage").textContent = `BI snapshot: ${data.asOf}. Latest competition account update: ${data.sourceWatermark || "unavailable"}. Trading-rule coverage remains unverified where historical evidence is missing. Live enforcement is disabled.`;
    $("rules").innerHTML = data.rules.map(rule => {
      const quantity = rule.key === "geography" ? restricted : count(rule.key);
      const note = rulesWithUnknownCoverage[rule.key] || (rule.key === "identity" ? "Identity review" : "Registration country review");
      const mode = data.modes[rule.key] || "monitoring";
      return `<div class="rule"><button type="button" data-r="${rule.key}">${escape(rule.label)}</button><b>${quantity || (rulesWithUnknownCoverage[rule.key] ? "Unavailable" : 0)}</b><small>${escape(note)}</small>
        <small>Mode: ${escape(mode)}</small>${data.canConfigure ? `<button data-mode="${rule.key}">Settings</button>` : ""}</div>`;
    }).join("");
    const keyword = $("search").value.trim().toLowerCase(), rule = $("rulefilter").value;
    const visible = rows.filter(row => {
      const flags = rowFlags(row.key);
      const group = segment === "active" ? row.Status === "ACTIVE" : segment === "breached" ? row.Status === "BREACHED" :
        segment === "blocked" ? flags.some(flag => flag.rule === "Blocked country") : !segment || flags.some(flag => flag.key === segment);
      return group && (tab !== "queue" || flags.some(flag => data.reviews[flag.id]?.outcome !== "dismissed")) &&
        (!rule || flags.some(flag => flag.rule === rule)) &&
        [row.Account, row.Name, row.Country].some(value => value.toLowerCase().includes(keyword));
    });
    const lastPage = Math.max(1, Math.ceil(visible.length / pageSize));
    page = Math.min(page, lastPage);
    $("tabletitle").textContent = tab === "queue" ? "Rule review queue" : "Competition accounts";
    $("count").textContent = `${visible.length} accounts`;
    $("pagination").hidden = lastPage <= 1;
    $("page-number").textContent = `${page} / ${lastPage}`;
    $("prev").disabled = page <= 1;
    $("next").disabled = page >= lastPage;
    $("body").innerHTML = visible.slice((page - 1) * pageSize, page * pageSize).map(row =>
      `<tr><td>${escape(row.Account)}</td><td>${escape(row.Name) || "—"}</td><td>${escape(row.Country)}</td><td><span class="pill ${row.Status === "ACTIVE" ? "green" : "red"}">${escape(row.Status)}</span></td><td>${[...new Set(rowFlags(row.key).map(flag => flag.rule))].map(label => `<span class="pill orange">${escape(label)}</span>`).join(" ") || "—"}</td><td><button data-id="${escape(row.key)}">View evidence</button></td></tr>`).join("") ||
      '<tr><td colspan="6">No matching accounts.</td></tr>';
    $("audit-list").innerHTML = data.audit.map(entry => `<p>${[entry.at, entry.actor, entry.action, entry.subject, entry.outcome].map(escape).join(" · ")}</p>`).join("") || "<p>No actions recorded.</p>";
  }

  function evidence(key) {
    const row = data.rows.find(item => item.key === key);
    if (!row) return;
    $("dialog-title").textContent = "Account evidence";
    const header = [["Account", row.Account], ["Trader", row.Name], ["Country", row.Country], ["CRM status", row.Status], ["Registered", row.openedAt], ["Breached", row.breachedAt]];
    $("detail").innerHTML = header.filter(([, value]) => value).map(([label, value]) => `<div><strong>${label}</strong> ${escape(value)}</div>`).join("") +
      (rowFlags(key).map(flag => `<p><strong>${escape(flag.rule)}</strong> · ${escape(data.reviews[flag.id]?.outcome || flag.action)}<br>${escape(flag.evidence)}${flag.observedAt ? '<br>' + escape(flag.observedAt) : ""}</p>${
        data.canReview ? `<form data-review="${flag.id}"><label>Review outcome <select name="value"><option value="needs-review">Needs review</option><option value="confirmed">Confirmed</option><option value="dismissed">Dismissed</option></select></label> <label>Reason <input name="reason" required maxlength="500"></label> <button>Save review</button></form>` : ""}`).join("") || "<p>No findings in the available evidence.</p>") +
      "<p>Live breaches and deductions are disabled.</p>";
    if (!$("dialog").open) $("dialog").showModal();
  }

  function settings(key) {
    const rule = data.rules.find(rule => rule.key === key);
    if (!rule || !data.canConfigure) return;
    $("dialog-title").textContent = rule.label;
    const options = [["disabled", "Disabled"], ["monitoring", "Monitoring only"], ["manual", "Manual approval"], ["automatic", "Automatic enforcement"]];
    $("detail").innerHTML = `<form data-mode-form="${key}"><label>Automation <select name="value">${options.map(([value, label]) => `<option value="${value}" ${(data.modes[key] || "monitoring") === value ? "selected" : ""} ${value === "automatic" || value === "manual" && key === "identity" ? "disabled" : ""}>${label}</option>`).join("")}</select></label>
      <p>Review and configuration are available. Live execution is disabled.</p><label>Reason <input name="reason" required maxlength="500"></label> <button>Save settings</button></form>`;
    $("dialog").showModal();
  }

  const scopedUrl = () => url + (requestedPeriod ? "?" + requestedPeriod : "");
  async function load() {
    data = await request(scopedUrl());
    window.BICompetitionDates.render($("competition-period"), data, async query => {
      const previous = requestedPeriod;
      requestedPeriod = query;
      try {
        page = 1;
        await load();
      } catch (error) {
        requestedPeriod = previous;
        throw error;
      }
    });
    byAccount = new Map();
    for (const flag of data.flags) {
      if (!byAccount.has(flag.account)) byAccount.set(flag.account, []);
      byAccount.get(flag.account).push(flag);
    }
    $("mode").textContent = data.mode;
    $("export").hidden = !data.canExport;
    setOptions($("competition"), [data.product]);
    $("competition").disabled = false;
    setOptions($("status"), [...new Set(["ACTIVE", "BREACHED", ...data.rows.map(row => row.Status)])], "All statuses");
    setOptions($("country"), [...new Set(data.rows.map(row => row.Country).filter(Boolean))].sort(), "All countries");
    setOptions($("rulefilter"), [...new Set(["Exact name", "Similar name", "Blocked country", "Country unresolved", ...data.flags.map(flag => flag.rule)])], "All rules");
    render();
  }

  $("dialog-close").addEventListener("click", () => $("dialog").close());
  $("export").addEventListener("click", () => {
    const query = new URLSearchParams(requestedPeriod);
    query.set("status", $("status").value);
    query.set("country", $("country").value);
    const link = document.createElement("a");
    link.href = url + "/export?" + query;
    link.click();
  });
  $("reset").addEventListener("click", () => {
    if (!data) return;
    for (const id of ["status", "country", "rulefilter", "search"]) $(id).value = "";
    segment = ""; page = 1; render();
  });
  for (const id of ["competition", "status", "country", "rulefilter", "search"]) $(id).addEventListener("input", () => { if (data) { page = 1; render(); } });
  $("prev").addEventListener("click", () => { page--; render(); });
  $("next").addEventListener("click", () => { page++; render(); });
  document.addEventListener("click", event => {
    const item = event.target.closest("[data-tab],[data-m],[data-r],[data-id],[data-mode]");
    if (!item || !data) return;
    const { tab: next, m, r, id, mode } = item.dataset;
    if (next) selectTab(next, true);
    if (m !== undefined || r) { segment = m ?? r; $("rulefilter").value = ""; selectTab(r ? "queue" : "accounts"); }
    if (id) evidence(id);
    if (mode) settings(mode);
  });
  document.addEventListener("keydown", event => {
    if (event.target.matches("[data-m]") && ["Enter", " "].includes(event.key)) { event.preventDefault(); event.target.click(); }
  });
  $("detail").addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.target, review = form.dataset.review, account = data.flags.find(flag => flag.id === review)?.account;
    const values = Object.fromEntries(new FormData(form));
    try {
      await request(scopedUrl(), { action: review ? "review" : "mode", id: review || form.dataset.modeForm, ...values });
      await load();
      if (account) evidence(account); else $("dialog").close();
    } catch (error) { $("dialog-status").textContent = error.message; }
  });
  $("dialog").addEventListener("close", () => { $("dialog-status").textContent = ""; });
  async function initialize() {
    $("retry-competition").hidden = true;
    $("coverage").textContent = "Loading competition accounts and rules…";
    $("mode").textContent = "LOADING";
    $("competition").replaceChildren(new Option("Loading competitions…"));
    $("competition").disabled = true;
    try {
      const caps = await request("/api/bi/access");
      renderSidebar($("workspace-sidebar"), caps, 3);
      await load();
    } catch (error) {
      $("competition").replaceChildren(new Option("Competitions unavailable"));
      $("coverage").textContent = "Could not load competition data. " + error.message;
      $("mode").textContent = "UNAVAILABLE";
      $("retry-competition").hidden = false;
    }
  }
  $("retry-competition").addEventListener("click", initialize);
  initialize();
})();