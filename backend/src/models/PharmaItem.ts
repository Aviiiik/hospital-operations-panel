import mongoose from "mongoose";

// Pharmacy item master (Marg-style). Stock is NOT stored here — it lives on
// PharmaBatch rows and is summed on demand.
const pharmaItemSchema = new mongoose.Schema({
  code:         { type: String, default: "", trim: true },
  name:         { type: String, required: true, trim: true },
  company:      { type: String, default: "", trim: true },
  salt:         { type: String, default: "", trim: true },
  hsn:          { type: String, default: "", trim: true },
  gstPct:       { type: Number, enum: [0, 5, 12, 18, 28], default: 12 },
  pack:         { type: String, default: "", trim: true },   // e.g. "10 TAB", "100 ML"
  unitsPerPack: { type: Number, default: 1, min: 1 },        // loose units in one pack/strip
  rack:         { type: String, default: "", trim: true },
  minStock:     { type: Number, default: 0, min: 0 },        // in packs
  schedule:     { type: String, enum: ["", "H", "H1", "X"], default: "" },
  defaultMrp:   { type: Number, default: 0 },                // per pack; batch MRP wins when present
  isActive:     { type: Boolean, default: true },
}, { timestamps: true });

pharmaItemSchema.index({ isActive: 1, name: 1 });
pharmaItemSchema.index({ code: 1 }, { unique: true, partialFilterExpression: { code: { $gt: "" } } });

export default mongoose.model("PharmaItem", pharmaItemSchema);
