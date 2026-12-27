import mongoose from "mongoose";

// One row per (item, batchNo). `qty` is stock on hand in LOOSE UNITS
// (packs × item.unitsPerPack) so strips and loose tablets share one counter.
const pharmaBatchSchema = new mongoose.Schema({
  item:     { type: mongoose.Schema.Types.ObjectId, ref: "PharmaItem", required: true },
  batchNo:  { type: String, required: true, trim: true },
  expiry:   { type: Date, required: true },   // last day of the MM/YY month
  mrp:      { type: Number, default: 0 },     // per pack
  pRate:    { type: Number, default: 0 },     // purchase rate per pack, excl. GST
  qty:      { type: Number, default: 0 },     // units on hand
}, { timestamps: true });

pharmaBatchSchema.index({ item: 1, batchNo: 1 }, { unique: true });
pharmaBatchSchema.index({ item: 1, expiry: 1 });
pharmaBatchSchema.index({ expiry: 1, qty: 1 });

export default mongoose.model("PharmaBatch", pharmaBatchSchema);
