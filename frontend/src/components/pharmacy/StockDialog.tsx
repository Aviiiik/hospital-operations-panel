// Opening stock / stock correction for one item, from the Items page.
// "Add" puts units into a batch (new or existing); "Set count" overwrites a
// batch with a physically counted quantity. Every change is logged.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { normalizeExpiry } from "@/components/pharmacy/gridNav";
import pharmacyService, {
  apiError, expiryStatus, fmtDate, fmtExpiry, fmtStock, inr,
  type PharmaBatch, type PharmaItem, type StockAdjustment,
} from "@/services/pharmacyService";

interface Props { item: PharmaItem | null; onClose: () => void; onSaved: () => void; }

const EMPTY = { batchNo: "", expiry: "", mrp: "", pRate: "", packs: "", loose: "", reason: "" };

export default function StockDialog({ item, onClose, onSaved }: Props) {
  const [batches, setBatches] = useState<PharmaBatch[]>([]);
  const [history, setHistory] = useState<StockAdjustment[]>([]);
  const [mode, setMode] = useState<"add" | "set">("add");
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);

  // New item opened → fresh form (adjusting state during render).
  const [prevItem, setPrevItem] = useState<string | null>(null);
  if ((item?._id ?? null) !== prevItem) {
    setPrevItem(item?._id ?? null);
    setForm({ ...EMPTY, mrp: item?.defaultMrp ? String(item.defaultMrp) : "" });
    setMode("add"); setBatches([]); setHistory([]);
  }

  useEffect(() => {
    if (!item) return;
    let live = true;
    Promise.all([pharmacyService.getItemBatches(item._id, true), pharmacyService.getAdjustments(item._id)])
      .then(([b, h]) => { if (live) { setBatches(b); setHistory(h); } })
      .catch(() => toast.error("Could not load batches"));
    return () => { live = false; };
  }, [item, reload]);

  const upp = item?.unitsPerPack || 1;
  const existing = batches.find(b => b.batchNo === form.batchNo.trim().toUpperCase());
  const units = Math.round((Number(form.packs) || 0) * upp + (upp > 1 ? Number(form.loose) || 0 : 0));
  const resulting = existing ? (mode === "add" ? existing.qty + units : units) : units;
  const set = (k: keyof typeof EMPTY, v: string) => setForm(f => ({ ...f, [k]: v }));

  function pickBatch(b: PharmaBatch) {
    setForm(f => ({ ...f, batchNo: b.batchNo, expiry: fmtExpiry(b.expiry), mrp: String(b.mrp || ""), pRate: String(b.pRate || "") }));
  }

  async function save() {
    if (!item) return;
    if (!form.batchNo.trim()) return toast.error("Enter a batch no.");
    if (!existing && !/^\d{2}\/\d{2}$/.test(normalizeExpiry(form.expiry))) return toast.error("Expiry must be MM/YY");
    if (mode === "add" && units <= 0) return toast.error("Enter the quantity to add");
    setSaving(true);
    try {
      const r = await pharmacyService.adjustStock(item._id, {
        mode, batchNo: form.batchNo, expiry: form.expiry ? normalizeExpiry(form.expiry) : undefined,
        mrp: form.mrp === "" ? undefined : Number(form.mrp), pRate: form.pRate === "" ? undefined : Number(form.pRate),
        packs: Number(form.packs) || 0, loose: Number(form.loose) || 0, reason: form.reason,
      });
      toast.success(`${item.name} · batch ${r.batch.batchNo}: ${fmtStock(r.before, upp)} → ${fmtStock(r.after, upp)}`);
      setForm(f => ({ ...f, packs: "", loose: "", reason: "" }));
      setReload(x => x + 1);
      onSaved();
    } catch (err) { toast.error(apiError(err, "Could not update stock")); }
    finally { setSaving(false); }
  }

  const total = batches.reduce((s, b) => s + b.qty, 0);

  return (
    <Dialog open={!!item} onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-sm">Stock — {item?.name}</DialogTitle>
          <DialogDescription className="text-xs">
            {item?.pack} · {upp} per pack · in stock now: <b>{fmtStock(total, upp)}</b>{upp > 1 ? " (packs + loose)" : ""}.
            Purchases and sales update stock on their own; use this for opening stock and count corrections.
          </DialogDescription>
        </DialogHeader>

        {batches.length > 0 && (
          <div className="border rounded-md max-h-40 overflow-auto">
            <table className="w-full text-xs">
              <thead className="bg-gray-50 sticky top-0"><tr className="text-gray-500 text-[10px] uppercase">
                <th className="px-2 py-1 text-left">Batch</th><th className="px-2 py-1 text-left">Expiry</th>
                <th className="px-2 py-1 text-right">MRP</th><th className="px-2 py-1 text-right">P.Rate</th><th className="px-2 py-1 text-right">Stock</th>
              </tr></thead>
              <tbody>
                {batches.map(b => {
                  const st = expiryStatus(b.expiry);
                  return (
                    <tr key={b._id} onClick={() => pickBatch(b)} title="Use this batch"
                      className={`border-t cursor-pointer hover:bg-blue-50 ${form.batchNo.toUpperCase() === b.batchNo ? "bg-blue-100" : ""}`}>
                      <td className="px-2 py-1 font-mono">{b.batchNo}</td>
                      <td className={`px-2 py-1 ${st === "expired" ? "text-red-600" : st === "near" ? "text-amber-700" : ""}`}>{fmtExpiry(b.expiry)}</td>
                      <td className="px-2 py-1 text-right">{inr(b.mrp)}</td><td className="px-2 py-1 text-right">{inr(b.pRate)}</td>
                      <td className="px-2 py-1 text-right font-mono">{fmtStock(b.qty, upp)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex rounded-md border bg-white p-0.5 text-xs w-fit">
          {(["add", "set"] as const).map(m => (
            <button key={m} onClick={() => setMode(m)}
              className={`px-3 py-1 rounded font-medium ${mode === m ? "bg-blue-600 text-white" : "text-gray-600 hover:bg-gray-50"}`}>
              {m === "add" ? "Add stock" : "Set counted stock"}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <div className="space-y-1"><Label className="text-xs">Batch no. *</Label>
            <Input autoFocus value={form.batchNo} onChange={e => set("batchNo", e.target.value.toUpperCase())} className="h-8 text-xs font-mono" placeholder="new or pick above" /></div>
          <div className="space-y-1"><Label className="text-xs">Expiry (MM/YY){existing ? "" : " *"}</Label>
            <Input value={form.expiry} onChange={e => set("expiry", e.target.value)} onBlur={() => form.expiry && set("expiry", normalizeExpiry(form.expiry))} className="h-8 text-xs" placeholder="MM/YY" /></div>
          <div className="space-y-1"><Label className="text-xs">MRP / pack</Label>
            <Input value={form.mrp} inputMode="decimal" onChange={e => set("mrp", e.target.value.replace(/[^\d.]/g, ""))} className="h-8 text-xs" /></div>
          <div className="space-y-1"><Label className="text-xs">P.Rate / pack</Label>
            <Input value={form.pRate} inputMode="decimal" onChange={e => set("pRate", e.target.value.replace(/[^\d.]/g, ""))} className="h-8 text-xs" /></div>
          <div className="space-y-1"><Label className="text-xs">{mode === "add" ? "Add packs" : "Counted packs"}</Label>
            <Input value={form.packs} inputMode="numeric" onChange={e => set("packs", e.target.value.replace(/\D/g, ""))} className="h-8 text-xs" /></div>
          <div className="space-y-1"><Label className="text-xs">{mode === "add" ? "Add loose" : "Counted loose"}</Label>
            <Input value={upp > 1 ? form.loose : ""} disabled={upp <= 1} inputMode="numeric" onChange={e => set("loose", e.target.value.replace(/\D/g, ""))} className="h-8 text-xs" /></div>
          <div className="space-y-1 col-span-2"><Label className="text-xs">Reason</Label>
            <Input value={form.reason} onChange={e => set("reason", e.target.value)} className="h-8 text-xs"
              placeholder={mode === "add" ? "Opening stock" : "Physical count / breakage / expiry write-off"} /></div>
        </div>

        <p className="text-xs text-gray-600">
          {existing
            ? <>Batch <b className="font-mono">{existing.batchNo}</b>: {fmtStock(existing.qty, upp)} → <b>{fmtStock(resulting, upp)}</b></>
            : form.batchNo.trim() ? <>New batch <b className="font-mono">{form.batchNo.trim().toUpperCase()}</b> with <b>{fmtStock(units, upp)}</b></> : "Pick a batch above or type a new batch no."}
        </p>

        {history.length > 0 && (
          <details className="text-xs">
            <summary className="cursor-pointer text-gray-500">Recent changes ({history.length})</summary>
            <div className="mt-1 max-h-32 overflow-auto border rounded">
              {history.map(h => (
                <div key={h._id} className="flex justify-between gap-3 px-2 py-1 border-b last:border-0">
                  <span>{fmtDate(h.createdAt)} · <span className="font-mono">{h.batchNo}</span> · {h.reason}</span>
                  <span className={`font-mono ${h.delta < 0 ? "text-red-600" : "text-emerald-700"}`}>
                    {fmtStock(h.before, upp)} → {fmtStock(h.after, upp)}
                  </span>
                </div>
              ))}
            </div>
          </details>
        )}

        <DialogFooter>
          <Button variant="outline" className="h-8 text-xs" onClick={onClose}>Close</Button>
          <Button className="h-8 text-xs bg-blue-600 hover:bg-blue-700" onClick={save} disabled={saving}>
            {saving ? "Saving…" : mode === "add" ? "Add to stock" : "Set stock"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
