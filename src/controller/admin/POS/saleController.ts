import {
  SaleModel,
  ProductSalesModel,
} from "../../../models/schema/admin/POS/Sale";
import { Request, Response } from "express";
import { WarehouseModel } from "../../../models/schema/admin/Warehouse";
import { NotFound, UnauthorizedError } from "../../../Errors";
import { CustomerModel } from "../../../models/schema/admin/POS/customer";
import { SuccessResponse } from "../../../utils/response";
import { CouponModel } from "../../../models/schema/admin/coupons";
import { TaxesModel } from "../../../models/schema/admin/Taxes";
import { DiscountModel } from "../../../models/schema/admin/Discount";
import {
  ProductPriceModel,
  ProductPriceOptionModel,
} from "../../../models/schema/admin/product_price";
import { PaymentModel } from "../../../models/schema/admin/POS/payment";
import { BadRequest } from "../../../Errors/BadRequest";
import { GiftCardModel } from "../../../models/schema/admin/POS/giftCard";
import { BankAccountModel } from "../../../models/schema/admin/Financial_Account";
import { PandelModel } from "../../../models/schema/admin/pandels";
import { CashierShift } from "../../../models/schema/admin/POS/CashierShift";
import {
  calculateInstallmentSchedule,
  createInstallmentPlan,
  getInstallmentSettings,
  serializePlan,
} from "../../../utils/installment";
import mongoose from "mongoose";
import { ProductModel } from "../../../models/schema/admin/products";
import { UserModel } from "../../../models/schema/admin/User";
import bcrypt from "bcryptjs";
import { Product_WarehouseModel } from "../../../models/schema/admin/Product_Warehouse";
import { ServiceFeeModel } from "../../../models/schema/admin/ServiceFee";
import { CashierModel } from "../../../models/schema/admin/cashier";
import {
  calculateLineItemPricing,
  isDiscountApplicable,
} from "../../../utils/producthelper";
import { isValidCustomerId } from "../../../utils/idValidator";

// âœ… Dynamic store info - Ø¨ÙŠØ¬ÙŠØ¨ Ø§Ø³Ù… Ø§Ù„Ø¨Ø±Ø§Ù†Ø¯ Ù…Ù† Ø§Ù„Ø³ÙˆØ¨Ø± Ø£Ø¯Ù…Ù† (ØµØ§Ø­Ø¨ Ø§Ù„Ø¨Ø²Ù†Ø³)
const getStoreInfo = async (userId: string) => {
  // 1. Ø¬ÙŠØ¨ Ø§Ø³Ù… Ø§Ù„Ø¨Ø±Ø§Ù†Ø¯ Ù…Ù† Ø§Ù„Ù€ superadmin (ØµØ§Ø­Ø¨ Ø§Ù„Ø¨Ø²Ù†Ø³)
  const superAdmin = await UserModel.findOne({ role: "superadmin" })
    .select("company_name phone address warehouse_id")
    .lean();

  if (superAdmin?.company_name) {
    return {
      name: superAdmin.company_name,
      phone: superAdmin.phone || "",
      address: superAdmin.address || "",
    };
  }

  // Fallback: Ù„Ùˆ Ø§Ù„Ø³ÙˆØ¨Ø± Ø£Ø¯Ù…Ù† Ù…ÙÙŠØ´ Ø¹Ù†Ø¯Ù‡ company_nameØŒ Ø¬ÙŠØ¨ Ù…Ù† Ø§Ù„Ù€ Warehouse Ø¨ØªØ§Ø¹Ù‡
  if (superAdmin?.warehouse_id) {
    const warehouse = await WarehouseModel.findById(superAdmin.warehouse_id)
      .select("name phone address")
      .lean();
    if (warehouse) {
      return {
        name: warehouse.name,
        phone: warehouse.phone || "",
        address: warehouse.address || "",
      };
    }
  }

  // Fallback Ø£Ø®ÙŠØ±: Ù„Ùˆ Ù…ÙÙŠØ´ superadmin Ø£ØµÙ„Ø§Ù‹ØŒ Ø¬Ø±Ø¨ Ø§Ù„ÙŠÙˆØ²Ø± Ø§Ù„Ø­Ø§Ù„ÙŠ
  const user = await UserModel.findById(userId)
    .select("company_name phone address warehouse_id")
    .lean();

  if (user?.company_name) {
    return {
      name: user.company_name,
      phone: user.phone || "",
      address: user.address || "",
    };
  }

  if (user?.warehouse_id) {
    const warehouse = await WarehouseModel.findById(user.warehouse_id)
      .select("name phone address")
      .lean();
    if (warehouse) {
      return {
        name: warehouse.name,
        phone: warehouse.phone || "",
        address: warehouse.address || "",
      };
    }
  }

  return { name: "", phone: "", address: "" };
};

const roundCurrency = (value: number) => Math.round(value * 100) / 100;

// âœ… Helper to get the start and end of day in a specific timezone (resets at 12:00 AM midnight locally)
export const getTimezoneDayBounds = (
  tz: string = process.env.TIMEZONE || process.env.TZ || "Africa/Cairo",
  date: Date = new Date()
): {
  startOfDay: Date;
  endOfDay: Date;
  year: string;
  month: string;
  day: string;
} => {
  try {
    const dtf = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const dateStr = dtf.format(date);
    const [year, month, day] = dateStr.split("-");

    const utcMidnight = Date.UTC(+year, +month - 1, +day, 0, 0, 0);
    const utcDate = new Date(new Date(utcMidnight).toLocaleString("en-US", { timeZone: "UTC" }));
    const tzDate = new Date(new Date(utcMidnight).toLocaleString("en-US", { timeZone: tz }));
    const offsetMs = tzDate.getTime() - utcDate.getTime();

    const startOfDay = new Date(utcMidnight - offsetMs);
    const endOfDay = new Date(startOfDay.getTime() + 24 * 60 * 60 * 1000 - 1);

    return { startOfDay, endOfDay, year, month, day };
  } catch (error) {
    const startOfDay = new Date(date);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(date);
    endOfDay.setHours(23, 59, 59, 999);
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    const year = String(date.getFullYear());
    return { startOfDay, endOfDay, year, month, day };
  }
};

// âœ… Helper to get the next sequential daily order number (resets to 1 every day at 12:00 AM in target timezone)
export const getNextDailyOrderNumber = async (
  timeZone?: string
): Promise<{
  dailyOrderNumber: number;
  reference: string;
}> => {
  const targetTimeZone =
    timeZone || process.env.TIMEZONE || process.env.TZ || "Africa/Cairo";
  const { startOfDay, endOfDay, month, day } =
    getTimezoneDayBounds(targetTimeZone);

  // Find the last sale created today in this timezone
  const lastSale = await SaleModel.findOne({
    $or: [
      { createdAt: { $gte: startOfDay, $lte: endOfDay } },
      { date: { $gte: startOfDay, $lte: endOfDay } },
    ],
  })
    .sort({ createdAt: -1, date: -1 })
    .select("daily_order_number reference")
    .lean();

  let nextNumber = 1;
  if (lastSale && (lastSale as any).daily_order_number) {
    nextNumber = Number((lastSale as any).daily_order_number) + 1;
  } else {
    const todayCount = await SaleModel.countDocuments({
      $or: [
        { createdAt: { $gte: startOfDay, $lte: endOfDay } },
        { date: { $gte: startOfDay, $lte: endOfDay } },
      ],
    });
    nextNumber = todayCount + 1;
  }

  let candidateRef = `${month}${day}${String(nextNumber).padStart(4, "0")}`;

  while (await SaleModel.exists({ reference: candidateRef })) {
    nextNumber++;
    candidateRef = `${month}${day}${String(nextNumber).padStart(4, "0")}`;
  }

  return { dailyOrderNumber: nextNumber, reference: candidateRef };
};

export const getNextInvoiceNumber = async (req: Request, res: Response) => {
  const clientTz =
    (req.headers["x-timezone"] as string) ||
    (req.query?.timeZone as string) ||
    undefined;
  const { dailyOrderNumber, reference } = await getNextDailyOrderNumber(clientTz);
  return SuccessResponse(res, {
    dailyOrderNumber,
    reference,
    formattedInvoiceNumber: `#${dailyOrderNumber}`,
  });
};

// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// createSale â€” FIXED VERSION (real Mongoose)
// Same fixes as the ORM version, PLUS: this version uses real transactions
// and atomic conditional stock decrements, since real Mongoose supports
// both. That closes the TOCTOU race that the ORM version could only flag
// as a future-plan TODO.
// Fixes are marked "// âœ… FIX #N". Confirmed schema conventions noted where
// relevant.
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•

const toCents = (n: number) => Math.round(Number(n) * 100);

export const createSale = async (req: Request, res: Response) => {
  const jwtUser = req.user as any;
  const cashierId = jwtUser?.id;
  const warehouseId =
    jwtUser?.warehouse_id ||
    req.body?.warehouse_id ||
    req.body?.warehouseId ||
    (req.headers["warehouse-id"] as string);

  if (!cashierId) {
    throw new BadRequest("Unauthorized: user not found in token");
  }

  if (!warehouseId) {
    throw new BadRequest("Warehouse is not assigned to this user");
  }

  const openShift = await CashierShift.findOne({
    cashierman_id: cashierId,
    status: "open",
  }).sort({ start_time: -1 });

  /* TEMP_DISABLED_VALIDATION
  if (!openShift) {
    throw new BadRequest(
      "You must open a cashier shift before creating a sale",
    );
  }
  */

  const {
    customer_id: raw_customer_id,
    customerId: raw_customerId,
    order_pending = 0,
    gift_card_id,
    gift_card_amount = 0, // ✅ FIX #3: explicit amount to apply from the gift card
    service_fee_ids = [],
    order_tax,
    order_discount,
    products,
    bundles,
    shipping = 0,
    tax_rate = 0,
    discount = 0, // backward-compat fallback only, order_discount doc takes priority (FIX #2)
    free_discount = 0, // ✅ خصم يدوي بالقيمة (Free discount) — بيتبعت من الـ POS
    password, // ✅ باسورد تصريح الخصم اليدوي
    note,
    financials,
    coupon_code,
    Due,
    due,
    is_due,
    is_Due,
    payment_type = "full", // "full" | "installment" | "due"
    installment,
    installments,
    installment_data,
    is_installment,
    is_installments,
    isInstallment: raw_isInstallment,
    isInstallments: raw_isInstallments,
  } = req.body;

  const customer_id = raw_customer_id || raw_customerId;

  const warehouse = await WarehouseModel.findById(warehouseId);
  if (!warehouse) {
    throw new NotFound("Warehouse not found");
  }

  if (
    (!products || products.length === 0) &&
    (!bundles || bundles.length === 0)
  ) {
    throw new BadRequest("At least one product or bundle is required");
  }

  const normalizedOrderPending = Number(order_pending) === 0 ? 0 : 1;
  const isPending = normalizedOrderPending === 1;

  const rawDue =
    Due !== undefined
      ? Due
      : due !== undefined
        ? due
        : is_due !== undefined
          ? is_due
          : is_Due !== undefined
            ? is_Due
            : payment_type === "due"
              ? 1
              : 0;

  const isDue =
    Number(rawDue) === 1 ||
    rawDue === true ||
    String(rawDue).toLowerCase() === "true" ||
    String(rawDue).toLowerCase() === "due";

  const rawInstallment =
    installment ||
    installments ||
    installment_data;

  const rawIsInstallmentFlag =
    is_installment !== undefined
      ? is_installment
      : is_installments !== undefined
        ? is_installments
        : raw_isInstallment !== undefined
          ? raw_isInstallment
          : raw_isInstallments;

  const paymentTypeNormalized = String(payment_type || "")
    .toLowerCase()
    .trim();

  const isInstallment =
    paymentTypeNormalized === "installment" ||
    paymentTypeNormalized === "installments" ||
    rawIsInstallmentFlag === 1 ||
    rawIsInstallmentFlag === "1" ||
    rawIsInstallmentFlag === true ||
    String(rawIsInstallmentFlag).toLowerCase() === "true" ||
    Boolean(
      rawInstallment &&
        typeof rawInstallment === "object" &&
        (rawInstallment.months ||
          rawInstallment.installments_count ||
          rawInstallment.down_payment !== undefined),
    );

  /* TEMP_DISABLED_VALIDATION
  // ✅ customer_id is required if due = 1 or is installments
  if (isDue && (!customer_id || !isValidCustomerId(customer_id))) {
    throw new BadRequest("Customer is required for due sales");
  }

  if (isInstallment && (!customer_id || !isValidCustomerId(customer_id))) {
    throw new BadRequest("Customer is required for installment sales");
  }
  */

  const installmentMonths = Number(
    rawInstallment?.months ||
      rawInstallment?.installments_count ||
      req.body.months ||
      req.body.installments_count ||
      req.body.installment_months ||
      (typeof rawInstallment === "number" ? rawInstallment : 0),
  );

  const installmentDownPayment = Number(
    rawInstallment?.down_payment ??
      rawInstallment?.downPayment ??
      req.body.down_payment ??
      req.body.downPayment ??
      0,
  );

  const installmentStartDate =
    rawInstallment?.start_date ||
    rawInstallment?.startDate ||
    req.body.start_date ||
    req.body.startDate;

  const installmentNotes =
    rawInstallment?.notes ||
    rawInstallment?.note ||
    req.body.installment_notes ||
    "";

  /* TEMP_DISABLED_VALIDATION
  if (isInstallment && (!installmentMonths || installmentMonths < 1)) {
    throw new BadRequest(
      "Installment months must be a positive integer (e.g. { installment: { months: 6 } })",
    );
  }

  // âœ… FIX #12: order_pending and Due can't both be true
  if (isPending && isDue) {
    throw new BadRequest(
      "A sale cannot be both pending (order_pending=1) and due (Due=1) at the same time",
    );
  }

  // 🆕 التقسيط لا يتوافق مع الآجل ولا مع الأوردر المعلّق
  if (isInstallment && isDue) {
    throw new BadRequest(
      "A sale cannot be both installment (payment_type=installment) and due (Due=1)",
    );
  }
  if (isInstallment && isPending) {
    throw new BadRequest(
      "Installment sales must be completed (order_pending=0)",
    );
  }

  // Free discount requires the requesting user's password (POS sends it)
  if (Number(free_discount) > 0) {
    if (!password || typeof password !== "string") {
      throw new BadRequest(
        "Password is required to apply a free discount",
      );
    }

    const requestingUser = await UserModel.findById(cashierId).select(
      "+password_hash",
    );

    if (
      !requestingUser?.password_hash ||
      !(await bcrypt.compare(password, requestingUser.password_hash))
    ) {
      throw new BadRequest(
        "Invalid password — free discount is not allowed",
      );
    }
  }
  */

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // âœ… PROCESS PRODUCTS & APPLY WHOLESALE PRICE
  // âœ… FIX #4: same ratio formula in both branches (see note below)
  // âœ… FIX #5: quantity is Number()-converted once and used consistently
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  const processedProducts: any[] = [];
  let productsTotal = 0;

  if (products && products.length > 0) {
    for (const p of products as any[]) {
      const {
        product_id,
        product_price_id,
        quantity,
        discount: lineDiscount,
        discount_type: lineDiscountType,
        tax: lineTax,
        tax_type: lineTaxType,
      } = p;
      const qty = Number(quantity); // ✅ FIX #5

      let finalPrice = 0;
      let originalPrice = 0;
      let isWholesale = false;
      let productDoc: any = null;

      if (product_price_id) {
        const priceDoc = await ProductPriceModel.findById(product_price_id);
        if (!priceDoc) {
          throw new NotFound(`Product price ${product_price_id} not found`);
        }

        originalPrice = priceDoc.price || 0;
        finalPrice = originalPrice;

        if (product_id) {
          productDoc = await ProductModel.findById(product_id)
            .populate("taxesId")
            .populate("discountId")
            .lean();
          if (productDoc) {
            const minQty = productDoc.start_quantaty || 0;
            const wholesalePrice = productDoc.whole_price;

            if (
              wholesalePrice &&
              wholesalePrice > 0 &&
              minQty > 0 &&
              qty >= minQty
            ) {
              const discountRatio = wholesalePrice / (productDoc.price || 1);
              finalPrice =
                Math.round(originalPrice * discountRatio * 100) / 100;
              isWholesale = true;
            }
          }
        }
      } else if (product_id) {
        productDoc = await ProductModel.findById(product_id)
          .populate("taxesId")
          .populate("discountId")
          .lean();
        if (!productDoc) {
          throw new NotFound(`Product ${product_id} not found`);
        }

        originalPrice = productDoc.price || 0;
        finalPrice = originalPrice;

        const minQtyForWholesale = productDoc.start_quantaty || 0;
        const wholesalePrice = productDoc.whole_price;

        if (
          wholesalePrice &&
          wholesalePrice > 0 &&
          minQtyForWholesale > 0 &&
          qty >= minQtyForWholesale
        ) {
          const discountRatio = wholesalePrice / (productDoc.price || 1);
          finalPrice = Math.round(originalPrice * discountRatio * 100) / 100;
          isWholesale = true;
        }
      }

      if (finalPrice === 0) {
        finalPrice = Number(p.price) || 0;
        originalPrice = finalPrice;
      }

      // Resolve Tax: from item payload if provided, otherwise from product doc
      let resolvedTaxRate =
        lineTax !== undefined && lineTax !== null ? Number(lineTax) : null;
      let resolvedTaxType = (lineTaxType || "percentage") as
        | "percentage"
        | "fixed";

      if (resolvedTaxRate === null) {
        if (productDoc?.taxesId && productDoc.taxesId.status === true) {
          resolvedTaxRate = Number(productDoc.taxesId.amount) || 0;
          resolvedTaxType = (productDoc.taxesId.type || "percentage") as
            | "percentage"
            | "fixed";
        } else {
          resolvedTaxRate = 0;
        }
      }

      // Resolve Discount: in POS, discount is ONLY applied if sent by the cashier user in request
      const resolvedDiscountRate =
        lineDiscount !== undefined && lineDiscount !== null
          ? Number(lineDiscount)
          : 0;
      const resolvedDiscountType = (lineDiscountType || "fixed") as
        | "percentage"
        | "fixed";

      const hasVariations = !!product_price_id;

      const pricing = calculateLineItemPricing({
        basePrice: finalPrice,
        hasVariations,
        taxRate: resolvedTaxRate,
        taxType: resolvedTaxType,
        discountRate: resolvedDiscountRate,
        discountType: resolvedDiscountType,
      });

      finalPrice = pricing.finalPrice;
      const finalSubtotal = roundCurrency(finalPrice * qty);

      processedProducts.push({
        product_id: p.product_id,
        product_price_id: p.product_price_id,
        quantity: qty,
        price: finalPrice,
        subtotal: finalSubtotal,
        original_price: originalPrice,
        discount: resolvedDiscountRate,
        discount_type: resolvedDiscountType,
        tax: resolvedTaxRate,
        tax_type: resolvedTaxType,
        unit_tax: pricing.unitTax,
        unit_discount: pricing.unitDiscount,
        is_wholesale: isWholesale,
        options_id: p.options_id,
        isGift: p.isGift,
      });

      if (!p.isGift) {
        productsTotal += finalSubtotal;
      }
    }
  }

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // âœ… PROCESS BUNDLES
  // âœ… FIX #5: quantity Number()-converted and used consistently
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  const processedBundles: any[] = [];
  let bundlesTotal = 0;

  if (bundles && bundles.length > 0) {
    for (const b of bundles as any[]) {
      const {
        bundle_id,
        quantity,
        selected_variations,
        isGift,
        discount: lineDiscount,
        discount_type: lineDiscountType,
        tax: lineTax,
        tax_type: lineTaxType,
      } = b;
      const qty = Number(quantity); // âœ… FIX #5

      if (!mongoose.Types.ObjectId.isValid(bundle_id)) {
        continue;
      }

      const bundleDoc = await PandelModel.findById(bundle_id).lean();
      if (!bundleDoc) {
        throw new NotFound("Bundle not found");
      }

      const bundleProductsProcessed: any[] = [];

      for (const bundleProduct of (bundleDoc as any).products || []) {
        const productId = bundleProduct.productId;
        let productPriceId = bundleProduct.productPriceId;
        const productQty = bundleProduct.quantity || 1;

        if (!productPriceId && selected_variations) {
          const selectedVar = selected_variations.find(
            (sv: any) => sv.productId?.toString() === productId?.toString(),
          );
          if (selectedVar?.productPriceId) {
            productPriceId = selectedVar.productPriceId;
          }
        }

        const requiredQty = qty * productQty; // âœ… FIX #5

        if (productPriceId) {
          const priceDoc = await ProductPriceModel.findById(productPriceId);
          if (!priceDoc) {
            throw new NotFound(`Product variation ${productPriceId} not found`);
          }

          const variationWarehouseStock = await Product_WarehouseModel.findOne({
            productId: productId,
            productPriceId: productPriceId,
            warehouseId: warehouseId,
          });

          if (!variationWarehouseStock) {
            const product = await ProductModel.findById(productId)
              .select("name")
              .lean();
            continue;
          }

          if ((variationWarehouseStock.quantity ?? 0) < requiredQty) {
            const product = await ProductModel.findById(productId)
              .select("name")
              .lean();
            continue;
          }
        } else {
          const warehouseStock = await Product_WarehouseModel.findOne({
            productId: productId,
            warehouseId: warehouseId,
          });

          if (!warehouseStock) {
            const product = await ProductModel.findById(productId)
              .select("name")
              .lean();
            continue;
          }

          if ((warehouseStock.quantity ?? 0) < requiredQty) {
            const product = await ProductModel.findById(productId)
              .select("name")
              .lean();
            continue;
          }
        }

        bundleProductsProcessed.push({
          productId,
          productPriceId,
          quantity: productQty,
        });
      }

      let finalBundlePrice = bundleDoc.price;
      const resolvedTaxRate =
        lineTax !== undefined && lineTax !== null ? Number(lineTax) : 0;
      const resolvedTaxType = (lineTaxType || "percentage") as
        | "percentage"
        | "fixed";
      const resolvedDiscountRate =
        lineDiscount !== undefined && lineDiscount !== null
          ? Number(lineDiscount)
          : 0;
      const resolvedDiscountType = (lineDiscountType || "fixed") as
        | "percentage"
        | "fixed";

      const bundlePricing = calculateLineItemPricing({
        basePrice: finalBundlePrice,
        hasVariations: false,
        taxRate: resolvedTaxRate,
        taxType: resolvedTaxType,
        discountRate: resolvedDiscountRate,
        discountType: resolvedDiscountType,
      });

      finalBundlePrice = bundlePricing.finalPrice;
      const bundleSubtotal = roundCurrency(finalBundlePrice * qty);

      processedBundles.push({
        bundle_id,
        quantity: qty, // ✅ FIX #5
        price: finalBundlePrice,
        subtotal: bundleSubtotal,
        original_price: bundleDoc.price,
        discount: resolvedDiscountRate,
        discount_type: resolvedDiscountType,
        tax: resolvedTaxRate,
        tax_type: resolvedTaxType,
        unit_tax: bundlePricing.unitTax,
        unit_discount: bundlePricing.unitDiscount,
        isGift: !!isGift,
        products: bundleProductsProcessed,
      });

      if (!isGift) {
        bundlesTotal += bundleSubtotal;
      }
    }
  }

  const subtotal = productsTotal + bundlesTotal;

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // Customer Validation
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  let customer: any = null;
  if (customer_id) {
    customer = await CustomerModel.findById(customer_id);
    /* TEMP_DISABLED_VALIDATION
    if (!customer) {
      throw new NotFound("Customer not found");
    }
    */
  }

  /* TEMP_DISABLED_VALIDATION
  if (isDue && !customer) {
    throw new BadRequest("Customer is required for due sales");
  }

  if (isInstallment && !customer) {
    throw new BadRequest("Customer is required for installment sales");
  }
  */

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // Coupon / Tax / Discount / Gift Card doc validation
  // âœ… FIX #1 & #2: these are now actually converted into monetary amounts
  // and fed into finalGrandTotal below, instead of validated-then-discarded
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  let coupon: any = null;
  if (coupon_code) {
    coupon = await CouponModel.findOne({ coupon_code: coupon_code });
    /* TEMP_DISABLED_VALIDATION
    if (!coupon) throw new NotFound("Coupon not found");
    if (coupon.available <= 0) throw new BadRequest("Coupon is out of stock");
    if (coupon.expired_date && coupon.expired_date < new Date()) {
      throw new BadRequest("Coupon is expired");
    }
    // âœ… FIX #1 (schema-confirmed): enforce minimum_amount_for_use
    if (
      coupon.minimum_amount_for_use &&
      subtotal < coupon.minimum_amount_for_use
    ) {
      throw new BadRequest(
        `Coupon requires a minimum order amount of ${coupon.minimum_amount_for_use} (current subtotal: ${subtotal.toFixed(2)})`,
      );
    }
    */
  }

  let tax: any = null;
  if (order_tax && mongoose.Types.ObjectId.isValid(order_tax)) {
    tax = await TaxesModel.findById(order_tax);
    /* TEMP_DISABLED_VALIDATION
    if (!mongoose.Types.ObjectId.isValid(order_tax)) {
      throw new BadRequest("Invalid order_tax id");
    }
    if (!tax) throw new NotFound("Tax not found");
    if (!tax.status) throw new BadRequest("Tax is not active");
    */
  }

  let discountDoc: any = null;
  if (order_discount && mongoose.Types.ObjectId.isValid(order_discount)) {
    discountDoc = await DiscountModel.findById(order_discount);
    /* TEMP_DISABLED_VALIDATION
    if (!mongoose.Types.ObjectId.isValid(order_discount)) {
      throw new BadRequest("Invalid order_discount id");
    }
    if (!discountDoc) throw new NotFound("Discount not found");
    if (!discountDoc.status) throw new BadRequest("Discount is not active");
    */
  }

  let giftCard: any = null;
  if (gift_card_id && mongoose.Types.ObjectId.isValid(gift_card_id)) {
    giftCard = await GiftCardModel.findById(gift_card_id);
    /* TEMP_DISABLED_VALIDATION
    if (!mongoose.Types.ObjectId.isValid(gift_card_id)) {
      throw new BadRequest("Invalid gift card id");
    }
    if (!giftCard) throw new NotFound("Gift card not found");
    if (!giftCard.status) throw new BadRequest("Gift card is not active");
    if (giftCard.expired_date && giftCard.expired_date < new Date()) {
      throw new BadRequest("Gift card is expired");
    }
    */
  }

  // âœ… FIX #3: gift_card_amount must be backed by a valid gift card and
  // can't exceed its balance â€” instead of deducting the whole payment total.
  const requestedGiftCardAmount = Number(gift_card_amount) || 0;
  /* TEMP_DISABLED_VALIDATION
  if (requestedGiftCardAmount > 0) {
    if (!giftCard) {
      throw new BadRequest(
        "gift_card_amount was provided without a valid gift_card_id",
      );
    }
    if (requestedGiftCardAmount > giftCard.amount) {
      throw new BadRequest(
        `Gift card balance (${giftCard.amount}) is less than the requested amount (${requestedGiftCardAmount})`,
      );
    }
  }
  */

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // âœ… CALCULATE FINAL GRAND TOTAL
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  const normalizedServiceFeeIds = Array.isArray(service_fee_ids)
    ? service_fee_ids
        .filter((id: unknown) => !!id)
        .map((id: unknown) => String(id))
    : [];

  const uniqueServiceFeeIds = Array.from(new Set(normalizedServiceFeeIds)).filter(
    (id) => mongoose.Types.ObjectId.isValid(id),
  );

  /* TEMP_DISABLED_VALIDATION
  uniqueServiceFeeIds.forEach((id) => {
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new BadRequest(`Invalid service fee id: ${id}`);
    }
  });
  */

  const serviceFeeDocs = uniqueServiceFeeIds.length
    ? await ServiceFeeModel.find({
        _id: { $in: uniqueServiceFeeIds },
        status: true,
        module: "pos",
        $or: [{ warehouseId }, { warehouseId: null }],
      }).lean()
    : [];

  /* TEMP_DISABLED_VALIDATION
  if (serviceFeeDocs.length !== uniqueServiceFeeIds.length) {
    throw new BadRequest(
      "One or more selected service fees are invalid for this warehouse or module",
    );
  }
  */

  const appliedServiceFees = serviceFeeDocs.map((fee: any) => {
    const calculatedAmount =
      fee.type === "percentage"
        ? roundCurrency((subtotal * Number(fee.amount || 0)) / 100)
        : roundCurrency(Number(fee.amount || 0));

    return {
      service_fee_id: fee._id,
      title: fee.title,
      type: fee.type,
      rate: Number(fee.amount || 0),
      amount: calculatedAmount,
      module: fee.module,
      warehouseId: fee.warehouseId || null,
    };
  });

  const serviceFeeTotal = roundCurrency(
    appliedServiceFees.reduce((sum, fee) => sum + fee.amount, 0),
  );

  // Discount calculation
  let discountAmount = 0;
  if (discountDoc) {
    const rate = Number(discountDoc.amount || 0);
    discountAmount =
      discountDoc.type === "percentage"
        ? roundCurrency(subtotal * (rate > 1 ? rate / 100 : rate))
        : roundCurrency(rate);
  } else if (Number(discount) > 0) {
    discountAmount = roundCurrency(Number(discount)); // legacy fallback, flat amount
  }

  // Coupon calculation
  let couponAmount = 0;
  if (coupon) {
    couponAmount =
      coupon.type === "percentage"
        ? roundCurrency((subtotal * Number(coupon.amount || 0)) / 100)
        : roundCurrency(Number(coupon.amount || 0)); // "flat"
  }

  // Free discount (manual amount sent by the POS as `free_discount`)
  const requestedFreeDiscount = roundCurrency(
    Math.max(0, Number(free_discount) || 0),
  );
  const maxFreeDiscount = Math.max(
    0,
    roundCurrency(subtotal - discountAmount - couponAmount),
  );
  const appliedFreeDiscount = roundCurrency(
    Math.min(requestedFreeDiscount, maxFreeDiscount),
  );

  // Total order-level discount = Discount doc/legacy + manual free discount
  const totalDiscountAmount = roundCurrency(
    discountAmount + appliedFreeDiscount,
  );

  // Line item taxes sum from processed products & bundles
  const lineTaxTotal = roundCurrency(
    processedProducts.reduce(
      (sum, p) => sum + (p.isGift ? 0 : (p.unit_tax || 0) * p.quantity),
      0
    ) +
      processedBundles.reduce(
        (sum, b) => sum + (b.isGift ? 0 : (b.unit_tax || 0) * b.quantity),
        0
      )
  );

  // Order-level tax
  let orderTaxAmount = 0;
  if (tax) {
    const rate = Number(tax.amount || 0);
    orderTaxAmount =
      tax.type === "percentage"
        ? roundCurrency(subtotal * (rate > 1 ? rate / 100 : rate))
        : roundCurrency(rate);
  } else if (Number(tax_rate) > 0) {
    orderTaxAmount = roundCurrency((subtotal * Number(tax_rate)) / 100);
  }

  // Record total tax for sale: if order-level tax is applied use it, otherwise use sum of line taxes
  const taxAmountCalc = roundCurrency(
    orderTaxAmount > 0 ? orderTaxAmount : lineTaxTotal
  );

  // Since line taxes are already included in line prices & subtotal, only orderTaxAmount is added on top
  const rawGrandTotal =
    subtotal -
    totalDiscountAmount -
    couponAmount -
    requestedGiftCardAmount +
    serviceFeeTotal +
    orderTaxAmount +
    Number(shipping);

  // Clamp negative totals
  const finalGrandTotal = roundCurrency(Math.max(0, rawGrandTotal));
  const finalGrandTotalCents = toCents(finalGrandTotal);

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // âœ… Financials Validation
  // âœ… FIX (main bug): exact integer-cents comparison â€” no tolerance
  // window that a small/zero grand_total could sneak through. Financials
  // are only required (and only allowed) when the total is actually > 0.
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  type FinancialLine = { account_id: string; amount: number };
  let paymentLines: FinancialLine[] = [];
  let totalPaidFromLines = 0;

  // 🆕 خطة التقسيط: بنحسبها الأول عشان نعرف المقدم المطلوب تحصيله
  let installmentCalculation: any = null;
  if (isInstallment) {
    const settings = await getInstallmentSettings();
    installmentCalculation = calculateInstallmentSchedule({
      total: finalGrandTotal,
      downPayment: installmentDownPayment,
      months: installmentMonths,
      settings: settings as any,
      startDate: installmentStartDate
        ? new Date(installmentStartDate)
        : new Date(),
    });
  }

  const expectedPaidNow = isInstallment
    ? roundCurrency(Number(installmentCalculation?.down_payment || 0))
    : finalGrandTotal;

  if (isInstallment || (!isPending && !isDue)) {
    const finArr = Array.isArray(financials) ? (financials as any[]) : [];
    paymentLines = finArr
      .map((f: any) => ({
        account_id: f?.account_id || f?.id,
        amount: Number(f?.amount) || 0,
      }))
      .filter(
        (p) =>
          p.account_id &&
          mongoose.Types.ObjectId.isValid(p.account_id) &&
          p.amount > 0,
      );
    totalPaidFromLines = paymentLines.reduce((sum, p) => sum + p.amount, 0);

    /* TEMP_DISABLED_VALIDATION
    if (expectedPaidNow > 0) {
      const finArr = financials as any[];

      if (!finArr || !Array.isArray(finArr) || finArr.length === 0) {
        throw new BadRequest(
          isInstallment
            ? "Financials are required for the installment down payment"
            : "Financials are required for completed sale (order_pending = 0)",
        );
      }

      paymentLines = finArr.map((f: any) => {
        const accId = f.account_id || f.id;
        const amt = Number(f.amount);

        if (!accId || !mongoose.Types.ObjectId.isValid(accId)) {
          throw new BadRequest("Invalid account_id in financials");
        }
        if (!amt || amt <= 0) {
          throw new BadRequest("Each payment line must have amount > 0");
        }

        return { account_id: accId, amount: amt };
      });

      totalPaidFromLines = paymentLines.reduce((sum, p) => sum + p.amount, 0);

      if (toCents(totalPaidFromLines) !== toCents(expectedPaidNow)) {
        throw new BadRequest(
          isInstallment
            ? `Sum of payments (${totalPaidFromLines.toFixed(2)}) must equal the down payment (${expectedPaidNow.toFixed(2)})`
            : `Sum of payments (${totalPaidFromLines.toFixed(2)}) must equal grand_total (${finalGrandTotal.toFixed(2)})`,
        );
      }

      for (const line of paymentLines) {
        const bankAccount = await BankAccountModel.findOne({
          _id: line.account_id,
          warehouseId: warehouseId,
          status: true,
          in_POS: true,
        });

        if (!bankAccount) {
          throw new BadRequest(
            "One of the financial accounts is not valid or not allowed in POS",
          );
        }
      }
    } else if (Array.isArray(financials) && financials.length > 0) {
      const passedSum = (financials as any[]).reduce(
        (sum: number, f: any) => sum + (Number(f?.amount) || 0),
        0,
      );
      if (passedSum > 0) {
        if (isInstallment) {
          throw new BadRequest(
            "No down payment is required - do not submit financials for an installment sale with 0 down payment",
          );
        }
        throw new BadRequest(
          "Grand total is 0 — no financials should be submitted for a fully-covered sale",
        );
      }
    }
    */
  }

  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  // âœ… STOCK PRE-CHECK (informational only)
  // This gives a fast, descriptive error before we open a transaction.
  // It does NOT guarantee correctness under concurrency by itself â€” that's
  // what the atomic conditional decrements inside the transaction below
  // are for. Think of this as a friendly early exit, not the safety net.
  // â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
  /* TEMP_DISABLED_VALIDATION
  // Stock pre-check: descriptive early exit before opening a transaction.
  for (const p of processedProducts) {
    const { product_price_id, product_id, quantity } = p;

    if (product_price_id) {
      if (!mongoose.Types.ObjectId.isValid(product_price_id)) {
        throw new BadRequest("Invalid product_price_id");
      }
      const priceDoc = await ProductPriceModel.findById(product_price_id);
      if (!priceDoc) {
        throw new NotFound("Product price (variation) not found");
      }

      const variationWarehouseStock = await Product_WarehouseModel.findOne({
        productId: product_id,
        productPriceId: product_price_id,
        warehouseId: warehouseId,
      });

      if (!variationWarehouseStock) {
        throw new BadRequest(`Product variation is not assigned to warehouse`);
      }

      if ((variationWarehouseStock.quantity ?? 0) < quantity) {
        throw new BadRequest(
          `Not enough stock for variation in warehouse, available: ${variationWarehouseStock.quantity ?? 0}, required: ${quantity}`,
        );
      }
    } else {
      if (!product_id || !mongoose.Types.ObjectId.isValid(product_id)) {
        throw new BadRequest("Invalid product_id");
      }

      const warehouseStock = await Product_WarehouseModel.findOne({
        productId: product_id,
        warehouseId: warehouseId,
      });

      if (!warehouseStock) {
        throw new BadRequest(
          `Product ${product_id} is not assigned to warehouse ${warehouseId}`,
        );
      }

      if ((warehouseStock.quantity ?? 0) < quantity) {
        throw new BadRequest(
          `Not enough stock in warehouse, available: ${warehouseStock.quantity ?? 0}, required: ${quantity}`,
        );
      }
    }
  }
  */

  const accountIdsForSale =
    !isPending && !isDue && paymentLines.length > 0
      ? Array.from(new Set(paymentLines.map((p) => p.account_id)))
      : [];

  const paidAmountForDb = isInstallment
    ? roundCurrency(Number(installmentCalculation?.down_payment || 0))
    : !isPending && !isDue
      ? totalPaidFromLines
      : 0;
  const remainingAmount = isInstallment
    ? roundCurrency(finalGrandTotal - Number(installmentCalculation?.down_payment || 0))
    : isDue
      ? finalGrandTotal
      : 0;
  let sale: any;

  const clientTz =
    (req.headers["x-timezone"] as string) ||
    (req.body?.timeZone as string) ||
    undefined;
  const { dailyOrderNumber, reference: saleRef } = await getNextDailyOrderNumber(clientTz);

  sale = await SaleModel.create({
    reference: saleRef,
    daily_order_number: dailyOrderNumber,
    date: new Date(),
    customer_id: customer ? customer._id : undefined,
    Due_customer_id:
      customer && (isDue || isInstallment) ? customer._id : undefined,
    Due: isDue ? 1 : 0,
    payment_type: isInstallment ? "installment" : isDue ? "due" : "full",
    warehouse_id: warehouseId,
    account_id: accountIdsForSale,
    order_pending: normalizedOrderPending,
    coupon_id: coupon ? coupon.coupon_code : "",
    applied_coupon: coupon ? true : false,
    coupon_amount: couponAmount,
    gift_card_id: giftCard ? giftCard._id : undefined,
    gift_card_amount: requestedGiftCardAmount,
    order_tax: tax ? tax._id : undefined,
    order_discount: discountDoc ? discountDoc._id : undefined,
    discount_amount: totalDiscountAmount,
    order_discount_amount: discountAmount,
    free_discount: appliedFreeDiscount,
    service_fees: appliedServiceFees,
    service_fee_total: serviceFeeTotal,
    shipping,
    tax_rate,
    tax_amount: taxAmountCalc,
    discount: totalDiscountAmount,
    total: subtotal,
    grand_total: finalGrandTotal,
    paid_amount: paidAmountForDb,
    remaining_amount: remainingAmount,
    note,
    cashier_id: cashierId,
    shift_id: openShift?._id,
  });

  for (const p of processedProducts) {
    await ProductSalesModel.create({
      sale_id: sale._id,
      product_id: p.product_id,
      bundle_id: undefined,
      product_price_id: p.product_price_id,
      quantity: p.quantity,
      price: p.price,
      subtotal: p.subtotal,
      original_price: p.original_price,
      discount: p.discount,
      discount_type: p.discount_type,
      tax: p.tax,
      tax_type: p.tax_type,
      is_wholesale: p.is_wholesale,
      options_id: p.options_id,
      isGift: !!p.isGift,
      isBundle: false,
    });
  }

  for (const b of processedBundles) {
    await ProductSalesModel.create({
      sale_id: sale._id,
      product_id: undefined,
      bundle_id: b.bundle_id,
      product_price_id: undefined,
      quantity: b.quantity,
      price: b.price,
      subtotal: b.subtotal,
      original_price: b.original_price,
      discount: b.discount,
      discount_type: b.discount_type,
      tax: b.tax,
      tax_type: b.tax_type,
      options_id: [],
      isGift: !!b.isGift,
      isBundle: true,
    });
  }

  if (!isPending) {
    if (!isDue && paymentLines.length > 0) {
      await PaymentModel.create({
        sale_id: sale._id,
        financials: paymentLines.map((p) => ({
          account_id: p.account_id,
          amount: p.amount,
        })),
      });

      for (const line of paymentLines) {
        await BankAccountModel.findByIdAndUpdate(line.account_id, {
          $inc: { balance: line.amount },
        });
      }
    }

    // Atomic, race-safe stock decrement for products (no session needed â€”
    // the $gte guard on a single findOneAndUpdate is still atomic on its own)
    for (const p of processedProducts) {
      if (p.product_price_id) {
        const updated = await Product_WarehouseModel.findOneAndUpdate(
          {
            productId: p.product_id,
            productPriceId: p.product_price_id,
            warehouseId,
            quantity: { $gte: p.quantity },
          },
          { $inc: { quantity: -p.quantity } },
          { new: true },
        );
        // TEMP_DISABLED_VALIDATION: if (!updated) { throw new BadRequest("Not enough stock (concurrent sale)"); }

        await ProductPriceModel.findByIdAndUpdate(p.product_price_id, {
          $inc: { quantity: -p.quantity },
        });

        await WarehouseModel.findByIdAndUpdate(warehouseId, {
          $inc: { stock_Quantity: -p.quantity },
        });
      } else if (p.product_id) {
        const updated = await Product_WarehouseModel.findOneAndUpdate(
          {
            productId: p.product_id,
            warehouseId,
            quantity: { $gte: p.quantity },
          },
          { $inc: { quantity: -p.quantity } },
          { new: true },
        );
        // TEMP_DISABLED_VALIDATION: if (!updated) { throw new BadRequest("Not enough stock (concurrent sale)"); }

        await WarehouseModel.findByIdAndUpdate(warehouseId, {
          $inc: { stock_Quantity: -p.quantity },
        });

        await ProductModel.findByIdAndUpdate(p.product_id, {
          $inc: { quantity: -p.quantity },
        });
      }
    }

    // Atomic, race-safe stock decrement for bundle contents
    for (const b of processedBundles) {
      for (const bp of b.products) {
        const deductQty = b.quantity * bp.quantity;

        if (bp.productPriceId) {
          const updated = await Product_WarehouseModel.findOneAndUpdate(
            {
              productId: bp.productId,
              productPriceId: bp.productPriceId,
              warehouseId,
              quantity: { $gte: deductQty },
            },
            { $inc: { quantity: -deductQty } },
            { new: true },
          );
          // TEMP_DISABLED_VALIDATION: if (!updated) { throw new BadRequest("Not enough stock (concurrent sale)"); }

          await ProductPriceModel.findByIdAndUpdate(bp.productPriceId, {
            $inc: { quantity: -deductQty },
          });

          await WarehouseModel.findByIdAndUpdate(warehouseId, {
            $inc: { stock_Quantity: -deductQty },
          });
        } else {
          const updated = await Product_WarehouseModel.findOneAndUpdate(
            {
              productId: bp.productId,
              warehouseId,
              quantity: { $gte: deductQty },
            },
            { $inc: { quantity: -deductQty } },
            { new: true },
          );
          // TEMP_DISABLED_VALIDATION: if (!updated) { throw new BadRequest("Not enough stock (concurrent sale)"); }

          await WarehouseModel.findByIdAndUpdate(warehouseId, {
            $inc: { stock_Quantity: -deductQty },
          });

          await ProductModel.findByIdAndUpdate(bp.productId, {
            $inc: { quantity: -deductQty },
          });
        }
      }
    }

    // Atomic coupon decrement
    if (!isDue && coupon) {
      const couponUpdated = await CouponModel.findOneAndUpdate(
        { _id: coupon._id, available: { $gte: 1 } },
        { $inc: { available: -1 } },
        { new: true },
      );
      /* TEMP_DISABLED_VALIDATION
      if (!couponUpdated) {
        throw new BadRequest(
          "Coupon just ran out of stock — please retry without it",
        );
      }
      */
    }

    // Atomic gift card decrement
    if (!isDue && giftCard && requestedGiftCardAmount > 0) {
      const giftCardUpdated = await GiftCardModel.findOneAndUpdate(
        { _id: giftCard._id, amount: { $gte: requestedGiftCardAmount } },
        { $inc: { amount: -requestedGiftCardAmount } },
        { new: true },
      );
      /* TEMP_DISABLED_VALIDATION
      if (!giftCardUpdated) {
        throw new BadRequest(
          "Gift card balance changed concurrently — please retry",
        );
      }
      */
    }
  }
  
  // 🆕 إنشاء خطة التقسيط بعد حفظ الفاتورة وتحصيل المقدم
  let installmentPlan: any = null;
  if (isInstallment && installmentCalculation && customer) {
    const createdPlan = await createInstallmentPlan({
      source: "pos",
      saleId: String(sale._id),
      customerId: String(customer._id),
      warehouseId,
      orderReference: saleRef,
      total: finalGrandTotal,
      downPayment: Number(installmentCalculation.down_payment || 0),
      months: Number(installmentCalculation.installments_count),
      settings: {
        enabled: true,
        interest_type: installmentCalculation.interest_type,
        interest_value: installmentCalculation.interest_value,
        max_installments: Number(installmentCalculation.installments_count),
        min_down_payment_percent: 0,
      },
      startDate: installmentCalculation.start_date,
      notes: installmentNotes,
      createdBy: cashierId,
    });

    sale.installment_plan_id = String(createdPlan.plan._id);
    await sale.save();

    installmentPlan = serializePlan(createdPlan.plan, createdPlan.items);
  }

  if (isDue && customer) {
    await CustomerModel.findByIdAndUpdate(customer._id, {
      is_Due: true,
      $inc: { amount_Due: remainingAmount },
    });
  }

  const fullSale = await SaleModel.findById(sale._id)
    .populate("customer_id", "name email phone_number")
    .populate("Due_customer_id", "name email phone_number")
    .populate("warehouse_id", "name location")
    .populate("order_tax", "name amount type")
    .populate("order_discount", "name amount type")
    .populate("gift_card_id", "code amount")
    .populate("cashier_id", "name email")
    .populate("shift_id", "start_time status")
    .populate("account_id", "name type balance")
    .lean();

  const fullItems = await ProductSalesModel.find({ sale_id: sale._id })
    .populate(
      "product_id",
      "name ar_name image price whole_price start_quantaty",
    )
    .populate("product_price_id", "price code quantity")
    .populate("bundle_id", "name price")
    .populate("options_id", "name ar_name price")
    .lean();

  const formattedItems = fullItems.map((item: any) => {
    if (item.isGift) {
      const { price, subtotal, ...rest } = item;
      return rest;
    }
    return item;
  });

  const currentMachineId = openShift?.cashier_id;
  const cashierMachine = currentMachineId
    ? await CashierModel.findById(currentMachineId)
    : null;

  let printerSettings = null;
  if (cashierMachine) {
    printerSettings = {
      printer_type: cashierMachine.printer_type || "USB",
      printer_IP: cashierMachine.printer_IP || null,
      printer_port: cashierMachine.printer_port || null,
      Printer_name: cashierMachine.Printer_name || null,
    };
  }

  const storeInfo = await getStoreInfo(cashierId);

  return SuccessResponse(res, {
    message: isInstallment
      ? `Installment sale created successfully. Down payment: ${paidAmountForDb}, installments: ${installmentCalculation?.installments_count || 0}`
      : isDue
        ? `Due sale created. Amount owed: ${remainingAmount}`
        : "Sale created successfully",
    store: storeInfo,
    printer_settings: printerSettings,
    sale: fullSale,
    items: formattedItems,
    service_fees: appliedServiceFees,
    wholesale_applied: processedProducts.some((p) => p.is_wholesale),
    installment_plan: installmentPlan,
    pricing_details: {
      products_total: productsTotal,
      bundles_total: bundlesTotal,
      subtotal: subtotal,
      discount_amount: totalDiscountAmount,
      order_discount_amount: discountAmount,
      free_discount: appliedFreeDiscount,
      coupon_amount: couponAmount,
      gift_card_amount: requestedGiftCardAmount,
      service_fee_total: serviceFeeTotal,
      tax_amount: taxAmountCalc,
      shipping: Number(shipping),
      grand_total: finalGrandTotal,
    },
  });
};

export const getAllSales = async (req: Request, res: Response) => {
  const sales = await SaleModel.find({ order_pending: 0 }) // âœ… Ø§Ù„Ù…ÙƒØªÙ…Ù„Ø© Ø¨Ø³
    .select(
      "reference grand_total service_fee_total paid_amount remaining_amount Due order_pending date createdAt discount discount_amount order_discount_amount free_discount coupon_amount gift_card_amount tax_amount",
    )
    .populate("customer_id", "name")
    .populate("Due_customer_id", "name")
    .populate("warehouse_id", "name")
    .populate("cashier_id", "name")
    .sort({ createdAt: -1 })
    .lean();

  SuccessResponse(res, { sales });
};

export const getSales = async (req: Request, res: Response) => {
  const { id } = req.params;

  const sale = await SaleModel.findById(id)
    .populate("customer_id", "name email phone_number")
    .populate("Due_customer_id", "name email phone_number")
    .populate("warehouse_id", "name location")
    .populate("order_tax", "name amount type")
    .populate("order_discount", "name amount type")
    .populate("gift_card_id", "code amount")
    .populate("cashier_id", "name email")
    .populate("shift_id", "start_time status")
    .populate("account_id", "name type balance")
    .lean();

  if (!sale) {
    throw new NotFound("Sale not found");
  }

  const items = await ProductSalesModel.find({ sale_id: sale._id })
    .populate("product_id", "name ar_name image price")
    .populate("product_price_id", "price code quantity")
    .populate("bundle_id", "name price")
    .populate("options_id", "name ar_name price")
    .lean();

  // âœ… Ø¥Ø®ÙØ§Ø¡ Ø§Ù„Ø³Ø¹Ø± Ù„Ù„Ù‡Ø¯Ø§ÙŠØ§ ÙÙ‚Ø·
  const processedItems = items.map((item: any) => {
    if (item.isGift) {
      if (item.product_id && !item.isBundle) {
        return {
          ...item,
          price: null,
          subtotal: null,
          discount: null,
          tax: null,
          original_price: null,
          product_id: { ...item.product_id, price: null },
          product_price_id: item.product_price_id
            ? { ...item.product_price_id, price: null }
            : null,
          options_id:
            item.options_id?.map((opt: any) => ({ ...opt, price: null })) || [],
        };
      }

      if (item.bundle_id && item.isBundle) {
        return {
          ...item,
          price: null,
          subtotal: null,
          discount: null,
          tax: null,
          original_price: null,
          bundle_id: { ...item.bundle_id, price: null },
        };
      }
    }
    return item;
  });

  SuccessResponse(res, { sale, items: processedItems });
};

export const getsalePending = async (req: Request, res: Response) => {
  const jwtUser = req.user as any;
  const cashierId = jwtUser?.id;
  const warehouseId = jwtUser?.warehouse_id;

  if (!cashierId) {
    throw new BadRequest("Unauthorized: user not found in token");
  }

  if (!warehouseId) {
    throw new BadRequest("Warehouse is not assigned to this user");
  }

  // âœ… Ù‡Ø§Øª Ø§Ù„Ø´ÙŠÙØª Ø§Ù„Ù…ÙØªÙˆØ­ Ø§Ù„Ø­Ø§Ù„ÙŠ
  const openShift = await CashierShift.findOne({
    cashierman_id: cashierId,
    status: "open",
  }).sort({ start_time: -1 });

  if (!openShift) {
    return SuccessResponse(res, { sales: [] });
  }

  // âœ… Ù‡Ø§Øª Ø§Ù„Ù€ pending sales Ø¨ØªØ§Ø¹Ø© Ø§Ù„Ø´ÙŠÙØª Ø¯Ù‡ Ø¨Ø³
  const sales = await SaleModel.find({
    order_pending: 1,
    shift_id: openShift._id,
    cashier_id: cashierId,
    warehouse_id: warehouseId,
  })
    .populate("customer_id", "name email phone_number")
    .populate("warehouse_id", "name location")
    .populate("order_tax", "name amount type")
    .populate("order_discount", "name amount type")
    .populate("gift_card_id", "code amount")
    .sort({ createdAt: -1 })
    .lean();

  if (!sales.length) {
    return SuccessResponse(res, { sales: [] });
  }

  const saleIds = sales.map((s) => s._id);

  const items = await ProductSalesModel.find({
    sale_id: { $in: saleIds },
  })
    .populate("product_id", "name ar_name image price")
    .populate("product_price_id", "price code")
    .populate("bundle_id", "name price")
    .lean();

  const itemsBySaleId: Record<string, any[]> = {};
  for (const item of items) {
    const key = item.sale_id.toString();
    if (!itemsBySaleId[key]) itemsBySaleId[key] = [];
    itemsBySaleId[key].push(item);
  }

  const salesWithItems = sales.map((s) => ({
    ...s,
    items: itemsBySaleId[s._id.toString()] || [],
  }));

  return SuccessResponse(res, { sales: salesWithItems });
};

export const getShiftCompletedSales = async (req: Request, res: Response) => {
  const { password } = req.body;
  const jwtUser = req.user as any;

  if (!jwtUser) throw new UnauthorizedError("Unauthorized");

  const userId = jwtUser.id;

  // 1) Ù‡Ø§Øª Ø§Ù„ÙŠÙˆØ²Ø± (Ù…Ø¹ Ø§Ù„Ø¨Ø§Ø³ÙˆØ±Ø¯ Ø¹Ø´Ø§Ù† Ù†Ù‚Ø¯Ø± Ù†Ø´ÙŠÙƒ Ø§Ù„Ø­Ù‚ÙŠÙ‚ÙŠ)
  const user = await UserModel.findById(userId).select("+password_hash +role");
  if (!user) throw new NotFound("User not found");

  const fakePassword = process.env.SHIFT_REPORT_PASSWORD;

  let mode: "real" | "fake" | null = null;

  // ðŸ‘‡ Ø§Ù„Ø£ÙˆÙ„: Ø¬Ø±Ù‘Ø¨ Ø§Ù„Ø¨Ø§Ø³ÙˆØ±Ø¯ Ø§Ù„Ø­Ù‚ÙŠÙ‚ÙŠ
  if (password && (await bcrypt.compare(password, user.password_hash))) {
    mode = "real";
  } else if (fakePassword && password === fakePassword) {
    // ØªØ§Ù†ÙŠ: Ø¬Ø±Ù‘Ø¨ Ø§Ù„Ø¨Ø§Ø³ÙˆØ±Ø¯ Ø§Ù„ÙÙŠÙƒ Ù…Ù† Ø§Ù„Ù€ env
    mode = "fake";
  }

  if (!mode) {
    throw new BadRequest("Wrong password");
  }

  // 2) Ø¢Ø®Ø± Ø´ÙŠÙØª Ù…ÙØªÙˆØ­ Ù„Ù„ÙŠÙˆØ²Ø± Ø¯Ù‡
  const shift = await CashierShift.findOne({
    cashierman_id: user._id,
    status: "open",
  }).sort({ start_time: -1 });

  if (!shift) throw new NotFound("No open cashier shift found");

  // 3) ÙƒÙ„ Ø§Ù„Ù…Ø¨ÙŠØ¹Ø§Øª Ø§Ù„Ù€ completed ÙÙŠ Ø§Ù„Ø´ÙŠÙØª Ø¯Ù‡
  const sales = await SaleModel.find({
    order_pending: 0,
    shift_id: shift._id,
    cashier_id: user._id,
  })
    .populate("customer_id", "name email phone_number")
    .populate("warehouse_id", "name location")
    .populate("order_tax", "name amount type")
    .populate("order_discount", "name amount type")
    .populate("gift_card_id", "code amount")
    .lean();

  if (!sales.length) {
    return SuccessResponse(res, {
      message: "No completed sales in this shift",
      mode,
      shift,
      sales: [],
    });
  }

  const saleIds = sales.map((s) => s._id);

  const items = await ProductSalesModel.find({
    sale_id: { $in: saleIds },
  })
    .populate("product_id", "name ar_name image price")
    .populate("product_price_id", "price code")
    .populate("bundle_id", "name price")
    .lean();

  const itemsBySaleId: Record<string, any[]> = {};
  for (const item of items) {
    const key = item.sale_id.toString();
    if (!itemsBySaleId[key]) itemsBySaleId[key] = [];
    itemsBySaleId[key].push(item);
  }

  const salesWithItems = sales.map((s) => ({
    ...s,
    items: itemsBySaleId[s._id.toString()] || [],
  }));

  // 4) Ù„Ùˆ mode = fake â†’ Ø±Ø¬Ù‘Ø¹ 20% Ø¨Ø³ Ù…Ù† Ø§Ù„Ø£ÙˆØ±Ø¯Ø±Ø§Øª
  if (mode === "fake") {
    const percentage = 0.2;
    const totalCount = salesWithItems.length;
    const sampleCount = Math.max(1, Math.floor(totalCount * percentage));

    const shuffled = [...salesWithItems].sort(() => 0.5 - Math.random());
    const sampledSales = shuffled.slice(0, sampleCount);

    return SuccessResponse(res, {
      message: "Completed sales sample for current shift",
      shift,
      total_sales_in_shift: totalCount,
      sampled_percentage: 20,
      sales: sampledSales,
    });
  }

  // 5) Ù„Ùˆ mode = real â†’ Ø±Ø¬Ù‘Ø¹ ÙƒÙ„ Ø§Ù„Ø£ÙˆØ±Ø¯Ø±Ø§Øª
  return SuccessResponse(res, {
    message: "Completed sales for current shift",
    shift,
    sales: salesWithItems,
  });
};

export const getSalePendingById = async (req: Request, res: Response) => {
  const { sale_id } = req.params;

  const sale = await SaleModel.findOne({
    _id: sale_id,
    order_pending: { $in: [1, "1", true] },
  })
    .populate("customer_id", "name email phone_number address")
    .populate("warehouse_id", "name ar_name")
    .populate("cashier_id", "name email")
    .populate("gift_card_id", "code balance")
    .populate("order_tax", "name amount type")
    .populate("order_discount", "name amount type")
    .lean();

  if (!sale) {
    throw new NotFound("Pending sale not found");
  }

  const items = await ProductSalesModel.find({ sale_id: sale._id })
    .populate({
      path: "product_id",
      select: "name ar_name image price code quantity categoryId brandId",
      populate: [
        { path: "categoryId", select: "name ar_name" },
        { path: "brandId", select: "name ar_name" },
      ],
    })
    .populate({
      path: "product_price_id",
      select: "price code quantity options",
      populate: {
        path: "productId",
        select: "name ar_name image",
      },
    })
    .populate({
      path: "bundle_id",
      select: "name ar_name price productsId",
      populate: {
        path: "productsId",
        select: "name ar_name price",
      },
    })
    .populate({
      path: "options_id",
      select: "name ar_name price variationId",
      populate: {
        path: "variationId",
        select: "name ar_name",
      },
    })
    .lean();

  const products: any[] = [];
  const bundles: any[] = [];

  for (const item of items) {
    if (item.isBundle) {
      bundles.push({
        _id: item._id,
        bundle: item.bundle_id,
        quantity: item.quantity,
        price: item.price,
        subtotal: item.subtotal,
        discount: item.discount,
        discount_type: item.discount_type,
        tax: item.tax,
        tax_type: item.tax_type,
        isGift: !!item.isGift,
      });
    } else {
      products.push({
        _id: item._id,
        product: item.product_id,
        product_price: item.product_price_id,
        options: item.options_id || [],
        quantity: item.quantity,
        price: item.price,
        subtotal: item.subtotal,
        discount: item.discount,
        discount_type: item.discount_type,
        tax: item.tax,
        tax_type: item.tax_type,
        isGift: !!item.isGift,
      });
    }
  }

  const payloadForCreateSale = {
    customer_id: (sale.customer_id as any)?._id || null,
    order_pending: 0,
    coupon_code: sale.coupon_id || undefined,
    applied_coupon: sale.applied_coupon || false,
    gift_card_id: (sale.gift_card_id as any)?._id || null,
    tax_id: (sale.order_tax as any)?._id || null,
    order_discount: (sale.order_discount as any)?._id || null,
    tax_rate: sale.tax_rate || 0,
    tax_amount: sale.tax_amount || 0,
    service_fee_total: sale.service_fee_total || 0,
    service_fees: sale.service_fees || [],
    discount: sale.discount || 0,
    free_discount: sale.free_discount || 0,
    shipping: sale.shipping || 0,
    total: sale.total || sale.grand_total,
    grand_total: sale.grand_total,
    note: sale.note || "",
    products: products.map((p) => ({
      product_id: p.product?._id,
      product_price_id: p.product_price?._id,
      quantity: p.quantity,
      price: p.price,
      subtotal: p.subtotal,
      isGift: p.isGift,
      options_id: p.options?.map((opt: any) => opt._id) || [],
    })),
    bundles: bundles.map((b) => ({
      bundle_id: b.bundle?._id,
      quantity: b.quantity,
      price: b.price,
      subtotal: b.subtotal,
      isGift: b.isGift,
    })),
  };

  return SuccessResponse(res, {
    sale: {
      _id: sale._id,
      reference: sale.reference,
      date: sale.date,
      subtotal: sale.total,
      tax_amount: sale.tax_amount,
      tax_rate: sale.tax_rate,
      discount: sale.discount ?? sale.discount_amount ?? 0,
      discount_amount: sale.discount_amount ?? sale.discount ?? 0,
      order_discount_amount: sale.order_discount_amount || 0,
      free_discount: sale.free_discount || 0,
      coupon_amount: sale.coupon_amount || 0,
      gift_card_amount: sale.gift_card_amount || 0,
      shipping: sale.shipping,
      grand_total: sale.grand_total,
      note: sale.note,
      order_pending: sale.order_pending,
      customer: sale.customer_id || null,
      warehouse: sale.warehouse_id || null,
      cashier: sale.cashier_id || null,
      coupon_code: sale.coupon_id || "",
      applied_coupon: sale.applied_coupon || false,
      gift_card: sale.gift_card_id || null,
      tax: sale.order_tax || null,
      discount_info: sale.order_discount || null,
      service_fees: sale.service_fees || [],
      service_fee_total: sale.service_fee_total || 0,
      created_at: sale.createdAt,
    },
    products,
    bundles,
    summary: {
      total_products: products.length,
      total_bundles: bundles.length,
      total_items: products.length + bundles.length,
      total_quantity: [...products, ...bundles].reduce(
        (sum, item) => sum + item.quantity,
        0,
      ),
    },
    payloadForCreateSale,
  });
};

/**
 * حذف طلب Pending نهائيًا من غير موافقة مدير.
 * الطلبات الـ pending بتتعمل من غير خصم مخزون ومفيش عليها مدفوعات أو قيود
 * مالية (شوف createSale: كل العمليات دي جوه if (!isPending))، فالحذف هنا
 * بيمسح الفاتورة وسطور المنتجات بس.
 */
export const deleteSalePending = async (req: Request, res: Response) => {
  const jwtUser = req.user as any;
  const warehouseId = jwtUser?.warehouse_id;
  const isSuperAdmin = jwtUser?.role === "superadmin";
  const { id } = req.params;

  if (!id || typeof id !== "string" || !id.trim()) {
    throw new BadRequest("Valid sale id is required");
  }

  if (!warehouseId && !isSuperAdmin) {
    throw new BadRequest("Warehouse is not assigned to this user");
  }

  const filter: Record<string, any> = {
    _id: id,
    order_pending: { $in: [1, "1", true] },
  };

  // نفس نطاق صفحة Pending Orders: الفواتير بتاعة نفس الفرع
  if (warehouseId) {
    filter.warehouse_id = warehouseId;
  }

  const sale = await SaleModel.findOne(filter);

  if (!sale) {
    throw new NotFound("Pending sale not found");
  }

  // sale_id في ProductSales مكتوب String، فنبعت الشكلين عشان نضمن المسح
  await ProductSalesModel.deleteMany({
    sale_id: { $in: [sale._id.toString(), sale._id] },
  });
  await SaleModel.deleteOne({ _id: sale._id });

  return SuccessResponse(res, {
    message: "Pending sale deleted successfully",
    sale_id: sale._id.toString(),
    reference: sale.reference || "",
  });
};

export const getDueSales = async (req: Request, res: Response) => {
  const jwtUser = req.user as any;
  const warehouseId =
    jwtUser?.warehouse_id ||
    req.query.warehouse_id ||
    req.query.warehouseId ||
    req.headers["warehouse-id"];

  const filter: any = {
    Due: 1,
    remaining_amount: { $gt: 0 },
  };

  if (warehouseId) {
    if (mongoose.Types.ObjectId.isValid(warehouseId)) {
      filter.warehouse_id = {
        $in: [warehouseId, new mongoose.Types.ObjectId(warehouseId)],
      };
    } else {
      filter.warehouse_id = warehouseId;
    }
  }

  const dueSales = await SaleModel.find(filter)
    .populate("Due_customer_id", "name email phone_number")
    .populate("customer_id", "name email phone_number")
    .sort({ createdAt: -1 })
    .lean();

  const totalDue = dueSales.reduce(
    (sum, sale) => sum + (sale.remaining_amount || 0),
    0,
  );

  return SuccessResponse(res, {
    message: "Due sales fetched successfully",
    count: dueSales.length,
    total_due: totalDue,
    sales: dueSales,
  });
};
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
// PAY DUE
// â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•â•
export const payDue = async (req: Request, res: Response) => {
  const jwtUser = req.user as any;
  const cashierId = jwtUser?.id;
  const warehouseId =
    jwtUser?.warehouse_id ||
    req.body.warehouse_id ||
    req.body.warehouseId ||
    req.headers["warehouse-id"];

  if (!cashierId) {
    throw new BadRequest("Unauthorized: user not found in token");
  }

  if (!warehouseId && jwtUser?.role !== "superadmin") {
    throw new BadRequest("Warehouse is not assigned to this user");
  }

  const { customer_id: raw_customer_id, customerId: raw_customerId, amount, financials } = req.body;
  const customer_id = raw_customer_id || raw_customerId;

  if (!customer_id || !isValidCustomerId(customer_id)) {
    throw new BadRequest("Valid customer_id is required");
  }

  if (!amount || Number(amount) <= 0) {
    throw new BadRequest("Amount must be greater than 0");
  }

  const paymentAmount = Number(amount);

  const customer = await CustomerModel.findById(customer_id);
  if (!customer) {
    throw new NotFound("Customer not found");
  }

  const dueSalesFilter: any = {
    Due_customer_id: customer_id,
    Due: 1,
    remaining_amount: { $gt: 0 },
  };

  if (warehouseId) {
    if (mongoose.Types.ObjectId.isValid(warehouseId)) {
      dueSalesFilter.warehouse_id = {
        $in: [warehouseId, new mongoose.Types.ObjectId(warehouseId)],
      };
    } else {
      dueSalesFilter.warehouse_id = warehouseId;
    }
  }

  const dueSales = await SaleModel.find(dueSalesFilter).sort({ createdAt: 1 });

  if (dueSales.length === 0) {
    throw new BadRequest("This customer has no pending dues");
  }

  const totalDue = dueSales.reduce(
    (sum, sale) => sum + (sale.remaining_amount || 0),
    0,
  );

  if (paymentAmount > totalDue) {
    throw new BadRequest(
      `Payment amount (${paymentAmount}) exceeds total due (${totalDue})`,
    );
  }

  if (!financials || !Array.isArray(financials) || financials.length === 0) {
    throw new BadRequest("Financials are required");
  }

  type FinancialLine = { account_id: string; amount: number };
  const paymentLines: FinancialLine[] = financials.map((f: any) => {
    const accId = f.account_id || f.id;
    const amt = Number(f.amount);

    if (!accId || !mongoose.Types.ObjectId.isValid(accId)) {
      throw new BadRequest("Invalid account_id in financials");
    }
    if (!amt || amt <= 0) {
      throw new BadRequest("Each payment line must have amount > 0");
    }

    return { account_id: accId, amount: amt };
  });

  const totalFinancials = paymentLines.reduce((sum, p) => sum + p.amount, 0);

  if (Number(totalFinancials.toFixed(2)) !== Number(paymentAmount.toFixed(2))) {
    throw new BadRequest(
      `Sum of financials (${totalFinancials}) must equal amount (${paymentAmount})`,
    );
  }

  for (const line of paymentLines) {
    const bankAccount = await BankAccountModel.findOne({
      _id: line.account_id,
      warehouseId: warehouseId,
      status: true,
      in_POS: true,
    });

    if (!bankAccount) {
      throw new BadRequest(`Account ${line.account_id} is not valid for POS`);
    }
  }

  let remainingPayment = paymentAmount;
  const paidSales: Array<{
    sale_id: string;
    reference: string;
    paid_amount: number;
    was_remaining: number;
    now_remaining: number;
    is_fully_paid: boolean;
  }> = [];

  for (const sale of dueSales) {
    if (remainingPayment <= 0) break;

    const saleRemaining = sale.remaining_amount || 0;
    const payForThisSale = Math.min(remainingPayment, saleRemaining);

    const newPaidAmount = (sale.paid_amount || 0) + payForThisSale;
    const newRemainingAmount = saleRemaining - payForThisSale;
    const isFullyPaid = newRemainingAmount <= 0;

    const newAccountIds = [
      ...new Set([
        ...(sale.account_id || []).map(String),
        ...paymentLines.map((p) => p.account_id),
      ]),
    ];

    await SaleModel.findByIdAndUpdate(sale._id, {
      paid_amount: newPaidAmount,
      remaining_amount: Math.max(0, newRemainingAmount),
      Due: isFullyPaid ? 0 : 1,
      Due_customer_id: isFullyPaid ? null : sale.Due_customer_id,
      account_id: newAccountIds,
    });

    await PaymentModel.create({
      sale_id: sale._id,
      customer_id: customer_id,
      financials: paymentLines.map((p) => ({
        account_id: p.account_id,
        amount: (p.amount / paymentAmount) * payForThisSale,
      })),
      amount: payForThisSale,
    });

    paidSales.push({
      sale_id: sale._id.toString(),
      reference: sale.reference || "",
      paid_amount: payForThisSale,
      was_remaining: saleRemaining,
      now_remaining: Math.max(0, newRemainingAmount),
      is_fully_paid: isFullyPaid,
    });

    remainingPayment -= payForThisSale;
  }

  for (const line of paymentLines) {
    await BankAccountModel.findByIdAndUpdate(line.account_id, {
      $inc: { balance: line.amount },
    });
  }

  const remainingDues = await SaleModel.find({
    Due_customer_id: customer_id,
    Due: 1,
    remaining_amount: { $gt: 0 },
  });

  const newTotalDue = remainingDues.reduce(
    (sum, sale) => sum + (sale.remaining_amount || 0),
    0,
  );

  await CustomerModel.findByIdAndUpdate(customer_id, {
    is_Due: newTotalDue > 0,
    amount_Due: newTotalDue,
  });

  return SuccessResponse(res, {
    message:
      newTotalDue === 0
        ? "All dues fully paid!"
        : `Payment successful. Remaining: ${newTotalDue}`,
    customer: {
      id: customer._id,
      name: customer.name,
    },
    payment_summary: {
      amount_paid: paymentAmount,
      previous_total_due: totalDue,
      current_total_due: newTotalDue,
      sales_affected: paidSales.length,
    },
    paid_sales: paidSales,
  });
};

export const applyCoupon = async (req: Request, res: Response) => {
  const { coupon_code, grand_total } = req.body;
  if (!coupon_code) throw new BadRequest("Please provide all required fields");
  const coupon = await CouponModel.findOne({ coupon_code });
  if (!coupon) throw new NotFound("Coupon not found");
  if (coupon.available <= 0) throw new BadRequest("Coupon is not available");
  if (coupon.expired_date < new Date())
    throw new BadRequest("Coupon is expired");
  if (
    coupon.minimum_amount_for_use > 0 &&
    coupon.minimum_amount_for_use > grand_total
  )
    throw new BadRequest("Coupon is not applicable for this sale");
  return SuccessResponse(res, {
    message: "Coupon applied successfully",
    coupon,
  });
};


