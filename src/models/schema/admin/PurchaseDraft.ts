import mongoose, { Schema, Document, Types } from "mongoose";

export interface IPurchaseDraft extends Document {
  _id: Types.ObjectId;
  admin_id: Types.ObjectId;
  date?: Date;
  warehouse_id?: Types.ObjectId;
  supplier_id?: Types.ObjectId | null;
  tax_id?: Types.ObjectId;
  receipt_img?: string;
  payment_status?: "partial" | "full" | "later";
  exchange_rate?: number;
  total?: number;
  discount?: number;
  shipping_cost?: number;
  grand_total?: number;
  note?: string;
  quantity?: string;
  purchase_items: any[];
  purchase_materials: any[];
  financials: any[];
  purchase_due_payment: any[];
  installments: any[];
  createdAt: Date;
  updatedAt: Date;
}

const PurchaseDraftSchema = new Schema<IPurchaseDraft>(
  {
    admin_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true,
    },
    date: { type: Date },
    warehouse_id: { type: mongoose.Schema.Types.ObjectId, ref: "Warehouse" },
    supplier_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Supplier",
      default: null,
    },
    tax_id: { type: mongoose.Schema.Types.ObjectId, ref: "Taxes" },
    receipt_img: { type: String },
    payment_status: {
      type: String,
      enum: ["partial", "full", "later"],
    },
    exchange_rate: { type: Number, default: 1 },
    total: { type: Number, default: 0 },
    discount: { type: Number, default: 0 },
    shipping_cost: { type: Number, default: 0 },
    grand_total: { type: Number, default: 0 },
    note: { type: String },
    quantity: { type: String },
    purchase_items: { type: [Object], default: [] },
    purchase_materials: { type: [Object], default: [] },
    financials: { type: [Object], default: [] },
    purchase_due_payment: { type: [Object], default: [] },
    installments: { type: [Object], default: [] },
  },
  { timestamps: true }
);

export const PurchaseDraftModel = mongoose.model<IPurchaseDraft>(
  "PurchaseDraft",
  PurchaseDraftSchema
);
