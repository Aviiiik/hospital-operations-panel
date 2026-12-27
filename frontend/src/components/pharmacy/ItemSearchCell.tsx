// Keyboard-first item lookup for the billing grids: type to search, ↑/↓ to
// move, Enter to pick, Esc to close. The list is position:fixed so it is not
// clipped by the grid's scroll container.
import { useEffect, useLayoutEffect, useRef, useState, forwardRef } from "react";
import { createPortal } from "react-dom";
import pharmacyService, { fmtStock, type PharmaItem } from "@/services/pharmacyService";

interface Props {
  value: PharmaItem | null;
  onSelect: (item: PharmaItem) => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void; // grid navigation when list is closed
  placeholder?: string;
  className?: string;
  "data-cell"?: string;
}

const ItemSearchCell = forwardRef<HTMLInputElement, Props>(function ItemSearchCell(
  { value, onSelect, onKeyDown, placeholder = "Type item name…", className = "", ...rest }, ref,
) {
  const [text, setText] = useState(value?.name ?? "");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<PharmaItem[]>([]);
  const [active, setActive] = useState(0);
  const [loading, setLoading] = useState(false);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const reqId = useRef(0);

  // Keep the shown text in step when the row's item is changed from outside
  // (adjusting state during render, per React's "you might not need an effect").
  const valueKey = `${value?._id ?? ""}|${value?.name ?? ""}`;
  const [prevKey, setPrevKey] = useState(valueKey);
  if (prevKey !== valueKey) { setPrevKey(valueKey); setText(value?.name ?? ""); }

  useEffect(() => {
    if (!open) return;
    const q = text.trim();
    if (q.length < 1) return;
    const id = ++reqId.current;
    const t = setTimeout(() => {
      setLoading(true);
      pharmacyService.getItems({ q, limit: 25 })
        .then(items => { if (id === reqId.current) { setResults(items); setActive(0); } })
        .catch(() => { if (id === reqId.current) setResults([]); })
        .finally(() => { if (id === reqId.current) setLoading(false); });
    }, 150);
    return () => clearTimeout(t);
  }, [text, open]);

  useLayoutEffect(() => {
    if (open && inputRef.current) setRect(inputRef.current.getBoundingClientRect());
  }, [open, results.length]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (inputRef.current?.contains(e.target as Node) || listRef.current?.contains(e.target as Node)) return;
      setOpen(false);
      setText(value?.name ?? "");
    };
    const reposition = () => inputRef.current && setRect(inputRef.current.getBoundingClientRect());
    document.addEventListener("mousedown", close);
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    return () => {
      document.removeEventListener("mousedown", close);
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
    };
  }, [open, value?.name]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function pick(item: PharmaItem) {
    setOpen(false);
    setText(item.name);
    onSelect(item);
  }

  function handleKey(e: React.KeyboardEvent<HTMLInputElement>) {
    if (open && results.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); setActive(a => Math.min(a + 1, results.length - 1)); return; }
      if (e.key === "ArrowUp")   { e.preventDefault(); setActive(a => Math.max(a - 1, 0)); return; }
      if (e.key === "Enter")     { e.preventDefault(); e.stopPropagation(); pick(results[active]); return; }
    }
    if (open && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); setText(value?.name ?? ""); return; }
    if (open && e.key === "Enter") { e.preventDefault(); return; } // still searching / no match
    onKeyDown?.(e);
  }

  return (
    <>
      <input
        {...rest}
        ref={el => {
          inputRef.current = el;
          if (typeof ref === "function") ref(el); else if (ref) ref.current = el;
        }}
        value={text}
        placeholder={placeholder}
        onChange={e => { setText(e.target.value); setOpen(true); if (!e.target.value.trim()) setResults([]); }}
        onFocus={e => e.target.select()}
        onKeyDown={handleKey}
        autoComplete="off"
        className={`w-full h-7 px-1.5 text-xs bg-transparent outline-none focus:bg-yellow-50 focus:ring-1 focus:ring-blue-400 rounded-sm uppercase ${className}`}
      />
      {open && rect && text.trim() && createPortal(
        <div
          ref={listRef}
          style={{ position: "fixed", top: rect.bottom + 2, left: rect.left, width: Math.max(rect.width, 560), zIndex: 60 }}
          className="max-h-72 overflow-auto rounded-md border bg-white shadow-lg text-xs"
        >
          <div className="grid grid-cols-[1fr_90px_110px_70px_60px] gap-2 px-2 py-1 bg-gray-50 border-b text-[10px] font-semibold text-gray-500 sticky top-0">
            <span>Item</span><span>Pack</span><span>Company</span><span className="text-right">Stock</span><span>Rack</span>
          </div>
          {loading && !results.length && <div className="px-2 py-2 text-gray-400">Searching…</div>}
          {!loading && !results.length && <div className="px-2 py-2 text-gray-400">No item matches “{text}”</div>}
          {results.map((it, idx) => (
            <div
              key={it._id}
              data-idx={idx}
              onMouseDown={e => { e.preventDefault(); pick(it); }}
              onMouseEnter={() => setActive(idx)}
              className={`grid grid-cols-[1fr_90px_110px_70px_60px] gap-2 px-2 py-1 cursor-pointer ${
                idx === active ? "bg-blue-600 text-white" : "hover:bg-blue-50"}`}
            >
              <span className="truncate font-medium">
                {it.name}
                {it.salt && <span className={`ml-1 ${idx === active ? "text-blue-100" : "text-gray-400"}`}>({it.salt})</span>}
              </span>
              <span className="truncate">{it.pack}</span>
              <span className="truncate">{it.company}</span>
              <span className={`text-right font-mono ${it.sellableUnits > 0 ? "" : idx === active ? "text-red-200" : "text-red-500"}`}>
                {fmtStock(it.sellableUnits, it.unitsPerPack)}
              </span>
              <span className="truncate">{it.rack}</span>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
});

export default ItemSearchCell;
