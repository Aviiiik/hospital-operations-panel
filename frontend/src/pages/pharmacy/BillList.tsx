// src/pages/pharmacy/BillList.tsx — sale bills and purchase entries: find, reprint, edit, return, delete.
// Paged server-side (50 per page); the totals strip covers the whole filtered range.
import { useEffect, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Pencil, Printer, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useConfirm } from "@/components/ui/confirm-dialog";
import DatePresetFilter, { getDateRange, type DatePreset } from "@/components/DatePresetFilter";
import ExportExcelButton from "@/components/ExportExcelButton";
import Pager from "@/components/pharmacy/Pager";
import { useAuth } from "@/contexts/AuthContext";
import { printPharmacyBillList, printPharmacyPurchase, printPharmacySale } from "@/lib/pharmacyPrint";
import pharmacyService, {
  REPORT_LIMIT, apiError, fmtDate, inr, type ListSummary, type PurchaseHeader, type SaleHeader,
} from "@/services/pharmacyService";

type Tab = "sales" | "purchases";
const PAGE_SIZE = 50;

export default function BillList() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get("tab") === "purchases" ? "purchases" : "sales";
  const { user } = useAuth();
  const isAdmin = user?.role.toLowerCase() === "admin";
  const { confirm, ConfirmDialog } = useConfirm();

  const [preset, setPreset] = useState<DatePreset>("today");
  const [range, setRange] = useState(() => getDateRange("today"));
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const [sales, setSales] = useState<SaleHeader[]>([]);
  const [purchases, setPurchases] = useState<PurchaseHeader[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<ListSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [reload, setReload] = useState(0);
  const [printing, setPrinting] = useState<string | null>(null);

  // Filters changed → back to the first page (adjusting state during render).
  const filterKey = `${tab}|${range.from.toISOString()}|${range.to.toISOString()}|${q}`;
  const [prevKey, setPrevKey] = useState(filterKey);
  if (prevKey !== filterKey) { setPrevKey(filterKey); setPage(0); }

  useEffect(() => {
    let live = true;
    const p = {
      from: range.from.toISOString(), to: range.to.toISOString(), q: q.trim() || undefined,
      skip: page * PAGE_SIZE, limit: PAGE_SIZE,
    };
    const t = setTimeout(() => {
      setLoading(true);
      const req = tab === "sales"
        ? pharmacyService.getSales(p).then(d => { if (live) { setSales(d.rows); setTotal(d.total); setSummary(d.summary); } })
        : pharmacyService.getPurchases(p).then(d => { if (live) { setPurchases(d.rows); setTotal(d.total); setSummary(d.summary); } });
      req.catch(() => toast.error("Could not load bills")).finally(() => { if (live) setLoading(false); });
    }, q ? 250 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [tab, range, q, page, reload]);

  // F2 → new bill of the visible kind.
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === "F2") { e.preventDefault(); navigate(tab === "sales" ? "/pharmacy/sale" : "/pharmacy/purchase"); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [tab, navigate]);

  // Range totals (all pages), returns subtracted.
  const signed = (s: ListSummary) => (s.type === "return" ? -s.net : s.net);
  const netTotal = summary.reduce((a, s) => a + signed(s), 0);
  const byMode = summary.filter(s => s.type === "sale").reduce<Record<string, number>>((m, s) => {
    const k = s.paymentMode ?? "cash"; m[k] = (m[k] || 0) + s.net; return m;
  }, {});

  // List rows carry no item lines, so print fetches the full bill first.
  async function print(s: SaleHeader) {
    setPrinting(s._id);
    try { printPharmacySale(await pharmacyService.getSale(s._id)); }
    catch (err) { toast.error(apiError(err, "Could not load bill")); }
    finally { setPrinting(null); }
  }

  async function printPurchase(p: PurchaseHeader) {
    setPrinting(p._id);
    try { printPharmacyPurchase(await pharmacyService.getPurchase(p._id)); }
    catch (err) { toast.error(apiError(err, "Could not load entry")); }
    finally { setPrinting(null); }
  }

  // Print the whole filtered list for the period (all pages, up to 5,000 rows).
  async function printList() {
    setPrinting("list");
    const p = { from: range.from.toISOString(), to: range.to.toISOString(), q: q.trim() || undefined, limit: REPORT_LIMIT };
    const period = `${fmtDate(range.from)} – ${fmtDate(range.to)}${q.trim() ? ` · “${q.trim()}”` : ""}`;
    try {
      const d = tab === "sales" ? await pharmacyService.getSales(p) : await pharmacyService.getPurchases(p);
      printPharmacyBillList(tab, d.rows, d.summary, period, d.total);
    } catch (err) { toast.error(apiError(err, "Could not load bills")); }
    finally { setPrinting(null); }
  }

  async function delSale(s: SaleHeader) {
    if (!(await confirm({
      title: `Delete ${s.billNo}?`,
      description: s.type === "return" ? "The returned units will be taken out of stock again." : "Its items go back into stock.",
      confirmText: "Delete", destructive: true,
    }))) return;
    try { await pharmacyService.deleteSale(s._id); toast.success("Deleted"); setReload(x => x + 1); }
    catch (err) { toast.error(apiError(err, "Delete failed")); }
  }
  async function delPurchase(p: PurchaseHeader) {
    if (!(await confirm({
      title: `Delete ${p.entryNo}?`,
      description: p.type === "return" ? "The units go back into stock." : "Its units are removed from stock (refused if already sold).",
      confirmText: "Delete", destructive: true,
    }))) return;
    try { await pharmacyService.deletePurchase(p._id); toast.success("Deleted"); setReload(x => x + 1); }
    catch (err) { toast.error(apiError(err, "Delete failed")); }
  }

  const exportRows = tab === "sales"
    ? sales.map(s => ({
        "Bill No": s.billNo, Type: s.type, Date: fmtDate(s.billDate), Patient: s.patientName, Mobile: s.phone,
        Doctor: s.doctor, Payment: s.paymentMode, Items: s.itemCount, Gross: s.gross,
        Discount: s.itemDiscount + s.billDiscount, Taxable: s.taxable, CGST: s.cgst, SGST: s.sgst, Net: s.net,
      }))
    : purchases.map(p => ({
        "Entry No": p.entryNo, Type: p.type, Date: fmtDate(p.invoiceDate), Supplier: p.supplierName,
        "Invoice No": p.invoiceNo, Items: p.itemCount, Taxable: p.taxable, CGST: p.cgst, SGST: p.sgst, Net: p.net,
      }));

  const actionBtn = "p-1 rounded hover:bg-gray-100 disabled:opacity-40";

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold text-gray-800">Pharmacy Bills</h1>
          <p className="text-xs text-gray-500">Find, reprint, edit or return a bill. F2 starts a new one.</p>
        </div>
        <div className="flex rounded-lg border bg-white p-0.5 text-xs">
          {(["sales", "purchases"] as Tab[]).map(t => (
            <button key={t} onClick={() => setParams(t === "sales" ? {} : { tab: t })}
              className={`px-3 py-1.5 rounded-md font-medium ${tab === t ? "bg-red-600 text-white" : "text-gray-600 hover:bg-gray-50"}`}>
              {t === "sales" ? "Sales" : "Purchases"}
            </button>
          ))}
        </div>
      </div>

      <DatePresetFilter value={preset} onChange={(p, r) => { setPreset(p); setRange(r); }} />

      <div className="flex items-center gap-3 flex-wrap">
        <Input value={q} onChange={e => setQ(e.target.value)} className="h-8 text-xs max-w-xs"
          placeholder={tab === "sales" ? "Bill no, patient, mobile, doctor…" : "Entry no, invoice no, supplier…"} />
        <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={printList} disabled={!total || printing === "list"}>
          <Printer className="h-3.5 w-3.5" /> {printing === "list" ? "Preparing…" : "Print list"}
        </Button>
        <ExportExcelButton data={exportRows} filename={`pharmacy-${tab}`} label="Export page" disabled={!exportRows.length} />
        <div className="ml-auto flex gap-4 text-xs">
          {tab === "sales" && Object.entries(byMode).map(([m, v]) => (
            <span key={m} className="text-gray-500 uppercase">{m}: <b className="text-gray-800">₹ {inr(v)}</b></span>
          ))}
          <span className="text-gray-500">
            {total.toLocaleString("en-IN")} {tab === "sales" ? "bills" : "entries"} · Net {tab === "sales" ? "sales" : "purchases"}:{" "}
            <b className={`text-sm ${tab === "sales" ? "text-blue-700" : "text-emerald-700"}`}>₹ {inr(netTotal)}</b>
          </span>
        </div>
      </div>

      <div className="border rounded-md bg-white overflow-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-gray-50 border-b text-gray-600 text-left">
              <th className="px-3 py-2 font-medium">{tab === "sales" ? "Bill No" : "Entry No"}</th>
              <th className="px-3 py-2 font-medium">Date</th>
              <th className="px-3 py-2 font-medium">{tab === "sales" ? "Patient" : "Supplier"}</th>
              <th className="px-3 py-2 font-medium">{tab === "sales" ? "Doctor" : "Invoice No"}</th>
              {tab === "sales" && <th className="px-3 py-2 font-medium">Payment</th>}
              <th className="px-3 py-2 font-medium text-right">Items</th>
              <th className="px-3 py-2 font-medium text-right">GST</th>
              <th className="px-3 py-2 font-medium text-right">Net</th>
              <th className="px-3 py-2 font-medium text-center w-32">Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={9} className="px-3 py-10 text-center text-gray-400">Loading…</td></tr>
            ) : tab === "sales" ? (
              sales.length === 0 ? <tr><td colSpan={9} className="px-3 py-10 text-center text-gray-400">No bills in this period</td></tr>
              : sales.map(s => (
                <tr key={s._id} className="border-b last:border-0 hover:bg-gray-50">
                  <td className="px-3 py-2 font-mono font-semibold">
                    {s.billNo}
                    {s.type === "return" && <Badge className="ml-2 bg-orange-100 text-orange-700 hover:bg-orange-100 text-[10px]">Return{s.againstBillNo ? ` · ${s.againstBillNo}` : ""}</Badge>}
                  </td>
                  <td className="px-3 py-2">{fmtDate(s.billDate)}</td>
                  <td className="px-3 py-2">{s.patientName || "CASH"}{s.phone && <span className="text-gray-400"> · {s.phone}</span>}</td>
                  <td className="px-3 py-2">{s.doctor}</td>
                  <td className="px-3 py-2 uppercase">{s.paymentMode}</td>
                  <td className="px-3 py-2 text-right">{s.itemCount}</td>
                  <td className="px-3 py-2 text-right">{inr(s.cgst + s.sgst)}</td>
                  <td className={`px-3 py-2 text-right font-semibold ${s.type === "return" ? "text-orange-700" : ""}`}>
                    {s.type === "return" ? "− " : ""}{inr(s.net)}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-center gap-1">
                      <button className={`${actionBtn} text-gray-600`} title="Print" disabled={printing === s._id} onClick={() => print(s)}><Printer className="h-3.5 w-3.5" /></button>
                      <button className={`${actionBtn} text-blue-600`} title="Edit" onClick={() => navigate(`/pharmacy/sale?edit=${s._id}`)}><Pencil className="h-3.5 w-3.5" /></button>
                      {s.type === "sale" && (
                        <button className={`${actionBtn} text-orange-600`} title="Return items" onClick={() => navigate(`/pharmacy/sale?return=${s._id}`)}><Undo2 className="h-3.5 w-3.5" /></button>
                      )}
                      {isAdmin && <button className={`${actionBtn} text-red-500`} title="Delete" onClick={() => delSale(s)}><Trash2 className="h-3.5 w-3.5" /></button>}
                    </div>
                  </td>
                </tr>
              ))
            ) : (
              purchases.length === 0 ? <tr><td colSpan={9} className="px-3 py-10 text-center text-gray-400">No purchase entries in this period</td></tr>
              : purchases.map(p => (
                <tr key={p._id} className="border-b last:border-0 hover:bg-gray-50">
                  <td className="px-3 py-2 font-mono font-semibold">
                    {p.entryNo}
                    {p.type === "return" && <Badge className="ml-2 bg-orange-100 text-orange-700 hover:bg-orange-100 text-[10px]">Return</Badge>}
                  </td>
                  <td className="px-3 py-2">{fmtDate(p.invoiceDate)}</td>
                  <td className="px-3 py-2">{p.supplierName}</td>
                  <td className="px-3 py-2 font-mono">{p.invoiceNo}</td>
                  <td className="px-3 py-2 text-right">{p.itemCount}</td>
                  <td className="px-3 py-2 text-right">{inr(p.cgst + p.sgst)}</td>
                  <td className={`px-3 py-2 text-right font-semibold ${p.type === "return" ? "text-orange-700" : ""}`}>
                    {p.type === "return" ? "− " : ""}{inr(p.net)}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-center gap-1">
                      <button className={`${actionBtn} text-gray-600`} title="Print" disabled={printing === p._id} onClick={() => printPurchase(p)}><Printer className="h-3.5 w-3.5" /></button>
                      <button className={`${actionBtn} text-blue-600`} title="Edit" onClick={() => navigate(`/pharmacy/purchase?edit=${p._id}`)}><Pencil className="h-3.5 w-3.5" /></button>
                      {p.type === "purchase" && (
                        <button className={`${actionBtn} text-orange-600`} title="Return to supplier" onClick={() => navigate(`/pharmacy/purchase?return=${p._id}`)}><Undo2 className="h-3.5 w-3.5" /></button>
                      )}
                      {isAdmin && <button className={`${actionBtn} text-red-500`} title="Delete" onClick={() => delPurchase(p)}><Trash2 className="h-3.5 w-3.5" /></button>}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
        <Pager page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} disabled={loading} />
      </div>
      <ConfirmDialog />
    </div>
  );
}
