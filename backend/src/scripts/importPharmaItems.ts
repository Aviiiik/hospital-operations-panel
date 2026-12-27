// One-time import: copies the existing IPD medicine catalogue (PharmacyMedicine)
// into the new pharmacy item master (PharmaItem). Safe to re-run — items whose
// code already exists are skipped. Run: npm run import:pharma-items
import mongoose from "mongoose";
import dotenv from "dotenv";
import PharmacyMedicine from "../models/PharmacyMedicine.js";
import PharmaItem from "../models/PharmaItem.js";

dotenv.config();

// "10 TAB", "1X10", "15's" → 10 / 10 / 15; anything unreadable → 1.
function unitsFromPack(pack: string): number {
  const s = (pack || "").toUpperCase();
  const x = s.match(/(\d+)\s*[X*]\s*(\d+)/);
  if (x) return Math.max(1, Number(x[2]));
  if (/\bML\b|\bGM?\b|\bKG\b|\bLTR?\b/.test(s)) return 1;
  const n = s.match(/(\d+)/);
  return n ? Math.max(1, Math.min(1000, Number(n[1]))) : 1;
}

async function run() {
  await mongoose.connect(process.env.MONGO_URI || "mongodb://127.0.0.1:27017/hospital_db");
  const meds = await PharmacyMedicine.find({}).lean() as any[];
  const existing = new Set((await PharmaItem.find({}, "code").lean()).map((i: any) => i.code));
  let added = 0, skipped = 0;
  for (const m of meds) {
    const code = String(m.itemCode || "").trim().toUpperCase();
    if (code && existing.has(code)) { skipped++; continue; }
    const pack = String(m.packingPower || m.unitName || "").trim().toUpperCase();
    await PharmaItem.create({
      code,
      name: String(m.termName || "").trim().toUpperCase(),
      pack,
      unitsPerPack: unitsFromPack(pack),
      rack: String(m.boxNo || "").trim().toUpperCase(),
      defaultMrp: Number(m.mrp) || 0,
      isActive: m.isActive !== false,
    });
    if (code) existing.add(code);
    added++;
  }
  console.log(`Imported ${added} items, skipped ${skipped} already present (of ${meds.length}).`);
  console.log("Review GST %, HSN and units-per-pack in Pharmacy → Items before billing.");
  await mongoose.disconnect();
}

run().catch(err => { console.error(err); process.exit(1); });
