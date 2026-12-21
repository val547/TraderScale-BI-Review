import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export const creatorFields = [
  "Affiliate Name", "Instagran", "Facebook", "TikTok", "X", "Discord", "Telegram", "WhatsApp", "Youtube", "Other",
  "post_title", "post_excerpt", "post_status", "post_parent", "menu_order", "post_date",
  "discount_type", "coupon_amount", "free_shipping", "expiry_date", "minimum_amount", "maximum_amount",
  "individual_use", "exclude_sale_items", "product_ids", "exclude_product_ids", "product_categories",
  "exclude_product_categories", "customer_email", "usage_limit", "usage_limit_per_user",
  "limit_usage_to_x_items", "usage_count", "_used_by", "sc_restrict_to_new_user", "wc_sc_auto_apply_coupon",
  "wc_sc_add_product_details", "sa_cbl_locations_lookup_in", "sa_cbl_billing_locations",
  "sa_cbl_shipping_locations", "wc_sc_payment_method_ids", "wc_sc_shipping_method_ids",
  "wc_sc_user_role_ids", "wc_sc_exclude_user_role_ids", "wc_sc_product_attribute_ids",
  "wc_sc_exclude_product_attribute_ids", "wc_sc_taxonomy_restrictions", "wc_sc_excluded_customer_email",
  "wc_coupon_message", "wc_email_message", "wc_sc_product_quantity_restrictions",
  "wc_sc_cheapest_costliest_settings", "wc_sc_order_count_restriction", "sc_coupon_validity",
  "validity_suffix", "auto_generate_coupon", "coupon_title_prefix", "coupon_title_suffix",
  "is_pick_price_of_product", "sc_disable_email_restriction", "sc_is_visible_storewide",
  "wc_sc_max_discount", "wc_sc_expiry_time",
] as const;

type Fields = Partial<Record<(typeof creatorFields)[number], string>>;
export type CreatorPartner = {
  id: string;
  fields: Fields;
  warehouseAffiliateId: string;
  codes: Array<{ code: string; from: string; through: string }>;
  archivedAt: string;
};
type Registry = { version: number; partners: CreatorPartner[] };
type Entry = { id?: string; fields: Fields; warehouseAffiliateId?: string };
type Change =
  | { action: "save"; entry: Entry }
  | { action: "archive"; id: string }
  | { action: "import"; entries: Entry[]; preview?: boolean };

export class CreatorInputError extends Error {
  constructor(message: string, publicCode = 400) {
    super(message);
    this.status = publicCode;
  }
  status: number;
}

export const normalizeCreatorCode = (code: string) => code.trim().toLowerCase();

function values(input: unknown, skipBlanks: boolean): Fields {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new CreatorInputError("Invalid partner fields.");
  const result: Fields = {};
  for (const [key, value] of Object.entries(input)) {
    if (!(creatorFields as readonly string[]).includes(key)) throw new CreatorInputError("Unknown field: " + key);
    if (typeof value !== "string" || value.length > 16000) throw new CreatorInputError("Invalid value for " + key + ".");
    if (!skipBlanks || value.trim()) result[key as keyof Fields] = value;
  }
  return result;
}

export function openCreatorRegistry(filename: string) {
  const db = new DatabaseSync(filename);
  db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL");
  db.exec("CREATE TABLE IF NOT EXISTS creator_registry (id INTEGER PRIMARY KEY CHECK (id = 1), version INTEGER NOT NULL, records TEXT NOT NULL)");
  db.prepare("INSERT OR IGNORE INTO creator_registry VALUES (1, 0, '[]')").run();
  const read = (): Registry => {
    const row = db.prepare("SELECT version, records FROM creator_registry WHERE id = 1").get()!;
    return { version: Number(row.version), partners: JSON.parse(String(row.records)) };
  };
  function change(version: number, input: Change, warehouseIds: Set<string>) {
    if (!Number.isInteger(version) || !input || !["save", "import", "archive"].includes(input.action)) {
      throw new CreatorInputError("Invalid registry action.");
    }
    const preview = input.action === "import" && input.preview === true;
    db.exec("BEGIN IMMEDIATE");
    try {
      const registry = read();
      if (registry.version !== version) throw new CreatorInputError("The registry changed. Refresh and try again.", 409);
      const timestamp = new Date().toISOString();
      const summary = { created: 0, updated: 0, archived: 0 };
      const partners = registry.partners;
      if (input.action === "archive") {
        const partner = partners.find((row) => row.id === input.id && !row.archivedAt);
        if (!partner) throw new CreatorInputError("Active partner not found.", 404);
        partner.archivedAt = timestamp;
        partner.codes.filter((row) => !row.through).forEach((row) => { row.through = timestamp; });
        summary.archived++;
      } else {
        const importing = input.action === "import";
        const entries = importing ? input.entries : [input.entry];
        if (!Array.isArray(entries) || !entries.length || entries.length > 2000) throw new CreatorInputError("Select 1 to 2,000 partner rows.");
        const seen = new Set<string>();
        for (const [index, entry] of entries.entries()) {
          const label = importing ? "Import row " + (index + 2) + ": " : "";
          if (!entry || typeof entry !== "object") throw new CreatorInputError(label + "Invalid partner.");
          const fields = values(entry.fields, importing);
          const code = normalizeCreatorCode(fields.post_title ?? "");
          const name = (fields["Affiliate Name"] ?? "").trim();
          const owner = code ? partners.find((row) => row.codes.some((alias) => alias.code === code)) : undefined;
          const sameName = importing && name ? partners.filter((row) => !row.archivedAt && row.fields["Affiliate Name"]?.trim().toLowerCase() === name.toLowerCase()) : [];
          if (importing && !owner && sameName.length > 1) throw new CreatorInputError(label + "Multiple records share this name. Edit the correct record manually.");
          if (importing && owner && name && owner.fields["Affiliate Name"]?.trim().toLowerCase() !== name.toLowerCase()) {
            throw new CreatorInputError(label + "This coupon code already belongs to another name. Verify it in the registry first.");
          }
          if (importing && !owner && code && sameName[0]?.fields.post_title?.trim()) {
            throw new CreatorInputError(label + "This name already has a different code. Review it manually.");
          }
          const existing = importing ? owner ?? sameName[0] : partners.find((row) => row.id === entry.id);
          if (!importing && entry.id && !existing) throw new CreatorInputError("Partner not found.", 404);
          if (existing?.archivedAt) throw new CreatorInputError(label + "This partner is archived.");
          if (owner && owner.id !== existing?.id) throw new CreatorInputError(label + "This coupon code is already assigned.");
          if (existing && seen.has(existing.id)) throw new CreatorInputError(label + "The same partner appears twice.");
          const partner: CreatorPartner = existing ?? { id: "creator-" + randomUUID(), fields: {}, codes: [], archivedAt: "", warehouseAffiliateId: "" };
          seen.add(partner.id);
          partner.fields = { ...partner.fields, ...fields };
          if (!(partner.fields["Affiliate Name"] ?? "").trim() && !normalizeCreatorCode(partner.fields.post_title ?? "")) {
            throw new CreatorInputError(label + "Enter a name or coupon code.");
          }
          if (!importing && entry.warehouseAffiliateId !== undefined) {
            const id = String(entry.warehouseAffiliateId).trim();
            if (id !== partner.warehouseAffiliateId && id && !warehouseIds.has(id)) throw new CreatorInputError("Select a verified warehouse affiliate ID.");
            if (partner.warehouseAffiliateId && partner.warehouseAffiliateId !== id) throw new CreatorInputError("The historical warehouse link cannot be reassigned.");
            if (id && partners.some((row) => row.id !== partner.id && row.warehouseAffiliateId === id)) throw new CreatorInputError("This warehouse affiliate is already linked.");
            partner.warehouseAffiliateId = id;
          }
          const currentCode = normalizeCreatorCode(partner.fields.post_title ?? "");
          const open = partner.codes.find((alias) => !alias.through);
          if ((open?.code ?? "") !== currentCode) {
            if (open) open.through = timestamp;
            if (currentCode) {
              const previouslyUsed = partner.codes.some((alias) => alias.code === currentCode);
              partner.codes.push({ code: currentCode, from: previouslyUsed ? timestamp : "", through: "" });
            }
          }
          if (existing) summary.updated++;
          else { partners.push(partner); summary.created++; }
        }
      }
      if (!preview) db.prepare("UPDATE creator_registry SET version = ?, records = ? WHERE id = 1").run(version + 1, JSON.stringify(partners));
      db.exec("COMMIT");
      return { version: preview ? version : version + 1, summary };
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }
  return { read, change, close: () => db.close() };
}

export function creatorOrderMatches<T extends { id: string; date: string; purchasedAt: string; couponCodes: string[] }>(
  orders: T[], partners: CreatorPartner[], existingAffiliateIds: Map<string, Set<string>>,
) {
  const byCode = new Map(partners.flatMap((partner) => partner.codes.map(({ code }) => [code, partner] as const)));
  const matches = new Map<string, CreatorPartner>();
  let conflicts = 0;
  for (const order of orders) {
    const date = order.purchasedAt && Number.isFinite(Date.parse(order.purchasedAt))
      ? new Date(order.purchasedAt).toISOString()
      : order.date + "T00:00:00.000Z";
    const candidates = new Set<CreatorPartner>();
    for (const raw of order.couponCodes) {
      const code = normalizeCreatorCode(raw);
      const partner = byCode.get(code);
      if (partner?.codes.some((alias) => alias.code === code && (!alias.from || date >= alias.from) && (!alias.through || date < alias.through))) candidates.add(partner);
    }
    if (!candidates.size) continue;
    const partner = candidates.values().next().value!;
    const existing = existingAffiliateIds.get(order.id);
    if (candidates.size > 1 || (existing?.size && (existing.size !== 1 || !existing.has(partner.warehouseAffiliateId)))) {
      conflicts++;
      continue;
    }
    matches.set(order.id, partner);
  }
  return { matches, conflicts };
}

export const creatorName = (partner: CreatorPartner) => partner.fields["Affiliate Name"]?.trim() || partner.fields.post_title?.trim() || partner.id;
export const creatorAffiliateId = (partner: CreatorPartner) => partner.warehouseAffiliateId || partner.id;
