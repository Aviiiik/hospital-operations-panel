import mongoose from "mongoose";
import PharmaItem from "../models/PharmaItem.js";
import PharmaSupplier from "../models/PharmaSupplier.js";
import PharmaBatch from "../models/PharmaBatch.js";
import PharmaSale from "../models/PharmaSale.js";
import PharmaPurchase from "../models/PharmaPurchase.js";
import InvestigationVendor from "../models/InvestigationVendor.js";
import PharmaStockAdjustment from "../models/PharmaStockAdjustment.js";

// ─── Helpers ──────────────────────────────────────────────────────────────────

export class PharmacyError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const num = (v: any, def = 0) => { const n = Number(v); return Number.isFinite(n) ? n : def; };
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isId = (v: any) => typeof v === "string" ? mongoose.isValidObjectId(v) : !!v;

function istYear(): number {
  return Number(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 4));
}
function todayISTStr(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

// A YYYY-MM-DD from the UI becomes "now" when it is today, otherwise noon IST
// of that day — so back-dated bills still land on the right IST calendar day.
function parseBillDate(v: any): Date {
  if (!v) return new Date();
  const s = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(v);
    if (isNaN(d.getTime())) throw new PharmacyError("Invalid date");
    return d;
  }
  if (s === todayISTStr()) return new Date();
  return new Date(`${s}T12:00:00+05:30`);
}

// Accepts "MM/YY", "MM/YYYY", "MM-YY" or a full date; returns the last moment
// of that month (IST), which is how pharmacy expiries are read.
export function parseExpiry(v: any): Date {
  if (v instanceof Date && !isNaN(v.getTime())) return v;
  const s = String(v ?? "").trim();
  const m = s.match(/^(\d{1,2})\s*[/\-.]\s*(\d{2}|\d{4})$/);
  if (m) {
    const month = Number(m[1]);
    let year = Number(m[2]);
    if (year < 100) year += 2000;
    if (month < 1 || month > 12) throw new PharmacyError(`Invalid expiry "${s}"`);
    // Day 0 of the next month = last day of this month; 23:59:59 IST.
    return new Date(Date.UTC(year, month, 0, 18, 29, 59));
  }
  const d = new Date(s);
  if (!s || isNaN(d.getTime())) throw new PharmacyError(`Invalid expiry "${s}" — use MM/YY`);
  return d;
}

async function nextNumber(model: mongoose.Model<any>, field: string, prefix: string): Promise<string> {
  const p = `${prefix}${istYear()}`;
  const last = await model.findOne({ [field]: { $regex: `^${p}\\d+$` } }).sort({ [field]: -1 }).lean() as any;
  let serial = 1;
  if (last) {
    const n = parseInt(String(last[field]).slice(p.length), 10);
    if (!isNaN(n)) serial = n + 1;
  }
  return `${p}${String(serial).padStart(5, "0")}`;
}

const SALE_PREFIX     = { sale: "PS", return: "SR" } as const;
const PURCHASE_PREFIX = { purchase: "PP", return: "PR" } as const;

export async function getNextBillNo(kind: string) {
  switch (kind) {
    case "sale-return":     return nextNumber(PharmaSale, "billNo", SALE_PREFIX.return);
    case "purchase":        return nextNumber(PharmaPurchase, "entryNo", PURCHASE_PREFIX.purchase);
    case "purchase-return": return nextNumber(PharmaPurchase, "entryNo", PURCHASE_PREFIX.return);
    default:                return nextNumber(PharmaSale, "billNo", SALE_PREFIX.sale);
  }
}

// Save with a freshly generated number, retrying if a concurrent save took it.
async function saveWithNumber(doc: any, model: mongoose.Model<any>, field: string, prefix: string) {
  for (let attempt = 0; attempt < 5; attempt++) {
    doc[field] = await nextNumber(model, field, prefix);
    try { return await doc.save(); }
    catch (err: any) {
      if (err?.code === 11000 && err?.keyPattern?.[field]) continue;
      throw err;
    }
  }
  throw new PharmacyError("Could not allocate a bill number, please retry", 500);
}

// ─── Stock movements ──────────────────────────────────────────────────────────
// MongoDB here runs standalone (no replica set), so multi-document transactions
// are unavailable. Each batch is changed with one atomic conditional $inc
// (a decrement only matches when enough stock remains); if any batch in the
// set fails, the ones already applied are reversed.

type Delta = { batch: string; delta: number };

function mergeDeltas(list: Delta[]): Delta[] {
  const map = new Map<string, number>();
  for (const d of list) map.set(String(d.batch), (map.get(String(d.batch)) || 0) + d.delta);
  return [...map.entries()].map(([batch, delta]) => ({ batch, delta })).filter(d => Math.abs(d.delta) > 1e-9);
}

async function applyDeltas(deltas: Delta[]) {
  const done: Delta[] = [];
  try {
    for (const d of deltas) {
      const filter: any = { _id: d.batch };
      if (d.delta < 0) filter.qty = { $gte: -d.delta - 1e-9 };
      const res = await PharmaBatch.updateOne(filter, { $inc: { qty: d.delta } });
      if (res.modifiedCount !== 1) {
        const b = await PharmaBatch.findById(d.batch).populate("item", "name unitsPerPack").lean() as any;
        if (!b) throw new PharmacyError("Batch not found");
        throw new PharmacyError(
          `Not enough stock for ${b.item?.name ?? "item"} batch ${b.batchNo}: ${b.qty} units available, ${-d.delta} needed`,
          409,
        );
      }
      done.push(d);
    }
  } catch (err) {
    for (const d of done.reverse()) {
      await PharmaBatch.updateOne({ _id: d.batch }, { $inc: { qty: -d.delta } });
    }
    throw err;
  }
}

const invert = (ds: Delta[]) => ds.map(d => ({ batch: d.batch, delta: -d.delta }));

// Stock effect of a saved document: sales remove units, returns add them back.
function saleEffect(doc: any): Delta[] {
  const sign = doc.type === "return" ? 1 : -1;
  return (doc.items || []).map((r: any) => ({ batch: String(r.batch), delta: sign * num(r.qty) }));
}
function purchaseEffect(doc: any): Delta[] {
  const sign = doc.type === "return" ? -1 : 1;
  return (doc.items || []).map((r: any) => ({ batch: String(r.batch), delta: sign * num(r.units) }));
}

// ─── GST arithmetic (mirrored in frontend/src/components/pharmacy/gstCalc.ts) ─
// Sale: MRP is GST-inclusive. Item discount, then bill discount %, then GST is
// extracted from what remains. Purchase: rate is GST-exclusive; GST is added.

export function computeSale(rows: any[], billDiscPct: number) {
  const bdp = Math.min(Math.max(num(billDiscPct), 0), 100);
  let gross = 0, itemDiscount = 0, billDiscount = 0, taxable = 0, gstTotal = 0, total = 0;
  const items = rows.map(r => {
    const upp     = Math.max(1, num(r.unitsPerPack, 1));
    const rowGross = num(r.qty) * num(r.mrp) / upp;
    const discPct = Math.min(Math.max(num(r.discPct), 0), 100);
    const afterItem = rowGross * (1 - discPct / 100);
    const amount  = afterItem * (1 - bdp / 100);
    const rowTaxable = amount / (1 + num(r.gstPct) / 100);
    gross += rowGross; itemDiscount += rowGross - afterItem; billDiscount += afterItem - amount;
    taxable += rowTaxable; gstTotal += amount - rowTaxable; total += amount;
    return { ...r, unitsPerPack: upp, discPct, gross: r2(rowGross), amount: r2(amount),
             taxable: r2(rowTaxable), gstAmt: r2(amount - rowTaxable) };
  });
  const net = Math.round(total);
  return {
    items, gross: r2(gross), itemDiscount: r2(itemDiscount), billDiscPct: bdp, billDiscount: r2(billDiscount),
    taxable: r2(taxable), cgst: r2(gstTotal / 2), sgst: r2(gstTotal / 2), roundOff: r2(net - total), net,
  };
}

export function computePurchase(rows: any[]) {
  let taxable = 0, gstTotal = 0;
  const items = rows.map(r => {
    const discPct = Math.min(Math.max(num(r.discPct), 0), 100);
    const rowTaxable = num(r.qty) * num(r.pRate) * (1 - discPct / 100);
    const gstAmt = rowTaxable * num(r.gstPct) / 100;
    taxable += rowTaxable; gstTotal += gstAmt;
    return { ...r, discPct, taxable: r2(rowTaxable), gstAmt: r2(gstAmt), total: r2(rowTaxable + gstAmt) };
  });
  const total = taxable + gstTotal;
  const net = Math.round(total);
  return { items, taxable: r2(taxable), cgst: r2(gstTotal / 2), sgst: r2(gstTotal / 2), roundOff: r2(net - total), net };
}

// ─── Items ────────────────────────────────────────────────────────────────────

const ITEM_FIELDS = ["code", "name", "company", "salt", "hsn", "gstPct", "pack", "unitsPerPack",
                     "rack", "minStock", "schedule", "defaultMrp", "isActive"] as const;

function pickItem(data: any) {
  const out: any = {};
  for (const f of ITEM_FIELDS) if (data[f] !== undefined) out[f] = data[f];
  for (const f of ["code", "name", "company", "salt", "rack"]) if (typeof out[f] === "string") out[f] = out[f].trim().toUpperCase();
  if (out.gstPct !== undefined) out.gstPct = num(out.gstPct);
  if (out.unitsPerPack !== undefined) out.unitsPerPack = Math.max(1, Math.round(num(out.unitsPerPack, 1)));
  return out;
}

async function stockByItem(itemIds: any[]) {
  const now = new Date();
  const rows = await PharmaBatch.aggregate([
    { $match: { item: { $in: itemIds.map(id => new mongoose.Types.ObjectId(String(id))) }, qty: { $gt: 0 } } },
    { $group: {
        _id: "$item",
        units: { $sum: "$qty" },
        sellable: { $sum: { $cond: [{ $gte: ["$expiry", now] }, "$qty", 0] } },
        mrp: { $max: "$mrp" },
    } },
  ]);
  return new Map(rows.map(r => [String(r._id), r]));
}

function itemFilter(q?: string, activeOnly?: boolean) {
  const filter: any = {};
  if (activeOnly) filter.isActive = true;
  if (q?.trim()) {
    const rx = new RegExp(escapeRegex(q.trim()), "i");
    const starts = new RegExp("^" + escapeRegex(q.trim()), "i");
    filter.$or = [{ name: starts }, { code: starts }, { salt: rx }, { name: rx }];
  }
  return filter;
}

async function withStock(items: any[]) {
  const stock = await stockByItem(items.map(i => i._id));
  return items.map((i: any) => {
    const s = stock.get(String(i._id));
    return { ...i, stockUnits: s?.units ?? 0, sellableUnits: s?.sellable ?? 0 };
  });
}

// The item master is ~16k rows, so (like the IPD medicine catalogue) it is
// always searched server-side and returned in capped pages — never loaded whole.
export const MAX_ITEM_PAGE = 200;

export async function listItems(opts: { q?: string; activeOnly?: boolean; limit?: number }) {
  const limit = Math.min(Math.max(opts.limit || 50, 1), MAX_ITEM_PAGE);
  const items = await PharmaItem.find(itemFilter(opts.q, opts.activeOnly)).sort({ name: 1 }).limit(limit).lean();
  return withStock(items);
}

export async function listItemsPage(opts: { q?: string; activeOnly?: boolean; limit?: number; skip?: number }) {
  const filter = itemFilter(opts.q, opts.activeOnly);
  const limit = Math.min(Math.max(opts.limit || 100, 1), MAX_ITEM_PAGE);
  const skip = Math.max(opts.skip || 0, 0);
  const [items, total] = await Promise.all([
    PharmaItem.find(filter).sort({ name: 1 }).skip(skip).limit(limit).lean(),
    PharmaItem.countDocuments(filter),
  ]);
  return { items: await withStock(items), total, skip, limit };
}

export async function createItem(data: any) {
  const doc = pickItem(data);
  if (!doc.name) throw new PharmacyError("Item name is required");
  return PharmaItem.create(doc);
}

export async function updateItem(id: string, data: any) {
  const doc = pickItem(data);
  if (doc.name === "") throw new PharmacyError("Item name is required");
  return PharmaItem.findByIdAndUpdate(id, doc, { new: true, runValidators: true });
}

export async function deleteItem(id: string) {
  const used = await PharmaSale.exists({ "items.item": id }) || await PharmaPurchase.exists({ "items.item": id });
  if (used) throw new PharmacyError("Item is used in bills — mark it inactive instead", 409);
  await PharmaBatch.deleteMany({ item: id, qty: 0 });
  if (await PharmaBatch.exists({ item: id })) throw new PharmacyError("Item still has stock", 409);
  return PharmaItem.findByIdAndDelete(id);
}

export async function getItemBatches(itemId: string, includeEmpty = false) {
  const filter: any = { item: itemId };
  if (!includeEmpty) filter.qty = { $gt: 0 };
  return PharmaBatch.find(filter).sort({ expiry: 1, createdAt: 1 }).lean();
}

// ─── Manual stock (opening stock / corrections) ──────────────────────────────
// mode "add": add units to a batch (creating it if new — needs expiry).
// mode "set": set a batch to an exact counted quantity.
// Each change is applied atomically and written to PharmaStockAdjustment.
export async function adjustStock(itemId: string, data: any, user?: string) {
  const item = await PharmaItem.findById(itemId).lean() as any;
  if (!item) throw new PharmacyError("Item not found", 404);
  const upp = Math.max(1, item.unitsPerPack || 1);
  const batchNo = String(data.batchNo || "").trim().toUpperCase();
  if (!batchNo) throw new PharmacyError("Batch no. is required");
  const units = Math.round(num(data.packs) * upp + (upp > 1 ? num(data.loose) : 0));
  if (units < 0) throw new PharmacyError("Quantity can't be negative");
  const mode = data.mode === "set" ? "set" : "add";
  if (mode === "add" && units <= 0) throw new PharmacyError("Enter a quantity to add");
  const reason = String(data.reason || "").trim() || (mode === "add" ? "Opening stock" : "Stock correction");

  let batch = await PharmaBatch.findOne({ item: item._id, batchNo });
  const patch: any = {};
  if (data.expiry) patch.expiry = parseExpiry(data.expiry);
  if (data.mrp !== undefined && data.mrp !== "") patch.mrp = num(data.mrp);
  if (data.pRate !== undefined && data.pRate !== "") patch.pRate = num(data.pRate);
  if (!batch) {
    if (!patch.expiry) throw new PharmacyError("Expiry (MM/YY) is required for a new batch");
    batch = await PharmaBatch.create({ item: item._id, batchNo, qty: 0, mrp: patch.mrp ?? item.defaultMrp ?? 0, pRate: patch.pRate ?? 0, expiry: patch.expiry });
  } else if (Object.keys(patch).length) {
    await PharmaBatch.updateOne({ _id: batch._id }, { $set: patch });
  }

  let before: number, after: number;
  if (mode === "add") {
    const res = await PharmaBatch.findOneAndUpdate({ _id: batch._id }, { $inc: { qty: units } }, { new: true }).lean() as any;
    after = res.qty; before = after - units;
  } else {
    const prev = await PharmaBatch.findOneAndUpdate({ _id: batch._id }, { $set: { qty: units } }).lean() as any;
    before = prev.qty; after = units;
  }
  await PharmaStockAdjustment.create({
    item: item._id, itemName: item.name, batch: batch._id, batchNo, before, after, delta: after - before, reason, createdBy: user || "",
  });
  return { batch: await PharmaBatch.findById(batch._id).lean(), before, after };
}

export async function listAdjustments(itemId: string) {
  return PharmaStockAdjustment.find({ item: itemId }).sort({ createdAt: -1 }).limit(50).lean();
}

// ─── Suppliers ────────────────────────────────────────────────────────────────

function pickSupplier(data: any) {
  const out: any = {};
  for (const f of ["name", "gstin", "dlNo", "phone", "address", "isActive"]) if (data[f] !== undefined) out[f] = data[f];
  for (const f of ["name", "gstin", "dlNo"]) if (typeof out[f] === "string") out[f] = out[f].trim().toUpperCase();
  return out;
}

export async function listSuppliers(activeOnly: boolean) {
  return PharmaSupplier.find(activeOnly ? { isActive: true } : {}).sort({ name: 1 }).lean();
}
export async function createSupplier(data: any) {
  const doc = pickSupplier(data);
  if (!doc.name) throw new PharmacyError("Supplier name is required");
  return PharmaSupplier.create(doc);
}
export async function updateSupplier(id: string, data: any) {
  const doc = pickSupplier(data);
  if (doc.name === "") throw new PharmacyError("Supplier name is required");
  return PharmaSupplier.findByIdAndUpdate(id, doc, { new: true, runValidators: true });
}
// Copy the IPD vendor list (InvestigationVendor) into the pharmacy suppliers.
// Matched by name, case-insensitively; existing suppliers are left untouched,
// so this can be re-run whenever IPD gets a new vendor.
export async function syncSuppliersFromIpdVendors() {
  const vendors = await InvestigationVendor.find({}).sort({ name: 1 }).lean() as any[];
  const existing = new Set((await PharmaSupplier.find({}, "name").lean()).map((s: any) => s.name.trim().toUpperCase()));
  const added: string[] = [];
  for (const v of vendors) {
    const name = String(v.name || "").trim().toUpperCase();
    if (!name || existing.has(name)) continue;
    await PharmaSupplier.create({ name, isActive: v.isActive !== false });
    existing.add(name);
    added.push(name);
  }
  return { added, skipped: vendors.length - added.length, vendors: vendors.length };
}

export async function deleteSupplier(id: string) {
  if (await PharmaPurchase.exists({ supplier: id }))
    throw new PharmacyError("Supplier has purchase entries — mark it inactive instead", 409);
  return PharmaSupplier.findByIdAndDelete(id);
}

// ─── Sales ────────────────────────────────────────────────────────────────────

async function buildSaleRows(rawRows: any[], type: "sale" | "return") {
  const rows = (rawRows || []).filter(r => r && (r.batch || r.item));
  if (!rows.length) throw new PharmacyError("Add at least one item");
  const batchIds = rows.map(r => r.batch);
  if (!batchIds.every(isId)) throw new PharmacyError("Every row needs a batch");
  const batches = await PharmaBatch.find({ _id: { $in: batchIds } }).populate("item").lean() as any[];
  const byId = new Map(batches.map(b => [String(b._id), b]));
  const now = new Date();
  return rows.map(r => {
    const b = byId.get(String(r.batch));
    if (!b || !b.item) throw new PharmacyError("Batch not found");
    const qty = num(r.qty);
    if (!(qty > 0) || !Number.isInteger(qty)) throw new PharmacyError(`Quantity for ${b.item.name} must be a whole number of units`);
    if (type === "sale" && b.expiry < now) throw new PharmacyError(`${b.item.name} batch ${b.batchNo} has expired`);
    return {
      item: b.item._id, itemName: b.item.name, hsn: b.item.hsn, pack: b.item.pack,
      batch: b._id, batchNo: b.batchNo, expiry: b.expiry,
      mrp: r.mrp !== undefined && r.mrp !== "" ? num(r.mrp) : b.mrp,
      unitsPerPack: b.item.unitsPerPack || 1,
      qty, discPct: num(r.discPct), gstPct: num(b.item.gstPct),
    };
  });
}

function saleHeader(data: any) {
  const mode = ["cash", "upi", "card", "credit"].includes(data.paymentMode) ? data.paymentMode : "cash";
  return {
    billDate: parseBillDate(data.billDate),
    patientName: String(data.patientName || "").trim().toUpperCase(),
    phone: String(data.phone || "").trim(),
    doctor: String(data.doctor || "").trim().toUpperCase(),
    paymentMode: mode,
    againstBillNo: String(data.againstBillNo || "").trim(),
  };
}

// ─── Paged bill lists ─────────────────────────────────────────────────────────
// Lists return one page of bill headers (no item rows — print/edit fetch the
// bill by id) plus totals for the whole filtered range, so the screens stay
// fast however many bills a period holds. limit ≤ 5000 (reports), default 50.
export const MAX_LIST_PAGE = 5000;
type ListOpts = { from?: string; to?: string; type?: string; q?: string; skip?: number; limit?: number };

async function pagedList(model: mongoose.Model<any>, filter: any, dateField: string, opts: ListOpts, groupBy: any) {
  const limit = Math.min(Math.max(opts.limit || 50, 1), MAX_LIST_PAGE);
  const skip = Math.max(opts.skip || 0, 0);
  const [rows, total, groups] = await Promise.all([
    model.aggregate([
      { $match: filter },
      { $sort: { [dateField]: -1, createdAt: -1, _id: -1 } },
      { $skip: skip },
      { $limit: limit },
      { $addFields: { itemCount: { $size: { $ifNull: ["$items", []] } } } },
      { $project: { items: 0 } },
    ]),
    model.countDocuments(filter),
    model.aggregate([
      { $match: filter },
      { $group: { _id: groupBy, count: { $sum: 1 }, net: { $sum: "$net" }, taxable: { $sum: "$taxable" },
                  cgst: { $sum: "$cgst" }, sgst: { $sum: "$sgst" } } },
    ]),
  ]);
  const summary = groups.map((g: any) => ({ ...g._id, count: g.count, net: r2(g.net), taxable: r2(g.taxable), cgst: r2(g.cgst), sgst: r2(g.sgst) }));
  return { rows, total, skip, limit, summary };
}

export async function listSales(opts: ListOpts) {
  const filter: any = {};
  if (opts.type === "sale" || opts.type === "return") filter.type = opts.type;
  if (opts.from || opts.to) {
    filter.billDate = {};
    if (opts.from) filter.billDate.$gte = new Date(opts.from);
    if (opts.to)   filter.billDate.$lte = new Date(opts.to);
  }
  if (opts.q?.trim()) {
    const rx = new RegExp(escapeRegex(opts.q.trim()), "i");
    filter.$or = [{ billNo: rx }, { patientName: rx }, { phone: rx }, { doctor: rx }];
  }
  return pagedList(PharmaSale, filter, "billDate", opts, { type: "$type", paymentMode: "$paymentMode" });
}

export async function getSale(id: string) { return PharmaSale.findById(id).lean(); }

// A return raised against a bill may only give back, per batch, what that bill
// sold minus what earlier returns against it already gave back.
async function checkReturnAgainst(againstBillNo: string, rows: any[], excludeId?: string) {
  if (!againstBillNo) return;
  const orig = await PharmaSale.findOne({ billNo: againstBillNo, type: "sale" }).lean() as any;
  if (!orig) throw new PharmacyError(`Bill ${againstBillNo} not found`);
  const remaining = new Map<string, number>();
  for (const r of orig.items) remaining.set(String(r.batch), (remaining.get(String(r.batch)) || 0) + r.qty);
  const prior = await PharmaSale.find({ type: "return", againstBillNo, ...(excludeId ? { _id: { $ne: excludeId } } : {}) }).lean() as any[];
  for (const p of prior) for (const r of p.items)
    remaining.set(String(r.batch), (remaining.get(String(r.batch)) || 0) - r.qty);
  const asked = new Map<string, { qty: number; name: string; batchNo: string }>();
  for (const r of rows) {
    const k = String(r.batch);
    const a = asked.get(k) || { qty: 0, name: r.itemName, batchNo: r.batchNo };
    a.qty += r.qty; asked.set(k, a);
  }
  for (const [k, a] of asked) {
    const left = remaining.get(k) || 0;
    if (a.qty > left) throw new PharmacyError(
      `${a.name} batch ${a.batchNo}: only ${Math.max(0, left)} units can be returned against ${againstBillNo}`);
  }
}

export async function createSale(data: any, user?: string) {
  const type = data.type === "return" ? "return" : "sale";
  const rows = await buildSaleRows(data.items, type);
  const header = saleHeader(data);
  if (type === "return") await checkReturnAgainst(header.againstBillNo, rows);
  const calc = computeSale(rows, data.billDiscPct);
  const doc = new PharmaSale({ type, ...header, ...calc, createdBy: user || "" });
  const effect = mergeDeltas(saleEffect(doc));
  await applyDeltas(effect);
  try {
    return await saveWithNumber(doc, PharmaSale, "billNo", SALE_PREFIX[type]);
  } catch (err) {
    await applyDeltas(invert(effect));
    throw err;
  }
}

export async function updateSale(id: string, data: any) {
  const old = await PharmaSale.findById(id);
  if (!old) return null;
  const rows = await buildSaleRows(data.items, old.type as "sale" | "return");
  const header = saleHeader(data);
  if (old.type === "return") await checkReturnAgainst(header.againstBillNo, rows, String(old._id));
  else {
    header.againstBillNo = "";
    if (await PharmaSale.exists({ type: "return", againstBillNo: old.billNo }))
      throw new PharmacyError(`Bill ${old.billNo} has returns against it and can't be edited`, 409);
  }
  const calc = computeSale(rows, data.billDiscPct);
  const next = { ...header, ...calc };
  const effect = mergeDeltas([...invert(saleEffect(old)), ...saleEffect({ type: old.type, items: calc.items })]);
  await applyDeltas(effect);
  try {
    old.set(next);
    return await old.save();
  } catch (err) {
    await applyDeltas(invert(effect));
    throw err;
  }
}

export async function deleteSale(id: string) {
  const old = await PharmaSale.findById(id);
  if (!old) return null;
  if (old.type === "sale" && await PharmaSale.exists({ type: "return", againstBillNo: old.billNo }))
    throw new PharmacyError(`Bill ${old.billNo} has returns against it — delete those first`, 409);
  const effect = mergeDeltas(invert(saleEffect(old)));
  await applyDeltas(effect);
  try { await old.deleteOne(); }
  catch (err) { await applyDeltas(invert(effect)); throw err; }
  return old;
}

// ─── Purchases ────────────────────────────────────────────────────────────────

async function buildPurchaseRows(rawRows: any[], type: "purchase" | "return") {
  const rows = (rawRows || []).filter(r => r && r.item);
  if (!rows.length) throw new PharmacyError("Add at least one item");
  if (!rows.every(r => isId(r.item))) throw new PharmacyError("Invalid item");
  const items = await PharmaItem.find({ _id: { $in: rows.map(r => r.item) } }).lean() as any[];
  const itemById = new Map(items.map(i => [String(i._id), i]));
  const out = [];
  for (const r of rows) {
    const it = itemById.get(String(r.item));
    if (!it) throw new PharmacyError("Item not found");
    const batchNo = String(r.batchNo || "").trim().toUpperCase();
    if (!batchNo) throw new PharmacyError(`Batch no. is required for ${it.name}`);
    const qty = num(r.qty), free = num(r.free);
    if (qty < 0 || free < 0 || qty + free <= 0) throw new PharmacyError(`Enter a quantity for ${it.name}`);
    const upp = Math.max(1, it.unitsPerPack || 1);
    const gstPct = r.gstPct !== undefined && r.gstPct !== "" ? num(r.gstPct) : num(it.gstPct);
    const pRate = num(r.pRate), mrp = num(r.mrp);

    let batch = await PharmaBatch.findOne({ item: it._id, batchNo });
    let expiry: Date;
    if (type === "purchase") {
      expiry = parseExpiry(r.expiry);
      if (batch) {
        batch.set({ expiry, mrp: mrp || batch.mrp, pRate: pRate || batch.pRate });
        await batch.save();
      } else {
        batch = await PharmaBatch.create({ item: it._id, batchNo, expiry, mrp, pRate, qty: 0 });
      }
    } else {
      if (!batch) throw new PharmacyError(`${it.name} has no batch ${batchNo} to return`);
      expiry = batch.expiry;
    }
    out.push({
      item: it._id, itemName: it.name, hsn: it.hsn, pack: it.pack,
      batch: batch._id, batchNo, expiry, qty, free, unitsPerPack: upp,
      units: Math.round((qty + free) * upp), pRate, mrp: mrp || batch.mrp, discPct: num(r.discPct), gstPct,
    });
  }
  return out;
}

async function purchaseHeader(data: any) {
  let supplierName = String(data.supplierName || "").trim().toUpperCase();
  let supplier: any = undefined;
  if (isId(data.supplier)) {
    const s = await PharmaSupplier.findById(data.supplier).lean() as any;
    if (!s) throw new PharmacyError("Supplier not found");
    supplier = s._id; supplierName = s.name;
  }
  if (!supplierName) throw new PharmacyError("Select a supplier");
  return {
    supplier, supplierName,
    invoiceNo: String(data.invoiceNo || "").trim().toUpperCase(),
    invoiceDate: parseBillDate(data.invoiceDate),
  };
}

export async function listPurchases(opts: ListOpts) {
  const filter: any = {};
  if (opts.type === "purchase" || opts.type === "return") filter.type = opts.type;
  if (opts.from || opts.to) {
    filter.invoiceDate = {};
    if (opts.from) filter.invoiceDate.$gte = new Date(opts.from);
    if (opts.to)   filter.invoiceDate.$lte = new Date(opts.to);
  }
  if (opts.q?.trim()) {
    const rx = new RegExp(escapeRegex(opts.q.trim()), "i");
    filter.$or = [{ entryNo: rx }, { invoiceNo: rx }, { supplierName: rx }];
  }
  return pagedList(PharmaPurchase, filter, "invoiceDate", opts, { type: "$type" });
}

export async function getPurchase(id: string) { return PharmaPurchase.findById(id).lean(); }

export async function createPurchase(data: any, user?: string) {
  const type = data.type === "return" ? "return" : "purchase";
  const header = await purchaseHeader(data);
  const rows = await buildPurchaseRows(data.items, type);
  const calc = computePurchase(rows);
  const doc = new PharmaPurchase({ type, ...header, ...calc, createdBy: user || "" });
  const effect = mergeDeltas(purchaseEffect(doc));
  await applyDeltas(effect);
  try {
    return await saveWithNumber(doc, PharmaPurchase, "entryNo", PURCHASE_PREFIX[type]);
  } catch (err) {
    await applyDeltas(invert(effect));
    throw err;
  }
}

export async function updatePurchase(id: string, data: any) {
  const old = await PharmaPurchase.findById(id);
  if (!old) return null;
  const header = await purchaseHeader(data);
  const rows = await buildPurchaseRows(data.items, old.type as "purchase" | "return");
  const calc = computePurchase(rows);
  const effect = mergeDeltas([...invert(purchaseEffect(old)), ...purchaseEffect({ type: old.type, items: calc.items })]);
  await applyDeltas(effect);
  try {
    old.set({ ...header, ...calc });
    return await old.save();
  } catch (err) {
    await applyDeltas(invert(effect));
    throw err;
  }
}

export async function deletePurchase(id: string) {
  const old = await PharmaPurchase.findById(id);
  if (!old) return null;
  const effect = mergeDeltas(invert(purchaseEffect(old)));
  await applyDeltas(effect);
  try { await old.deleteOne(); }
  catch (err) { await applyDeltas(invert(effect)); throw err; }
  return old;
}

// ─── Stock & reports ──────────────────────────────────────────────────────────

// Stock is driven from batches that still hold units (a few hundred/thousand
// rows), not from the 16k-row item master. "Include zero stock" needs a search
// term and is capped, so it can never pull the whole master either.
export async function getStock(opts: { q?: string; includeZero?: boolean }) {
  const batches = await PharmaBatch.find({ qty: { $gt: 0 } }).sort({ expiry: 1 }).lean() as any[];
  const byItem = new Map<string, any[]>();
  for (const b of batches) {
    const k = String(b.item);
    if (!byItem.has(k)) byItem.set(k, []);
    byItem.get(k)!.push(b);
  }
  const filter = itemFilter(opts.q, false);
  let items: any[];
  if (opts.includeZero && opts.q?.trim()) {
    items = await PharmaItem.find(filter).sort({ name: 1 }).limit(MAX_ITEM_PAGE).lean();
  } else {
    filter._id = { $in: [...byItem.keys()].map(id => new mongoose.Types.ObjectId(id)) };
    items = await PharmaItem.find(filter).sort({ name: 1 }).lean();
  }
  const now = new Date();
  return items.map((i: any) => {
    const bs = byItem.get(String(i._id)) || [];
    const upp = i.unitsPerPack || 1;
    const stockUnits = bs.reduce((s, b) => s + b.qty, 0);
    const sellableUnits = bs.filter(b => b.expiry >= now).reduce((s, b) => s + b.qty, 0);
    const purchaseValue = bs.reduce((s, b) => s + b.qty / upp * (b.pRate || 0), 0);
    const mrpValue      = bs.reduce((s, b) => s + b.qty / upp * (b.mrp || 0), 0);
    return { ...i, stockUnits, sellableUnits, batches: bs, purchaseValue: r2(purchaseValue), mrpValue: r2(mrpValue),
             nearestExpiry: bs[0]?.expiry ?? null };
  });
}

// Only items with a reorder level set can be "low".
export async function getLowStock() {
  const items = await withStock(await PharmaItem.find({ isActive: true, minStock: { $gt: 0 } }).sort({ name: 1 }).lean());
  return items.filter((i: any) => i.stockUnits / (i.unitsPerPack || 1) < i.minStock);
}

export async function getExpiring(days: number) {
  const limit = new Date(Date.now() + Math.max(0, days) * 86400000);
  const batches = await PharmaBatch.find({ qty: { $gt: 0 }, expiry: { $lte: limit } })
    .sort({ expiry: 1 }).populate("item", "name pack unitsPerPack company rack").lean() as any[];
  return batches.map(b => {
    const upp = b.item?.unitsPerPack || 1;
    return { ...b, mrpValue: r2(b.qty / upp * (b.mrp || 0)), purchaseValue: r2(b.qty / upp * (b.pRate || 0)) };
  });
}

function rangeFilter(field: string, from?: string, to?: string) {
  const f: any = {};
  if (from) f.$gte = new Date(from);
  if (to)   f.$lte = new Date(to);
  return Object.keys(f).length ? { [field]: f } : {};
}

export async function getGstSummary(from?: string, to?: string) {
  const group = (sign: any) => ({
    _id: "$items.gstPct",
    taxable: { $sum: { $multiply: ["$items.taxable", sign] } },
    gst:     { $sum: { $multiply: ["$items.gstAmt", sign] } },
  });
  const saleSign = { $cond: [{ $eq: ["$type", "return"] }, -1, 1] };
  const [outward, inward] = await Promise.all([
    PharmaSale.aggregate([
      { $match: rangeFilter("billDate", from, to) },
      { $unwind: "$items" },
      { $group: group(saleSign) },
      { $sort: { _id: 1 } },
    ]),
    PharmaPurchase.aggregate([
      { $match: rangeFilter("invoiceDate", from, to) },
      { $unwind: "$items" },
      { $group: group(saleSign) },
      { $sort: { _id: 1 } },
    ]),
  ]);
  const shape = (rows: any[]) => rows.map(r => ({
    gstPct: r._id, taxable: r2(r.taxable), cgst: r2(r.gst / 2), sgst: r2(r.gst / 2), gst: r2(r.gst),
  }));
  return { outward: shape(outward), inward: shape(inward) };
}

export async function getDashboard(from?: string, to?: string) {
  const [sales, lowStock, expiring] = await Promise.all([
    PharmaSale.find(rangeFilter("billDate", from, to)).select("type net").lean(),
    getLowStock(),
    PharmaBatch.countDocuments({ qty: { $gt: 0 }, expiry: { $lte: new Date(Date.now() + 90 * 86400000) } }),
  ]);
  const saleTotal   = sales.filter((s: any) => s.type === "sale").reduce((a: number, s: any) => a + s.net, 0);
  const returnTotal = sales.filter((s: any) => s.type === "return").reduce((a: number, s: any) => a + s.net, 0);
  return {
    bills: sales.filter((s: any) => s.type === "sale").length,
    saleTotal: r2(saleTotal), returnTotal: r2(returnTotal), netSales: r2(saleTotal - returnTotal),
    lowStock: lowStock.length, expiring,
  };
}
