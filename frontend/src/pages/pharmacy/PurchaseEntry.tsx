// src/pages/pharmacy/PurchaseEntry.tsx — supplier invoice entry (adds stock)
// and purchase return (sends stock back). Same keyboard grid as the sale bill.
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Printer, RotateCcw, Save, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useConfirm } from "@/components/ui/confirm-dialog";
import ItemSearchCell from "@/components/pharmacy/ItemSearchCell";
import BatchPicker from "@/components/pharmacy/BatchPicker";
import KeyHints from "@/components/pharmacy/KeyHints";
import { calcPurchase } from "@/components/pharmacy/gstCalc";
import { focusCell, focusNextInRow, normalizeExpiry, parseCell } from "@/components/pharmacy/gridNav";
import { printPharmacyPurchase } from "@/lib/pharmacyPrint";
import pharmacyService, {
  apiError, fmtExpiry, inr, istDateInput,
  type PharmaBatch, type PharmaItem, type PharmaPurchase, type PharmaSupplier, type PurchaseInput,
} from "@/services/pharmacyService";

interface Row {
  key: number;
  item: PharmaItem | null;
  batchNo: string;
  expiry: string;   // MM/YY
  qty: string;
  free: string;
  pRate: string;
  mrp: string;
  discPct: string;
  gstPct: string;
}

const COL = { item: 0, batch: 1, exp: 2, qty: 3, free: 4, pRate: 5, mrp: 6, disc: 7, gst: 8 } as const;
const LAST_COL = COL.gst;
const GST_SLABS = ["0", "5", "12", "18", "28"];

let rowSeq = 1;
const blankRow = (): Row => ({
  key: rowSeq++, item: null, batchNo: "", expiry: "", qty: "", free: "", pRate: "", mrp: "", discPct: "", gstPct: "",
});
const n = (s: string) => Number(s) || 0;

function rowsFromPurchase(p: PharmaPurchase): Row[] {
  return p.items.map(r => ({
    key: rowSeq++,
    item: {
      _id: r.item, code: "", name: r.itemName, company: "", salt: "", hsn: r.hsn, gstPct: r.gstPct, pack: r.pack,
      unitsPerPack: r.unitsPerPack, rack: "", minStock: 0, schedule: "", defaultMrp: r.mrp, isActive: true,
      stockUnits: 0, sellableUnits: 0,
    } as PharmaItem,
    batchNo: r.batchNo, expiry: fmtExpiry(r.expiry),
    qty: String(r.qty), free: r.free ? String(r.free) : "", pRate: String(r.pRate), mrp: String(r.mrp),
    discPct: r.discPct ? String(r.discPct) : "", gstPct: String(r.gstPct),
  }));
}

export default function PurchaseEntry() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const editId = params.get("edit");
  const returnOf = params.get("return");
  const isReturnMode = params.get("type") === "return" || !!returnOf;
  const { confirm, ConfirmDialog } = useConfirm();

  const [suppliers, setSuppliers] = useState<PharmaSupplier[]>([]);
  const [supplier, setSupplier] = useState("");
  const [invoiceNo, setInvoiceNo] = useState("");
  const [invoiceDate, setInvoiceDate] = useState(istDateInput(new Date()));
  const [rows, setRows] = useState<Row[]>(() => [blankRow()]);
  const [entryNo, setEntryNo] = useState("");
  const [editing, setEditing] = useState<PharmaPurchase | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pickerRow, setPickerRow] = useState<number | null>(null);

  const gridRef = useRef<HTMLDivElement>(null);
  const supplierRef = useRef<HTMLSelectElement>(null);
  const invoiceRef = useRef<HTMLInputElement>(null);
  const dateRef = useRef<HTMLInputElement>(null);

  const type: "purchase" | "return" = editing ? editing.type : isReturnMode ? "return" : "purchase";
  const isReturn = type === "return";

  useEffect(() => {
    pharmacyService.getSuppliers().then(setSuppliers).catch(() => toast.error("Could not load suppliers"));
  }, []);

  useEffect(() => {
    let live = true;
    const fill = (p: PharmaPurchase, asReturn: boolean) => {
      setSupplier(p.supplier ?? "");
      setInvoiceNo(asReturn ? "" : p.invoiceNo);
      setInvoiceDate(istDateInput(asReturn ? new Date() : p.invoiceDate));
      setRows([...rowsFromPurchase(p), blankRow()]);
    };
    if (editId) {
      pharmacyService.getPurchase(editId).then(p => {
        if (!live) return;
        setEditing(p); setEntryNo(p.entryNo); fill(p, false); setDirty(false);
      }).catch(err => toast.error(apiError(err, "Could not load entry")));
    } else {
      setEditing(null); setSupplier(""); setInvoiceNo(""); setInvoiceDate(istDateInput(new Date()));
      setRows([blankRow()]); setDirty(false);
      pharmacyService.nextBillNo(isReturnMode ? "purchase-return" : "purchase")
        .then(no => { if (live) setEntryNo(no); }).catch(() => {});
      if (returnOf) {
        pharmacyService.getPurchase(returnOf).then(p => { if (live) { fill(p, true); setDirty(true); } })
          .catch(err => toast.error(apiError(err, "Could not load entry")));
      }
    }
    setTimeout(() => supplierRef.current?.focus(), 50);
    return () => { live = false; };
  }, [editId, returnOf, isReturnMode]);

  const filled = rows.filter(r => r.item);
  const calc = useMemo(() => calcPurchase(rows.filter(r => r.item).map(r => ({
    qty: n(r.qty), pRate: n(r.pRate), discPct: n(r.discPct), gstPct: n(r.gstPct),
  }))), [rows]);
  const totalByKey = new Map<number, number>();
  filled.forEach((r, i) => totalByKey.set(r.key, calc.items[i]?.total ?? 0));
  const unitsAdded = filled.reduce((s, r) => s + (n(r.qty) + n(r.free)) * (r.item?.unitsPerPack || 1), 0);

  const updateRow = (idx: number, patch: Partial<Row>) => {
    setRows(rs => rs.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
    setDirty(true);
  };
  const removeRow = (idx: number) => {
    setRows(rs => { const next = rs.filter((_, i) => i !== idx); return next.length ? next : [blankRow()]; });
    setDirty(true);
    setTimeout(() => focusCell(gridRef.current, Math.max(0, idx - 1), COL.item), 0);
  };
  const goToRow = (idx: number) => {
    if (idx >= rows.length) { setRows(rs => [...rs, blankRow()]); setTimeout(() => focusCell(gridRef.current, idx, COL.item), 0); }
    else focusCell(gridRef.current, idx, COL.item);
  };

  async function onItemSelected(idx: number, item: PharmaItem) {
    updateRow(idx, {
      item, gstPct: String(item.gstPct ?? 0), mrp: item.defaultMrp ? String(item.defaultMrp) : "",
      batchNo: "", expiry: "", pRate: "",
    });
    if (isReturn) { setPickerRow(idx); return; }
    setTimeout(() => focusCell(gridRef.current, idx, COL.batch), 0);
    // Prefill rates from the item's most recent batch.
    try {
      const bs = await pharmacyService.getItemBatches(item._id, true);
      const last = bs[bs.length - 1];
      if (last) setRows(rs => rs.map((r, i) => (i === idx && r.item?._id === item._id && !r.pRate
        ? { ...r, pRate: String(last.pRate || ""), mrp: String(last.mrp || r.mrp) } : r)));
    } catch { /* rates stay blank */ }
  }

  function onBatchPicked(b: PharmaBatch) {
    const idx = pickerRow;
    setPickerRow(null);
    if (idx === null) return;
    updateRow(idx, { batchNo: b.batchNo, expiry: fmtExpiry(b.expiry), pRate: String(b.pRate || ""), mrp: String(b.mrp || "") });
    setTimeout(() => focusCell(gridRef.current, idx, COL.qty), 0);
  }

  function onGridKeyDown(e: React.KeyboardEvent) {
    const cell = parseCell(e.target);
    if (!cell) return;
    const { row, col } = cell;
    const r = rows[row];
    const target = e.target as HTMLInputElement;
    if (e.key === "Delete" && (e.ctrlKey || (col === COL.item && target.value === ""))) { e.preventDefault(); removeRow(row); return; }
    if (e.key === "ArrowDown") { e.preventDefault(); if (row + 1 < rows.length) focusCell(gridRef.current, row + 1, col); return; }
    if (e.key === "ArrowUp")   { e.preventDefault(); if (row > 0) focusCell(gridRef.current, row - 1, col); return; }
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (col === COL.item && !r.item) return void save();          // empty row → done
    if (col === COL.batch && isReturn) { if (r.item) setPickerRow(row); return; }
    if (col === COL.exp) updateRow(row, { expiry: normalizeExpiry(r.expiry) });
    if (!focusNextInRow(gridRef.current, row, col, LAST_COL)) goToRow(row + 1);
  }

  async function save(andPrint = false) {
    if (saving) return;
    if (!supplier) { toast.error("Select a supplier"); supplierRef.current?.focus(); return; }
    const lines = rows.filter(r => r.item);
    if (!lines.length) return toast.error("Add at least one item");
    for (const r of lines) {
      const i = rows.indexOf(r);
      if (!r.batchNo.trim()) { toast.error(`Row ${i + 1}: batch no. is required`); focusCell(gridRef.current, i, COL.batch); return; }
      if (!isReturn && !/^\d{2}\/\d{2}$/.test(normalizeExpiry(r.expiry))) {
        toast.error(`Row ${i + 1}: expiry must be MM/YY`); focusCell(gridRef.current, i, COL.exp); return;
      }
      if (n(r.qty) + n(r.free) <= 0) { toast.error(`Row ${i + 1}: enter a quantity`); focusCell(gridRef.current, i, COL.qty); return; }
    }
    const payload: PurchaseInput = {
      type, supplier, invoiceNo, invoiceDate,
      items: lines.map(r => ({
        item: r.item!._id, batchNo: r.batchNo.trim().toUpperCase(), expiry: normalizeExpiry(r.expiry),
        qty: n(r.qty), free: n(r.free), pRate: n(r.pRate), mrp: n(r.mrp), discPct: n(r.discPct), gstPct: n(r.gstPct),
      })),
    };
    setSaving(true);
    try {
      const saved = editing
        ? await pharmacyService.updatePurchase(editing._id, payload)
        : await pharmacyService.createPurchase(payload);
      toast.success(`${saved.type === "return" ? "Purchase return" : "Purchase"} ${saved.entryNo} saved — ₹ ${inr(saved.net)}`);
      if (andPrint) printPharmacyPurchase(saved);
      startNew(true);
    } catch (err) {
      toast.error(apiError(err, "Save failed"));
    } finally {
      setSaving(false);
    }
  }

  function startNew(force = false) {
    const go = () => {
      setDirty(false);
      if (editId || returnOf) { setParams(isReturnMode && !returnOf ? { type: "return" } : {}); return; }
      setEditing(null); setInvoiceNo(""); setRows([blankRow()]);
      pharmacyService.nextBillNo(isReturn ? "purchase-return" : "purchase").then(setEntryNo).catch(() => {});
      setTimeout(() => supplierRef.current?.focus(), 50);
    };
    if (force || !dirty) return go();
    confirm({ title: "Discard this entry?", description: "Unsaved rows will be lost.", confirmText: "Discard", destructive: true })
      .then(ok => { if (ok) go(); });
  }

  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keyHandler.current = (e: KeyboardEvent) => {
      if (pickerRow !== null) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (e.key === "F2") { e.preventDefault(); startNew(); }
      else if (e.key === "F3") { e.preventDefault(); navigate("/pharmacy/bills?tab=purchases"); }
      else if (e.key === "F10" || (ctrl && e.key.toLowerCase() === "s")) { e.preventDefault(); save(); }
      else if (ctrl && e.key.toLowerCase() === "p") { e.preventDefault(); save(true); }
    };
  });
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const headInput = "h-8 px-2 text-xs border rounded-md bg-white focus:bg-yellow-50 focus:outline-none focus:ring-2 focus:ring-blue-400";
  const cellInput = "w-full h-7 px-1.5 text-xs text-right bg-transparent outline-none focus:bg-yellow-50 focus:ring-1 focus:ring-blue-400 rounded-sm disabled:text-gray-300";
  const enterTo = (next: () => void) => (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); next(); } };

  return (
    <div className="flex flex-col gap-3 h-full min-h-0">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <h1 className={`text-lg font-bold ${isReturn ? "text-orange-700" : "text-gray-800"}`}>
            {isReturn ? "Purchase Return" : "Purchase Entry"}
          </h1>
          <Badge variant="outline" className="font-mono">{entryNo || "…"}</Badge>
          {editing && <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Editing</Badge>}
        </div>
        {!editing && (
          <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5"
            onClick={() => setParams(isReturn ? {} : { type: "return" })}>
            {isReturn ? <RotateCcw className="h-3.5 w-3.5" /> : <Undo2 className="h-3.5 w-3.5" />}
            {isReturn ? "Switch to Purchase" : "Purchase Return"}
          </Button>
        )}
      </div>

      <div className={`grid grid-cols-2 md:grid-cols-6 gap-2 p-3 rounded-lg border ${isReturn ? "bg-orange-50 border-orange-200" : "bg-white"}`}>
        <label className="space-y-0.5 md:col-span-3">
          <span className="text-[10px] font-semibold text-gray-500 uppercase">
            Supplier <Link to="/pharmacy/suppliers" className="ml-1 normal-case font-normal text-blue-600 hover:underline">manage</Link>
          </span>
          <select ref={supplierRef} value={supplier} onChange={e => { setSupplier(e.target.value); setDirty(true); }}
            onKeyDown={enterTo(() => invoiceRef.current?.focus())} className={`${headInput} w-full`}>
            <option value="">— select supplier —</option>
            {suppliers.map(s => <option key={s._id} value={s._id}>{s.name}{s.gstin ? ` · ${s.gstin}` : ""}</option>)}
          </select>
        </label>
        <label className="space-y-0.5 md:col-span-2">
          <span className="text-[10px] font-semibold text-gray-500 uppercase">{isReturn ? "Debit Note / Ref No." : "Invoice No."}</span>
          <input ref={invoiceRef} value={invoiceNo} onChange={e => { setInvoiceNo(e.target.value.toUpperCase()); setDirty(true); }}
            onKeyDown={enterTo(() => dateRef.current?.focus())} className={`${headInput} w-full font-mono`} />
        </label>
        <label className="space-y-0.5">
          <span className="text-[10px] font-semibold text-gray-500 uppercase">{isReturn ? "Date" : "Invoice Date"}</span>
          <input ref={dateRef} type="date" value={invoiceDate} onChange={e => { setInvoiceDate(e.target.value); setDirty(true); }}
            onKeyDown={enterTo(() => focusCell(gridRef.current, 0, COL.item))} className={`${headInput} w-full`} />
        </label>
      </div>

      <div ref={gridRef} onKeyDown={onGridKeyDown} className="flex-1 min-h-[240px] overflow-auto border rounded-lg bg-white">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 z-10">
            <tr className="bg-emerald-700 text-white text-[10px] uppercase tracking-wide">
              <th className="px-2 py-1.5 w-8 text-left">#</th>
              <th className="px-2 py-1.5 text-left min-w-[200px]">Item</th>
              <th className="px-2 py-1.5 text-left w-28">Batch</th>
              <th className="px-2 py-1.5 text-left w-16">Exp</th>
              <th className="px-2 py-1.5 text-right w-14">Qty</th>
              <th className="px-2 py-1.5 text-right w-14">Free</th>
              <th className="px-2 py-1.5 text-right w-20">P.Rate</th>
              <th className="px-2 py-1.5 text-right w-20">MRP</th>
              <th className="px-2 py-1.5 text-right w-14">Disc%</th>
              <th className="px-2 py-1.5 text-right w-14">GST%</th>
              <th className="px-2 py-1.5 text-right w-24">Amount</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, idx) => {
              const margin = n(r.mrp) && n(r.pRate) ? ((n(r.mrp) / (1 + n(r.gstPct) / 100) - n(r.pRate)) / n(r.pRate)) * 100 : null;
              return (
                <tr key={r.key} className="border-b focus-within:bg-emerald-50/60">
                  <td className="px-2 text-gray-400">{idx + 1}</td>
                  <td className="px-1">
                    <ItemSearchCell data-cell={`${idx}:${COL.item}`} value={r.item} onSelect={it => onItemSelected(idx, it)} />
                    {r.item && <div className="px-1.5 text-[10px] text-gray-400">{r.item.pack} · {r.item.unitsPerPack}/pack</div>}
                  </td>
                  <td className="px-1">
                    {isReturn ? (
                      <button type="button" data-cell={`${idx}:${COL.batch}`} disabled={!r.item}
                        onClick={() => r.item && setPickerRow(idx)}
                        className="w-full h-7 px-1.5 text-left font-mono text-xs rounded-sm outline-none focus:bg-yellow-50 focus:ring-1 focus:ring-blue-400 disabled:text-gray-300">
                        {r.batchNo || (r.item ? "select…" : "")}
                      </button>
                    ) : (
                      <input data-cell={`${idx}:${COL.batch}`} disabled={!r.item} value={r.batchNo}
                        onChange={e => updateRow(idx, { batchNo: e.target.value.toUpperCase() })}
                        className={`${cellInput} text-left font-mono uppercase`} />
                    )}
                  </td>
                  <td className="px-1">
                    <input data-cell={`${idx}:${COL.exp}`} disabled={!r.item || isReturn} value={r.expiry} placeholder="MM/YY"
                      onChange={e => updateRow(idx, { expiry: e.target.value })}
                      onBlur={() => r.expiry && updateRow(idx, { expiry: normalizeExpiry(r.expiry) })}
                      className={`${cellInput} text-left`} />
                  </td>
                  {(["qty", "free", "pRate", "mrp", "discPct"] as const).map((f, k) => (
                    <td key={f} className="px-1">
                      <input
                        data-cell={`${idx}:${COL.qty + k}`}
                        disabled={!r.item || (isReturn && f === "mrp")}
                        value={r[f]}
                        inputMode="decimal"
                        onChange={e => updateRow(idx, { [f]: e.target.value.replace(f === "qty" || f === "free" ? /\D/g : /[^\d.]/g, "") })}
                        className={cellInput}
                      />
                      {f === "mrp" && margin !== null && (
                        <div className={`text-right px-1.5 text-[10px] ${margin < 0 ? "text-red-600" : "text-gray-400"}`}>
                          {margin.toFixed(0)}% margin
                        </div>
                      )}
                    </td>
                  ))}
                  <td className="px-1">
                    <select data-cell={`${idx}:${COL.gst}`} disabled={!r.item} value={r.gstPct}
                      onChange={e => updateRow(idx, { gstPct: e.target.value })}
                      className="w-full h-7 text-xs text-right bg-transparent outline-none focus:bg-yellow-50 focus:ring-1 focus:ring-blue-400 rounded-sm disabled:text-gray-300">
                      {GST_SLABS.map(g => <option key={g} value={g}>{g}</option>)}
                    </select>
                  </td>
                  <td className="px-2 text-right font-semibold">{r.item && n(r.qty) ? inr(totalByKey.get(r.key) ?? 0) : ""}</td>
                  <td className="px-1 text-center">
                    {(r.item || rows.length > 1) && (
                      <button type="button" tabIndex={-1} onClick={() => removeRow(idx)} title="Remove row (Ctrl+Del)"
                        className="p-1 text-gray-300 hover:text-red-500 rounded"><Trash2 className="h-3.5 w-3.5" /></button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="grid md:grid-cols-[1fr_auto] gap-3 items-end">
        <div className="text-xs text-gray-500">
          {filled.length} item{filled.length === 1 ? "" : "s"} · {isReturn ? "removes" : "adds"} {unitsAdded} units {isReturn ? "from" : "to"} stock
        </div>
        <div className="grid grid-cols-[auto_auto] gap-x-6 gap-y-0.5 text-xs bg-white border rounded-lg px-4 py-2 min-w-[280px]">
          <span className="text-gray-500">Taxable</span><span className="text-right">{inr(calc.taxable)}</span>
          <span className="text-gray-500">CGST</span><span className="text-right">{inr(calc.cgst)}</span>
          <span className="text-gray-500">SGST</span><span className="text-right">{inr(calc.sgst)}</span>
          <span className="text-gray-500">Round off</span><span className="text-right">{inr(calc.roundOff)}</span>
          <span className="font-bold text-sm border-t pt-1">Net</span>
          <span className="font-bold text-lg border-t pt-0.5 text-right text-emerald-700">₹ {inr(calc.net)}</span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <KeyHints keys={[
          ["F2", "New"], ["F3", "Entries"], ["Enter", "Next field"], ["↑↓", "Rows"],
          ["Ctrl+Del", "Remove row"], ["Ctrl+S / F10", "Save"], ["Ctrl+P", "Save & print"],
        ]} />
        <div className="flex gap-2">
          <Button variant="outline" className="h-9 text-xs" onClick={() => startNew()} disabled={saving}>New (F2)</Button>
          <Button variant="outline" className="h-9 text-xs gap-1.5" onClick={() => save(true)} disabled={saving}>
            <Printer className="h-4 w-4" /> Save & Print
          </Button>
          <Button className={`h-9 text-xs gap-1.5 ${isReturn ? "bg-orange-600 hover:bg-orange-700" : "bg-emerald-600 hover:bg-emerald-700"}`}
            onClick={() => save()} disabled={saving}>
            <Save className="h-4 w-4" /> {saving ? "Saving…" : editing ? "Update" : "Save"}
          </Button>
        </div>
      </div>

      <BatchPicker
        item={pickerRow !== null ? rows[pickerRow]?.item ?? null : null}
        open={pickerRow !== null}
        allowExpired
        onPick={onBatchPicked}
        onClose={() => { const i = pickerRow; setPickerRow(null); if (i !== null) setTimeout(() => focusCell(gridRef.current, i, COL.batch), 0); }}
      />
      <ConfirmDialog />
    </div>
  );
}
