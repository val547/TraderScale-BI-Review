'use strict';

function parseCreatorImport(text, fields) {
  const input = text.replace(/^\uFEFF/, '');
  const separator = input.split(/\r?\n/, 1)[0].includes('\t') ? '\t' : ',';
  const rows = [];
  let row = [], cell = '', quoted = false, closed = false;
  const nextCell = () => { row.push(cell); cell = ''; closed = false; };
  const nextRow = () => { nextCell(); rows.push(row); row = []; };
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (input[i + 1] === '"') { cell += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (char === separator) {
      nextCell();
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i++;
      nextRow();
    } else if (closed || (char === '"' && cell)) {
      throw new Error('Invalid quotes in row ' + (rows.length + 1) + '.');
    } else if (char === '"') {
      quoted = true;
    } else {
      cell += char;
    }
  }
  if (quoted) throw new Error('The file ends inside a quoted cell.');
  if (row.length || cell || closed) nextRow();
  if (!rows.length) throw new Error('The file is empty.');
  const allowed = new Map(fields.map((field) => [field.toLowerCase(), field]));
  allowed.set('instagram', 'Instagran');
  const headers = rows.shift().map((header) => {
    const key = header.trim().toLowerCase();
    if (key && !allowed.has(key)) throw new Error('Unknown column: ' + header);
    return allowed.get(key) || '';
  });
  const named = headers.filter(Boolean);
  if (new Set(named).size !== named.length) throw new Error('The file has duplicate column names.');
  if (!named.includes('Affiliate Name') && !named.includes('post_title')) throw new Error('Use Affiliate Name or post_title as a header.');
  const entries = [];
  rows.forEach((values, i) => {
    if (!values.some((value) => value.trim())) return;
    const record = {};
    values.forEach((value, j) => {
      if (!value.trim()) return;
      if (!headers[j]) throw new Error('Row ' + (i + 2) + ' has data in an unnamed column.');
      record[headers[j]] = value;
    });
    entries.push({ fields: record });
  });
  if (!entries.length || entries.length > 2000) throw new Error('Import 1 to 2,000 creator rows at a time.');
  return entries;
}

if (typeof document !== 'undefined') {
  const get = (id) => document.getElementById(id);
  const element = (tag, text) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const endpoint = '/api/creator-partners';
  const edit = get('edit-dialog'), confirm = get('confirm-dialog');
  let registry, editedId, pending, pendingVersion;
  let busy = false;
  const fieldGroups = [
    ['Creator and social profiles', ['Affiliate Name', 'Instagran', 'Facebook', 'TikTok', 'X', 'Discord', 'Telegram', 'WhatsApp', 'Youtube', 'Other', 'post_title']],
    ['Coupon record and discount', ['post_excerpt', 'post_status', 'post_parent', 'menu_order', 'post_date', 'discount_type', 'coupon_amount', 'free_shipping', 'expiry_date', 'minimum_amount', 'maximum_amount', 'sc_coupon_validity', 'validity_suffix', 'wc_sc_max_discount', 'wc_sc_expiry_time']],
    ['Use limits and eligibility', ['individual_use', 'customer_email', 'usage_limit', 'usage_limit_per_user', 'limit_usage_to_x_items', 'usage_count', '_used_by', 'sc_restrict_to_new_user', 'wc_sc_order_count_restriction', 'wc_sc_excluded_customer_email', 'sc_disable_email_restriction']],
    ['Products and categories', ['exclude_sale_items', 'product_ids', 'exclude_product_ids', 'product_categories', 'exclude_product_categories', 'wc_sc_add_product_details', 'wc_sc_product_attribute_ids', 'wc_sc_exclude_product_attribute_ids', 'wc_sc_taxonomy_restrictions', 'wc_sc_product_quantity_restrictions', 'wc_sc_cheapest_costliest_settings', 'is_pick_price_of_product']],
    ['Payment, location and access', ['sa_cbl_locations_lookup_in', 'sa_cbl_billing_locations', 'sa_cbl_shipping_locations', 'wc_sc_payment_method_ids', 'wc_sc_shipping_method_ids', 'wc_sc_user_role_ids', 'wc_sc_exclude_user_role_ids']],
    ['Messages and automation', ['wc_coupon_message', 'wc_email_message', 'wc_sc_auto_apply_coupon', 'auto_generate_coupon', 'coupon_title_prefix', 'coupon_title_suffix', 'sc_is_visible_storewide']],
  ];
  const display = (partner) => partner.fields['Affiliate Name'] || partner.fields.post_title || partner.id;
  const status = (text, isError = false) => {
    get('status').textContent = text;
    get('status').classList.toggle('error', isError);
  };
  const dialogError = (id, value) => {
    const error = get(id);
    error.textContent = value || '';
    error.hidden = !value;
  };
  async function request(change, version = registry?.version) {
    const response = await fetch(endpoint, change
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version, change }) }
      : { cache: 'no-store' });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(body.error || 'The registry is temporarily unavailable.');
      error.status = response.status;
      throw error;
    }
    return body;
  }
  function renderRows() {
    const query = get('partner-search').value.trim().toLowerCase();
    const matches = registry.partners.filter((partner) =>
      [display(partner), ...partner.codes.map(({ code }) => code)].some((value) => value.toLowerCase().includes(query))
    ).sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt) || display(a).localeCompare(display(b)));
    const names = new Map(registry.warehouseAffiliates.map(({ id, name }) => [id, name]));
    const rows = matches.map((partner) => {
      const row = element('tr');
      row.append(element('td', display(partner)), element('td', partner.fields.post_title || '—'),
        element('td', names.get(partner.warehouseAffiliateId) || partner.warehouseAffiliateId || '—'),
        element('td', partner.archivedAt ? 'Archived' : partner.fields.post_title?.trim() ? 'Active' : 'No coupon code'));
      const cell = element('td');
      cell.className = 'actions';
      const view = element('button', partner.archivedAt ? 'View' : 'Edit');
      view.addEventListener('click', () => editPartner(partner));
      cell.append(view);
      if (!partner.archivedAt) {
        const archive = element('button', 'Archive');
        archive.addEventListener('click', () => ask({ action: 'archive', id: partner.id }, 'Archive creator', display(partner) + ' will be archived. Historical attribution will remain available.', 'Archive creator'));
        cell.append(archive);
      }
      row.append(cell);
      return row;
    });
    if (!rows.length) {
      const row = element('tr'), cell = element('td', query ? 'No matching creators.' : 'No creators added yet.');
      cell.colSpan = 5;
      row.append(cell);
      rows.push(row);
    }
    get('registry-rows').replaceChildren(...rows);
  }
  async function load(message) {
    try {
      registry = await request();
      get('registry-controls').hidden = false;
      get('registry-table').hidden = false;
      renderRows();
      const conflicts = registry.attribution?.conflicts;
      const coverage = conflicts ? ' ' + conflicts + ' orders have conflicting attribution. Review the warehouse affiliate links.' : '';
      status((message || registry.partners.filter((partner) => !partner.archivedAt).length + ' active creators.') + coverage);
    } catch (error) {
      status(error.message, true);
      get('admin-sign-in').hidden = ![401, 403].includes(error.status);
    }
  }
  function editPartner(partner) {
    editedId = partner?.id;
    pendingVersion = registry.version;
    get('edit-title').textContent = partner ? partner.archivedAt ? 'Archived creator' : 'Edit creator' : 'Add creator';
    dialogError('edit-error');
    const allFields = new Set(registry.fields);
    const groups = fieldGroups.map(([name, fields], index) => {
      const block = element('details');
      block.open = index === 0;
      block.append(element('summary', name));
      const grid = element('div');
      grid.className = 'fields';
      for (const field of fields.filter((field) => allFields.delete(field))) {
        const label = element('label', ({ post_title: 'Coupon code', Instagran: 'Instagram' })[field] || field);
        const input = element(index === 0 ? 'input' : 'textarea');
        input.name = field;
        input.value = partner?.fields[field] || '';
        input.maxLength = 16000;
        input.readOnly = !!partner?.archivedAt;
        label.append(input);
        grid.append(label);
      }
      block.append(grid);
      return block;
    });
    if (allFields.size) {
      dialogError('edit-error', 'Some registry fields are missing from this version of the editor.');
    }
    const link = element('label', 'Existing warehouse affiliate');
    const select = element('select');
    select.name = 'warehouseAffiliateId';
    select.append(element('option', 'No linked affiliate'));
    select.options[0].value = '';
    const affiliates = registry.warehouseAffiliates.slice().sort((a, b) => a.name.localeCompare(b.name));
    if (partner?.warehouseAffiliateId && !affiliates.some((row) => row.id === partner.warehouseAffiliateId)) {
      affiliates.push({ id: partner.warehouseAffiliateId, name: partner.warehouseAffiliateId });
    }
    for (const { id, name } of affiliates) {
      const option = element('option', name + ' · ' + id);
      option.value = id;
      select.append(option);
    }
    select.value = partner?.warehouseAffiliateId || '';
    select.disabled = !!partner?.warehouseAffiliateId || !!partner?.archivedAt;
    link.append(select);
    groups[0].querySelector('.fields').append(link);
    get('edit-fields').replaceChildren(...groups);
    get('edit-form').querySelector('button[type="submit"]').hidden = !!partner?.archivedAt || allFields.size > 0;
    edit.showModal();
  }
  function ask(change, title, summary, button) {
    pending = change;
    pendingVersion = registry.version;
    get('confirm-title').textContent = title;
    get('confirm-summary').textContent = summary;
    get('confirm-action').textContent = button;
    dialogError('confirm-error');
    confirm.showModal();
  }
  async function save(change, dialog, errorId, message, submit) {
    if (busy) return;
    busy = true;
    const label = submit.textContent;
    submit.disabled = true;
    submit.textContent = change.action === 'import' ? 'Importing…' : 'Saving…';
    dialogError(errorId);
    try {
      const result = await request(change, pendingVersion);
      dialog.close();
      const confirmation = message + (result.reportingPending ? ' BI reports are updating in the background.' : '');
      status(confirmation);
      await load(confirmation);
    } catch (error) {
      dialogError(errorId, error.message);
      if (error.status === 409) await load('The registry changed. Close this dialog and reopen the record.');
    } finally {
      busy = false;
      submit.disabled = false;
      submit.textContent = label;
    }
  }
  document.querySelectorAll('[data-close]').forEach((button) => button.addEventListener('click', () => button.closest('dialog').close()));
  get('partner-search').addEventListener('input', renderRows);
  get('add-partner').addEventListener('click', () => editPartner());
  get('edit-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    const warehouseAffiliateId = fields.warehouseAffiliateId;
    delete fields.warehouseAffiliateId;
    void save({ action: 'save', entry: { id: editedId, fields, warehouseAffiliateId } }, edit, 'edit-error', 'Creator saved.', event.submitter);
  });
  get('confirm-form').addEventListener('submit', (event) => {
    event.preventDefault();
    void save(pending, confirm, 'confirm-error', pending.action === 'archive' ? 'Creator archived.' : 'Creators imported.', event.submitter);
  });
  get('import-file').addEventListener('change', async (event) => {
    const input = event.currentTarget;
    const file = input.files[0];
    input.value = '';
    if (!file || busy) return;
    try {
      if (file.size > 7 * 1024 * 1024) throw new Error('Use a CSV or TSV file of 7 MB or less.');
      const entries = parseCreatorImport(await file.text(), registry.fields);
      const version = registry.version;
      const { summary } = await request({ action: 'import', entries, preview: true }, version);
      ask({ action: 'import', entries }, 'Preview import',
        summary.created + ' creators will be added and ' + summary.updated + ' updated. Blank cells preserve existing values.', 'Import creators');
      pendingVersion = version;
    } catch (error) {
      status(error.message, true);
      if (error.status === 409) await load('The registry changed. Select the file again to refresh the preview.');
    }
  });
  void load();
}
