import Joi from "joi";

export const optionSchema = Joi.string(); // مجرد ObjectId

export const createPurchaseItemOptionSchema = Joi.object({
  product_price_id: Joi.string().allow(null, "").optional(),
  variant_id: Joi.string().allow(null, "").optional(),
  option_id: Joi.string().optional(),
  quantity: Joi.number().optional(),
  unit_cost: Joi.number().optional(),
  unit_cost_after_discount: Joi.number().optional(),
});


export const createPurchaseItemVariationSchema = Joi.object({
  product_price_id: Joi.string().allow(null, "").optional(),
  variant_id: Joi.string().allow(null, "").optional(),
  option_id: Joi.string().optional(),
  quantity: Joi.number().required(),
  unit_cost: Joi.number().optional(),
  unit_cost_after_discount: Joi.number().optional(),
  options: Joi.array().items(Joi.object({
    option_id: Joi.string().required()
  })).optional(),
});

export const createPurchaseItemSchema = Joi.object({
  date: Joi.date().required(),
  category_id: Joi.string().optional(),
  product_id: Joi.string().optional(),
  product_price_id: Joi.string().allow(null, "").optional(),
  variant_id: Joi.string().allow(null, "").optional(),
  product_code: Joi.string().optional(),
  quantity: Joi.number().optional(),
  expiry_date: Joi.date().optional(),
  unit_cost: Joi.number().required(),
  discount: Joi.number().required(),
  tax: Joi.number().required(),
  subtotal: Joi.number().required(),
  patch_number: Joi.string().optional(),
  date_of_expiery: Joi.date().optional(),
  discount_share: Joi.number().optional(),
  unit_cost_after_discount: Joi.number().optional(),
  options: Joi.array().items(createPurchaseItemOptionSchema).optional(),
  variations: Joi.array().items(createPurchaseItemVariationSchema).optional(),
});

export const createPurchaseDuePaymentSchema = Joi.object({
  date: Joi.date().required(),
  amount: Joi.number().required(),
});

export const createFinancialSchema = Joi.object({
  financial_id: Joi.string().required(),
  payment_amount: Joi.number().required(),
});

export const createInstallmentSchema = Joi.object({
  date: Joi.date().required(),
  amount: Joi.number().required(),
});

export const createPurchaseSchema = Joi.object({
  date: Joi.string().required(),
  warehouse_id: Joi.string().required(),
  receipt_img: Joi.string().optional(),
  // currency_id: Joi.string().optional(),
  supplier_id: Joi.string().optional(),
  tax_id: Joi.string().optional(),
  payment_status: Joi.string().valid("partial", "full", "later").required(),
  exchange_rate: Joi.number().required(),
  total: Joi.number().required(),
  shipping_cost: Joi.number().required(),
  grand_total: Joi.number().required(),
  discount: Joi.number().required(),
  note: Joi.string().optional(),
  purchase_items: Joi.array().items(createPurchaseItemSchema).optional(),
  purchase_materials: Joi.array().optional(), // Adding this to allow materials
  financials: Joi.array().items(createFinancialSchema).optional(),
  purchase_due_payment: Joi.array().items(createPurchaseDuePaymentSchema).optional(),
  installments: Joi.array().items(createInstallmentSchema).optional(),
  quantity: Joi.string().optional(),
});

// ___________________ Update _________________________

export const updatePurchaseItemOptionSchema = Joi.object({
  product_price_id: Joi.string().allow(null, "").optional(),
  variant_id: Joi.string().allow(null, "").optional(),
  option_id: Joi.string().optional(),
  quantity: Joi.number().optional(),
  unit_cost: Joi.number().optional(),
  unit_cost_after_discount: Joi.number().optional(),
});

export const updatePurchaseItemSchema = Joi.object({
  date: Joi.date().optional(),
  _id: Joi.string().optional(),
  category_id: Joi.string().optional(),
  expiry_date: Joi.date().optional(),
  date_of_expiery: Joi.date().optional(),
  product_code: Joi.string().optional(),
  product_id: Joi.string().optional(),
  product_price_id: Joi.string().allow(null, "").optional(),
  variant_id: Joi.string().allow(null, "").optional(),
  patch_number: Joi.string().optional(),
  quantity: Joi.number().optional(),
  unit_cost: Joi.number().optional(),
  discount: Joi.number().optional(),
  discount_share: Joi.number().optional(),
  unit_cost_after_discount: Joi.number().optional(),
  tax: Joi.number().optional(),
  subtotal: Joi.number().optional(),
  options: Joi.array().items(updatePurchaseItemOptionSchema).optional(),
  variations: Joi.array().items(createPurchaseItemVariationSchema).optional(),
});
export const updatePurchaseSchema = Joi.object({
  date: Joi.string().allow("").optional(),
  warehouse_id: Joi.string().allow("").optional(),
  supplier_id: Joi.string().allow("").optional(),
  receipt_img: Joi.string().allow("").optional(),
  currency_id: Joi.string().allow("").optional(),
  tax_id: Joi.string().allow("").optional(),
  payment_status: Joi.string().valid("partial", "full", "later").optional(),
  exchange_rate: Joi.number().optional(),
  total: Joi.number().optional(),
  shipping_cost: Joi.number().optional(),
  shiping_cost: Joi.number().optional(),
  grand_total: Joi.number().optional(),
  discount: Joi.number().optional(),
  note: Joi.string().allow("").optional(),
  purchase_items: Joi.array().items(updatePurchaseItemSchema).optional(),
  purchase_materials: Joi.array().optional(),
  financials: Joi.array().items(createFinancialSchema).optional(),
  purchase_due_payment: Joi.array().items(createPurchaseDuePaymentSchema).optional(),
  installments: Joi.array().optional(),
});

// ___________________ Draft (Flexible) _________________________

export const draftPurchaseItemSchema = Joi.object({
  date: Joi.date().allow(null, "").optional(),
  category_id: Joi.string().allow(null, "").optional(),
  product_id: Joi.string().allow(null, "").optional(),
  product_price_id: Joi.string().allow(null, "").optional(),
  variant_id: Joi.string().allow(null, "").optional(),
  product_code: Joi.string().allow(null, "").optional(),
  quantity: Joi.number().optional(),
  expiry_date: Joi.date().allow(null, "").optional(),
  unit_cost: Joi.number().optional(),
  discount: Joi.number().optional(),
  tax: Joi.number().optional(),
  subtotal: Joi.number().optional(),
  patch_number: Joi.string().allow(null, "").optional(),
  date_of_expiery: Joi.date().allow(null, "").optional(),
  discount_share: Joi.number().optional(),
  unit_cost_after_discount: Joi.number().optional(),
  options: Joi.array().items(createPurchaseItemOptionSchema).optional(),
  variations: Joi.array().items(Joi.object().unknown(true)).optional(),
}).unknown(true);

export const draftPurchaseDuePaymentSchema = Joi.object({
  date: Joi.date().allow(null, "").optional(),
  amount: Joi.number().optional(),
});

export const draftFinancialSchema = Joi.object({
  financial_id: Joi.string().allow(null, "").optional(),
  payment_amount: Joi.number().optional(),
});

export const draftInstallmentSchema = Joi.object({
  date: Joi.date().allow(null, "").optional(),
  amount: Joi.number().optional(),
});

export const createPurchaseDraftSchema = Joi.object({
  date: Joi.string().allow(null, "").optional(),
  warehouse_id: Joi.string().allow(null, "").optional(),
  receipt_img: Joi.string().allow(null, "").optional(),
  supplier_id: Joi.string().allow(null, "").optional(),
  tax_id: Joi.string().allow(null, "").optional(),
  payment_status: Joi.string().valid("partial", "full", "later").allow(null, "").optional(),
  exchange_rate: Joi.number().optional(),
  total: Joi.number().optional(),
  shipping_cost: Joi.number().optional(),
  grand_total: Joi.number().optional(),
  discount: Joi.number().optional(),
  note: Joi.string().allow(null, "").optional(),
  purchase_items: Joi.array().items(draftPurchaseItemSchema).optional(),
  purchase_materials: Joi.array().optional(),
  financials: Joi.array().items(draftFinancialSchema).optional(),
  purchase_due_payment: Joi.array().items(draftPurchaseDuePaymentSchema).optional(),
  installments: Joi.array().items(draftInstallmentSchema).optional(),
  quantity: Joi.string().allow(null, "").optional(),
});

export const updatePurchaseDraftSchema = createPurchaseDraftSchema;
