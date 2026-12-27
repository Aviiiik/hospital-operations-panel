// src/pages/pharmacy/SaleBill.tsx — counter sale / sale return, keyboard-first.
//
// Flow: type item → Enter → batch picker (earliest expiry first) → Enter →
// Strips → Loose → Disc% → Enter lands on the next row. Enter on an empty item
// row jumps to Bill Disc%. Ctrl+S / F10 saves, Ctrl+P saves and prints.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { Printer, RotateCcw, Save, Trash2, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useConfirm } from "@/components/ui/confirm-dialog";
import ItemSearchCell from "@/components/pharmacy/ItemSearchCell";
import BatchPicker from "@/components/pharmacy/BatchPicker";
import KeyHints from "@/components/pharmacy/KeyHints";
import { calcSale } from "@/components/pharmacy/gstCalc";
import { focusCell, focusNextInRow, parseCell } from "@/components/pharmacy/gridNav";
import { toWords } from "@/lib/ipdPrint";
import { printPharmacySale } from "@/lib/pharmacyPrint";
import pharmacyService, {
  apiError, expiryStatus, fmtExpiry, fmtStock, inr, istDateInput,
  type PaymentMode, type PharmaBatch, type PharmaItem, type PharmaSale, type SaleInput,
} from "@/services/pharmacyService";

interface Row {
  key: number;
  item: PharmaItem | null;
  batch: PharmaBatch | null;
  packs: string;
  loose: string;
  discPct: string;
  gstPct: number;
  stockBefore: number | null;   // units this bill already held when loaded for edit
}

interface Header {
  billDate: string;
  patientName: string;
  phone: string;
  doctor: string;
  paymentMode: PaymentMode;
  againstBillNo: string;
  billDiscPct: string;
}

const COL = { item: 0, batch: 1, packs: 2, loose: 3, disc: 4 } as const;
const LAST_COL = COL.disc;

let rowSeq = 1;
const blankRow = (): Row => ({
  key: rowSeq++, item: null, batch: null, packs: "", loose: "", discPct: "", gstPct: 0, stockBefore: null,
});
const blankHeader = (): Header => ({
  billDate: istDateInput(new Date()), patientName: "", phone: "", doctor: "",
  paymentMode: "cash", againstBillNo: "", billDiscPct: "",
});

const n = (s: string) => Number(s) || 0;
const unitsOf = (r: Row) => {
  const upp = r.item?.unitsPerPack || 1;
  return Math.round(n(r.packs) * upp + (upp > 1 ? n(r.loose) : 0));
};

// Rebuild grid rows from a saved bill (for edit, or as the start of a return).
function rowsFromSale(sale: PharmaSale, asReturn: boolean): Row[] {
  return sale.items.map(r => {
    const upp = r.unitsPerPack || 1;
    const item = {
      _id: r.item, code: "", name: r.itemName, company: "", salt: "", hsn: r.hsn, gstPct: r.gstPct,
      pack: r.pack, unitsPerPack: upp, rack: "", minStock: 0, schedule: "", defaultMrp: r.mrp,
      isActive: true, stockUnits: 0, sellableUnits: 0,
    } as PharmaItem;
    const batch = { _id: r.batch, item: r.item, batchNo: r.batchNo, expiry: r.expiry, mrp: r.mrp, pRate: 0, qty: NaN } as PharmaBatch;
    return {
      key: rowSeq++, item, batch,
      packs: String(Math.floor(r.qty / upp)), loose: upp > 1 && r.qty % upp ? String(r.qty % upp) : "",
      discPct: r.discPct ? String(r.discPct) : "", gstPct: r.gstPct,
      stockBefore: asReturn ? null : r.qty,
    };
  });
}

export default function SaleBill() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const editId = params.get("edit");
  const returnOf = params.get("return");
  const isReturnMode = params.get("type") === "return" || !!returnOf;
  const { confirm, ConfirmDialog } = useConfirm();

  const [header, setHeader] = useState<Header>(blankHeader);
  const [rows, setRows] = useState<Row[]>(() => [blankRow()]);
  const [billNo, setBillNo] = useState("");
  const [editing, setEditing] = useState<PharmaSale | null>(null);
  const [lastSaved, setLastSaved] = useState<PharmaSale | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [pickerRow, setPickerRow] = useState<number | null>(null);

  const gridRef = useRef<HTMLDivElement>(null);
  const headRefs = useRef<(HTMLInputElement | HTMLSelectElement | null)[]>([]);
  const billDiscRef = useRef<HTMLInputElement>(null);

  const type: "sale" | "return" = editing ? editing.type : isReturnMode ? "return" : "sale";

  // ─── Load: new bill / edit / return-against ────────────────────────────────
  useEffect(() => {
    let live = true;
    const reset = () => {
      setHeader(blankHeader()); setRows([blankRow()]); setEditing(null); setDirty(false);
    };
    if (editId) {
      pharmacyService.getSale(editId).then(s => {
        if (!live) return;
        setEditing(s); setBillNo(s.billNo); setDirty(false);
        setHeader({
          billDate: istDateInput(s.billDate), patientName: s.patientName, phone: s.phone, doctor: s.doctor,
          paymentMode: s.paymentMode, againstBillNo: s.againstBillNo, billDiscPct: s.billDiscPct ? String(s.billDiscPct) : "",
        });
        setRows([...rowsFromSale(s, false), blankRow()]);
      }).catch(err => toast.error(apiError(err, "Could not load bill")));
    } else if (returnOf) {
      reset();
      Promise.all([pharmacyService.getSale(returnOf), pharmacyService.nextBillNo("sale-return")]).then(([s, no]) => {
        if (!live) return;
        setBillNo(no);
        setHeader({ ...blankHeader(), patientName: s.patientName, phone: s.phone, doctor: s.doctor,
                    paymentMode: s.paymentMode, againstBillNo: s.billNo });
        setRows([...rowsFromSale(s, true), blankRow()]);
        setDirty(true);
      }).catch(err => toast.error(apiError(err, "Could not load bill")));
    } else {
      reset();
      pharmacyService.nextBillNo(isReturnMode ? "sale-return" : "sale")
        .then(no => { if (live) setBillNo(no); }).catch(() => {});
    }
    setTimeout(() => headRefs.current[1]?.focus(), 50);
    return () => { live = false; };
  }, [editId, returnOf, isReturnMode]);

  // ─── Derived totals ────────────────────────────────────────────────────────
  const filled = rows.filter(r => r.item && r.batch);
  const calc = useMemo(() => calcSale(
    rows.filter(r => r.item && r.batch).map(r => ({
      qty: unitsOf(r), mrp: r.batch!.mrp, unitsPerPack: r.item!.unitsPerPack || 1,
      discPct: n(r.discPct), gstPct: r.gstPct,
    })),
    n(header.billDiscPct),
  ), [rows, header.billDiscPct]);
  const amountByKey = new Map<number, number>();
  filled.forEach((r, i) => amountByKey.set(r.key, calc.items[i]?.amount ?? 0));

  // ─── Row editing ───────────────────────────────────────────────────────────
  const updateRow = useCallback((idx: number, patch: Partial<Row>) => {
    setRows(rs => rs.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
    setDirty(true);
  }, []);

  const removeRow = useCallback((idx: number) => {
    setRows(rs => {
      const next = rs.filter((_, i) => i !== idx);
      return next.length ? next : [blankRow()];
    });
    setDirty(true);
    setTimeout(() => focusCell(gridRef.current, Math.max(0, idx - 1), COL.item), 0);
  }, []);

  function goToRow(idx: number, col: number = COL.item) {
    if (idx >= rows.length) {
      setRows(rs => [...rs, blankRow()]);
      setTimeout(() => focusCell(gridRef.current, idx, col), 0);
    } else {
      focusCell(gridRef.current, idx, col);
    }
  }

  function onItemSelected(idx: number, item: PharmaItem) {
    if (type === "sale" && item.sellableUnits <= 0) {
      toast.error(`${item.name} has no sellable stock`);
    }
    updateRow(idx, { item, batch: null, gstPct: item.gstPct, stockBefore: null });
    setPickerRow(idx);
  }

  function onBatchPicked(batch: PharmaBatch) {
    const idx = pickerRow;
    setPickerRow(null);
    if (idx === null) return;
    // Same batch already on another row → merge into that row instead.
    const dupe = rows.findIndex((r, i) => i !== idx && r.batch?._id === batch._id);
    if (dupe >= 0) {
      toast.info(`Batch ${batch.batchNo} is already on row ${dupe + 1}; update the quantity there`);
      setRows(rs => rs.map((r, i) => (i === idx ? { ...blankRow(), key: r.key } : r)));
      setTimeout(() => focusCell(gridRef.current, dupe, COL.packs), 0);
      return;
    }
    const cur = rows[idx];
    updateRow(idx, { batch, packs: cur.packs || "1" });
    setTimeout(() => focusCell(gridRef.current, idx, COL.packs), 0);
  }

  function onGridKeyDown(e: React.KeyboardEvent) {
    const cell = parseCell(e.target);
    if (!cell) return;
    const { row, col } = cell;
    const r = rows[row];
    const target = e.target as HTMLInputElement;

    if (e.key === "Delete" && (e.ctrlKey || target.value === "" || col === COL.batch)) {
      e.preventDefault();
      removeRow(row);
      return;
    }
    if (e.key === "ArrowDown") { e.preventDefault(); if (row + 1 < rows.length) focusCell(gridRef.current, row + 1, col); return; }
    if (e.key === "ArrowUp")   { e.preventDefault(); if (row > 0) focusCell(gridRef.current, row - 1, col); else headRefs.current[1]?.focus(); return; }
    if (e.key !== "Enter") return;
    e.preventDefault();

    if (col === COL.item) {
      if (!r.item) { billDiscRef.current?.focus(); billDiscRef.current?.select(); return; } // empty row ends entry
      if (!r.batch) { setPickerRow(row); return; }
    }
    if (col === COL.batch) { if (r.item) setPickerRow(row); return; }
    if (!focusNextInRow(gridRef.current, row, col, LAST_COL)) goToRow(row + 1);
  }

  function onHeadKeyDown(e: React.KeyboardEvent, i: number) {
    if (e.key !== "Enter") return;
    e.preventDefault();
    for (let j = i + 1; j < headRefs.current.length; j++) {
      const el = headRefs.current[j];
      if (el) { el.focus(); return; }
    }
    focusCell(gridRef.current, 0, COL.item);
  }

  const setHead = (patch: Partial<Header>) => { setHeader(h => ({ ...h, ...patch })); setDirty(true); };

  // ─── Save / print / new ────────────────────────────────────────────────────
  async function save(andPrint: boolean) {
    if (saving) return;
    const lines = rows.filter(r => r.item || r.batch);
    if (!lines.length) return toast.error("Add at least one item");
    const bad = lines.findIndex(r => !r.batch || unitsOf(r) <= 0);
    if (bad >= 0) {
      toast.error(`Row ${rows.indexOf(lines[bad]) + 1}: ${!lines[bad].batch ? "select a batch" : "enter a quantity"}`);
      focusCell(gridRef.current, rows.indexOf(lines[bad]), lines[bad].batch ? COL.packs : COL.item);
      return;
    }
    const payload: SaleInput = {
      type,
      billDate: header.billDate,
      patientName: header.patientName,
      phone: header.phone,
      doctor: header.doctor,
      paymentMode: header.paymentMode,
      againstBillNo: type === "return" ? header.againstBillNo : "",
      billDiscPct: n(header.billDiscPct),
      items: lines.map(r => ({ batch: r.batch!._id, qty: unitsOf(r), discPct: n(r.discPct) })),
    };
    setSaving(true);
    try {
      const saved = editing
        ? await pharmacyService.updateSale(editing._id, payload)
        : await pharmacyService.createSale(payload);
      toast.success(`${saved.type === "return" ? "Return" : "Bill"} ${saved.billNo} saved — ₹ ${inr(saved.net)}`);
      setLastSaved(saved);
      if (andPrint) printPharmacySale(saved);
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
      setHeader(blankHeader()); setRows([blankRow()]); setEditing(null);
      pharmacyService.nextBillNo(type === "return" ? "sale-return" : "sale").then(setBillNo).catch(() => {});
      setTimeout(() => headRefs.current[1]?.focus(), 50);
    };
    if (force || !dirty) return go();
    confirm({ title: "Discard this bill?", description: "Unsaved items will be lost.", confirmText: "Discard", destructive: true })
      .then(ok => { if (ok) go(); });
  }

  // Global function keys. Handlers read the latest state through a ref.
  const keyHandler = useRef<(e: KeyboardEvent) => void>(() => {});
  useEffect(() => {
    keyHandler.current = (e: KeyboardEvent) => {
      if (pickerRow !== null) return; // picker owns the keyboard
      const ctrl = e.ctrlKey || e.metaKey;
      if (e.key === "F2") { e.preventDefault(); startNew(); }
      else if (e.key === "F3") { e.preventDefault(); navigate("/pharmacy/bills"); }
      else if (e.key === "F10" || (ctrl && e.key.toLowerCase() === "s")) { e.preventDefault(); save(false); }
      else if (ctrl && e.key.toLowerCase() === "p") {
        e.preventDefault();
        if (filled.length) save(true);
        else if (lastSaved) printPharmacySale(lastSaved);
      }
    };
  });
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyHandler.current(e);
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  // ─── Render ────────────────────────────────────────────────────────────────
  const headInput = "h-8 px-2 text-xs border rounded-md bg-white focus:bg-yellow-50 focus:outline-none focus:ring-2 focus:ring-blue-400";
  const cellInput = "w-full h-7 px-1.5 text-xs text-right bg-transparent outline-none focus:bg-yellow-50 focus:ring-1 focus:ring-blue-400 rounded-sm disabled:text-gray-300";
  const isReturn = type === "return";

  return (
    <div className="flex flex-col gap-3 h-full min-h-0">
      {/* Title strip */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <h1 className={`text-lg font-bold ${isReturn ? "text-orange-700" : "text-gray-800"}`}>
            {isReturn ? "Sale Return" : "Sale Bill"}
          </h1>
          <Badge variant="outline" className="font-mono">{billNo || "…"}</Badge>
          {editing && <Badge className="bg-amber-100 text-amber-800 hover:bg-amber-100">Editing</Badge>}
        </div>
        <div className="flex items-center gap-2">
          {lastSaved && (
            <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5" onClick={() => printPharmacySale(lastSaved)}>
              <Printer className="h-3.5 w-3.5" /> Reprint {lastSaved.billNo}
            </Button>
          )}
          {!editing && (
            <Button variant="outline" size="sm" className="h-8 text-xs gap-1.5"
              onClick={() => setParams(isReturn ? {} : { type: "return" })}>
              {isReturn ? <RotateCcw className="h-3.5 w-3.5" /> : <Undo2 className="h-3.5 w-3.5" />}
              {isReturn ? "Switch to Sale" : "Sale Return"}
            </Button>
          )}
        </div>
      </div>

      {/* Header strip */}
      <div className={`grid grid-cols-2 md:grid-cols-6 gap-2 p-3 rounded-lg border ${isReturn ? "bg-orange-50 border-orange-200" : "bg-white"}`}>
        <label className="space-y-0.5">
          <span className="text-[10px] font-semibold text-gray-500 uppercase">Date</span>
          <input type="date" ref={el => { headRefs.current[0] = el; }} value={header.billDate}
            onChange={e => setHead({ billDate: e.target.value })} onKeyDown={e => onHeadKeyDown(e, 0)}
            className={`${headInput} w-full`} />
        </label>
        <label className="space-y-0.5 md:col-span-2">
          <span className="text-[10px] font-semibold text-gray-500 uppercase">Patient / Customer</span>
          <input ref={el => { headRefs.current[1] = el; }} value={header.patientName} placeholder="CASH"
            onChange={e => setHead({ patientName: e.target.value })} onKeyDown={e => onHeadKeyDown(e, 1)}
            className={`${headInput} w-full uppercase`} />
        </label>
        <label className="space-y-0.5">
          <span className="text-[10px] font-semibold text-gray-500 uppercase">Mobile</span>
          <input ref={el => { headRefs.current[2] = el; }} value={header.phone} inputMode="tel" maxLength={15}
            onChange={e => setHead({ phone: e.target.value.replace(/[^\d+ ]/g, "") })} onKeyDown={e => onHeadKeyDown(e, 2)}
            className={`${headInput} w-full`} />
        </label>
        <label className="space-y-0.5">
          <span className="text-[10px] font-semibold text-gray-500 uppercase">Doctor</span>
          <input ref={el => { headRefs.current[3] = el; }} value={header.doctor}
            onChange={e => setHead({ doctor: e.target.value })} onKeyDown={e => onHeadKeyDown(e, 3)}
            className={`${headInput} w-full uppercase`} />
        </label>
        <label className="space-y-0.5">
          <span className="text-[10px] font-semibold text-gray-500 uppercase">Payment</span>
          <select ref={el => { headRefs.current[4] = el; }} value={header.paymentMode}
            onChange={e => setHead({ paymentMode: e.target.value as PaymentMode })} onKeyDown={e => onHeadKeyDown(e, 4)}
            className={`${headInput} w-full`}>
            <option value="cash">Cash</option>
            <option value="upi">UPI</option>
            <option value="card">Card</option>
            <option value="credit">Credit</option>
          </select>
        </label>
        {isReturn && (
          <label className="space-y-0.5 md:col-span-2">
            <span className="text-[10px] font-semibold text-gray-500 uppercase">Against Bill No. (optional)</span>
            <input ref={el => { headRefs.current[5] = el; }} value={header.againstBillNo}
              onChange={e => setHead({ againstBillNo: e.target.value.toUpperCase() })} onKeyDown={e => onHeadKeyDown(e, 5)}
              className={`${headInput} w-full font-mono`} placeholder="PS2026…" />
          </label>
        )}
      </div>

      {/* Item grid */}
      <div ref={gridRef} onKeyDown={onGridKeyDown} className="flex-1 min-h-[240px] overflow-auto border rounded-lg bg-white">
        <table className="w-full text-xs border-collapse">
          <thead className="sticky top-0 z-10">
            <tr className="bg-blue-700 text-white text-[10px] uppercase tracking-wide">
              <th className="px-2 py-1.5 w-8 text-left">#</th>
              <th className="px-2 py-1.5 text-left min-w-[220px]">Item</th>
              <th className="px-2 py-1.5 text-left w-28">Batch</th>
              <th className="px-2 py-1.5 text-left w-20">Pack</th>
              <th className="px-2 py-1.5 text-left w-14">Exp</th>
              <th className="px-2 py-1.5 text-right w-20">MRP</th>
              <th className="px-2 py-1.5 text-right w-16">Strips</th>
              <th className="px-2 py-1.5 text-right w-16">Loose</th>
              <th className="px-2 py-1.5 text-right w-16">Disc%</th>
              <th className="px-2 py-1.5 text-right w-14">GST%</th>
              <th className="px-2 py-1.5 text-right w-24">Amount</th>
              <th className="w-8" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r, idx) => {
              const upp = r.item?.unitsPerPack || 1;
              const units = unitsOf(r);
              const avail = r.batch && Number.isFinite(r.batch.qty) ? r.batch.qty + (r.stockBefore ?? 0) : null;
              const over = !isReturn && avail !== null && units > avail;
              const exp = r.batch ? expiryStatus(r.batch.expiry) : "ok";
              return (
                <tr key={r.key} className={`border-b focus-within:bg-blue-50/60 ${over ? "bg-red-50" : ""}`}>
                  <td className="px-2 text-gray-400">{idx + 1}</td>
                  <td className="px-1">
                    <ItemSearchCell
                      data-cell={`${idx}:${COL.item}`}
                      value={r.item}
                      onSelect={it => onItemSelected(idx, it)}
                    />
                  </td>
                  <td className="px-1">
                    <button
                      type="button"
                      data-cell={`${idx}:${COL.batch}`}
                      disabled={!r.item}
                      onClick={() => r.item && setPickerRow(idx)}
                      className="w-full h-7 px-1.5 text-left font-mono text-xs rounded-sm outline-none focus:bg-yellow-50 focus:ring-1 focus:ring-blue-400 disabled:text-gray-300"
                    >
                      {r.batch?.batchNo ?? (r.item ? "select…" : "")}
                    </button>
                  </td>
                  <td className="px-2 text-gray-600 truncate">{r.item?.pack}</td>
                  <td className={`px-2 ${exp === "near" ? "text-amber-700 font-semibold" : exp === "expired" ? "text-red-600 font-semibold" : ""}`}>
                    {r.batch ? fmtExpiry(r.batch.expiry) : ""}
                  </td>
                  <td className="px-2 text-right">{r.batch ? inr(r.batch.mrp) : ""}</td>
                  <td className="px-1">
                    <input data-cell={`${idx}:${COL.packs}`} disabled={!r.batch} value={r.packs} inputMode="numeric"
                      onChange={e => updateRow(idx, { packs: e.target.value.replace(/\D/g, "") })}
                      className={cellInput} />
                  </td>
                  <td className="px-1">
                    <input data-cell={`${idx}:${COL.loose}`} disabled={!r.batch || upp <= 1} value={upp > 1 ? r.loose : ""}
                      inputMode="numeric" title={upp > 1 ? `${upp} per pack` : "Sold by pack only"}
                      onChange={e => updateRow(idx, { loose: e.target.value.replace(/\D/g, "") })}
                      className={cellInput} />
                  </td>
                  <td className="px-1">
                    <input data-cell={`${idx}:${COL.disc}`} disabled={!r.batch} value={r.discPct} inputMode="decimal"
                      onChange={e => updateRow(idx, { discPct: e.target.value.replace(/[^\d.]/g, "") })}
                      className={cellInput} />
                  </td>
                  <td className="px-2 text-right text-gray-500">{r.item ? r.gstPct : ""}</td>
                  <td className="px-2 text-right font-semibold">
                    {r.batch && units > 0 ? inr(amountByKey.get(r.key) ?? 0) : ""}
                    {over && <div className="text-[10px] font-normal text-red-600">only {fmtStock(avail!, upp)} in stock</div>}
                  </td>
                  <td className="px-1 text-center">
                    {(r.item || rows.length > 1) && (
                      <button type="button" tabIndex={-1} onClick={() => removeRow(idx)} title="Remove row (Ctrl+Del)"
                        className="p-1 text-gray-300 hover:text-red-500 rounded">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Footer totals */}
      <div className="grid md:grid-cols-[1fr_auto] gap-3 items-end">
        <div className="space-y-2">
          <div className="flex items-center gap-3 text-xs">
            <label className="flex items-center gap-2">
              <span className="font-semibold text-gray-600">Bill Disc %</span>
              <input ref={billDiscRef} value={header.billDiscPct} inputMode="decimal"
                onChange={e => setHead({ billDiscPct: e.target.value.replace(/[^\d.]/g, "") })}
                onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); save(false); } }}
                className={`${headInput} w-20 text-right`} />
            </label>
            <span className="text-gray-400">{filled.length} item{filled.length === 1 ? "" : "s"}</span>
          </div>
          <div className="text-[11px] italic text-gray-500">
            Rupees {toWords(calc.net)} only
          </div>
        </div>
        <div className="grid grid-cols-[auto_auto] gap-x-6 gap-y-0.5 text-xs bg-white border rounded-lg px-4 py-2 min-w-[280px]">
          <span className="text-gray-500">Gross (MRP)</span><span className="text-right">{inr(calc.gross)}</span>
          <span className="text-gray-500">Discount</span><span className="text-right">− {inr(calc.itemDiscount + calc.billDiscount)}</span>
          <span className="text-gray-500">Taxable</span><span className="text-right">{inr(calc.taxable)}</span>
          <span className="text-gray-500">CGST + SGST</span><span className="text-right">{inr(calc.cgst)} + {inr(calc.sgst)}</span>
          <span className="text-gray-500">Round off</span><span className="text-right">{inr(calc.roundOff)}</span>
          <span className="font-bold text-sm border-t pt-1">{isReturn ? "Refund" : "Net"}</span>
          <span className={`font-bold text-lg border-t pt-0.5 text-right ${isReturn ? "text-orange-700" : "text-blue-700"}`}>₹ {inr(calc.net)}</span>
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 flex-wrap">
        <KeyHints keys={[
          ["F2", "New"], ["F3", "Bills"], ["Enter", "Next field"], ["↑↓", "Rows"],
          ["Ctrl+Del", "Remove row"], ["Ctrl+S / F10", "Save"], ["Ctrl+P", "Save & print"],
        ]} />
        <div className="flex gap-2">
          <Button variant="outline" className="h-9 text-xs" onClick={() => startNew()} disabled={saving}>New (F2)</Button>
          <Button variant="outline" className="h-9 text-xs gap-1.5" onClick={() => save(true)} disabled={saving}>
            <Printer className="h-4 w-4" /> Save & Print
          </Button>
          <Button className={`h-9 text-xs gap-1.5 ${isReturn ? "bg-orange-600 hover:bg-orange-700" : "bg-blue-600 hover:bg-blue-700"}`}
            onClick={() => save(false)} disabled={saving}>
            <Save className="h-4 w-4" /> {saving ? "Saving…" : editing ? "Update" : "Save"}
          </Button>
        </div>
      </div>

      <BatchPicker
        item={pickerRow !== null ? rows[pickerRow]?.item ?? null : null}
        open={pickerRow !== null}
        allowExpired={isReturn}
        includeEmpty={isReturn}
        onPick={onBatchPicked}
        onClose={() => {
          const idx = pickerRow;
          setPickerRow(null);
          if (idx !== null) setTimeout(() => focusCell(gridRef.current, idx, rows[idx]?.batch ? COL.packs : COL.item), 0);
        }}
      />
      <ConfirmDialog />
    </div>
  );
}
