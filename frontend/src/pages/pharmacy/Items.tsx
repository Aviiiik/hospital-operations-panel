// src/pages/pharmacy/Items.tsx — pharmacy item master.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Boxes, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useConfirm } from "@/components/ui/confirm-dialog";
import ExportExcelButton from "@/components/ExportExcelButton";
import StockDialog from "@/components/pharmacy/StockDialog";
import { useAuth } from "@/contexts/AuthContext";
import pharmacyService, { apiError, fmtStock, inr, type PharmaItem } from "@/services/pharmacyService";

type Form = {
  code: string; name: string; company: string; salt: string; hsn: string; gstPct: string; pack: string;
  unitsPerPack: string; rack: string; minStock: string; schedule: PharmaItem["schedule"]; defaultMrp: string; isActive: boolean;
};
const EMPTY: Form = {
  code: "", name: "", company: "", salt: "", hsn: "3004", gstPct: "12", pack: "", unitsPerPack: "10",
  rack: "", minStock: "", schedule: "", defaultMrp: "", isActive: true,
};
const PAGE = 100;

export default function Items() {
  const { user } = useAuth();
  const isAdmin = user?.role.toLowerCase() === "admin";
  const { confirm, ConfirmDialog } = useConfirm();
  const [items, setItems] = useState<PharmaItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [q, setQ] = useState("");
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<PharmaItem | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Form>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [stockItem, setStockItem] = useState<PharmaItem | null>(null);

  // Refresh just this item's stock figure after an adjustment.
  async function refreshItem(id: string) {
    try {
      const it = items.find(i => i._id === id);
      if (!it) return;
      const bs = await pharmacyService.getItemBatches(id);
      const now = Date.now();
      const stockUnits = bs.reduce((a, b) => a + b.qty, 0);
      const sellableUnits = bs.filter(b => new Date(b.expiry).getTime() >= now).reduce((a, b) => a + b.qty, 0);
      setItems(list => list.map(i => (i._id === id ? { ...i, stockUnits, sellableUnits } : i)));
    } catch { /* list refreshes on next load */ }
  }

  // The item master is ~16k rows, so it is searched and paged server-side
  // (debounced, 100 per page) — same approach as the IPD medicine catalogue.
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      setLoading(true);
      pharmacyService.getItemsPage({ q: q.trim() || undefined, skip: 0, limit: PAGE })
        .then(d => { if (live) { setItems(d.items); setTotal(d.total); } })
        .catch(() => toast.error("Could not load items"))
        .finally(() => { if (live) setLoading(false); });
    }, q ? 250 : 0);
    return () => { live = false; clearTimeout(t); };
  }, [q, reload]);

  function loadMore() {
    setLoadingMore(true);
    pharmacyService.getItemsPage({ q: q.trim() || undefined, skip: items.length, limit: PAGE })
      .then(d => { setItems(prev => [...prev, ...d.items]); setTotal(d.total); })
      .catch(() => toast.error("Could not load more items"))
      .finally(() => setLoadingMore(false));
  }

  function openForm(it: PharmaItem | null) {
    setEditing(it);
    setForm(it ? {
      code: it.code, name: it.name, company: it.company, salt: it.salt, hsn: it.hsn, gstPct: String(it.gstPct),
      pack: it.pack, unitsPerPack: String(it.unitsPerPack), rack: it.rack, minStock: it.minStock ? String(it.minStock) : "",
      schedule: it.schedule, defaultMrp: it.defaultMrp ? String(it.defaultMrp) : "", isActive: it.isActive,
    } : EMPTY);
    setOpen(true);
  }

  async function save() {
    if (!form.name.trim()) return toast.error("Item name is required");
    setSaving(true);
    const body: Partial<PharmaItem> = {
      code: form.code, name: form.name, company: form.company, salt: form.salt, hsn: form.hsn.trim(),
      gstPct: Number(form.gstPct), pack: form.pack.trim().toUpperCase(), unitsPerPack: Number(form.unitsPerPack) || 1,
      rack: form.rack, minStock: Number(form.minStock) || 0, schedule: form.schedule,
      defaultMrp: Number(form.defaultMrp) || 0, isActive: form.isActive,
    };
    try {
      if (editing) await pharmacyService.updateItem(editing._id, body);
      else await pharmacyService.createItem(body);
      toast.success(editing ? "Item updated" : "Item added");
      setOpen(false); setReload(x => x + 1);
    } catch (err) { toast.error(apiError(err, "Save failed")); }
    finally { setSaving(false); }
  }

  async function remove(it: PharmaItem) {
    if (!(await confirm({ title: `Delete ${it.name}?`, description: "Only items never used in a bill can be deleted.", confirmText: "Delete", destructive: true }))) return;
    try { await pharmacyService.deleteItem(it._id); toast.success("Deleted"); setReload(x => x + 1); }
    catch (err) { toast.error(apiError(err, "Delete failed")); }
  }

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm(f => ({ ...f, [k]: v }));
  const field = (k: keyof Form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <Input value={form[k] as string} onChange={e => set(k, e.target.value as never)} className="h-8 text-xs" {...props} />
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-gray-800">Pharmacy Items</h1>
          <p className="text-xs text-gray-500">Item master: pack, GST, HSN, rack and reorder level.</p>
        </div>
        <Button onClick={() => openForm(null)} className="h-8 text-xs bg-blue-600 hover:bg-blue-700 gap-1.5"><Plus className="h-4 w-4" /> Add Item</Button>
      </div>
      <div className="flex items-center gap-3">
        <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, code or salt…" className="h-8 text-xs max-w-xs" />
        <span className="text-xs text-gray-400">{total.toLocaleString("en-IN")} items{items.length < total ? ` · showing ${items.length}` : ""}</span>
        <ExportExcelButton filename="pharmacy-items" label="Export shown" disabled={!items.length} data={items.map(i => ({
          Code: i.code, Name: i.name, Company: i.company, Salt: i.salt, HSN: i.hsn, "GST%": i.gstPct, Pack: i.pack,
          "Units/Pack": i.unitsPerPack, Rack: i.rack, "Min Stock": i.minStock, Schedule: i.schedule, Stock: fmtStock(i.stockUnits, i.unitsPerPack),
          Active: i.isActive ? "Yes" : "No",
        }))} />
      </div>

      <div className="border rounded-md bg-white overflow-auto">
        <table className="w-full text-xs">
          <thead><tr className="bg-gray-50 border-b text-gray-600 text-left">
            <th className="px-3 py-2 font-medium">Code</th><th className="px-3 py-2 font-medium">Name</th><th className="px-3 py-2 font-medium">Company</th>
            <th className="px-3 py-2 font-medium">Pack</th><th className="px-3 py-2 font-medium">HSN</th><th className="px-3 py-2 font-medium text-right">GST%</th>
            <th className="px-3 py-2 font-medium">Rack</th><th className="px-3 py-2 font-medium text-right">Stock</th>
            <th className="px-3 py-2 font-medium text-center">Status</th><th className="px-3 py-2 font-medium text-center w-24">Actions</th>
          </tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={10} className="px-3 py-10 text-center text-gray-400">Loading…</td></tr>
            : items.length === 0 ? <tr><td colSpan={10} className="px-3 py-10 text-center text-gray-400">No items found</td></tr>
            : items.map(i => (
              <tr key={i._id} className="border-b last:border-0 hover:bg-gray-50">
                <td className="px-3 py-2 font-mono text-gray-600">{i.code}</td>
                <td className="px-3 py-2 font-medium">
                  {i.name}
                  {i.schedule && <Badge variant="outline" className="ml-1.5 text-[9px] border-red-300 text-red-600">Sch {i.schedule}</Badge>}
                  {i.salt && <div className="text-[10px] text-gray-400">{i.salt}</div>}
                </td>
                <td className="px-3 py-2">{i.company}</td>
                <td className="px-3 py-2">{i.pack}<span className="text-gray-400"> · {i.unitsPerPack}/pk</span></td>
                <td className="px-3 py-2">{i.hsn}</td><td className="px-3 py-2 text-right">{i.gstPct}</td>
                <td className="px-3 py-2">{i.rack}</td>
                <td className="px-3 py-2 text-right font-mono">
                  <button onClick={() => setStockItem(i)} className="hover:underline" title="Update stock">{fmtStock(i.stockUnits, i.unitsPerPack)}</button>
                </td>
                <td className="px-3 py-2 text-center"><Badge variant={i.isActive ? "default" : "secondary"} className="text-[10px]">{i.isActive ? "Active" : "Inactive"}</Badge></td>
                <td className="px-3 py-2">
                  <div className="flex justify-center gap-1.5">
                    <button onClick={() => setStockItem(i)} className="p-1 text-emerald-600 hover:bg-emerald-50 rounded" title="Stock: opening stock / correction"><Boxes className="h-3.5 w-3.5" /></button>
                    <button onClick={() => openForm(i)} className="p-1 text-blue-500 hover:bg-blue-50 rounded" title="Edit"><Pencil className="h-3.5 w-3.5" /></button>
                    {isAdmin && <button onClick={() => remove(i)} className="p-1 text-red-400 hover:bg-red-50 rounded" title="Delete"><Trash2 className="h-3.5 w-3.5" /></button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && items.length < total && (
          <div className="p-2 text-center border-t">
            <Button variant="ghost" size="sm" className="text-xs" onClick={loadMore} disabled={loadingMore}>
              {loadingMore ? "Loading…" : `Show more (${(total - items.length).toLocaleString("en-IN")} left)`}
            </Button>
          </div>
        )}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader><DialogTitle className="text-sm">{editing ? `Edit ${editing.name}` : "Add Item"}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 py-1">
            <div className="md:col-span-3">{field("name", "Item name *", { autoFocus: true, className: "h-8 text-xs uppercase" })}</div>
            {field("code", "Code")}
            <div className="md:col-span-2">{field("company", "Company / Manufacturer", { className: "h-8 text-xs uppercase" })}</div>
            <div className="md:col-span-2">{field("salt", "Salt / Composition", { className: "h-8 text-xs uppercase" })}</div>
            {field("pack", "Pack (e.g. 10 TAB)", { className: "h-8 text-xs uppercase" })}
            {field("unitsPerPack", "Units per pack", { inputMode: "numeric" })}
            {field("hsn", "HSN")}
            <div className="space-y-1">
              <Label className="text-xs">GST %</Label>
              <select value={form.gstPct} onChange={e => set("gstPct", e.target.value)} className="h-8 w-full text-xs border rounded-md px-2 bg-white">
                {["0", "5", "12", "18", "28"].map(g => <option key={g} value={g}>{g}%</option>)}
              </select>
            </div>
            {field("rack", "Rack / Box", { className: "h-8 text-xs uppercase" })}
            {field("minStock", "Min stock (packs)", { inputMode: "numeric" })}
            {field("defaultMrp", "Default MRP / pack", { inputMode: "decimal" })}
            <div className="space-y-1">
              <Label className="text-xs">Schedule</Label>
              <select value={form.schedule} onChange={e => set("schedule", e.target.value as Form["schedule"])} className="h-8 w-full text-xs border rounded-md px-2 bg-white">
                <option value="">None</option><option value="H">H</option><option value="H1">H1</option><option value="X">X</option>
              </select>
            </div>
            <label className="flex items-center gap-2 text-xs md:col-span-4">
              <input type="checkbox" checked={form.isActive} onChange={e => set("isActive", e.target.checked)} /> Active (shows in billing search)
            </label>
            {editing && editing.defaultMrp > 0 && <p className="text-[10px] text-gray-400 md:col-span-4">Batch MRP from purchases is used when billing; default MRP is only a purchase-entry prefill (now ₹ {inr(editing.defaultMrp)}).</p>}
          </div>
          <DialogFooter>
            <Button variant="outline" className="h-8 text-xs" onClick={() => setOpen(false)}>Cancel</Button>
            <Button className="h-8 text-xs bg-blue-600 hover:bg-blue-700" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <StockDialog item={stockItem} onClose={() => setStockItem(null)} onSaved={() => stockItem && refreshItem(stockItem._id)} />
      <ConfirmDialog />
    </div>
  );
}
