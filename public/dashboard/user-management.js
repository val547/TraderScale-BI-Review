(() => {
  const { request, escape, renderSidebar } = window.BIWorkspaceAccess;
  const app = document.getElementById("app");
  const nav = document.getElementById("workspace-sidebar");
  const endpoint = "/api/bi/users";
  const levels = ["No access", "View only", "Manage", "Full access"];
  let caps, state, tab = "Users", draft, roleDraft, preview, notice = "";
  const roleNames = () => Object.keys(state.roles);
  const absent = () => ({ m: caps.modules.map(() => null), a: caps.actions.map(() => null) });
  const clone = (value) => structuredClone(value);
  const option = (label, value, selected) => `<option value="${escape(value)}" ${value === selected ? "selected" : ""}>${escape(label)}</option>`;
  function grants(user) {
    if (!user.active || user.pendingUntil) return { m: caps.modules.map(() => 0), a: caps.actions.map(() => false) };
    const role = state.roles[user.role];
    const m = caps.modules.map((_, i) => user.overrides?.m[i] ?? role.m[i]);
    return { m, a: caps.actions.map(([, i, min], action) => m[i] >= min && (user.overrides?.a[action] ?? role.a[action])) };
  }
  function matrix(p, inherits, locked) {
    const inherited = inherits ? state.roles[draft.role] : null;
    const moduleLevel = i => p.m[i] ?? inherited?.m[i] ?? 0;
    return caps.modules.map((label, i) => `<div class="perm"><label for="module-${i}">${escape(label)}</label><select id="module-${i}" data-m="${i}" ${locked || i === 12 ? "disabled" : ""}>${
      inherits ? option("Inherit · " + levels[inherited.m[i]], "", p.m[i] === null ? "" : String(p.m[i])) : ""}${
      levels.map((name, j) => option(name, String(j), String(p.m[i]))).join("")}</select></div>`).join("") +
      "<h3>Sensitive actions</h3>" + caps.actions.map(([label, index, min], i) => {
        const disabled = locked || moduleLevel(index) < min;
        return `<div class="perm"><label for="action-${i}">${escape(label)}</label>${inherits ?
          `<select id="action-${i}" data-a="${i}" ${disabled ? "disabled" : ""}>${option("Inherit · " + (inherited.a[i] ? "Allowed" : "Denied"), "", p.a[i] === null ? "" : String(p.a[i]))}${option("Allow", "true", String(p.a[i]))}${option("Deny", "false", String(p.a[i]))}</select>` :
          `<input id="action-${i}" type="checkbox" data-a="${i}" ${p.a[i] && !disabled ? "checked" : ""} ${disabled ? "disabled" : ""}>`}</div>`;
      }).join("");
  }
  const reason = () => '<div class="field"><label for="change-reason">Reason</label><input id="change-reason" name="reason" required maxlength="320" value="' + escape((draft || roleDraft)?.reason || "") + '"></div>';
  function userForm() {
    if (!draft) return "";
    return `<section><h2>${draft.id ? "Edit user" : "Add user"}</h2><form data-form="user">
      <div class="field"><label for="name">Name</label><input id="name" name="name" required value="${escape(draft.name)}"></div>
      <div class="field"><label for="email">Email</label><input id="email" name="email" type="email" required value="${escape(draft.email)}" ${draft.id ? "readonly" : ""}></div>
      <div class="field"><label for="role">Role</label><select id="role">${roleNames().map(role => option(role, role, draft.role)).join("")}</select></div>
      <div class="field"><label for="status">Status</label><select id="status">${option("Active", "true", String(draft.active))}${option("Suspended", "false", String(draft.active))}</select></div>
      ${draft.pendingUntil ? '<label class="renew-invitation"><input type="checkbox" name="renew" ' + (draft.renewInvite ? 'checked' : '') + '> Renew invitation</label>' : ""}
      ${matrix(draft.overrides, true, draft.role === "Administrator")}${reason()}
      <div class="row"><button type="button" data-do="cancel">Cancel</button><button type="button" data-do="reset">Reset to role defaults</button><button class="primary">Save user</button></div>
      </form></section>`;
  }
  function usersView() {
    const active = state.users.filter(user => user.active && !user.pendingUntil);
    return `<div class="metrics">${[["Users", state.users.length], ["Active", active.length], ["Admins", active.filter(user => user.role === "Administrator").length], ["Suspended", state.users.filter(user => !user.active).length]].map(([title, value]) => `<div class="metric">${title}<b>${value}</b></div>`).join("")}</div>
      ${userForm()}<section><div class="row"><h2>Platform users</h2><button class="primary" data-do="add">+ Add user</button></div>
      <div class="scroll"><table><thead><tr><th>User</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead><tbody>${state.users.map(user => `<tr><td>${escape(user.name)}<br><small>${escape(user.email)}</small></td><td>${escape(user.role)}${user.overrides ? " · Custom" : ""}</td>
        <td>${!user.active ? "Suspended" : user.pendingUntil ? (user.pendingUntil <= Date.now() ? "Invitation expired" : "Invited") : "Active"}</td><td><button data-edit="${user.id}">Edit</button> <button data-preview="${user.id}">Preview</button> <button data-revoke="${user.id}">Revoke sessions</button> <button data-delete="${user.id}">Delete</button></td></tr>`).join("")}</tbody></table></div></section>`;
  }
  function rolesView() {
    return `<section><div class="row"><h2>Roles</h2><button class="primary" data-do="newrole">+ Create role</button></div>
       ${roleDraft ? `<form data-form="role"><div class="field"><label for="rolename">Role name</label><input id="rolename" name="name" required value="${escape(roleDraft.name)}" ${roleDraft.original ? "readonly" : ""}></div>
         ${matrix(roleDraft.permissions, false, false)}${reason()}<button type="button" data-do="cancelrole">Cancel</button> <button class="primary">Save role</button></form>` : ""}
       ${roleNames().map(role => `<div class="perm">${escape(role)}<button data-roleedit="${escape(role)}" ${["Administrator", "Existing BI access"].includes(role) ? "disabled" : ""}>Edit</button></div>`).join("")}</section>`;
  }
  function render() {
    const user = state.users.find(user => user.id === preview);
    const p = user ? grants(user) : caps;
    renderSidebar(nav, { ...caps, m: p.m }, 12, Boolean(user));
    if (user) {
      app.innerHTML = `<div class="note">Viewing as ${escape(user.name)} — simulated access only</div><button data-do="exit">Exit preview</button>
        <section><h2>Available modules</h2>${caps.modules.map((module, i) => p.m[i] ? `<div class="perm">${escape(module)}<span class="pill">${levels[p.m[i]]}</span></div>` : "").join("") || "No access"}</section>
        <section><h2>Available actions</h2>${caps.actions.map(([action], i) => `<div class="perm">${escape(action)}<span>${p.a[i] ? "Allowed" : "Denied"}</span></div>`).join("")}</section>`;
      return;
    }
    app.innerHTML = `<div class="tabs">${["Users", "Roles & permissions", "Audit log"].map(name => `<button data-tab="${name}" class="${tab === name ? "active" : ""}">${name}</button>`).join("")}</div>
      ${notice ? `<div class="note" role="status">${escape(notice)}</div>` : ""}
      ${tab === "Users" ? usersView() : tab === "Roles & permissions" ? rolesView() : `<section><h2>Audit history</h2>${
        state.audit.map(entry => `<details><summary>${[entry.at, entry.actor, entry.action, entry.subject, entry.reason].map(escape).join(" · ")}</summary>${
          entry.before === undefined && entry.after === undefined ? "" : '<pre>' + escape(JSON.stringify({ before: entry.before, after: entry.after }, null, 2)) + "</pre>"}</details>`).join("") || "<p>No changes recorded.</p>"}</section>`}`;
  }
  function editUser(id) {
    const user = state.users.find(item => item.id === id);
    draft = user ? { ...clone(user), overrides: clone(user.overrides || absent()), reason: "" } :
      { id: "", name: "", email: "", active: true, role: "Read Only", overrides: absent(), reason: "" };
    render();
    app.querySelector("#name").focus();
  }
  async function save(payload) {
    try {
      state = await request(endpoint, { ...payload, version: state.version });
      draft = roleDraft = null;
      notice = payload.action === "delete-user" ? "User deleted." : payload.action === "revoke" ? "Active sessions revoked." : payload.action === "save-user" && !payload.id ?
        "User invited. Their first sign-in uses their verified work Google account." : "Changes saved.";
      render();
      return true;
    } catch (error) {
      notice = error.message;
      const existing = app.querySelector('[role="status"]');
      if (existing) existing.textContent = notice;
      else app.querySelector(".tabs").insertAdjacentHTML("afterend", `<div class="note" role="status">${escape(notice)}</div>`);
      return false;
    }
  }
  app.addEventListener("input", event => {
    const { id, value } = event.target;
    if (draft && (id === "name" || id === "email")) draft[id] = value;
    if (roleDraft && id === "rolename") roleDraft.name = value;
    if (id === "change-reason" && (draft || roleDraft)) (draft || roleDraft).reason = value;
  });
  app.addEventListener("change", event => {
    const target = event.target;
    const { m, a } = target.dataset;
    const p = roleDraft?.permissions || draft?.overrides;
    if (target.id === "role") { draft.role = target.value; draft.overrides = absent(); render(); }
    else if (target.id === "status") draft.active = target.value === "true";
    else if (draft && target.name === "renew") draft.renewInvite = target.checked;
    else if (m !== undefined && p) { p.m[Number(m)] = target.value === "" ? null : Number(target.value); render(); }
    else if (a !== undefined && p) p.a[Number(a)] = draft ? target.value === "" ? null : target.value === "true" : target.checked;
  });
  app.addEventListener("submit", async event => {
    event.preventDefault();
    const form = event.target;
    const data = new FormData(form);
    const button = form.querySelector('button:not([type]):last-child');
    if (button) button.disabled = true;
    try {
      if (form.dataset.form === "user") {
        await save({ ...draft, action: "save-user", reason: data.get("reason"), renewInvite: data.has("renew") });
      } else await save({ ...roleDraft, action: "save-role", reason: data.get("reason") });
    } finally { if (button) button.disabled = false; }
  });
  app.addEventListener("click", event => {
    const button = event.target.closest("button");
    if (!button || button.disabled) return;
    const d = button.dataset;
    if (!Object.keys(d).length) return;
    if (d.tab) { tab = d.tab; draft = roleDraft = null; notice = ""; }
    else if (d.edit) { editUser(d.edit); return; }
    else if (d.preview) preview = d.preview;
    else if (d.revoke || d.delete) {
      const dialogue = document.getElementById("revoke-dialog");
      dialogue.dataset.user = d.revoke || d.delete;
      dialogue.dataset.action = d.delete ? "delete-user" : "revoke";
      const user = state.users.find(candidate => candidate.id === dialogue.dataset.user);
      dialogue.querySelector("h2").textContent = d.delete ? "Permanently delete " + user.email + "?" : "Revoke active sessions";
      dialogue.querySelector("button.primary").textContent = d.delete ? "Delete user" : "Revoke sessions";
      dialogue.querySelector("[role=status]").textContent = "";
      dialogue.querySelector("form").reset();
      dialogue.showModal();
      return;
    } else if (d.roleedit) roleDraft = { name: d.roleedit, original: d.roleedit, permissions: clone(state.roles[d.roleedit]) };
    else if (d.do === "exit") preview = null;
    else if (d.do === "add") { editUser(""); return; }
    else if (d.do === "cancel") draft = null;
    else if (d.do === "reset") draft.overrides = absent();
    else if (d.do === "newrole") roleDraft = { name: "", original: "", permissions: { m: caps.modules.map(() => 0), a: caps.actions.map(() => false) } };
    else if (d.do === "cancelrole") roleDraft = null;
    render();
    if (draft || roleDraft) app.querySelector("#change-reason").value = (draft || roleDraft).reason || "";
  });
  const revoke = document.getElementById("revoke-dialog");
  revoke.querySelector("[data-cancel]").onclick = () => revoke.close();
  revoke.querySelector("form").addEventListener("submit", async event => {
    event.preventDefault();
    const saved = await save({ action: revoke.dataset.action, id: revoke.dataset.user, reason: new FormData(event.target).get("reason") });
    if (saved) revoke.close();
    else revoke.querySelector("[role=status]").textContent = notice;
  });
  Promise.all([request("/api/bi/access"), request(endpoint)]).then(([capability, users]) => {
    caps = capability; state = users;
    app.addEventListener("focusout", () => {
      const input = app.querySelector("#change-reason");
      if (input && (draft || roleDraft) && !input.value) input.value = (draft || roleDraft).reason || "";
    });
    render();
  }).catch(error => { app.textContent = error.message; });
})();