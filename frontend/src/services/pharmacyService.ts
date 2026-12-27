// src/services/pharmacyService.ts — Pharmacy module (items, batches, sales, purchases, reports)
import api from "@/lib/Api";

export interface PharmaItem {
  _id: string;
  code: string;
  name: string;
  company: string;
  salt: string;
  hsn: string;
  gstPct: number;
  pack: string;
  unitsPerPack: number;
  rack: string;
  minStock: number;
  schedule: "" | "H" | "H1" | "X";
  defaultMrp: number;
  isActive: boolean;
  stockUnits: number;
  sellableUnits: number;
}

export interface PharmaBatch {
  _id: string;
  item: string;
  batchNo: string;
  expiry: string;
  mrp: number;
  pRate: number;
  qty: number;
}

export interface PharmaSupplier {
  _id: string;
  name: string;
  gstin: string;
  dlNo: string;
  phone: string;
  address: string;
  isActive: boolean;
}

export interface SaleRow {
  item: string;
  itemName: string;
  hsn: string;
  pack: string;
  batch: string;
  batchNo: string;
  expiry: string;
  mrp: number;
  unitsPerPack: number;
  qty: number;
  discPct: number;
  gstPct: number;
  gross: number;
  amount: number;
  taxable: number;
  gstAmt: number;
}

export type PaymentMode = "cash" | "upi" | "card" | "credit";

export interface PharmaSale {
  _id: string;
  type: "sale" | "return";
  billNo: string;
  billDate: string;
  patientName: string;
  phone: string;
  doctor: string;
  paymentMode: PaymentMode;
  againstBillNo: string;
  items: SaleRow[];
  gross: number;
  itemDiscount: number;
  billDiscPct: number;
  billDiscount: number;
  taxable: number;
  cgst: number;
  sgst: number;
  roundOff: number;
  net: number;
}

export interface PurchaseRow {
  item: string;
  itemName: string;
  hsn: string;
  pack: string;
  batch: string;
  batchNo: string;
  expiry: string;
  qty: number;
  free: number;
  unitsPerPack: number;
  units: number;
  pRate: number;
  mrp: number;
  discPct: number;
  gstPct: number;
  taxable: number;
  gstAmt: number;
  total: number;
}

export interface PharmaPurchase {
  _id: string;
  type: "purchase" | "return";
  entryNo: string;
  supplier?: string;
  supplierName: string;
  invoiceNo: string;
  invoiceDate: string;
  items: PurchaseRow[];
  taxable: number;
  cgst: number;
  sgst: number;
  roundOff: number;
  net: number;
}

export interface StockItem extends PharmaItem {
  batches: PharmaBatch[];
  purchaseValue: number;
  mrpValue: number;
  nearestExpiry: string | null;
}

export interface ExpiringBatch extends Omit<PharmaBatch, "item"> {
  item: { _id: string; name: string; pack: string; unitsPerPack: number; company: string; rack: string } | null;
  mrpValue: number;
  purchaseValue: number;
}

export interface GstSlab { gstPct: number; taxable: number; cgst: number; sgst: number; gst: number; }

export interface SaleInput {
  type?: "sale" | "return";
  billDate: string;
  patientName: string;
  phone: string;
  doctor: string;
  paymentMode: PaymentMode;
  againstBillNo?: string;
  billDiscPct: number;
  items: { batch: string; qty: number; discPct: number; mrp?: number }[];
}

export interface PurchaseInput {
  type?: "purchase" | "return";
  supplier: string;
  invoiceNo: string;
  invoiceDate: string;
  items: {
    item: string; batchNo: string; expiry: string; qty: number; free: number;
    pRate: number; mrp: number; discPct: number; gstPct: number;
  }[];
}

export interface StockAdjustInput {
  mode: "add" | "set"; batchNo: string; expiry?: string; mrp?: number; pRate?: number;
  packs: number; loose: number; reason?: string;
}
export interface StockAdjustment {
  _id: string; batchNo: string; before: number; after: number; delta: number; reason: string; createdAt: string;
}

export interface DateRange { from?: string; to?: string; }
export type ListParams = DateRange & { type?: string; q?: string; skip?: number; limit?: number };

// List endpoints return bill headers only (no item lines) plus range totals.
export type SaleHeader = Omit<PharmaSale, "items"> & { itemCount: number };
export type PurchaseHeader = Omit<PharmaPurchase, "items"> & { itemCount: number };
export interface ListSummary { type: string; paymentMode?: PaymentMode; count: number; net: number; taxable: number; cgst: number; sgst: number; }
export interface Paged<T> { rows: T[]; total: number; skip: number; limit: number; summary: ListSummary[]; }
export const REPORT_LIMIT = 5000;

const data = <T,>(p: Promise<{ data: { data: T } }>) => p.then(r => r.data.data);

const pharmacyService = {
  nextBillNo: (kind: "sale" | "sale-return" | "purchase" | "purchase-return") =>
    data<string>(api.get("/pharmacy/next-bill-no", { params: { kind } })),
  dashboard: (range: DateRange) =>
    data<{ bills: number; saleTotal: number; returnTotal: number; netSales: number; lowStock: number; expiring: number }>(
      api.get("/pharmacy/dashboard", { params: range })),

  // Items
  getItems: (opts: { q?: string; all?: boolean; limit?: number } = {}) =>
    data<PharmaItem[]>(api.get("/pharmacy/items", { params: { q: opts.q, all: opts.all ? "1" : undefined, limit: opts.limit } })),
  getItemsPage: (opts: { q?: string; skip?: number; limit?: number }) =>
    data<{ items: PharmaItem[]; total: number; skip: number; limit: number }>(
      api.get("/pharmacy/items/page", { params: { q: opts.q, all: "1", skip: opts.skip, limit: opts.limit } })),
  getItemBatches: (id: string, all = false) =>
    data<PharmaBatch[]>(api.get(`/pharmacy/items/${id}/batches`, { params: all ? { all: "1" } : {} })),
  adjustStock: (id: string, d: StockAdjustInput) =>
    data<{ batch: PharmaBatch; before: number; after: number }>(api.post(`/pharmacy/items/${id}/stock`, d)),
  getAdjustments: (id: string) => data<StockAdjustment[]>(api.get(`/pharmacy/items/${id}/adjustments`)),
  createItem: (d: Partial<PharmaItem>) => data<PharmaItem>(api.post("/pharmacy/items", d)),
  updateItem: (id: string, d: Partial<PharmaItem>) => data<PharmaItem>(api.put(`/pharmacy/items/${id}`, d)),
  deleteItem: (id: string) => api.delete(`/pharmacy/items/${id}`),

  // Suppliers
  getSuppliers: (all = false) => data<PharmaSupplier[]>(api.get("/pharmacy/suppliers", { params: all ? { all: "1" } : {} })),
  createSupplier: (d: Partial<PharmaSupplier>) => data<PharmaSupplier>(api.post("/pharmacy/suppliers", d)),
  updateSupplier: (id: string, d: Partial<PharmaSupplier>) => data<PharmaSupplier>(api.put(`/pharmacy/suppliers/${id}`, d)),
  deleteSupplier: (id: string) => api.delete(`/pharmacy/suppliers/${id}`),
  syncSuppliersFromIpd: () =>
    data<{ added: string[]; skipped: number; vendors: number }>(api.post("/pharmacy/suppliers/sync-ipd-vendors")),

  // Sales
  getSales: (p: ListParams = {}) => data<Paged<SaleHeader>>(api.get("/pharmacy/sales", { params: p })),
  getSale: (id: string) => data<PharmaSale>(api.get(`/pharmacy/sales/${id}`)),
  createSale: (d: SaleInput) => data<PharmaSale>(api.post("/pharmacy/sales", d)),
  updateSale: (id: string, d: SaleInput) => data<PharmaSale>(api.put(`/pharmacy/sales/${id}`, d)),
  deleteSale: (id: string) => api.delete(`/pharmacy/sales/${id}`),

  // Purchases
  getPurchases: (p: ListParams = {}) => data<Paged<PurchaseHeader>>(api.get("/pharmacy/purchases", { params: p })),
  getPurchase: (id: string) => data<PharmaPurchase>(api.get(`/pharmacy/purchases/${id}`)),
  createPurchase: (d: PurchaseInput) => data<PharmaPurchase>(api.post("/pharmacy/purchases", d)),
  updatePurchase: (id: string, d: PurchaseInput) => data<PharmaPurchase>(api.put(`/pharmacy/purchases/${id}`, d)),
  deletePurchase: (id: string) => api.delete(`/pharmacy/purchases/${id}`),

  // Stock & reports
  getStock: (opts: { q?: string; all?: boolean } = {}) =>
    data<StockItem[]>(api.get("/pharmacy/stock", { params: { q: opts.q, all: opts.all ? "1" : undefined } })),
  getLowStock: () => data<PharmaItem[]>(api.get("/pharmacy/reports/low-stock")),
  getExpiring: (days: number) => data<ExpiringBatch[]>(api.get("/pharmacy/reports/expiry", { params: { days } })),
  getGst: (range: DateRange) => data<{ outward: GstSlab[]; inward: GstSlab[] }>(api.get("/pharmacy/reports/gst", { params: range })),
};

export default pharmacyService;

// ─── Formatting helpers ───────────────────────────────────────────────────────

export const inr = (n: number) =>
  (Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Expiry is stored as month-end; pharmacies read it as MM/YY.
export function fmtExpiry(d: string | Date | null | undefined): string {
  if (!d) return "";
  const dt = new Date(d);
  if (isNaN(dt.getTime())) return "";
  const s = dt.toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", month: "2-digit", year: "2-digit" });
  return s; // "MM/YY"
}

export function fmtDate(d: string | Date | null | undefined): string {
  if (!d) return "";
  return new Date(d).toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric" });
}

export function istDateInput(d: string | Date): string {
  return new Date(d).toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

export const DAY_MS = 86400000;
export function expiryStatus(d: string | Date): "expired" | "near" | "ok" {
  const t = new Date(d).getTime() - Date.now();
  if (t < 0) return "expired";
  if (t < 90 * DAY_MS) return "near";
  return "ok";
}

// Stock is kept in loose units; show it as "packs + loose" like the counter does.
export function fmtStock(units: number, unitsPerPack: number): string {
  const upp = Math.max(1, unitsPerPack || 1);
  if (upp === 1) return String(units);
  const packs = Math.floor(units / upp);
  const loose = units % upp;
  return loose ? `${packs} + ${loose}` : String(packs);
}

export function apiError(err: unknown, fallback: string): string {
  const e = err as { response?: { data?: { message?: string } } };
  return e?.response?.data?.message || fallback;
}
