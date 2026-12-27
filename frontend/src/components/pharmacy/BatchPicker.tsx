// Batch chooser shown after an item is picked. Batches arrive earliest-expiry
// first (FEFO) and the first sellable one is pre-selected, so Enter takes it.
import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import pharmacyService, {
  expiryStatus, fmtExpiry, fmtStock, inr, type PharmaBatch, type PharmaItem,
} from "@/services/pharmacyService";

interface Props {
  item: PharmaItem | null;
  open: boolean;
  allowExpired?: boolean;            // returns may take back / send back expired stock
  includeEmpty?: boolean;            // sale returns may go to a batch now at zero stock
  onPick: (batch: PharmaBatch) => void;
  onClose: () => void;
}

export default function BatchPicker({ item, open, allowExpired = false, includeEmpty = false, onPick, onClose }: Props) {
  const [batches, setBatches] = useState<PharmaBatch[]>([]);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const [openSeq, setOpenSeq] = useState(0);
  const [prevOpen, setPrevOpen] = useState(open);
  // Each time the picker opens, force a fresh fetch (stock may have changed).
  if (prevOpen !== open) { setPrevOpen(open); if (open) { setOpenSeq(n => n + 1); setLoadedFor(null); } }
  const loading = open && !!item && loadedFor !== `${item._id}#${openSeq}`;

  const selectable = (b: PharmaBatch) => allowExpired || expiryStatus(b.expiry) !== "expired";

  useEffect(() => {
    if (!open || !item) return;
    let live = true;
    const key = `${item._id}#${openSeq}`;
    pharmacyService.getItemBatches(item._id, includeEmpty)
      .then(bs => {
        if (!live) return;
        setBatches(bs);
        const first = bs.findIndex(b => allowExpired || expiryStatus(b.expiry) !== "expired");
        setActive(first < 0 ? 0 : first);
      })
      .catch(() => { if (live) setBatches([]); })
      .finally(() => { if (live) setLoadedFor(key); });
    return () => { live = false; };
  }, [open, item, allowExpired, includeEmpty, openSeq]);

  function move(dir: 1 | -1) {
    setActive(a => {
      let i = a;
      for (let n = 0; n < batches.length; n++) {
        i = Math.min(Math.max(i + dir, 0), batches.length - 1);
        if (selectable(batches[i])) return i;
      }
      return a;
    });
  }

  function handleKey(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
    else if (e.key === "Enter") {
      e.preventDefault();
      const b = batches[active];
      if (b && selectable(b)) onPick(b);
    }
  }

  const upp = item?.unitsPerPack || 1;

  return (
    <Dialog open={open} onOpenChange={o => { if (!o) onClose(); }}>
      <DialogContent className="max-w-2xl p-0 gap-0" onKeyDown={handleKey}>
        <DialogHeader className="px-4 pt-4 pb-2">
          <DialogTitle className="text-sm">Select batch — {item?.name}</DialogTitle>
          <DialogDescription className="text-xs">
            {item?.pack} · ↑/↓ to move · Enter to select · Esc to cancel
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-80 overflow-auto border-t" tabIndex={0} autoFocus>
          <table className="w-full text-xs">
            <thead className="bg-gray-50 sticky top-0">
              <tr className="text-gray-500 text-[10px] uppercase">
                <th className="px-3 py-1.5 text-left">Batch</th>
                <th className="px-3 py-1.5 text-left">Expiry</th>
                <th className="px-3 py-1.5 text-right">MRP</th>
                <th className="px-3 py-1.5 text-right">P.Rate</th>
                <th className="px-3 py-1.5 text-right">Stock</th>
              </tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan={5} className="px-3 py-6 text-center text-gray-400">Loading…</td></tr>}
              {!loading && !batches.length && (
                <tr><td colSpan={5} className="px-3 py-6 text-center text-gray-400">No stock for this item. Enter a purchase first.</td></tr>
              )}
              {!loading && batches.map((b, idx) => {
                const st = expiryStatus(b.expiry);
                const can = selectable(b);
                const isActive = idx === active;
                return (
                  <tr
                    key={b._id}
                    onMouseDown={e => { e.preventDefault(); if (can) onPick(b); }}
                    onMouseEnter={() => can && setActive(idx)}
                    className={`border-b last:border-0 ${can ? "cursor-pointer" : "cursor-not-allowed opacity-60"} ${
                      isActive ? "bg-blue-600 text-white" : st === "expired" ? "bg-red-50" : st === "near" ? "bg-amber-50" : ""}`}
                  >
                    <td className="px-3 py-1.5 font-mono font-semibold">{b.batchNo}</td>
                    <td className="px-3 py-1.5">
                      {fmtExpiry(b.expiry)}
                      {st !== "ok" && (
                        <span className={`ml-2 text-[10px] font-semibold ${isActive ? "text-white" : st === "expired" ? "text-red-600" : "text-amber-700"}`}>
                          {st === "expired" ? "EXPIRED" : "NEAR EXPIRY"}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-1.5 text-right">{inr(b.mrp)}</td>
                    <td className="px-3 py-1.5 text-right">{inr(b.pRate)}</td>
                    <td className="px-3 py-1.5 text-right font-mono">{fmtStock(b.qty, upp)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </DialogContent>
    </Dialog>
  );
}
