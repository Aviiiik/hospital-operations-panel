import express from "express";
import jwt from "jsonwebtoken";
import * as svc from "../services/pharmacyService.js";

const router = express.Router();

// Pharmacy is limited to Admin + Pharmacist. Masters (items, suppliers) can be
// added/edited by both, but deleted by Admin only; bills can be deleted by Admin only.
const requireRoles = (roles: string[]) => (req: any, res: any, next: any) => {
  const auth = req.headers.authorization;
  if (!auth?.startsWith("Bearer ")) return res.status(401).json({ message: "Unauthorized" });
  try {
    const decoded: any = jwt.verify(auth.slice(7), process.env.JWT_SECRET || "fallback_secret");
    if (!roles.includes(decoded.role?.toLowerCase())) return res.status(403).json({ message: "Access denied" });
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ message: "Invalid token" });
  }
};

const requirePharmacy = requireRoles(["admin", "pharmacist"]);
const requireAdmin    = requireRoles(["admin"]);

// Wrap a handler: send { success, data }, 404 on null, PharmacyError status on failure.
const handle = (fn: (req: any) => Promise<any>, status = 200) => async (req: any, res: any) => {
  try {
    const data = await fn(req);
    if (data === null || data === undefined) return res.status(404).json({ message: "Not found" });
    res.status(status).json({ success: true, data });
  } catch (err: any) {
    if (err instanceof svc.PharmacyError) return res.status(err.status).json({ message: err.message });
    if (err?.code === 11000) return res.status(409).json({ message: "A record with this code already exists" });
    if (err?.name === "ValidationError" || err?.name === "CastError") return res.status(400).json({ message: err.message });
    console.error(err);
    res.status(500).json({ message: err.message });
  }
};

const str = (v: any) => (typeof v === "string" ? v : undefined);

// ─── Meta ─────────────────────────────────────────────────────────────────────
router.get("/next-bill-no", requirePharmacy, handle(req => svc.getNextBillNo(String(req.query.kind || "sale"))));
router.get("/dashboard",    requirePharmacy, handle(req => svc.getDashboard(str(req.query.from), str(req.query.to))));

// ─── Items ────────────────────────────────────────────────────────────────────
// Billing search: ?q=&limit= (≤200, default 50).
router.get("/items", requirePharmacy, handle(req => {
  const limit = parseInt(String(req.query.limit || "0"), 10) || undefined;
  return svc.listItems({ q: str(req.query.q), activeOnly: req.query.all !== "1", limit });
}));
// Item master page: ?q=&skip=&limit= → { items, total }.
router.get("/items/page", requirePharmacy, handle(req => svc.listItemsPage({
  q: str(req.query.q), activeOnly: req.query.all !== "1",
  limit: parseInt(String(req.query.limit || "0"), 10) || undefined,
  skip: parseInt(String(req.query.skip || "0"), 10) || 0,
})));
router.get("/items/:id/batches", requirePharmacy, handle(req => svc.getItemBatches(req.params.id, req.query.all === "1")));
router.post("/items",       requirePharmacy, handle(req => svc.createItem(req.body), 201));
router.post("/items/:id/stock",      requirePharmacy, handle(req => svc.adjustStock(req.params.id, req.body, req.user?.id)));
router.get("/items/:id/adjustments", requirePharmacy, handle(req => svc.listAdjustments(req.params.id)));
router.put("/items/:id",    requirePharmacy, handle(req => svc.updateItem(req.params.id, req.body)));
router.delete("/items/:id", requireAdmin,    handle(req => svc.deleteItem(req.params.id)));

// ─── Suppliers ────────────────────────────────────────────────────────────────
router.get("/suppliers",        requirePharmacy, handle(req => svc.listSuppliers(req.query.all !== "1")));
router.post("/suppliers",       requirePharmacy, handle(req => svc.createSupplier(req.body), 201));
router.post("/suppliers/sync-ipd-vendors", requirePharmacy, handle(() => svc.syncSuppliersFromIpdVendors()));
router.put("/suppliers/:id",    requirePharmacy, handle(req => svc.updateSupplier(req.params.id, req.body)));
router.delete("/suppliers/:id", requireAdmin,    handle(req => svc.deleteSupplier(req.params.id)));

// ─── Sales (and sale returns) ─────────────────────────────────────────────────
// ?from&to&type&q&skip&limit → { rows (no item lines), total, skip, limit, summary }
const listOpts = (req: any) => ({
  from: str(req.query.from), to: str(req.query.to), type: str(req.query.type), q: str(req.query.q),
  skip: parseInt(String(req.query.skip || "0"), 10) || 0,
  limit: parseInt(String(req.query.limit || "0"), 10) || undefined,
});
router.get("/sales",        requirePharmacy, handle(req => svc.listSales(listOpts(req))));
router.get("/sales/:id",    requirePharmacy, handle(req => svc.getSale(req.params.id)));
router.post("/sales",       requirePharmacy, handle(req => svc.createSale(req.body, req.user?.id), 201));
router.put("/sales/:id",    requirePharmacy, handle(req => svc.updateSale(req.params.id, req.body)));
router.delete("/sales/:id", requireAdmin,    handle(req => svc.deleteSale(req.params.id)));

// ─── Purchases (and purchase returns) ─────────────────────────────────────────
router.get("/purchases",        requirePharmacy, handle(req => svc.listPurchases(listOpts(req))));
router.get("/purchases/:id",    requirePharmacy, handle(req => svc.getPurchase(req.params.id)));
router.post("/purchases",       requirePharmacy, handle(req => svc.createPurchase(req.body, req.user?.id), 201));
router.put("/purchases/:id",    requirePharmacy, handle(req => svc.updatePurchase(req.params.id, req.body)));
router.delete("/purchases/:id", requireAdmin,    handle(req => svc.deletePurchase(req.params.id)));

// ─── Stock & reports ──────────────────────────────────────────────────────────
router.get("/stock",             requirePharmacy, handle(req => svc.getStock({ q: str(req.query.q), includeZero: req.query.all === "1" })));
router.get("/reports/low-stock", requirePharmacy, handle(() => svc.getLowStock()));
router.get("/reports/expiry",    requirePharmacy, handle(req => svc.getExpiring(parseInt(String(req.query.days ?? "90"), 10) || 0)));
router.get("/reports/gst",       requirePharmacy, handle(req => svc.getGstSummary(str(req.query.from), str(req.query.to))));

export default router;
