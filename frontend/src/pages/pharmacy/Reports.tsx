// src/pages/pharmacy/Reports.tsx — sales & purchase registers, GST summary,
// stock valuation and expiry list, each exportable to Excel.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import DatePresetFilter, { getDateRange, type DatePreset } from "@/components/DatePresetFilter";
import ExportExcelButton from "@/components/ExportExcelButton";
import Pager from "@/components/pharmacy/Pager";
import pharmacyService, {
  REPORT_LIMIT, fmtDate, fmtExpiry, fmtStock, inr,
  type ExpiringBatch, type GstSlab, type ListSummary, type Paged, type PurchaseHeader, type SaleHeader, type StockItem,
} from "@/services/pharmacyService";

type Report = "sales" | "purchases" | "gst" | "valuation" | "expiry";
const REPORTS: { id: Report; label: string; dated: boolean }[] = [
  { id: "sales", label: "Sales register", dated: true },
  { id: "purchases", label: "Purchase register", dated: true },
  { id: "gst", label: "GST summary", dated: true },
  { id: "valuation", label: "Stock valuation", dated: false },
  { id: "expiry", label: "Expiry (90 days)", dated: false },
];

type Cell = string | number;
// `total` > rows.length means the register was capped at REPORT_LIMIT rows;
// footer totals still cover the whole range (they come from the server).
interface Table { head: string[]; rows: Cell[][]; foot?: Cell[]; right: number[]; total?: number }
const PAGE_SIZE = 100;

const sign = (t: string) => (t === "return" ? -1 : 1);
const sum = (rows: Cell[][], col: number) => rows.reduce((s, r) => s + (Number(r[col]) || 0), 0);
const r2 = (n: number) => Math.round(n * 100) / 100;

// Range totals from the server summary, returns subtracted.
function rangeTotals(summary: ListSummary[]) {
  const t = { taxable: 0, cgst: 0, sgst: 0, net: 0, count: 0 };
  for (const g of summary) {
    const k = sign(g.type);
    t.taxable += k * g.taxable; t.cgst += k * g.cgst; t.sgst += k * g.sgst; t.net += k * g.net; t.count += g.count;
  }
  return { taxable: r2(t.taxable), cgst: r2(t.cgst), sgst: r2(t.sgst), net: r2(t.net), count: t.count };
}

function salesTable(d: Paged<SaleHeader>): Table {
  const rows = d.rows.map(s => [s.billNo, fmtDate(s.billDate), s.type === "return" ? "Return" : "Sale", s.patientName || "CASH",
    s.paymentMode.toUpperCase(), r2(sign(s.type) * s.taxable), r2(sign(s.type) * s.cgst), r2(sign(s.type) * s.sgst), r2(sign(s.type) * s.net)]);
  const t = rangeTotals(d.summary);
  return { head: ["Bill No", "Date", "Type", "Patient", "Payment", "Taxable", "CGST", "SGST", "Net"], rows, right: [5, 6, 7, 8], total: d.total,
           foot: ["Total", "", "", `${t.count} bills`, "", t.taxable, t.cgst, t.sgst, t.net] };
}
function purchasesTable(d: Paged<PurchaseHeader>): Table {
  const rows = d.rows.map(p => [p.entryNo, fmtDate(p.invoiceDate), p.type === "return" ? "Return" : "Purchase", p.supplierName, p.invoiceNo,
    r2(sign(p.type) * p.taxable), r2(sign(p.type) * p.cgst), r2(sign(p.type) * p.sgst), r2(sign(p.type) * p.net)]);
  const t = rangeTotals(d.summary);
  return { head: ["Entry No", "Date", "Type", "Supplier", "Invoice", "Taxable", "CGST", "SGST", "Net"], rows, right: [5, 6, 7, 8], total: d.total,
           foot: ["Total", "", "", `${t.count} entries`, "", t.taxable, t.cgst, t.sgst, t.net] };
}
function gstTable(d: { outward: GstSlab[]; inward: GstSlab[] }): Table {
  const slabs = [...new Set([...d.outward, ...d.inward].map(s => s.gstPct))].sort((a, b) => a - b);
  const rows = slabs.map(g => {
    const o = d.outward.find(s => s.gstPct === g), i = d.inward.find(s => s.gstPct === g);
    return [`${g}%`, o?.taxable ?? 0, o?.gst ?? 0, i?.taxable ?? 0, i?.gst ?? 0, r2((o?.gst ?? 0) - (i?.gst ?? 0))];
  });
  return { head: ["GST Slab", "Sales taxable", "Output GST", "Purchase taxable", "Input GST", "Net GST"], rows, right: [1, 2, 3, 4, 5],
           foot: ["Total", r2(sum(rows, 1)), r2(sum(rows, 2)), r2(sum(rows, 3)), r2(sum(rows, 4)), r2(sum(rows, 5))] };
}
function valuationTable(d: StockItem[]): Table {
  const rows = d.map(i => [i.name, i.pack, i.company, fmtStock(i.stockUnits, i.unitsPerPack), i.purchaseValue, i.mrpValue]);
  return { head: ["Item", "Pack", "Company", "Stock", "Value @ P.Rate", "Value @ MRP"], rows, right: [3, 4, 5],
           foot: ["Total", "", `${rows.length} items`, "", r2(sum(rows, 4)), r2(sum(rows, 5))] };
}
function expiryTable(d: ExpiringBatch[]): Table {
  const rows = d.map(b => [b.item?.name ?? "", b.batchNo, fmtExpiry(b.expiry), fmtStock(b.qty, b.item?.unitsPerPack || 1), b.purchaseValue, b.mrpValue]);
  return { head: ["Item", "Batch", "Expiry", "Stock", "Value @ P.Rate", "Value @ MRP"], rows, right: [3, 4, 5],
           foot: ["Total", "", "", "", r2(sum(rows, 4)), r2(sum(rows, 5))] };
}

export default function Reports() {
  const [report, setReport] = useState<Report>("sales");
  const [preset, setPreset] = useState<DatePreset>("this_month");
  const [range, setRange] = useState(() => getDateRange("this_month"));
  const [table, setTable] = useState<Table | null>(null);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);

  useEffect(() => {
    let live = true;
    const p = { from: range.from.toISOString(), to: range.to.toISOString() };
    const load: Promise<Table> =
      report === "sales" ? pharmacyService.getSales({ ...p, limit: REPORT_LIMIT }).then(salesTable)
      : report === "purchases" ? pharmacyService.getPurchases({ ...p, limit: REPORT_LIMIT }).then(purchasesTable)
      : report === "gst" ? pharmacyService.getGst(p).then(gstTable)
      : report === "valuation" ? pharmacyService.getStock().then(valuationTable)
      : pharmacyService.getExpiring(90).then(expiryTable);
    const t = setTimeout(() => setLoading(true), 0);
    load.then(tb => { if (live) { setTable(tb); setPage(0); } })
      .catch(() => toast.error("Could not load report"))
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; clearTimeout(t); };
  }, [report, range]);

  const meta = REPORTS.find(r => r.id === report)!;
  const fmt = (v: Cell, i: number) => (typeof v === "number" && table?.right.includes(i) ? inr(v) : v);
  const exportData = table ? [...table.rows, ...(table.foot ? [table.foot] : [])]
    .map(r => Object.fromEntries(table.head.map((h, i) => [h, r[i]]))) : [];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-gray-800">Pharmacy Reports</h1>
        <p className="text-xs text-gray-500">Returns are shown as negative amounts.</p>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {REPORTS.map(r => (
          <button key={r.id} onClick={() => setReport(r.id)}
            className={`h-8 px-3 text-xs rounded-md border font-medium ${report === r.id ? "bg-red-600 text-white border-red-600" : "bg-white hover:bg-gray-50"}`}>
            {r.label}
          </button>
        ))}
      </div>
      {meta.dated && <DatePresetFilter value={preset} onChange={(p, rg) => { setPreset(p); setRange(rg); }} />}
      <div className="flex justify-end">
        <ExportExcelButton data={exportData} filename={`pharmacy-${report}`} disabled={!table?.rows.length} />
      </div>
      <div className="border rounded-md bg-white overflow-auto">
        {loading || !table ? <div className="py-10 text-center text-gray-400 text-sm">Loading…</div> : (
          <table className="w-full text-xs">
            <thead><tr className="bg-gray-50 border-b text-gray-600">
              {table.head.map((h, i) => <th key={h} className={`px-3 py-2 font-medium ${table.right.includes(i) ? "text-right" : "text-left"}`}>{h}</th>)}
            </tr></thead>
            <tbody>
              {table.rows.length === 0 && <tr><td colSpan={table.head.length} className="px-3 py-10 text-center text-gray-400">No data for this period</td></tr>}
              {table.rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((r, ri) => (
                <tr key={ri} className="border-b last:border-0 hover:bg-gray-50">
                  {r.map((v, i) => <td key={i} className={`px-3 py-1.5 ${table.right.includes(i) ? "text-right" : ""} ${typeof v === "number" && v < 0 ? "text-orange-700" : ""}`}>{fmt(v, i)}</td>)}
                </tr>
              ))}
            </tbody>
            {table.foot && table.rows.length > 0 && (
              <tfoot><tr className="bg-gray-50 border-t-2 font-semibold">
                {table.foot.map((v, i) => <td key={i} className={`px-3 py-2 ${table.right.includes(i) ? "text-right" : ""}`}>{fmt(v, i)}</td>)}
              </tr></tfoot>
            )}
          </table>
        )}
        {table && !loading && <Pager page={page} pageSize={PAGE_SIZE} total={table.rows.length} onPage={setPage} />}
      </div>
      {table && !loading && table.total !== undefined && table.total > table.rows.length && (
        <p className="text-xs text-amber-700">
          Showing the latest {table.rows.length.toLocaleString("en-IN")} of {table.total.toLocaleString("en-IN")} entries. The totals row covers all of them; pick a shorter period to list and export every entry.
        </p>
      )}
    </div>
  );
}
