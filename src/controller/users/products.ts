import { Request, Response } from "express";
import mongoose from "mongoose";
import asyncHandler from "express-async-handler";
import { WarehouseModel } from "../../models/schema/admin/Warehouse";
import { CustomerModel } from "../../models/schema/admin/POS/customer";
import { Product_WarehouseModel } from "../../models/schema/admin/Product_Warehouse";
import { ProductModel } from "../../models/schema/admin/products";
import { SuccessResponse } from "../../utils/response";
import { NotFound } from "../../Errors/NotFound";
import { BadRequest } from "../../Errors/BadRequest";
import { DiscountModel } from "../../models/schema/admin/Discount";
import { ProductSalesModel } from "../../models/schema/admin/POS/Sale";
import { OrderModel } from "../../models/schema/users/Order";
import { CategoryModel } from "../../models/schema/admin/category";
import {
  ProductPriceModel,
  ProductPriceOptionModel,
} from "../../models/schema/admin/product_price";
import { calculateProductPricing } from "../../utils/producthelper";

export const formatStoreProduct = (
  product: any,
  onlineWarehouseIds: mongoose.Types.ObjectId[] | any[],
) => {
  if (!product) return product;

  const rawTax = product.rawTaxDoc || product.activeTax || product.taxId;
  const rawDiscount =
    product.rawDiscountDoc || product.activeDiscount || product.discountId;

  const hasVariations =
    (Array.isArray(product.prices) && product.prices.length > 0) ||
    (Array.isArray(product.variations) &&
      product.variations.some(
        (v: any) => Array.isArray(v.options) && v.options.length > 0,
      ));

  const basePrice = product.price ?? product.main_price ?? 0;

  const productPricing = calculateProductPricing({
    basePrice,
    taxDoc: rawTax,
    discountDoc: rawDiscount,
    hasVariations,
    isOption: false,
    warehouseId: onlineWarehouseIds,
    applyIn: "E-commerce",
  });

  const formattedVariations = Array.isArray(product.variations)
    ? product.variations.map((v: any) => ({
        _id: v._id,
        name: v.name,
        ar_name: v.ar_name,
        options: Array.isArray(v.options)
          ? v.options.map((opt: any) => {
              const optPricing = calculateProductPricing({
                basePrice: opt.price ?? 0,
                taxDoc: rawTax,
                discountDoc: rawDiscount,
                hasVariations: true,
                isOption: true,
                warehouseId: onlineWarehouseIds,
                applyIn: "E-commerce",
              });

              const { taxesId: _noOptTaxesId, ...optRest } = opt;

              return {
                ...optRest,
                price: opt.price ?? 0,
                taxId: optPricing.taxId,
                discountId: optPricing.discountId,
                tax: optPricing.tax,
                discount: optPricing.discount,
                final_price: optPricing.final_price,
              };
            })
          : [],
      }))
    : [];

  const {
    taxesId: _noTaxesId,
    rawTaxDoc: _noRawTax,
    rawDiscountDoc: _noRawDisc,
    activeTax: _noActiveTax,
    activeDiscount: _noActiveDisc,
    taxData: _noTaxData,
    discountData: _noDiscData,
    prices: _noPrices,
    _skus: _noSkus,
    variantStocks: _noVarStocks,
    variantStocksRaw: _noVarStocksRaw,
    brandData: _noBrandData,
    categoryData: _noCatData,
    priceOptions: _noPriceOpt,
    rawOptions: _noRawOpt,
    rawVariations: _noRawVar,
    ...rest
  } = product;

  return {
    ...rest,
    main_price: basePrice,
    price: basePrice,
    taxId: productPricing.taxId,
    discountId: productPricing.discountId,
    tax: productPricing.tax,
    discount: productPricing.discount,
    final_price: productPricing.final_price,
    variations: formattedVariations,
  };
};

export const buildProductAggregationPipeline = (
  productMatchStage: object,
  wishlistIds: mongoose.Types.ObjectId[],
  onlineWarehouseIds: mongoose.Types.ObjectId[],
): mongoose.PipelineStage[] => {
  return [
    { $match: { ...productMatchStage, Is_Online: true, isDeleted: { $ne: true } } },

    // Stock, scoped to online warehouses only, grouped per variant.
    // Left join — products with no matching rows keep an empty array
    // and fall through to quantity: 0 below, instead of disappearing.
    {
      $lookup: {
        from: "product_warehouses", // ⚠️ confirm actual collection name against Product_WarehouseModel
        let: { pid: "$_id" },
        pipeline: [
          {
            $match: {
              $expr: { $eq: ["$productId", "$$pid"] },
              warehouseId: { $in: onlineWarehouseIds },
            },
          },
          {
            $group: {
              _id: "$productPriceId",
              quantity: { $sum: "$quantity" },
            },
          },
        ],
        as: "variantStocksRaw",
      },
    },
    {
      $addFields: {
        totalQuantity: { $sum: "$variantStocksRaw.quantity" },
        variantStocks: {
          $map: {
            input: "$variantStocksRaw",
            as: "vs",
            in: { productPriceId: "$$vs._id", quantity: "$$vs.quantity" },
          },
        },
      },
    },

    // 1️⃣ Brand
    {
      $lookup: {
        from: "brands",
        localField: "brandId",
        foreignField: "_id",
        as: "brandData",
      },
    },
    { $unwind: { path: "$brandData", preserveNullAndEmptyArrays: true } },

    // Category — must be online too, and a product can belong to multiple
    {
      $lookup: {
        from: "categories",
        localField: "categoryId",
        foreignField: "_id",
        as: "categoryData",
      },
    },
    {
      $addFields: {
        categoryData: {
          $filter: {
            input: "$categoryData",
            as: "c",
            cond: { $eq: ["$$c.Is_Online", true] },
          },
        },
      },
    },
    // Only keep products with at least one online category left
    { $match: { "categoryData.0": { $exists: true } } },

    // 2️⃣ Taxes
    {
      $lookup: {
        from: "taxes",
        localField: "taxesId",
        foreignField: "_id",
        as: "taxData",
      },
    },
    { $unwind: { path: "$taxData", preserveNullAndEmptyArrays: true } },

    // 3️⃣ Discount
    {
      $lookup: {
        from: "discounts",
        localField: "discountId",
        foreignField: "_id",
        as: "discountData",
      },
    },
    { $unwind: { path: "$discountData", preserveNullAndEmptyArrays: true } },

    {
      $addFields: {
        activeTax: {
          $cond: {
            if: {
              $and: [
                { $gt: ["$taxData", null] },
                { $eq: ["$taxData.status", true] },
              ],
            },
            then: "$taxData",
            else: null,
          },
        },
        activeDiscount: {
          $cond: {
            if: {
              $and: [
                { $gt: ["$discountData", null] },
                { $eq: ["$discountData.status", true] },
                { $eq: ["$discountData.applyIn", "E-commerce"] },
                {
                  $or: [
                    { $eq: ["$discountData.all_warehouses", true] },
                    {
                      $gt: [
                        {
                          $size: {
                            $setIntersection: [
                              { $ifNull: ["$discountData.warehouse_ids", []] },
                              onlineWarehouseIds,
                            ],
                          },
                        },
                        0,
                      ],
                    },
                  ],
                },
              ],
            },
            then: "$discountData",
            else: null,
          },
        },
      },
    },

    {
      $lookup: {
        from: "productprices",
        localField: "_id",
        foreignField: "productId",
        as: "prices",
      },
    },
    {
      $lookup: {
        from: "productpriceoptions",
        localField: "prices._id",
        foreignField: "product_price_id",
        as: "priceOptions",
      },
    },
    {
      $lookup: {
        from: "options",
        localField: "priceOptions.option_id",
        foreignField: "_id",
        as: "rawOptions",
      },
    },
    {
      $lookup: {
        from: "variations",
        localField: "rawOptions.variationId",
        foreignField: "_id",
        as: "rawVariations",
      },
    },

    // Precompute internal SKUs so variation options can derive quantity and price.
    {
      $addFields: {
        _skus: {
          $map: {
            input: "$prices",
            as: "price",
            in: {
              _id: "$$price._id",
              price: "$$price.price",
              quantity: {
                $let: {
                  vars: {
                    stockObj: {
                      $arrayElemAt: [
                        {
                          $filter: {
                            input: "$variantStocks",
                            as: "vs",
                            cond: {
                              $eq: ["$$vs.productPriceId", "$$price._id"],
                            },
                          },
                        },
                        0,
                      ],
                    },
                  },
                  in: { $ifNull: ["$$stockObj.quantity", 0] },
                },
              },
              option_ids: {
                $map: {
                  input: {
                    $filter: {
                      input: "$priceOptions",
                      as: "po",
                      cond: { $eq: ["$$po.product_price_id", "$$price._id"] },
                    },
                  },
                  as: "filteredPo",
                  in: "$$filteredPo.option_id",
                },
              },
            },
          },
        },
      },
    },

    {
      $project: {
        _id: 1,
        name: "$name",
        ar_name: "$ar_name",
        description: "$description",
        // لازم ترجع مع الـ response عشان language middleware
        // تبدلها بـ description لما اللغة تكون عربي
        ar_description: "$ar_description",
        image: "$image",
        gallery_product: "$gallery_product",
        main_price: { $ifNull: ["$price", 0] },
        price: { $ifNull: ["$price", 0] },
        is_featured: { $ifNull: ["$is_featured", false] },
        show_quantity: { $ifNull: ["$show_quantity", false] },

        taxId: {
          $cond: {
            if: { $gt: ["$activeTax", null] },
            then: {
              _id: "$activeTax._id",
              name: "$activeTax.name",
              ar_name: "$activeTax.ar_name",
              amount: "$activeTax.amount",
              type: "$activeTax.type",
            },
            else: null,
          },
        },

        discountId: {
          $cond: {
            if: { $gt: ["$activeDiscount", null] },
            then: {
              _id: "$activeDiscount._id",
              name: "$activeDiscount.name",
              ar_name: "$activeDiscount.ar_name",
              amount: "$activeDiscount.amount",
              type: "$activeDiscount.type",
            },
            else: null,
          },
        },

        rawTaxDoc: "$activeTax",
        rawDiscountDoc: "$activeDiscount",

        // Defaults to 0 for products with no stock rows in any online
        // warehouse — they're still shown, not dropped. Add
        // `{ $match: { totalQuantity: { $gt: 0 } } }` after this stage
        // if out-of-stock products should be hidden instead.
        quantity: "$totalQuantity",
        is_favorite: { $in: ["$_id", wishlistIds] },
        categories: {
          $map: {
            input: "$categoryData",
            as: "c",
            in: { _id: "$$c._id", name: "$$c.name", ar_name: "$$c.ar_name" },
          },
        },

        brand: {
          $cond: {
            if: { $gt: ["$brandData", null] },
            then: {
              _id: "$brandData._id",
              name: "$brandData.name",
              ar_name: "$brandData.ar_name",
            },
            else: null,
          },
        },

        prices: "$prices",

        variations: {
          $map: {
            input: "$rawVariations",
            as: "v",
            in: {
              _id: "$$v._id",
              name: "$$v.name",
              ar_name: "$$v.ar_name",
              options: {
                $map: {
                  input: {
                    $filter: {
                      input: "$rawOptions",
                      as: "o",
                      cond: { $eq: ["$$o.variationId", "$$v._id"] },
                    },
                  },
                  as: "opt",
                  in: {
                    $let: {
                      vars: {
                        matchingSkus: {
                          $filter: {
                            input: "$_skus",
                            as: "sku",
                            cond: { $in: ["$$opt._id", "$$sku.option_ids"] },
                          },
                        },
                      },
                      in: {
                        $mergeObjects: [
                          "$$opt",
                          {
                            // ستوك الـ option ده = مجموع ستوك كل الـ SKUs اللي فيها الـ option ده
                            quantity: {
                              $sum: {
                                $map: {
                                  input: "$$matchingSkus",
                                  as: "sku",
                                  in: "$$sku.quantity",
                                },
                              },
                            },
                            price: {
                              $ifNull: [
                                {
                                  $min: {
                                    $map: {
                                      input: "$$matchingSkus",
                                      as: "sku",
                                      in: "$$sku.price",
                                    },
                                  },
                                },
                                { $ifNull: ["$price", 0] },
                              ],
                            },
                            taxId: {
                              $cond: {
                                if: { $gt: ["$activeTax", null] },
                                then: {
                                  _id: "$activeTax._id",
                                  name: "$activeTax.name",
                                  ar_name: "$activeTax.ar_name",
                                  amount: "$activeTax.amount",
                                  type: "$activeTax.type",
                                },
                                else: null,
                              },
                            },
                            discountId: {
                              $cond: {
                                if: { $gt: ["$activeDiscount", null] },
                                then: {
                                  _id: "$activeDiscount._id",
                                  name: "$activeDiscount.name",
                                  ar_name: "$activeDiscount.ar_name",
                                  amount: "$activeDiscount.amount",
                                  type: "$activeDiscount.type",
                                },
                                else: null,
                              },
                            },
                          },
                        ],
                      },
                    },
                  },
                },
              },
            },
          },
        },
        created_at: "$createdAt",
      },
    },
  ];
};

// 🌟 Get All Products
export const getAllProducts = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const onlineWarehouses = await WarehouseModel.find({ Is_Online: true })
      .select("_id")
      .lean();
    const onlineWarehouseIds = onlineWarehouses.map((w) => w._id);

    let wishlistIds: mongoose.Types.ObjectId[] = [];
    if (req.user?.id) {
      const user = await CustomerModel.findById(req.user.id)
        .select("wishlist")
        .lean();
      if (user?.wishlist) {
        wishlistIds = user.wishlist.map(
          (id) => new mongoose.Types.ObjectId(id.toString()),
        );
      }
    }

    const matchStage: any = {};
    if (
      req.query.is_featured === "true" ||
      (req.query.is_featured as any) === true
    ) {
      matchStage.is_featured = true;
    }

    const pipeline = buildProductAggregationPipeline(
      matchStage,
      wishlistIds,
      onlineWarehouseIds,
    );

    pipeline.push({ $sort: { created_at: -1 } });

    const productsWithStatus = await ProductModel.aggregate(pipeline);

    const formattedProducts = productsWithStatus.map((p: any) =>
      formatStoreProduct(p, onlineWarehouseIds),
    );

    const { page, limit } = req.query as { page?: string; limit?: string };
    let finalData = formattedProducts;
    let paginationMeta: any = {};

    if (page || limit) {
      const limitNum = Math.max(1, parseInt(limit || "12", 10) || 12);
      const pageNum = Math.max(1, parseInt(page || "1", 10) || 1);
      const startIndex = (pageNum - 1) * limitNum;
      finalData = formattedProducts.slice(startIndex, startIndex + limitNum);
      paginationMeta = {
        total: formattedProducts.length,
        page: pageNum,
        limit: limitNum,
      };
    }

    return SuccessResponse(
      res,
      {
        message: "All products retrieved successfully",
        ...paginationMeta,
        data: finalData,
      },
      200,
    );
  },
);

// 🌟 Get Single Product By ID
export const getProductById = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new NotFound("Product ID is invalid");
    }

    const onlineWarehouses = await WarehouseModel.find({ Is_Online: true })
      .select("_id")
      .lean();
    const onlineWarehouseIds = onlineWarehouses.map((w) => w._id);

    let wishlistIds: mongoose.Types.ObjectId[] = [];
    if (req.user?.id) {
      const user = await CustomerModel.findById(req.user.id)
        .select("wishlist")
        .lean();
      if (user?.wishlist) {
        wishlistIds = user.wishlist.map(
          (wId) => new mongoose.Types.ObjectId(wId.toString()),
        );
      }
    }

    const pipeline = buildProductAggregationPipeline(
      { _id: new mongoose.Types.ObjectId(id) },
      wishlistIds,
      onlineWarehouseIds,
    );

    const product = await ProductModel.aggregate(pipeline);

    if (!product || product.length === 0) {
      throw new NotFound("Product not found");
    }

    const formattedProduct = formatStoreProduct(
      product[0],
      onlineWarehouseIds,
    );

    return SuccessResponse(
      res,
      {
        message: "Product retrieved successfully",
        data: formattedProduct,
      },
      200,
    );
  },
);

// 🌟 Get Best Selling Products (Aggregating POS Sales and Online Orders)
export const getBestSellingProducts = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const {
      limit = "10",
      page = "1",
      category_id,
      warehouse_id,
      start_date,
      end_date,
      sort_by = "quantity", // "quantity" or "revenue"
    } = req.query as {
      limit?: string;
      page?: string;
      category_id?: string;
      warehouse_id?: string;
      start_date?: string;
      end_date?: string;
      sort_by?: string;
    };

    // 1️⃣ Date filter for sales & orders
    const dateFilter: any = {};
    if (start_date && end_date) {
      dateFilter.$gte = new Date(start_date);
      dateFilter.$lte = new Date(new Date(end_date).setHours(23, 59, 59, 999));
    } else if (start_date) {
      dateFilter.$gte = new Date(start_date);
    } else if (end_date) {
      dateFilter.$lte = new Date(new Date(end_date).setHours(23, 59, 59, 999));
    }

    const hasDateFilter = Object.keys(dateFilter).length > 0;

    // 2️⃣ POS Sales Pipeline (Completed sales only, excluding full returns)
    const saleMatch: any = {
      "sale.order_pending": 0,
      "sale.return_status": { $ne: "full" },
    };
    if (hasDateFilter) {
      saleMatch["sale.createdAt"] = dateFilter;
    }
    if (warehouse_id && mongoose.Types.ObjectId.isValid(warehouse_id)) {
      saleMatch["sale.warehouse_id"] = new mongoose.Types.ObjectId(
        warehouse_id,
      );
    }

    const posPipeline: mongoose.PipelineStage[] = [
      { $match: { product_id: { $ne: null } } },
      {
        $lookup: {
          from: "sales",
          localField: "sale_id",
          foreignField: "_id",
          as: "sale",
        },
      },
      { $unwind: "$sale" },
      { $match: saleMatch },
      {
        $group: {
          _id: "$product_id",
          posQuantity: { $sum: "$quantity" },
          posRevenue: { $sum: "$subtotal" },
          posOrdersCount: { $sum: 1 },
        },
      },
    ];

    // 3️⃣ Online Orders Pipeline (Excluding rejected/canceled/returned/refunded)
    const orderMatch: any = {
      status: {
        $nin: [
          "rejected",
          "canceled",
          "refund",
          "returned",
          "failed_to_deliver",
        ],
      },
    };
    if (hasDateFilter) {
      orderMatch.createdAt = dateFilter;
    }
    if (warehouse_id && mongoose.Types.ObjectId.isValid(warehouse_id)) {
      orderMatch.warehouse = new mongoose.Types.ObjectId(warehouse_id);
    }

    const onlinePipeline: mongoose.PipelineStage[] = [
      { $match: orderMatch },
      { $unwind: "$cartItems" },
      { $match: { "cartItems.product": { $ne: null } } },
      {
        $group: {
          _id: "$cartItems.product",
          onlineQuantity: { $sum: "$cartItems.quantity" },
          onlineRevenue: {
            $sum: {
              $multiply: [
                "$cartItems.quantity",
                { $ifNull: ["$cartItems.price", 0] },
              ],
            },
          },
          onlineOrdersCount: { $sum: 1 },
        },
      },
    ];

    // Run parallel queries
    const [posStats, onlineStats] = await Promise.all([
      ProductSalesModel.aggregate(posPipeline),
      OrderModel.aggregate(onlinePipeline),
    ]);

    // 4️⃣ Combine sales statistics into a Map
    interface ProductSalesMetric {
      totalSoldQuantity: number;
      posQuantity: number;
      onlineQuantity: number;
      totalRevenue: number;
      posRevenue: number;
      onlineRevenue: number;
      ordersCount: number;
    }

    const salesMap = new Map<string, ProductSalesMetric>();

    for (const item of posStats) {
      if (!item._id) continue;
      const idStr = item._id.toString();
      salesMap.set(idStr, {
        totalSoldQuantity: item.posQuantity || 0,
        posQuantity: item.posQuantity || 0,
        onlineQuantity: 0,
        totalRevenue: Number((item.posRevenue || 0).toFixed(2)),
        posRevenue: Number((item.posRevenue || 0).toFixed(2)),
        onlineRevenue: 0,
        ordersCount: item.posOrdersCount || 0,
      });
    }

    for (const item of onlineStats) {
      if (!item._id) continue;
      const idStr = item._id.toString();
      const existing = salesMap.get(idStr);
      if (existing) {
        existing.totalSoldQuantity += item.onlineQuantity || 0;
        existing.onlineQuantity += item.onlineQuantity || 0;
        existing.totalRevenue = Number(
          (existing.totalRevenue + (item.onlineRevenue || 0)).toFixed(2),
        );
        existing.onlineRevenue = Number((item.onlineRevenue || 0).toFixed(2));
        existing.ordersCount += item.onlineOrdersCount || 0;
      } else {
        salesMap.set(idStr, {
          totalSoldQuantity: item.onlineQuantity || 0,
          posQuantity: 0,
          onlineQuantity: item.onlineQuantity || 0,
          totalRevenue: Number((item.onlineRevenue || 0).toFixed(2)),
          posRevenue: 0,
          onlineRevenue: Number((item.onlineRevenue || 0).toFixed(2)),
          ordersCount: item.onlineOrdersCount || 0,
        });
      }
    }

    // 5️⃣ Get online warehouses & user wishlist for storefront formatting
    const onlineWarehouses = await WarehouseModel.find({ Is_Online: true })
      .select("_id")
      .lean();
    const onlineWarehouseIds = onlineWarehouses.map((w) => w._id);

    let wishlistIds: mongoose.Types.ObjectId[] = [];
    if (req.user?.id) {
      const user = await CustomerModel.findById(req.user.id)
        .select("wishlist")
        .lean();
      if (user?.wishlist) {
        wishlistIds = user.wishlist.map(
          (id) => new mongoose.Types.ObjectId(id.toString()),
        );
      }
    }

    // 6️⃣ Build base match stage for online products
    const productMatchStage: any = {};
    if (category_id && mongoose.Types.ObjectId.isValid(category_id)) {
      productMatchStage.categoryId = new mongoose.Types.ObjectId(category_id);
    }

    const soldProductIds = Array.from(salesMap.keys()).map(
      (id) => new mongoose.Types.ObjectId(id),
    );

    if (soldProductIds.length > 0) {
      productMatchStage._id = { $in: soldProductIds };
    } else {
      productMatchStage._id = { $in: [] };
    }

    const pipeline = buildProductAggregationPipeline(
      productMatchStage,
      wishlistIds,
      onlineWarehouseIds,
    );

    const products = await ProductModel.aggregate(pipeline);

    // 7️⃣ Attach sales metrics to each product and format pricing
    const productsWithSales = products.map((product: any) => {
      const formatted = formatStoreProduct(product, onlineWarehouseIds);
      const stats = salesMap.get(product._id.toString()) || {
        totalSoldQuantity: 0,
        posQuantity: 0,
        onlineQuantity: 0,
        totalRevenue: 0,
        posRevenue: 0,
        onlineRevenue: 0,
        ordersCount: 0,
      };

      return {
        ...formatted,
        sales_stats: {
          total_sold_quantity: stats.totalSoldQuantity,
          pos_sold_quantity: stats.posQuantity,
          online_sold_quantity: stats.onlineQuantity,
          total_revenue: stats.totalRevenue,
          pos_revenue: stats.posRevenue,
          online_revenue: stats.onlineRevenue,
          orders_count: stats.ordersCount,
        },
      };
    });

    // Sort by highest sales
    const isSortByRevenue = sort_by === "revenue";
    productsWithSales.sort((a: any, b: any) => {
      if (isSortByRevenue) {
        return b.sales_stats.total_revenue - a.sales_stats.total_revenue;
      }
      return (
        b.sales_stats.total_sold_quantity - a.sales_stats.total_sold_quantity
      );
    });

    // 8️⃣ Pagination
    const limitNum = Math.max(1, parseInt(limit, 10) || 10);
    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const startIndex = (pageNum - 1) * limitNum;
    const paginatedProducts = productsWithSales.slice(
      startIndex,
      startIndex + limitNum,
    );

    return SuccessResponse(
      res,
      {
        message: "Best selling products retrieved successfully",
        total: productsWithSales.length,
        page: pageNum,
        limit: limitNum,
        data: paginatedProducts,
      },
      200,
    );
  },
);

export const getProductsByCategory = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { id } = req.params;

    // 1) تأكد إن الـ id صالح
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new NotFound("Category ID is invalid");
    }

    // 2) تأكد إن الكاتيجوري موجود و Is_Online = true
    const category = await CategoryModel.findOne({
      _id: id,
      Is_Online: true,
      isDeleted: { $ne: true },
    }).lean();

    if (!category) {
      throw new NotFound("Category not found or not online");
    }

    // 3) جيب المستودعات الأونلاين
    const onlineWarehouses = await WarehouseModel.find({ Is_Online: true })
      .select("_id")
      .lean();
    const onlineWarehouseIds = onlineWarehouses.map((w) => w._id);

    // 4) جيب الـ wishlist بتاع اليوزر (لو مسجل دخول)
    let wishlistIds: mongoose.Types.ObjectId[] = [];
    if (req.user?.id) {
      const user = await CustomerModel.findById(req.user.id)
        .select("wishlist")
        .lean();
      if (user?.wishlist) {
        wishlistIds = user.wishlist.map(
          (wId) => new mongoose.Types.ObjectId(wId.toString()),
        );
      }
    }

    // 5) ابنِ الـ pipeline
    const matchStage: any = { categoryId: new mongoose.Types.ObjectId(id) };

    if (
      req.query.is_featured === "true" ||
      (req.query.is_featured as any) === true
    ) {
      matchStage.is_featured = true;
    }

    const pipeline = buildProductAggregationPipeline(
      matchStage,
      wishlistIds,
      onlineWarehouseIds,
    );

    pipeline.push({ $sort: { created_at: -1 } });

    const products = await ProductModel.aggregate(pipeline);
    const formattedProducts = products.map((p: any) =>
      formatStoreProduct(p, onlineWarehouseIds),
    );

    return SuccessResponse(
      res,
      {
        message: "Products retrieved successfully",
        category: {
          _id: category._id,
          name: category.name,
          ar_name: category.ar_name,
        },
        total: formattedProducts.length,
        data: formattedProducts,
      },
      200,
    );
  },
);

/** Pick exact option-set match first, then partial subset match, preferring non-empty gallery. */
const pickMatchingPrice = (
  prices: any[],
  optionMap: Map<string, Set<string>>,
  targetOptionIds: string[],
) => {
  const bySubset = prices.filter((p) => {
    const opts = optionMap.get(String(p._id));
    return opts && targetOptionIds.every((id) => opts.has(id));
  });
  if (bySubset.length === 0) return null;

  const exact = bySubset.filter(
    (p) => optionMap.get(String(p._id))!.size === targetOptionIds.length,
  );
  const pool = exact.length > 0 ? exact : bySubset;

  return (
    pool.find((p) => Array.isArray(p.gallery) && p.gallery.length > 0) ||
    pool[0]
  );
};

/**
 * POST /api/store/product/gallery
 * Public endpoint returning the ProductPrice gallery matching an array of option IDs.
 */
export const getGalleryByOptions = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { options, productId } = req.body || {};

    if (!Array.isArray(options) || options.length === 0) {
      throw new BadRequest("options array is required");
    }

    const uniqueOptionIds = [...new Set(options.map((id: any) => String(id)))];
    if (uniqueOptionIds.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
      throw new BadRequest("Invalid option ID in options array");
    }

    if (
      productId !== undefined &&
      productId !== null &&
      productId !== "" &&
      !mongoose.Types.ObjectId.isValid(String(productId))
    ) {
      throw new BadRequest("Invalid productId");
    }

    let prices: any[] = [];
    let priceOptions: any[] = [];

    if (productId) {
      prices = await ProductPriceModel.find({ productId })
        .select("_id productId gallery")
        .lean();

      if (prices.length > 0) {
        priceOptions = await ProductPriceOptionModel.find({
          product_price_id: { $in: prices.map((p) => p._id) },
        })
          .select("product_price_id option_id")
          .lean();
      }
    } else {
      const matchingLinks = await ProductPriceOptionModel.find({
        option_id: { $in: uniqueOptionIds },
      })
        .select("product_price_id")
        .lean();

      const candidatePriceIds = [
        ...new Set(matchingLinks.map((l: any) => String(l.product_price_id))),
      ];

      if (candidatePriceIds.length > 0) {
        [prices, priceOptions] = await Promise.all([
          ProductPriceModel.find({ _id: { $in: candidatePriceIds } })
            .select("_id productId gallery")
            .lean(),
          ProductPriceOptionModel.find({
            product_price_id: { $in: candidatePriceIds },
          })
            .select("product_price_id option_id")
            .lean(),
        ]);
      }
    }

    const optionMap = new Map<string, Set<string>>();
    for (const po of priceOptions) {
      const priceKey = String(po.product_price_id);
      if (!optionMap.has(priceKey)) {
        optionMap.set(priceKey, new Set());
      }
      optionMap.get(priceKey)!.add(String(po.option_id));
    }

    const matchedPrice = pickMatchingPrice(prices, optionMap, uniqueOptionIds);

    return SuccessResponse(
      res,
      {
        message: "Gallery retrieved successfully",
        productPriceId: matchedPrice?._id || null,
        gallery: matchedPrice?.gallery || [],
      },
      200,
    );
  },
);

/** Pick only the minimal product fields required by lite storefront endpoints. */
const pickLiteProductFields = (formatted: any, includeDetails = false) => {
  const base = {
    _id: formatted._id,
    name: formatted.name,
    ar_name: formatted.ar_name,
    price: formatted.price,
    main_price: formatted.main_price,
    image: formatted.image,
    discount: formatted.discount,
    tax: formatted.tax,
    final_price: formatted.final_price,
    quantity: formatted.quantity,
    show_quantity: formatted.show_quantity,
  };

  if (!includeDetails) return base;

  return {
    ...base,
    gallery_product: formatted.gallery_product ?? [],
    variations: formatted.variations ?? [],
  };
};

// Public lite products by category (no auth, minimal fields)
export const getLiteProductsByCategory = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new NotFound("Category ID is invalid");
    }

    const category = await CategoryModel.findOne({
      _id: id,
      Is_Online: true,
      isDeleted: { $ne: true },
    })
      .select("_id")
      .lean();

    if (!category) {
      throw new NotFound("Category not found or not online");
    }

    const onlineWarehouses = await WarehouseModel.find({ Is_Online: true })
      .select("_id")
      .lean();
    const onlineWarehouseIds = onlineWarehouses.map((w) => w._id);

    const pipeline = buildProductAggregationPipeline(
      { categoryId: new mongoose.Types.ObjectId(id) },
      [],
      onlineWarehouseIds,
    );
    pipeline.push({ $sort: { created_at: -1 } });

    const products = await ProductModel.aggregate(pipeline);
    const liteProducts = products.map((p: any) =>
      pickLiteProductFields(formatStoreProduct(p, onlineWarehouseIds), false),
    );

    return SuccessResponse(
      res,
      {
        message: "Products retrieved successfully",
        data: liteProducts,
      },
      200,
    );
  },
);

// Public lite single product by ID (no auth, minimal fields + gallery & variations)
export const getLiteProductById = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new NotFound("Product ID is invalid");
    }

    const onlineWarehouses = await WarehouseModel.find({ Is_Online: true })
      .select("_id")
      .lean();
    const onlineWarehouseIds = onlineWarehouses.map((w) => w._id);

    const pipeline = buildProductAggregationPipeline(
      { _id: new mongoose.Types.ObjectId(id) },
      [],
      onlineWarehouseIds,
    );

    const product = await ProductModel.aggregate(pipeline);

    if (!product || product.length === 0) {
      throw new NotFound("Product not found");
    }

    const liteProduct = pickLiteProductFields(
      formatStoreProduct(product[0], onlineWarehouseIds),
      true,
    );

    return SuccessResponse(
      res,
      {
        message: "Product retrieved successfully",
        data: liteProduct,
      },
      200,
    );
  },
);
