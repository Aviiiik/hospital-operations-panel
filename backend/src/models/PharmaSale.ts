import mongoose from "mongoose";

const saleRowSchema = new mongoose.Schema({
  item:         { type: mongoose.Schema.Types.ObjectId, ref: "PharmaItem", required: true },
  itemName:     { type: String, required: true },
  hsn:          { type: String, default: "" },
  pack:         { type: String, default: "" },
  batch:        { type: mongoose.Schema.Types.ObjectId, ref: "PharmaBatch", required: true },
  batchNo:      { type: String, required: true },
  expiry:       { type: Date },
  mrp:          { type: Number, default: 0 },   // per pack
  unitsPerPack: { type: Number, default: 1 },
  qty:          { type: Number, required: true }, // loose units sold
  discPct:      { type: Number, default: 0 },
  gstPct:       { type: Number, default: 0 },
  gross:        { type: Number, default: 0 },   // qty × unit MRP
  amount:       { type: Number, default: 0 },   // after item + bill discount, GST-inclusive
  taxable:      { type: Number, default: 0 },
  gstAmt:       { type: Number, default: 0 },
}, { _id: false });

// type "sale" removes stock, "return" puts it back.
const pharmaSaleSchema = new mongoose.Schema({
  type:          { type: String, enum: ["sale", "return"], default: "sale" },
  billNo:        { type: String, required: true, unique: true },
  billDate:      { type: Date, default: Date.now },
  patientName:   { type: String, default: "" },
  phone:         { type: String, default: "" },
  doctor:        { type: String, default: "" },
  paymentMode:   { type: String, enum: ["cash", "upi", "card", "credit"], default: "cash" },
  againstBillNo: { type: String, default: "" },  // for returns
  items:         [saleRowSchema],
  gross:         { type: Number, default: 0 },
  itemDiscount:  { type: Number, default: 0 },
  billDiscPct:   { type: Number, default: 0 },
  billDiscount:  { type: Number, default: 0 },
  taxable:       { type: Number, default: 0 },
  cgst:          { type: Number, default: 0 },
  sgst:          { type: Number, default: 0 },
  roundOff:      { type: Number, default: 0 },
  net:           { type: Number, default: 0 },
  createdBy:     { type: String, default: "" },
}, { timestamps: true });

pharmaSaleSchema.index({ billDate: -1 });
pharmaSaleSchema.index({ type: 1, billDate: -1 });

export default mongoose.model("PharmaSale", pharmaSaleSchema);
