// Pharmacy GST tax invoice (counter sale / sale return), printed through the
// same hidden-iframe + repeating-header machinery as the IPD prints.
import logoUrl from "@/assets/logo.png";
import {
  openIpdPrintWindow, wrapPrintDoc, printHeaderHtml, chunkTableSections, amountInWordsHtml,
} from "@/lib/ipdPrint";
import {
  fmtDate, fmtExpiry, inr, type ListSummary, type PharmaPurchase, type PharmaSale, type PurchaseHeader, type SaleHeader,
} from "@/services/pharmacyService";
import { hsnSummary } from "@/components/pharmacy/gstCalc";

const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

const PHARMACY_CSS = `
  .ph-info { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 4px 24px; font-size: 11px;
             border-bottom: 1px solid #ccc; padding: 6px 0 8px; margin-bottom: 6px; }
  .ph-info .k { color: #6b7280; font-size: 10px; }
  .ph-info .v { font-weight: 600; }
  .ph-totals { display: flex; justify-content: space-between; gap: 24px; margin-top: 6px; }
  .ph-totals table { width: auto; }
  .ph-totals td { padding: 1px 6px; }
  .ph-grand td { font-weight: bold; font-size: 13px; border-top: 1px solid #111; padding-top: 4px; }
  .ph-note { font-size: 9px; color: #6b7280; margin-top: 10px; }
`;

export function printPharmacySale(sale: PharmaSale) {
  const isReturn = sale.type === "return";
  const title = isReturn ? "Sale Return" : "Tax Invoice";
  const header = printHeaderHtml(logoUrl, title, "Arogya Maternity & Nursing Home — Pharmacy");

  const info = `
<div class="ph-info">
  <div><div class="k">${isReturn ? "Return No." : "Bill No."}</div><div class="v">${esc(sale.billNo)}</div></div>
  <div><div class="k">Date</div><div class="v">${fmtDate(sale.billDate)}</div></div>
  <div><div class="k">Payment</div><div class="v">${esc(sale.paymentMode.toUpperCase())}</div></div>
  <div><div class="k">Patient</div><div class="v">${esc(sale.patientName) || "CASH"}</div></div>
  <div><div class="k">Mobile</div><div class="v">${esc(sale.phone) || "—"}</div></div>
  <div><div class="k">Doctor</div><div class="v">${esc(sale.doctor) || "—"}</div></div>
  ${isReturn && sale.againstBillNo ? `<div><div class="k">Against Bill</div><div class="v">${esc(sale.againstBillNo)}</div></div>` : ""}
</div>`;

  const colgroup = `<colgroup>
    <col style="width:4%"/><col style="width:28%"/><col style="width:9%"/><col style="width:8%"/>
    <col style="width:11%"/><col style="width:7%"/><col style="width:9%"/><col style="width:6%"/>
    <col style="width:6%"/><col style="width:12%"/></colgroup>`;
  const headRow = `<tr><th>#</th><th>Item</th><th>Pack</th><th>HSN</th><th>Batch</th><th>Exp</th>
    <th class="right">MRP</th><th class="right">Qty</th><th class="right">Disc%</th><th class="right">Amount</th></tr>`;
  const rows = sale.items.map((r, i) => `<tr>
    <td>${i + 1}</td><td>${esc(r.itemName)} <span class="sub">(GST ${r.gstPct}%)</span></td><td>${esc(r.pack)}</td>
    <td>${esc(r.hsn)}</td><td>${esc(r.batchNo)}</td><td>${fmtExpiry(r.expiry)}</td>
    <td class="right">${inr(r.mrp)}</td><td class="right">${r.qty}</td>
    <td class="right">${r.discPct ? r.discPct : ""}</td><td class="right">${inr(r.amount)}</td></tr>`);
  const itemSections = chunkTableSections("Items", colgroup, headRow, rows, "", 18);

  const hsn = hsnSummary(sale.items);
  const hsnTable = `
<table>
  <thead><tr><th>HSN</th><th class="right">GST%</th><th class="right">Taxable</th><th class="right">CGST</th><th class="right">SGST</th></tr></thead>
  <tbody>${hsn.map(h => `<tr><td>${esc(h.hsn)}</td><td class="right">${h.gstPct}</td><td class="right">${inr(h.taxable)}</td>
    <td class="right">${inr(h.cgst)}</td><td class="right">${inr(h.sgst)}</td></tr>`).join("")}
    <tr class="total-row"><td colspan="2">Total</td><td class="right">${inr(sale.taxable)}</td>
    <td class="right">${inr(sale.cgst)}</td><td class="right">${inr(sale.sgst)}</td></tr></tbody>
</table>`;

  const totals = `
<div class="ph-totals">
  <div style="flex:1">${hsnTable}</div>
  <table>
    <tr><td>Gross (MRP)</td><td class="right">${inr(sale.gross)}</td></tr>
    ${sale.itemDiscount ? `<tr><td>Item discount</td><td class="right">− ${inr(sale.itemDiscount)}</td></tr>` : ""}
    ${sale.billDiscount ? `<tr><td>Bill discount (${sale.billDiscPct}%)</td><td class="right">− ${inr(sale.billDiscount)}</td></tr>` : ""}
    <tr><td>Taxable value</td><td class="right">${inr(sale.taxable)}</td></tr>
    <tr><td>CGST</td><td class="right">${inr(sale.cgst)}</td></tr>
    <tr><td>SGST</td><td class="right">${inr(sale.sgst)}</td></tr>
    ${sale.roundOff ? `<tr><td>Round off</td><td class="right">${sale.roundOff > 0 ? "+" : "−"} ${inr(Math.abs(sale.roundOff))}</td></tr>` : ""}
    <tr class="ph-grand"><td>${isReturn ? "Refund" : "Net Payable"}</td><td class="right">₹ ${inr(sale.net)}</td></tr>
  </table>
</div>
${amountInWordsHtml(sale.net, isReturn ? "Refund" : "Amount")}
<div class="ph-note">Prices are inclusive of GST. Medicines once sold are returnable only with this bill and in original condition.</div>
<div class="signatures"><div></div><div class="sig-line">Pharmacist</div></div>`;

  openIpdPrintWindow(`${title} ${sale.billNo}`, wrapPrintDoc(header, [info, ...itemSections, totals]), PHARMACY_CSS);
}

// Purchase entry / purchase return voucher.
export function printPharmacyPurchase(p: PharmaPurchase) {
  const isReturn = p.type === "return";
  const title = isReturn ? "Purchase Return" : "Purchase Entry";
  const header = printHeaderHtml(logoUrl, title, "Arogya Maternity & Nursing Home — Pharmacy");
  const info = `
<div class="ph-info">
  <div><div class="k">Entry No.</div><div class="v">${esc(p.entryNo)}</div></div>
  <div><div class="k">Date</div><div class="v">${fmtDate(p.invoiceDate)}</div></div>
  <div><div class="k">${isReturn ? "Debit Note / Ref" : "Supplier Invoice"}</div><div class="v">${esc(p.invoiceNo) || "—"}</div></div>
  <div style="grid-column: span 3"><div class="k">Supplier</div><div class="v">${esc(p.supplierName)}</div></div>
</div>`;
  const colgroup = `<colgroup>
    <col style="width:4%"/><col style="width:26%"/><col style="width:11%"/><col style="width:6%"/>
    <col style="width:6%"/><col style="width:5%"/><col style="width:9%"/><col style="width:9%"/>
    <col style="width:5%"/><col style="width:5%"/><col style="width:14%"/></colgroup>`;
  const headRow = `<tr><th>#</th><th>Item</th><th>Batch</th><th>Exp</th><th class="right">Qty</th><th class="right">Free</th>
    <th class="right">P.Rate</th><th class="right">MRP</th><th class="right">Disc%</th><th class="right">GST%</th><th class="right">Amount</th></tr>`;
  const rows = p.items.map((r, i) => `<tr>
    <td>${i + 1}</td><td>${esc(r.itemName)} <span class="sub">${esc(r.pack)}</span></td><td>${esc(r.batchNo)}</td><td>${fmtExpiry(r.expiry)}</td>
    <td class="right">${r.qty}</td><td class="right">${r.free || ""}</td><td class="right">${inr(r.pRate)}</td><td class="right">${inr(r.mrp)}</td>
    <td class="right">${r.discPct || ""}</td><td class="right">${r.gstPct}</td><td class="right">${inr(r.total)}</td></tr>`);
  const totals = `
<div class="ph-totals">
  <div style="flex:1"></div>
  <table>
    <tr><td>Taxable value</td><td class="right">${inr(p.taxable)}</td></tr>
    <tr><td>CGST</td><td class="right">${inr(p.cgst)}</td></tr>
    <tr><td>SGST</td><td class="right">${inr(p.sgst)}</td></tr>
    ${p.roundOff ? `<tr><td>Round off</td><td class="right">${p.roundOff > 0 ? "+" : "−"} ${inr(Math.abs(p.roundOff))}</td></tr>` : ""}
    <tr class="ph-grand"><td>Net</td><td class="right">₹ ${inr(p.net)}</td></tr>
  </table>
</div>
${amountInWordsHtml(p.net)}
<div class="signatures"><div class="sig-line">Received by</div><div class="sig-line">Pharmacist</div></div>`;
  openIpdPrintWindow(`${title} ${p.entryNo}`, wrapPrintDoc(header, [info, ...chunkTableSections("Items", colgroup, headRow, rows, "", 18), totals]), PHARMACY_CSS);
}

// Bill list (sales or purchases) for a period, with range totals.
export function printPharmacyBillList(
  kind: "sales" | "purchases",
  rows: (SaleHeader | PurchaseHeader)[],
  summary: ListSummary[],
  period: string,
  totalCount: number,
) {
  const isSales = kind === "sales";
  const title = isSales ? "Sales Register" : "Purchase Register";
  const header = printHeaderHtml(logoUrl, title, `Arogya Maternity & Nursing Home — Pharmacy · ${esc(period)}`);
  const sg = (t: string) => (t === "return" ? -1 : 1);
  const colgroup = isSales
    ? `<colgroup><col style="width:13%"/><col style="width:10%"/><col style="width:24%"/><col style="width:9%"/><col style="width:6%"/><col style="width:12%"/><col style="width:12%"/><col style="width:14%"/></colgroup>`
    : `<colgroup><col style="width:13%"/><col style="width:10%"/><col style="width:27%"/><col style="width:14%"/><col style="width:6%"/><col style="width:12%"/><col style="width:18%"/></colgroup>`;
  const headRow = isSales
    ? `<tr><th>Bill No</th><th>Date</th><th>Patient</th><th>Payment</th><th class="right">Items</th><th class="right">Taxable</th><th class="right">GST</th><th class="right">Net</th></tr>`
    : `<tr><th>Entry No</th><th>Date</th><th>Supplier</th><th>Invoice</th><th class="right">Items</th><th class="right">Taxable</th><th class="right">Net</th></tr>`;
  const body = rows.map(r => {
    const k = sg(r.type);
    const tag = r.type === "return" ? ` <span class="sub">(return)</span>` : "";
    if (isSales) {
      const s = r as SaleHeader;
      return `<tr><td>${esc(s.billNo)}${tag}</td><td>${fmtDate(s.billDate)}</td><td>${esc(s.patientName) || "CASH"}</td>
        <td>${esc(s.paymentMode.toUpperCase())}</td><td class="right">${s.itemCount}</td><td class="right">${inr(k * s.taxable)}</td>
        <td class="right">${inr(k * (s.cgst + s.sgst))}</td><td class="right">${inr(k * s.net)}</td></tr>`;
    }
    const p = r as PurchaseHeader;
    return `<tr><td>${esc(p.entryNo)}${tag}</td><td>${fmtDate(p.invoiceDate)}</td><td>${esc(p.supplierName)}</td>
      <td>${esc(p.invoiceNo)}</td><td class="right">${p.itemCount}</td><td class="right">${inr(k * p.taxable)}</td><td class="right">${inr(k * p.net)}</td></tr>`;
  });
  const t = summary.reduce((a, g) => ({
    taxable: a.taxable + sg(g.type) * g.taxable, gst: a.gst + sg(g.type) * (g.cgst + g.sgst), net: a.net + sg(g.type) * g.net,
  }), { taxable: 0, gst: 0, net: 0 });
  const foot = isSales
    ? `<tr class="total-row"><td colspan="5">Total (${totalCount} bills)</td><td class="right">${inr(t.taxable)}</td><td class="right">${inr(t.gst)}</td><td class="right">${inr(t.net)}</td></tr>`
    : `<tr class="total-row"><td colspan="5">Total (${totalCount} entries)</td><td class="right">${inr(t.taxable)}</td><td class="right">${inr(t.net)}</td></tr>`;
  const modes = isSales
    ? summary.filter(g => g.type === "sale").map(g => `${esc((g.paymentMode || "cash").toUpperCase())}: ₹ ${inr(g.net)}`).join(" &nbsp;·&nbsp; ")
    : "";
  const note = rows.length < totalCount ? `<p class="ph-note">Listing the latest ${rows.length} of ${totalCount}; totals cover all.</p>` : "";
  const sections = chunkTableSections(title, colgroup, headRow, body, foot, 28);
  openIpdPrintWindow(title, wrapPrintDoc(header, [...sections, modes ? `<p class="ph-note">${modes}</p>` : "", note]), PHARMACY_CSS);
}
