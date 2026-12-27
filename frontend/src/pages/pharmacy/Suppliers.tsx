// src/pages/pharmacy/Suppliers.tsx — pharmacy supplier (distributor) master.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { useAuth } from "@/contexts/AuthContext";
import pharmacyService, { apiError, type PharmaSupplier } from "@/services/pharmacyService";

type Form = Omit<PharmaSupplier, "_id">;
const EMPTY: Form = { name: "", gstin: "", dlNo: "", phone: "", address: "", isActive: true };

export default function Suppliers() {
  const { user } = useAuth();
  const isAdmin = user?.role.toLowerCase() === "admin";
  const { confirm, ConfirmDialog } = useConfirm();
  const [list, setList] = useState<PharmaSupplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState("");
  const [reload, setReload] = useState(0);
  const [editing, setEditing] = useState<PharmaSupplier | null>(null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Form>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);

  async function copyIpdVendors() {
    setSyncing(true);
    try {
      const r = await pharmacyService.syncSuppliersFromIpd();
      toast.success(r.added.length
        ? `Added ${r.added.length} supplier${r.added.length === 1 ? "" : "s"} from IPD vendors`
        : "All IPD vendors are already suppliers");
      if (r.added.length) setReload(x => x + 1);
    } catch (err) { toast.error(apiError(err, "Could not copy IPD vendors")); }
    finally { setSyncing(false); }
  }

  useEffect(() => {
    let live = true;
    pharmacyService.getSuppliers(true)
      .then(d => { if (live) setList(d); })
      .catch(() => toast.error("Could not load suppliers"))
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [reload]);

  const shown = list.filter(s => [s.name, s.gstin, s.phone].some(v => v.toLowerCase().includes(q.toLowerCase())));

  function openForm(s: PharmaSupplier | null) {
    setEditing(s);
    setForm(s ? { name: s.name, gstin: s.gstin, dlNo: s.dlNo, phone: s.phone, address: s.address, isActive: s.isActive } : EMPTY);
    setOpen(true);
  }

  async function save() {
    if (!form.name.trim()) return toast.error("Supplier name is required");
    if (form.gstin && !/^[0-9A-Z]{15}$/i.test(form.gstin.trim())) return toast.error("GSTIN must be 15 characters");
    setSaving(true);
    try {
      if (editing) await pharmacyService.updateSupplier(editing._id, form);
      else await pharmacyService.createSupplier(form);
      toast.success(editing ? "Supplier updated" : "Supplier added");
      setOpen(false); setReload(x => x + 1);
    } catch (err) { toast.error(apiError(err, "Save failed")); }
    finally { setSaving(false); }
  }

  async function remove(s: PharmaSupplier) {
    if (!(await confirm({ title: `Delete ${s.name}?`, description: "Suppliers with purchase entries can only be marked inactive.", confirmText: "Delete", destructive: true }))) return;
    try { await pharmacyService.deleteSupplier(s._id); toast.success("Deleted"); setReload(x => x + 1); }
    catch (err) { toast.error(apiError(err, "Delete failed")); }
  }

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm(f => ({ ...f, [k]: v }));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-gray-800">Suppliers</h1>
          <p className="text-xs text-gray-500">Distributors you purchase from. “Copy IPD vendors” brings in the vendors from IPD.</p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={copyIpdVendors} disabled={syncing} className="h-8 text-xs gap-1.5"
            title="Add every IPD vendor that isn't a supplier yet">
            <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} /> {syncing ? "Copying…" : "Copy IPD vendors"}
          </Button>
          <Button onClick={() => openForm(null)} className="h-8 text-xs bg-blue-600 hover:bg-blue-700 gap-1.5"><Plus className="h-4 w-4" /> Add Supplier</Button>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <Input value={q} onChange={e => setQ(e.target.value)} placeholder="Search name, GSTIN, phone…" className="h-8 text-xs max-w-xs" />
        <span className="text-xs text-gray-400">{shown.length} suppliers</span>
      </div>
      <div className="border rounded-md bg-white overflow-auto">
        <table className="w-full text-xs">
          <thead><tr className="bg-gray-50 border-b text-gray-600 text-left">
            <th className="px-3 py-2 font-medium">Name</th><th className="px-3 py-2 font-medium">GSTIN</th><th className="px-3 py-2 font-medium">DL No.</th>
            <th className="px-3 py-2 font-medium">Phone</th><th className="px-3 py-2 font-medium">Address</th>
            <th className="px-3 py-2 font-medium text-center">Status</th><th className="px-3 py-2 font-medium text-center w-20">Actions</th>
          </tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={7} className="px-3 py-10 text-center text-gray-400">Loading…</td></tr>
            : shown.length === 0 ? <tr><td colSpan={7} className="px-3 py-10 text-center text-gray-400">No suppliers yet</td></tr>
            : shown.map(s => (
              <tr key={s._id} className="border-b last:border-0 hover:bg-gray-50">
                <td className="px-3 py-2 font-medium">{s.name}</td><td className="px-3 py-2 font-mono">{s.gstin}</td>
                <td className="px-3 py-2">{s.dlNo}</td><td className="px-3 py-2">{s.phone}</td>
                <td className="px-3 py-2 text-gray-500 max-w-xs truncate">{s.address}</td>
                <td className="px-3 py-2 text-center"><Badge variant={s.isActive ? "default" : "secondary"} className="text-[10px]">{s.isActive ? "Active" : "Inactive"}</Badge></td>
                <td className="px-3 py-2">
                  <div className="flex justify-center gap-1.5">
                    <button onClick={() => openForm(s)} className="p-1 text-blue-500 hover:bg-blue-50 rounded" title="Edit"><Pencil className="h-3.5 w-3.5" /></button>
                    {isAdmin && <button onClick={() => remove(s)} className="p-1 text-red-400 hover:bg-red-50 rounded" title="Delete"><Trash2 className="h-3.5 w-3.5" /></button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader><DialogTitle className="text-sm">{editing ? `Edit ${editing.name}` : "Add Supplier"}</DialogTitle></DialogHeader>
          <div className="grid grid-cols-2 gap-3 py-1">
            <div className="col-span-2 space-y-1"><Label className="text-xs">Name *</Label>
              <Input autoFocus value={form.name} onChange={e => set("name", e.target.value)} className="h-8 text-xs uppercase" /></div>
            <div className="space-y-1"><Label className="text-xs">GSTIN</Label>
              <Input value={form.gstin} maxLength={15} onChange={e => set("gstin", e.target.value.toUpperCase())} className="h-8 text-xs font-mono" /></div>
            <div className="space-y-1"><Label className="text-xs">Drug Licence No.</Label>
              <Input value={form.dlNo} onChange={e => set("dlNo", e.target.value)} className="h-8 text-xs uppercase" /></div>
            <div className="space-y-1"><Label className="text-xs">Phone</Label>
              <Input value={form.phone} onChange={e => set("phone", e.target.value)} className="h-8 text-xs" /></div>
            <label className="flex items-end gap-2 text-xs pb-2">
              <input type="checkbox" checked={form.isActive} onChange={e => set("isActive", e.target.checked)} /> Active
            </label>
            <div className="col-span-2 space-y-1"><Label className="text-xs">Address</Label>
              <Input value={form.address} onChange={e => set("address", e.target.value)} className="h-8 text-xs" /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" className="h-8 text-xs" onClick={() => setOpen(false)}>Cancel</Button>
            <Button className="h-8 text-xs bg-blue-600 hover:bg-blue-700" onClick={save} disabled={saving}>{saving ? "Saving…" : "Save"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog />
    </div>
  );
}
