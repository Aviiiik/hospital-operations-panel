// Import medicine names into the pharmacy item master (PharmaItem) from a
// "Stock Detail (Detail)" PDF export.
//
//   npm run import:stock-pdf                      # dry run: parse + report, writes nothing
//   npm run import:stock-pdf -- --write           # insert new items into MONGO_URI
//   npm run import:stock-pdf -- --write --gst=5   # GST % to give new items (default 12)
//   npm run import:stock-pdf -- --file=path/to/other.pdf
//
// The report is one wide table split across pages: first a block of
// "NAME [(GROUP CODE)] HSN MinStock MaxStock Stock" rows (one row per batch),
// then the other column groups (pack/unit, company, expiry/rate…) on later
// pages. Only the first block is read: it carries the item name and HSN.
// The bracketed code is a company/group code shared by many products, so
// items are de-duplicated by name. Existing items with the same name are
// left untouched, so the script is safe to re-run.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";
import dotenv from "dotenv";
import { PDFParse } from "pdf-parse";
import PharmaItem from "../models/PharmaItem.js";

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (name: string) => args.find(a => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
const WRITE = args.includes("--write");
const GST = Number(arg("gst") ?? 12);
const FILE = arg("file") ?? path.resolve(__dirname, "Stock_Detail__Detail__.pdf");
const CHUNK = 50; // pages per read

if (![0, 5, 12, 18, 28].includes(GST)) {
  console.error("--gst must be one of 0, 5, 12, 18, 28");
  process.exit(1);
}

// "NAME (CODE) 30049099 0 0 10.00" — code and HSN are optional, and the PDF
// sometimes drops the space between ")" and the HSN.
const ROW = /^(.+?)\s*(?:\(([^()]*)\))?\s*(\d{4,8})?\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)$/;
// First row of the next column group: "Strip 7.00 Strip 7.00 'S 1234.10".
const NEXT_SECTION = /^(\S+) [\d.]+ \1 [\d.]+ \S+ [\d.]+$/;
const HEADER = "NameToDisplay HSN/SAC MinStock MaxStock Stock";

interface Parsed { name: string; hsn: string; pack: string; unitsPerPack: number; stock: number }

// Drops "*" markers and the unit-conversion suffix some rows carry,
// e.g. "GABAPIN 600MG 10'S (10.0000 'S 10.0000 0)" → "GABAPIN 600MG 10'S".
const clean = (s: string) => s
  .replace(/\s*\(\s*\d+\.\d{4}[^)]*\)\s*$/, "")
  .replace(/\*+/g, " ")
  .replace(/\s+/g, " ")
  .trim()
  .toUpperCase();

// Read the pack off the end of the name: "10'S", "15 'S", "10 TAB", "15TAB",
// "100ML", "30 GM", "1'VIAL", "(10X5ML)". Countable packs give units per pack;
// liquids, creams and powders are sold whole (1 unit per pack).
function packOf(name: string): { pack: string; unitsPerPack: number } {
  // Normalise the separators the report uses: "10;S" / "10,S" / "10:TAB" / "10T".
  const n = name.toUpperCase()
    .replace(/(\d)\s*[;:,]\s*(S|TAB|CAP)\b/g, "$1'$2")
    .replace(/(\d)\s*''+/g, "$1'")
    .replace(/(\d)T$/, "$1 TAB")
    .replace(/\)+$/, "")
    .trim();
  const count = n.match(/(\d+)\s*'?\s*(S|TABS?|TABLETS?|CAPS?|CAPSULES?|PCS?|SACHETS?|STRIPS?|VIALS?|VAILS?|AMPS?|AMPOULES?|UNITS?|PACKS?)$/);
  const measure = n.match(/(\d+(?:\.\d+)?)\s*'?\s*(ML|GMS?|G|KG|LTR|L|MD|MDI)$/);
  if (measure) {
    const u = measure[2] === "G" || measure[2] === "GMS" ? "GM" : measure[2];
    return { pack: `${measure[1]} ${u}`, unitsPerPack: 1 };
  }
  if (count) {
    const k = Number(count[1]);
    const w = count[2];
    const unit = w.startsWith("CAP") ? " CAP" : w.startsWith("TAB") ? " TAB" : w === "S" ? "'S"
      : /^(VIAL|VAIL)/.test(w) ? " VIAL" : w.startsWith("AMP") ? " AMP" : ` ${w.replace(/S$/, "")}`;
    if (k >= 1 && k <= 500) return { pack: `${k}${unit}`, unitsPerPack: k };
  }
  return { pack: "", unitsPerPack: 1 };
}

async function readRows(file: string): Promise<{ rows: Parsed[]; skipped: string[]; pagesRead: number }> {
  const parser = new PDFParse({ data: new Uint8Array(fs.readFileSync(file)) });
  const info = await parser.getInfo();
  const total = info.total;
  const rows: Parsed[] = [];
  const skipped: string[] = [];
  let inTable = false, done = false, page = 1;

  while (!done && page <= total) {
    const last = Math.min(page + CHUNK - 1, total);
    const { text } = await parser.getText({ first: page, last });
    for (const raw of text.split("\n")) {
      const line = raw.trim();
      if (!line || /^-- \d+ of \d+ --$/.test(line)) continue;
      if (!inTable) { if (line === HEADER) inTable = true; continue; }
      if (NEXT_SECTION.test(line)) { done = true; break; }
      const m = line.match(ROW);
      if (!m) { skipped.push(line); continue; }
      const name = clean(m[1]);
      if (!name || /^[\d.\s-]+$/.test(name)) { skipped.push(line); continue; }
      rows.push({ name, hsn: m[3] ?? "", ...packOf(name), stock: Number(m[6]) || 0 });
    }
    process.stdout.write(`\r  read pages ${page}-${last} of ${total} — ${rows.length} rows`);
    page = last + 1;
  }
  process.stdout.write("\n");
  await parser.destroy();
  if (!inTable) throw new Error(`"${HEADER}" header not found — is this a Stock Detail (Detail) report?`);
  return { rows, skipped, pagesRead: page - 1 };
}

async function run() {
  console.log(`Reading ${FILE}`);
  const { rows, skipped, pagesRead } = await readRows(FILE);

  // One item per name (the report lists one row per batch).
  const byName = new Map<string, Parsed>();
  for (const r of rows) {
    const prev = byName.get(r.name);
    if (!prev) byName.set(r.name, { ...r });
    else { prev.stock += r.stock; if (!prev.hsn && r.hsn) prev.hsn = r.hsn; }
  }
  const unique = [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));

  console.log(`Parsed ${rows.length} batch rows from ${pagesRead} pages → ${unique.length} distinct items`);
  console.log(`  with HSN: ${unique.filter(u => u.hsn).length}, with pack size: ${unique.filter(u => u.pack).length}`);
  if (skipped.length) {
    console.log(`  ${skipped.length} unreadable line(s), not imported:`);
    skipped.slice(0, 15).forEach(s => console.log(`    ${s}`));
    if (skipped.length > 15) console.log(`    … and ${skipped.length - 15} more`);
  }
  console.log("  sample:");
  for (const u of unique.filter((_, i) => i % Math.max(1, Math.floor(unique.length / 12)) === 0).slice(0, 12)) {
    console.log(`    ${u.name.padEnd(48)} HSN ${u.hsn.padEnd(8)} pack ${(u.pack || "-").padEnd(8)} ${u.unitsPerPack}/pack`);
  }

  if (!WRITE) {
    console.log("\nDry run — nothing written. Re-run with --write to insert into the database in MONGO_URI.");
    return;
  }

  const uri = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hospital_db";
  await mongoose.connect(uri);
  console.log(`\nConnected to ${mongoose.connection.host}:${mongoose.connection.port}/${mongoose.connection.name}`);
  const existing = new Set((await PharmaItem.find({}, "name").lean()).map((i: { name: string }) => clean(i.name)));
  const fresh = unique.filter(u => !existing.has(u.name));
  const docs = fresh.map(u => ({
    name: u.name, hsn: u.hsn, pack: u.pack, unitsPerPack: u.unitsPerPack, gstPct: GST, isActive: true,
  }));
  for (let i = 0; i < docs.length; i += 1000) {
    await PharmaItem.insertMany(docs.slice(i, i + 1000), { ordered: false });
  }
  console.log(`Inserted ${docs.length} new items (GST ${GST}%); ${unique.length - docs.length} already existed and were left as they are.`);
  console.log("Stock quantities are NOT imported (the report has no batch numbers or expiry). Enter opening stock as a purchase.");
  await mongoose.disconnect();
}

run().catch(async err => {
  console.error("\n" + (err?.message ?? err));
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
