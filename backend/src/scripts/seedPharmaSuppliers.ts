// Copies the IPD vendor list (Investigation Vendors) into the pharmacy
// supplier master, so the pharmacy has the same vendors as IPD. Matched by
// name; suppliers already present are skipped, so it is safe to re-run.
// The same sync is on Pharmacy → Suppliers → "Copy IPD vendors".
// Run: npm run seed:pharma-suppliers
import mongoose from "mongoose";
import dotenv from "dotenv";
import { syncSuppliersFromIpdVendors } from "../services/pharmacyService.js";

dotenv.config();

const MONGO_URI = process.env.MONGO_URI || "mongodb://localhost:27017/hospital";

async function run() {
  await mongoose.connect(MONGO_URI);
  console.log("Connected to MongoDB");
  const { added, skipped, vendors } = await syncSuppliersFromIpdVendors();
  added.forEach(n => console.log(`  ✓ ${n}`));
  console.log(`\nDone. ${vendors} IPD vendors — added: ${added.length}  skipped (already a supplier): ${skipped}`);
  await mongoose.disconnect();
}

run().catch(err => {
  console.error(err);
  process.exit(1);
});
