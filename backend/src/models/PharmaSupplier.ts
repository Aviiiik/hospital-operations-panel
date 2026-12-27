import mongoose from "mongoose";

const pharmaSupplierSchema = new mongoose.Schema({
  name:     { type: String, required: true, trim: true },
  gstin:    { type: String, default: "", trim: true },
  dlNo:     { type: String, default: "", trim: true },
  phone:    { type: String, default: "", trim: true },
  address:  { type: String, default: "", trim: true },
  isActive: { type: Boolean, default: true },
}, { timestamps: true });

pharmaSupplierSchema.index({ isActive: 1, name: 1 });

export default mongoose.model("PharmaSupplier", pharmaSupplierSchema);
