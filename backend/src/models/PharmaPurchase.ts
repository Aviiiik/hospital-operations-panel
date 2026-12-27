import mongoose from "mongoose";

const purchaseRowSchema = new mongoose.Schema({
  item:         { type: mongoose.Schema.Types.ObjectId, ref: "PharmaItem", required: true },
  itemName:     { type: String, required: true },
  hsn:          { type: String, default: "" },
  pack:         { type: String, default: "" },
  batch:        { type: mongoose.Schema.Types.ObjectId, ref: "PharmaBatch", required: true },
  batchNo:      { type: String, required: true },
  expiry:       { type: Date, required: true },
  qty:          { type: Number, required: true }, // packs billed
  free:         { type: Number, default: 0 },     // free packs
  unitsPerPack: { type: Number, default: 1 },
  units:        { type: Number, default: 0 },     // (qty + free) × unitsPerPack — what hit stock
  pRate:        { type: Number, default: 0 },     // per pack, excl. GST
  mrp:          { type: Number, default: 0 },
  discPct:      { type: Number, default: 0 },
  gstPct:       { type: Number, default: 0 },
  taxable:      { type: Number, default: 0 },
  gstAmt:       { type: Number, default: 0 },
  total:        { type: Number, default: 0 },
}, { _id: false });

// type "purchase" adds stock, "return" (to supplier) removes it.
const pharmaPurchaseSchema = new mongoose.Schema({
  type:         { type: String, enum: ["purchase", "return"], default: "purchase" },
  entryNo:      { type: String, required: true, unique: true },
  supplier:     { type: mongoose.Schema.Types.ObjectId, ref: "PharmaSupplier" },
  supplierName: { type: String, default: "" },
  invoiceNo:    { type: String, default: "" },
  invoiceDate:  { type: Date, default: Date.now },
  items:        [purchaseRowSchema],
  taxable:      { type: Number, default: 0 },
  cgst:         { type: Number, default: 0 },
  sgst:         { type: Number, default: 0 },
  roundOff:     { type: Number, default: 0 },
  net:          { type: Number, default: 0 },
  createdBy:    { type: String, default: "" },
}, { timestamps: true });

pharmaPurchaseSchema.index({ invoiceDate: -1 });
pharmaPurchaseSchema.index({ type: 1, invoiceDate: -1 });

export default mongoose.model("PharmaPurchase", pharmaPurchaseSchema);
