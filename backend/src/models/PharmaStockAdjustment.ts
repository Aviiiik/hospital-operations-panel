import mongoose from "mongoose";

// Audit trail for stock changed by hand (opening stock, physical-count
// corrections, breakage) rather than by a purchase or sale.
const pharmaStockAdjustmentSchema = new mongoose.Schema({
  item:      { type: mongoose.Schema.Types.ObjectId, ref: "PharmaItem", required: true },
  itemName:  { type: String, default: "" },
  batch:     { type: mongoose.Schema.Types.ObjectId, ref: "PharmaBatch", required: true },
  batchNo:   { type: String, default: "" },
  before:    { type: Number, default: 0 },   // units
  after:     { type: Number, default: 0 },   // units
  delta:     { type: Number, default: 0 },   // units
  reason:    { type: String, default: "" },
  createdBy: { type: String, default: "" },
}, { timestamps: true });

pharmaStockAdjustmentSchema.index({ item: 1, createdAt: -1 });

export default mongoose.model("PharmaStockAdjustment", pharmaStockAdjustmentSchema);
