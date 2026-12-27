// Prev / next page bar for the pharmacy tables. `page` is 0-based.
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";

interface Props { page: number; pageSize: number; total: number; onPage: (page: number) => void; disabled?: boolean; }

export default function Pager({ page, pageSize, total, onPage, disabled }: Props) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  const from = page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2 border-t text-xs text-gray-500">
      <span>{from.toLocaleString("en-IN")}–{to.toLocaleString("en-IN")} of {total.toLocaleString("en-IN")}</span>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="sm" className="h-7 px-2" disabled={disabled || page === 0} onClick={() => onPage(page - 1)}>
          <ChevronLeft className="h-3.5 w-3.5" /> Prev
        </Button>
        <span className="px-2">Page {page + 1} of {pages}</span>
        <Button variant="outline" size="sm" className="h-7 px-2" disabled={disabled || page >= pages - 1} onClick={() => onPage(page + 1)}>
          Next <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}
