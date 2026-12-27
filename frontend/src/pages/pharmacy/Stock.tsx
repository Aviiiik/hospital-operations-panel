// src/pages/pharmacy/Stock.tsx — live stock by item (expand for batches), low stock, expiring.
import { Fragment, useEffect, useState } from "react";
import { toast } from "sonner";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Input } from "@/components/ui/input";
import ExportExcelButton from "@/components/ExportExcelButton";
import Pager from "@/components/pharmacy/Pager";
import pharmacyService, {
  expiryStatus, fmtExpiry, fmtStock, inr, type ExpiringBatch, type PharmaItem, type StockItem,
} from "@/services/pharmacyService";

type Tab = "stock" | "low" | "expiry";
const PAGE_SIZE = 100;
const EXPIRY_WINDOWS = [{ label: "Expired", days: 0 }, { label: "30 days", days: 30 }, { label: "60 days", days: 60 }, { label: "90 days", days: 90 }];

export default function Stock() {
  const [tab, setTab] = useState<Tab>("stock");
  const [q, setQ] = useState("");
  const [showZero, setShowZero] = useState(false);
  const [stock, setStock] = useState<StockItem[]>([]);
  const [low, setLow] = useState<PharmaItem[]>([]);
  const [expiring, setExpiring] = useState<ExpiringBatch[]>([]);
  const [days, setDays] = useState(90);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(0);
  // Back to page 1 whenever the list being shown changes.
  const viewKey = `${tab}|${q}|${showZero}|${days}`;
  const [prevView, setPrevView] = useState(viewKey);
  if (prevView !== viewKey) { setPrevView(viewKey); setPage(0); }
  const slice = <T,>(rows: T[]) => rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      setLoading(true);
      const p = tab === "stock"
        ? pharmacyService.getStock({ q: q.trim() || undefined, all: showZero }).then(d => { if (live) setStock(d); })
        : tab === "low"
          ? pharmacyService.getLowStock().then(d => { if (live) setLow(d); })
          : pharmacyService.getExpiring(days).then(d => { if (live) setExpiring(d); });
      p.catch(() => toast.error("Could not load stock")).finally(() => { if (live) setLoading(false); });
    }, q ? 250 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [tab, q, showZero, days]);

  const toggle = (id: string) => setOpen(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const totalP = stock.reduce((s, i) => s + i.purchaseValue, 0);
  const totalM = stock.reduce((s, i) => s + i.mrpValue, 0);
  const shownExpiring = days === 0 ? expiring.filter(b => expiryStatus(b.expiry) === "expired") : expiring;

  const exportRows = tab === "stock"
    ? stock.map(i => ({ Item: i.name, Pack: i.pack, Company: i.company, Rack: i.rack, Stock: fmtStock(i.stockUnits, i.unitsPerPack),
        Units: i.stockUnits, "Nearest Expiry": fmtExpiry(i.nearestExpiry), "Value @ P.Rate": i.purchaseValue, "Value @ MRP": i.mrpValue }))
    : tab === "low"
      ? low.map(i => ({ Item: i.name, Pack: i.pack, Company: i.company, Stock: fmtStock(i.stockUnits, i.unitsPerPack), "Min (packs)": i.minStock }))
      : shownExpiring.map(b => ({ Item: b.item?.name ?? "", Batch: b.batchNo, Expiry: fmtExpiry(b.expiry),
          Stock: fmtStock(b.qty, b.item?.unitsPerPack || 1), "Value @ P.Rate": b.purchaseValue, "Value @ MRP": b.mrpValue }));

  const tabBtn = (t: Tab, label: string) => (
    <button onClick={() => setTab(t)}
      className={`px-3 py-1.5 rounded-md font-medium ${tab === t ? "bg-red-600 text-white" : "text-gray-600 hover:bg-gray-50"}`}>{label}</button>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between flex-wrap gap-2">
        <div>
          <h1 className="text-xl font-bold text-gray-800">Stock</h1>
          <p className="text-xs text-gray-500">Stock is shown as packs + loose units.</p>
        </div>
        <div className="flex rounded-lg border bg-white p-0.5 text-xs">
          {tabBtn("stock", "All stock")}{tabBtn("low", "Low stock")}{tabBtn("expiry", "Expiring")}
        </div>
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        {tab === "stock" && (
          <>
            <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search item, code or salt…" className="h-8 text-xs max-w-xs" />
            <label className="flex items-center gap-1.5 text-xs text-gray-600">
              <input type="checkbox" checked={showZero} onChange={e => setShowZero(e.target.checked)} /> Include zero stock
            </label>
            {showZero && !q.trim() && <span className="text-[11px] text-amber-700">Type a search to list items with no stock</span>}
          </>
        )}
        {tab === "expiry" && (
          <div className="flex gap-1.5">
            {EXPIRY_WINDOWS.map(w => (
              <button key={w.days} onClick={() => setDays(w.days)}
                className={`h-8 px-3 text-xs rounded-md border ${days === w.days ? "bg-gray-900 text-white" : "bg-white hover:bg-gray-50"}`}>{w.label}</button>
            ))}
          </div>
        )}
        <ExportExcelButton data={exportRows} filename={`pharmacy-${tab}`} disabled={!exportRows.length} />
        {tab === "stock" && (
          <div className="ml-auto text-xs text-gray-500 flex gap-4">
            <span>{stock.length} items</span>
            <span>Value @ P.Rate: <b className="text-gray-800">₹ {inr(totalP)}</b></span>
            <span>Value @ MRP: <b className="text-gray-800">₹ {inr(totalM)}</b></span>
          </div>
        )}
      </div>

      <div className="border rounded-md bg-white overflow-auto">
        {loading ? <div className="py-10 text-center text-gray-400 text-sm">Loading…</div> : tab === "stock" ? (
          <table className="w-full text-xs">
            <thead><tr className="bg-gray-50 border-b text-gray-600 text-left">
              <th className="w-8" /><th className="px-3 py-2 font-medium">Item</th><th className="px-3 py-2 font-medium">Pack</th>
              <th className="px-3 py-2 font-medium">Company</th><th className="px-3 py-2 font-medium">Rack</th>
              <th className="px-3 py-2 font-medium text-right">Stock</th><th className="px-3 py-2 font-medium">Nearest Exp</th>
              <th className="px-3 py-2 font-medium text-right">Value @ P.Rate</th><th className="px-3 py-2 font-medium text-right">Value @ MRP</th>
            </tr></thead>
            <tbody>
              {stock.length === 0 && <tr><td colSpan={9} className="px-3 py-10 text-center text-gray-400">No stock. Enter a purchase to add stock.</td></tr>}
              {slice(stock).map(i => {
                const isOpen = open.has(i._id);
                const st = i.nearestExpiry ? expiryStatus(i.nearestExpiry) : "ok";
                const isLow = i.minStock > 0 && i.stockUnits / (i.unitsPerPack || 1) < i.minStock;
                return (
                  <Fragment key={i._id}>
                    <tr className="border-b hover:bg-gray-50 cursor-pointer" onClick={() => toggle(i._id)}>
                      <td className="pl-3 text-gray-400">{i.batches.length > 0 && (isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />)}</td>
                      <td className="px-3 py-2 font-medium">{i.name}{!i.isActive && <span className="ml-1 text-gray-400">(inactive)</span>}</td>
                      <td className="px-3 py-2">{i.pack}</td><td className="px-3 py-2">{i.company}</td><td className="px-3 py-2">{i.rack}</td>
                      <td className={`px-3 py-2 text-right font-mono ${isLow ? "text-red-600 font-semibold" : ""}`}>{fmtStock(i.stockUnits, i.unitsPerPack)}</td>
                      <td className={`px-3 py-2 ${st === "expired" ? "text-red-600 font-semibold" : st === "near" ? "text-amber-700 font-semibold" : ""}`}>{fmtExpiry(i.nearestExpiry)}</td>
                      <td className="px-3 py-2 text-right">{inr(i.purchaseValue)}</td><td className="px-3 py-2 text-right">{inr(i.mrpValue)}</td>
                    </tr>
                    {isOpen && i.batches.map(b => {
                      const bs = expiryStatus(b.expiry);
                      return (
                        <tr key={b._id} className={`border-b text-gray-600 ${bs === "expired" ? "bg-red-50" : bs === "near" ? "bg-amber-50" : "bg-gray-50/50"}`}>
                          <td /><td className="px-3 py-1.5 pl-8 font-mono" colSpan={4}>Batch {b.batchNo} · MRP {inr(b.mrp)} · P.Rate {inr(b.pRate)}</td>
                          <td className="px-3 py-1.5 text-right font-mono">{fmtStock(b.qty, i.unitsPerPack)}</td>
                          <td className="px-3 py-1.5">{fmtExpiry(b.expiry)}</td>
                          <td className="px-3 py-1.5 text-right">{inr(b.qty / (i.unitsPerPack || 1) * b.pRate)}</td>
                          <td className="px-3 py-1.5 text-right">{inr(b.qty / (i.unitsPerPack || 1) * b.mrp)}</td>
                        </tr>
                      );
                    })}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        ) : tab === "low" ? (
          <table className="w-full text-xs">
            <thead><tr className="bg-gray-50 border-b text-gray-600 text-left">
              <th className="px-3 py-2 font-medium">Item</th><th className="px-3 py-2 font-medium">Pack</th><th className="px-3 py-2 font-medium">Company</th>
              <th className="px-3 py-2 font-medium text-right">Stock</th><th className="px-3 py-2 font-medium text-right">Min (packs)</th>
            </tr></thead>
            <tbody>
              {low.length === 0 && <tr><td colSpan={5} className="px-3 py-10 text-center text-gray-400">Nothing below its minimum level. Set “Min stock” on items to use this list.</td></tr>}
              {slice(low).map(i => (
                <tr key={i._id} className="border-b last:border-0">
                  <td className="px-3 py-2 font-medium">{i.name}</td><td className="px-3 py-2">{i.pack}</td><td className="px-3 py-2">{i.company}</td>
                  <td className="px-3 py-2 text-right font-mono text-red-600 font-semibold">{fmtStock(i.stockUnits, i.unitsPerPack)}</td>
                  <td className="px-3 py-2 text-right">{i.minStock}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-xs">
            <thead><tr className="bg-gray-50 border-b text-gray-600 text-left">
              <th className="px-3 py-2 font-medium">Item</th><th className="px-3 py-2 font-medium">Batch</th><th className="px-3 py-2 font-medium">Expiry</th>
              <th className="px-3 py-2 font-medium">Rack</th><th className="px-3 py-2 font-medium text-right">Stock</th>
              <th className="px-3 py-2 font-medium text-right">Value @ P.Rate</th><th className="px-3 py-2 font-medium text-right">Value @ MRP</th>
            </tr></thead>
            <tbody>
              {shownExpiring.length === 0 && <tr><td colSpan={7} className="px-3 py-10 text-center text-gray-400">No batches in this window</td></tr>}
              {slice(shownExpiring).map(b => {
                const bs = expiryStatus(b.expiry);
                return (
                  <tr key={b._id} className={`border-b last:border-0 ${bs === "expired" ? "bg-red-50" : ""}`}>
                    <td className="px-3 py-2 font-medium">{b.item?.name}</td><td className="px-3 py-2 font-mono">{b.batchNo}</td>
                    <td className={`px-3 py-2 font-semibold ${bs === "expired" ? "text-red-600" : "text-amber-700"}`}>{fmtExpiry(b.expiry)}{bs === "expired" && " · expired"}</td>
                    <td className="px-3 py-2">{b.item?.rack}</td>
                    <td className="px-3 py-2 text-right font-mono">{fmtStock(b.qty, b.item?.unitsPerPack || 1)}</td>
                    <td className="px-3 py-2 text-right">{inr(b.purchaseValue)}</td><td className="px-3 py-2 text-right">{inr(b.mrpValue)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {!loading && (
          <Pager page={page} pageSize={PAGE_SIZE} onPage={setPage}
            total={tab === "stock" ? stock.length : tab === "low" ? low.length : shownExpiring.length} />
        )}
      </div>
    </div>
  );
}
