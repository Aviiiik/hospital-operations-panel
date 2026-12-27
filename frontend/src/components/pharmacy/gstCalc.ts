// GST arithmetic for pharmacy bills. Mirrors computeSale/computePurchase in
// backend/src/services/pharmacyService.ts — the server recomputes on save and
// its figures are what get stored; this is the live on-screen preview + print.

const r2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;
const clampPct = (n: number) => Math.min(Math.max(Number(n) || 0, 0), 100);

export interface SaleCalcRow { qty: number; mrp: number; unitsPerPack: number; discPct: number; gstPct: number; }

// MRP is per pack and GST-inclusive; qty is in loose units.
export function calcSale<T extends SaleCalcRow>(rows: T[], billDiscPct: number) {
  const bdp = clampPct(billDiscPct);
  let gross = 0, itemDiscount = 0, billDiscount = 0, taxable = 0, gst = 0, total = 0;
  const items = rows.map(r => {
    const upp = Math.max(1, Number(r.unitsPerPack) || 1);
    const rowGross = (Number(r.qty) || 0) * (Number(r.mrp) || 0) / upp;
    const afterItem = rowGross * (1 - clampPct(r.discPct) / 100);
    const amount = afterItem * (1 - bdp / 100);
    const rowTaxable = amount / (1 + (Number(r.gstPct) || 0) / 100);
    gross += rowGross; itemDiscount += rowGross - afterItem; billDiscount += afterItem - amount;
    taxable += rowTaxable; gst += amount - rowTaxable; total += amount;
    return { ...r, gross: r2(rowGross), amount: r2(amount), taxable: r2(rowTaxable), gstAmt: r2(amount - rowTaxable) };
  });
  const net = Math.round(total);
  return {
    items, gross: r2(gross), itemDiscount: r2(itemDiscount), billDiscount: r2(billDiscount),
    taxable: r2(taxable), cgst: r2(gst / 2), sgst: r2(gst / 2), roundOff: r2(net - total), net,
  };
}

export interface PurchaseCalcRow { qty: number; pRate: number; discPct: number; gstPct: number; }

// Purchase rate is per pack, GST-exclusive.
export function calcPurchase<T extends PurchaseCalcRow>(rows: T[]) {
  let taxable = 0, gst = 0;
  const items = rows.map(r => {
    const rowTaxable = (Number(r.qty) || 0) * (Number(r.pRate) || 0) * (1 - clampPct(r.discPct) / 100);
    const gstAmt = rowTaxable * (Number(r.gstPct) || 0) / 100;
    taxable += rowTaxable; gst += gstAmt;
    return { ...r, taxable: r2(rowTaxable), gstAmt: r2(gstAmt), total: r2(rowTaxable + gstAmt) };
  });
  const total = taxable + gst;
  const net = Math.round(total);
  return { items, taxable: r2(taxable), cgst: r2(gst / 2), sgst: r2(gst / 2), roundOff: r2(net - total), net };
}

// HSN-wise tax summary for the printed invoice.
export function hsnSummary(rows: { hsn: string; gstPct: number; taxable: number; gstAmt: number }[]) {
  const map = new Map<string, { hsn: string; gstPct: number; taxable: number; gst: number }>();
  for (const r of rows) {
    const k = `${r.hsn || "-"}|${r.gstPct}`;
    const e = map.get(k) || { hsn: r.hsn || "-", gstPct: r.gstPct, taxable: 0, gst: 0 };
    e.taxable += r.taxable; e.gst += r.gstAmt;
    map.set(k, e);
  }
  return [...map.values()].map(e => ({ ...e, taxable: r2(e.taxable), cgst: r2(e.gst / 2), sgst: r2(e.gst / 2) }));
}
