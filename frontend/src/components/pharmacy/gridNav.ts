// Spreadsheet-style focus movement for the billing grids. Every editable cell
// carries data-cell="<row>:<col>" inside the grid element; Enter moves right
// (skipping disabled cells) and wraps to the next row, ↑/↓ move between rows.

export function focusCell(grid: HTMLElement | null, row: number, col: number): boolean {
  const el = grid?.querySelector<HTMLElement>(`[data-cell="${row}:${col}"]`);
  if (!el || (el as HTMLInputElement).disabled) return false;
  el.focus();
  if (el instanceof HTMLInputElement) el.select();
  return true;
}

// Move focus to the next enabled cell after (row, col). Returns false when the
// row has no more cells, so the caller can start/append the next row.
export function focusNextInRow(grid: HTMLElement | null, row: number, col: number, lastCol: number): boolean {
  for (let c = col + 1; c <= lastCol; c++) if (focusCell(grid, row, c)) return true;
  return false;
}

export function parseCell(el: EventTarget | null): { row: number; col: number } | null {
  const v = (el as HTMLElement | null)?.dataset?.cell;
  if (!v) return null;
  const [row, col] = v.split(":").map(Number);
  return Number.isFinite(row) && Number.isFinite(col) ? { row, col } : null;
}

// "0327" / "3/27" / "03-2027" → "03/27"; anything else passes through for the server to judge.
export function normalizeExpiry(raw: string): string {
  const s = raw.trim();
  const digits = s.replace(/\D/g, "");
  if (/^\d{4}$/.test(digits) && !/[/\-.]/.test(s)) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  const m = s.match(/^(\d{1,2})\s*[/\-.]\s*(\d{2}|\d{4})$/);
  if (m) return `${m[1].padStart(2, "0")}/${m[2].slice(-2)}`;
  return s;
}
