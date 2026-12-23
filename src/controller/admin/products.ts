import { Request, Response } from "express";
import mongoose from "mongoose";
import { ProductModel } from "../../models/schema/admin/products";
import { ProductPriceModel } from "../../models/schema/admin/product_price";
import { ProductPriceOptionModel } from "../../models/schema/admin/product_price";
import { SuccessResponse } from "../../utils/response";
import { BadRequest } from "../../Errors/BadRequest";
import { NotFound } from "../../Errors/NotFound";
import { saveBase64Image } from "../../utils/handleImages";
import { deletePhotoFromServer } from "../../utils/deleteImage";
import {
  generateBarcodeImage,
  generateEAN13Barcode,
} from "../../utils/barcode";
import { CategoryModel } from "../../models/schema/admin/category";
import { BrandModel } from "../../models/schema/admin/brand";
import { VariationModel } from "../../models/schema/admin/Variation";
import { WarehouseModel } from "../../models/schema/admin/Warehouse";
import { PurchaseItemModel } from "../../models/schema/admin/purchase_item";
import { UnitModel } from "../../models/schema/admin/units";
import { TaxesModel } from "../../models/schema/admin/Taxes";
import { Product_WarehouseModel } from "../../models/schema/admin/Product_Warehouse";
import { DiscountModel } from "../../models/schema/admin/Discount";
import { calculateProductPricing } from "../../utils/producthelper";
import {
  generateProductImportTemplate,
  processProductExcelImport,
} from "../../utils/excelProductImport";

export const createProduct = async (req: Request, res: Response) => {
  const {
    name,
    ar_name,
    image,
    categoryId,
    brandId,
    discountId,
    product_unit,
    sale_unit,
    purchase_unit,
    price,
    ar_description,
    description,
    exp_ability,
    minimum_quantity_sale,
    low_stock,
    cost,
    whole_price,
    start_quantaty,
    free_shipping,
    taxesId,
    product_has_imei,
    different_price,
    show_quantity,
    maximum_to_show,
    prices,
    gallery_product,
    is_featured,
    code,
    Is_Online,
    // بيانات المخزن
    warehouseId,
  } = req.body;

  if (!name) throw new BadRequest("Product name is required");
  if (!ar_name) throw new BadRequest("Arabic name is required");
  if (!ar_description) throw new BadRequest("Arabic description is required");

  const hasVariations = Array.isArray(prices) && prices.length > 0;

  if (!hasVariations) {
    if (price === undefined || price === null) {
      throw new BadRequest(
        "Product price is required when there are no variations",
      );
    }
    if (!code) {
      throw new BadRequest(
        "Product code is required when there are no variations",
      );
    }

    const existingProductWithCode = await ProductModel.findOne({ code, isDeleted: { $ne: true } });
    if (existingProductWithCode) {
      throw new BadRequest("Product code already exists");
    }
  }

  if (!Array.isArray(categoryId) || categoryId.length === 0) {
    throw new BadRequest("At least one categoryId is required");
  }

  const existingCategories = await CategoryModel.find({
    _id: { $in: categoryId },
  });
  if (existingCategories.length !== categoryId.length) {
    throw new BadRequest("One or more categories not found");
  }

  if (brandId) {
    const existingBrand = await BrandModel.findById(brandId);
    if (!existingBrand) throw new BadRequest("Brand not found");
  }

  if (discountId) {
    const existingDiscount = await DiscountModel.findById(discountId);
    if (!existingDiscount) throw new BadRequest("Discount not found");
  }

  // Check warehouse if provided
  if (warehouseId) {
    const warehouse = await WarehouseModel.findById(warehouseId);
    if (!warehouse) throw new BadRequest("Warehouse not found");
  }

  for (const cat of existingCategories) {
    cat.product_quantity += 1;
    await cat.save();
  }

  let imageUrl: string | undefined;
  if (image) {
    imageUrl = await saveBase64Image(
      image,
      Date.now().toString(),
      req,
      "products",
    );
  }

  let galleryUrls: string[] = [];
  if (gallery_product && Array.isArray(gallery_product)) {
    for (const g of gallery_product) {
      if (typeof g === "string") {
        const imgUrl = await saveBase64Image(
          g,
          Date.now().toString(),
          req,
          "products",
        );
        galleryUrls.push(imgUrl);
      }
    }
  }

  if (show_quantity && !maximum_to_show) {
    throw new BadRequest(
      "Maximum to show is required when show_quantity is true",
    );
  }

  const basePrice = hasVariations ? 0 : Number(price);

  const product = await ProductModel.create({
    name,
    ar_name,
    ar_description,
    image: imageUrl,
    categoryId,
    brandId,
    discountId,
    product_unit,
    sale_unit,
    purchase_unit,
    code,
    price: basePrice,
    description,
    cost,
    exp_ability,
    minimum_quantity_sale,
    low_stock,
    whole_price,
    start_quantaty: start_quantaty ?? (req.body as any).start_quantity ?? 0,
    taxesId,
    product_has_imei,
    different_price,
    show_quantity,
    maximum_to_show,
    gallery_product: galleryUrls,
    is_featured,
    free_shipping,
    Is_Online,
    quantity: 0, // ✅ always starts at 0 — purchase is the only source of real stock
  });

  // ========== Simple product: seed Product_Warehouse at 0 ==========
  let stock = null;
  if (warehouseId && !hasVariations) {
    stock = await Product_WarehouseModel.create({
      productId: product._id,
      productPriceId: null, // ✅ explicit, not relied on as "missing"
      warehouseId,
      quantity: 0,
      low_stock: low_stock || 0,
    });

    await WarehouseModel.findByIdAndUpdate(warehouseId, {
      $inc: {
        number_of_products: 1,
        stock_Quantity: 0,
      },
    });
  }

  // ========== Variation product ==========
  if (hasVariations) {
    let minVariantPrice: number | null = null;
    let variantIndex = 0;

    for (const p of prices) {
      if (p.price === undefined || p.price === null) {
        throw new BadRequest("Each variation must have a price");
      }
      if (!p.code) {
        throw new BadRequest("Each variation must have a unique code");
      }

      const variantPrice = Number(p.price);
      const variantCost = Number(p.cost || 0);

      let priceGalleryUrls: string[] = [];
      if (p.gallery && Array.isArray(p.gallery)) {
        for (const g of p.gallery) {
          if (typeof g === "string") {
            const gUrl = await saveBase64Image(
              g,
              Date.now().toString(),
              req,
              "product_gallery",
            );
            priceGalleryUrls.push(gUrl);
          }
        }
      }

      const productPrice = await ProductPriceModel.create({
        productId: product._id,
        price: variantPrice,
        code: p.code,
        gallery: priceGalleryUrls,
        quantity: 0, // ✅ always 0 at creation — purchase is the only source of real stock
        cost: variantCost,
        // strat_quantaty kept as a display/reference-only field if you still
        // want it; it must never be summed into real stock math anywhere.
        strat_quantaty: Number(p.strat_quantaty || 0),
      });

      if (minVariantPrice === null || variantPrice < minVariantPrice) {
        minVariantPrice = variantPrice;
      }

      if (p.options && Array.isArray(p.options)) {
        for (const opt of p.options) {
          await ProductPriceOptionModel.create({
            product_price_id: productPrice._id,
            option_id: opt,
          });
        }
      }

      // ✅ Seed Product_Warehouse at 0 for this variant, same as simple products.
      // Ensures the row (and thus the warehouse×variant matrix) exists even
      // before the first purchase — instead of relying entirely on
      // createPurchase's upsert to create it later.
      if (warehouseId) {
        await Product_WarehouseModel.create({
          productId: product._id,
          productPriceId: productPrice._id,
          warehouseId,
          quantity: 0,
          low_stock: low_stock || 0,
        });
      }

      variantIndex++;
    }

    product.price = minVariantPrice ?? 0;
    await product.save();

    // ✅ Now increments for variation products too, not just simple ones.
    if (warehouseId) {
      await WarehouseModel.findByIdAndUpdate(warehouseId, {
        $inc: {
          number_of_products: 1,
          stock_Quantity: 0,
        },
      });
    }
  }

  SuccessResponse(res, {
    message: "Product created successfully",
    product,
    stock,
  });
};

// ==================== جلب كل المنتجات ====================
export const getProduct = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const { warehouseId, applyIn } = req.query as {
    warehouseId?: string;
    applyIn?: string;
  };

  const productFilter: any = { isDeleted: { $ne: true } };
  if (warehouseId) {
    const productIdsInWarehouse = await Product_WarehouseModel.distinct(
      "productId",
      { warehouseId },
    );
    productFilter._id = { $in: productIdsInWarehouse };
  }

  const products = await ProductModel.find(productFilter)
    .populate("categoryId")
    .populate("brandId")
    .populate("taxesId")
    .populate("discountId")
    .lean();

  const variations = await VariationModel.find().lean();

  const formattedProducts = await Promise.all(
    products.map(async (product: any) => {
      const stockFilter: any = { productId: product._id };
      if (warehouseId) stockFilter.warehouseId = warehouseId;

      const stocks = await Product_WarehouseModel.find(stockFilter)
        .populate("warehouseId", "name address")
        .lean();

      const totalQuantity = stocks.reduce((sum, s: any) => sum + s.quantity, 0);

      const variantQuantityMap: Record<string, number> = {};
      let simpleProductQuantity = 0;
      for (const s of stocks as any[]) {
        if (s.productPriceId) {
          const key = s.productPriceId.toString();
          variantQuantityMap[key] = (variantQuantityMap[key] || 0) + s.quantity;
        } else {
          simpleProductQuantity += s.quantity;
        }
      }

      const prices = await ProductPriceModel.find({
        productId: product._id,
      }).lean();

      const hasVariations = prices.length > 0;

      const formattedPrices = await Promise.all(
        prices.map(async (price: any) => {
          const options = await ProductPriceOptionModel.find({
            product_price_id: price._id,
          })
            .populate({
              path: "option_id",
              select: "_id name ar_name variationId",
            })
            .lean();

          const groupedOptions: Record<string, { name: string; ar_name: string; options: any[] }> = {};

          for (const po of options) {
            const option = po.option_id as any;
            if (!option?._id) continue;

            const variation = variations.find(
              (v) => v._id.toString() === option.variationId?.toString(),
            );

            if (variation) {
              if (!groupedOptions[variation.name])
                groupedOptions[variation.name] = {
                  name: variation.name,
                  ar_name: variation.ar_name,
                  options: [],
                };
              groupedOptions[variation.name].options.push(option);
            }
          }

          const variationsArray = Object.values(groupedOptions);

          const variantPricing = calculateProductPricing({
            basePrice: price.price ?? 0,
            taxDoc: product.taxesId,
            discountDoc: null,
            hasVariations: true,
            isOption: true,
            warehouseId,
            applyIn: "POS",
          });

          return {
            ...price,
            quantity: variantQuantityMap[price._id.toString()] ?? 0,
            variations: variationsArray,
            taxId: variantPricing.taxId,
            discountId: null,
            tax: variantPricing.tax,
            discount: 0,
            final_price: variantPricing.final_price,
          };
        }),
      );

      const productPricing = calculateProductPricing({
        basePrice: product.price ?? 0,
        taxDoc: product.taxesId,
        discountDoc: null,
        hasVariations,
        isOption: false,
        warehouseId,
        applyIn: "POS",
      });

      const { taxesId: _omittedTaxesId, ...productRest } = product as any;

      return {
        ...productRest,
        taxId: productPricing.taxId,
        discountId: null,
        tax: productPricing.tax,
        discount: 0,
        final_price: productPricing.final_price,
        quantity:
          prices.length === 0 ? simpleProductQuantity : product.quantity,
        totalQuantity,
        stocks,
        prices: formattedPrices,
      };
    }),
  );

  SuccessResponse(res, { products: formattedProducts });
};

// ==================== جلب منتج واحد ====================
export const getOneProduct = async (
  req: Request,
  res: Response,
): Promise<void> => {
  const { id } = req.params;
  const { warehouseId, applyIn } = req.query as {
    warehouseId?: string;
    applyIn?: string;
  };

  const product = await ProductModel.findOne({ _id: id, isDeleted: { $ne: true } })
    .populate("categoryId")
    .populate("brandId")
    .populate("taxesId")
    .populate("discountId")
    .lean();

  if (!product) throw new NotFound("Product not found");

  const variations = await VariationModel.find().lean();

  const stocks = await Product_WarehouseModel.find({ productId: product._id })
    .populate("warehouseId", "name address phone")
    .lean();

  const totalQuantity = stocks.reduce((sum, s: any) => sum + s.quantity, 0);

  const variantQuantityMap: Record<string, number> = {};
  let simpleProductQuantity = 0;
  for (const s of stocks as any[]) {
    if (s.productPriceId) {
      const key = s.productPriceId.toString();
      variantQuantityMap[key] = (variantQuantityMap[key] || 0) + s.quantity;
    } else {
      simpleProductQuantity += s.quantity;
    }
  }

  const prices = await ProductPriceModel.find({
    productId: product._id,
  }).lean();

  const hasVariations = prices.length > 0;

  const formattedPrices = await Promise.all(
    prices.map(async (price: any) => {
      const options = await ProductPriceOptionModel.find({
        product_price_id: price._id,
      })
        .populate({
          path: "option_id",
          select: "_id name ar_name variationId",
        })
        .lean();

      const groupedOptions: Record<string, { name: string; ar_name: string; options: any[] }> = {};

      for (const po of options) {
        const option = po.option_id as any;
        if (!option?._id) continue;

        const variation = variations.find(
          (v) => v._id.toString() === option.variationId?.toString(),
        );

        if (variation) {
          if (!groupedOptions[variation.name])
            groupedOptions[variation.name] = {
              name: variation.name,
              ar_name: variation.ar_name,
              options: [],
            };
          groupedOptions[variation.name].options.push({
            _id: option._id,
            name: option.name,
            ar_name: option.ar_name,
          });
        }
      }

      const variationsArray = Object.values(groupedOptions);

      const variantPricing = calculateProductPricing({
        basePrice: price.price ?? 0,
        taxDoc: product.taxesId,
        discountDoc: null,
        hasVariations: true,
        isOption: true,
        warehouseId,
        applyIn: "POS",
      });

      return {
        ...price,
        quantity: variantQuantityMap[price._id.toString()] ?? 0,
        variations: variationsArray,
        taxId: variantPricing.taxId,
        discountId: null,
        tax: variantPricing.tax,
        discount: 0,
        final_price: variantPricing.final_price,
      };
    }),
  );

  const productPricing = calculateProductPricing({
    basePrice: product.price ?? 0,
    taxDoc: product.taxesId,
    discountDoc: null,
    hasVariations,
    isOption: false,
    warehouseId,
    applyIn: "POS",
  });

  const { taxesId: _omittedTaxesId, ...productRest } = product as any;

  SuccessResponse(res, {
    product: {
      ...productRest,
      taxId: productPricing.taxId,
      discountId: null,
      tax: productPricing.tax,
      discount: 0,
      final_price: productPricing.final_price,
      quantity: prices.length === 0 ? simpleProductQuantity : product.quantity,
      totalQuantity,
      stocks,
      prices: formattedPrices,
    },
    message: "Product fetched successfully",
  });
};

// ==================== تحديث منتج ====================
export const updateProduct = async (req: Request, res: Response) => {
  const { id } = req.params;
  const {
    name,
    ar_name,
    image,
    categoryId,
    brandId,
    discountId,
    product_unit,
    sale_unit,
    purchase_unit,
    cost,
    price,
    description,
    ar_description,
    exp_ability,
    minimum_quantity_sale,
    low_stock,
    whole_price,
    start_quantaty,
    taxesId,
    product_has_imei,
    different_price,
    show_quantity,
    maximum_to_show,
    prices,
    gallery,
    free_shipping,
    is_featured,
    code,
    Is_Online,
  } = req.body;

  const product = await ProductModel.findOne({ _id: id, isDeleted: { $ne: true } });
  if (!product) throw new NotFound("Product not found");

  const hasVariations = Array.isArray(prices) && prices.length > 0;
  const existingPrices = await ProductPriceModel.find({ productId: id });
  const productHasVariations = hasVariations || existingPrices.length > 0;

  const finalCode = code === "" ? undefined : code;

  // فحص كود المنتج البسيط (Simple Product)
  if (!productHasVariations && finalCode && finalCode !== product.code) {
    const existingCode = await ProductModel.findOne({
      code: finalCode,
      _id: { $ne: id },
    });
    if (existingCode) throw new BadRequest("Product code already exists");
  }

  if (image) {
    product.image = await saveBase64Image(
      image,
      Date.now().toString(),
      req,
      "products",
    );
  }

  if (gallery && Array.isArray(gallery)) {
    let galleryUrls: string[] = [];
    for (const g of gallery) {
      if (typeof g === "string") {
        const gUrl = await saveBase64Image(
          g,
          Date.now().toString(),
          req,
          "product_gallery",
        );
        galleryUrls.push(gUrl);
      }
    }
    product.gallery_product = galleryUrls;
  }

  // تحديث بيانات المنتج الأساسية
  product.name = name ?? product.name;
  product.ar_name = ar_name ?? product.ar_name;
  product.categoryId = categoryId ?? product.categoryId;
  product.brandId = brandId ?? product.brandId;
  product.product_unit = product_unit ?? product.product_unit;
  product.sale_unit = sale_unit ?? product.sale_unit;
  product.purchase_unit = purchase_unit ?? product.purchase_unit;
  product.price = productHasVariations
    ? product.price
    : (price ?? product.price);
  product.description = description ?? product.description;
  product.ar_description = ar_description ?? product.ar_description;
  product.exp_ability = exp_ability ?? product.exp_ability;
  product.minimum_quantity_sale =
    minimum_quantity_sale ?? product.minimum_quantity_sale;
  product.low_stock = low_stock ?? product.low_stock;
  product.whole_price = whole_price ?? product.whole_price;
  product.start_quantaty =
    start_quantaty ??
    (req.body as any).start_quantity ??
    product.start_quantaty;
  product.cost = cost ?? product.cost;
  product.taxesId = taxesId ?? product.taxesId;
  product.product_has_imei = product_has_imei ?? product.product_has_imei;
  product.different_price = different_price ?? product.different_price;
  product.show_quantity = show_quantity ?? product.show_quantity;
  product.maximum_to_show = maximum_to_show ?? product.maximum_to_show;
  product.free_shipping = free_shipping ?? product.free_shipping;
  product.is_featured = is_featured ?? product.is_featured;
  product.Is_Online = Is_Online ?? product.Is_Online;
  if (discountId !== undefined) {
    product.discountId = discountId ? discountId : (null as any);
  }

  if (productHasVariations) {
    product.code = undefined as any;
  } else {
    product.code = finalCode ?? product.code;
  }

  await product.save();

  let minVariantPrice: number | null = null;

  // ==================== معالجة الفاريشنز ====================
  if (prices && Array.isArray(prices)) {
    // 1. ✅ جمع كل الـ IDs المبعوثة من الفرونت
    const sentVariantIds = prices
      .map((p) => p._id || (p as any).id)
      .filter((id) => Boolean(id) && mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id));

    // 2. ✅ حذف أي فاريشن وخياراته من الداتابيز لو الفرونت مسحه ومبعتوش
    const variantsToDelete = await ProductPriceModel.find({
      productId: id,
      _id: { $nin: sentVariantIds },
    }).select("_id");

    if (variantsToDelete.length > 0) {
      const deleteIds = variantsToDelete.map((v) => v._id);
      // مسح الخيارات المرتبطة بها
      await ProductPriceOptionModel.deleteMany({
        product_price_id: { $in: deleteIds },
      });
      // مسح الفاريشن نفسه
      await ProductPriceModel.deleteMany({
        _id: { $in: deleteIds },
      });
    }

    // 3. التحديث والإنشاء للعناصر المتبقية / الجديدة
    for (const p of prices) {
      let productPrice;
      const variantId = p._id || (p as any).id;
      const priceCode = p.code === "" ? undefined : p.code;

      // فحص عدم تكرار الكود مع أي فاريشن آخر
      if (priceCode) {
        const query: any = { code: priceCode };
        if (variantId) {
          query._id = { $ne: new mongoose.Types.ObjectId(variantId) };
        } else {
          query.productId = { $ne: id };
        }

        const existingPriceCode = await ProductPriceModel.findOne(query);
        if (existingPriceCode) {
          throw new BadRequest(
            `Product price code '${priceCode}' already exists in another variation`,
          );
        }
      }

      // معالجة الصور
      let priceGalleryUrls: string[] | undefined;
      if (p.gallery && Array.isArray(p.gallery)) {
        priceGalleryUrls = [];
        for (const g of p.gallery) {
          if (typeof g === "string") {
            const gUrl = await saveBase64Image(
              g,
              Date.now().toString(),
              req,
              "product_gallery",
            );
            priceGalleryUrls.push(gUrl);
          }
        }
      }

      // تعديل أو إنشاء
      if (variantId) {
        const updateData: any = {};
        if (p.price !== undefined) updateData.price = p.price;
        if (priceCode !== undefined) updateData.code = priceCode;
        if (p.cost !== undefined) updateData.cost = p.cost;
        if (priceGalleryUrls) updateData.gallery = priceGalleryUrls;

        productPrice = await ProductPriceModel.findByIdAndUpdate(
          variantId,
          { $set: updateData },
          { new: true },
        );
      } else {
        productPrice = await ProductPriceModel.create({
          productId: product._id,
          price: p.price,
          code: priceCode,
          quantity: 0,
          cost: p.cost || 0,
          gallery: priceGalleryUrls || [],
        });
      }

      // حساب أقل سعر
      if (productPrice) {
        if (minVariantPrice === null || productPrice.price < minVariantPrice) {
          minVariantPrice = productPrice.price;
        }
      }

      // تحديث الخيارات
      if (productPrice && Array.isArray(p.options)) {
        await ProductPriceOptionModel.deleteMany({
          product_price_id: productPrice._id,
        });

        if (p.options.length > 0) {
          const optionDocs = p.options.map((optId: string) => ({
            product_price_id: productPrice._id,
            option_id: optId,
          }));
          await ProductPriceOptionModel.insertMany(optionDocs);
        }
      }
    }

    // تحديث السعر المعروض للمنتج
    if (productHasVariations && minVariantPrice !== null) {
      await ProductModel.findByIdAndUpdate(id, {
        $set: { price: minVariantPrice },
      });
    }
  }

  const finalProduct = await ProductModel.findById(id);

  SuccessResponse(res, {
    message: "Product updated successfully",
    product: finalProduct,
  });
};
// ==================== نقل منتج إلى سلة المحذوفات (Soft Delete) ====================
export const deleteProduct = async (req: Request, res: Response) => {
  const { id } = req.params;
  const { force, permanent } = req.query;

  if (force === "true" || permanent === "true") {
    return forceDeleteProduct(req, res);
  }

  if (!id) throw new BadRequest("Product id is required");
  if (!mongoose.Types.ObjectId.isValid(id)) throw new BadRequest("Invalid product id");

  const product = await ProductModel.findOne({ _id: id, isDeleted: { $ne: true } });
  if (!product) throw new NotFound("Product not found");

  product.isDeleted = true;
  product.deletedAt = new Date();
  await product.save();

  // Update categories: decrement active product count
  for (const catId of product.categoryId) {
    await CategoryModel.findByIdAndUpdate(catId, {
      $inc: { product_quantity: -1 },
    });
  }

  SuccessResponse(res, {
    message: "Product moved to trash successfully",
    product: {
      _id: product._id,
      name: product.name,
      isDeleted: product.isDeleted,
      deletedAt: product.deletedAt,
    },
  });
};

// ==================== حذف منتج نهائياً (Force / Permanent Delete) ====================
export const forceDeleteProduct = async (req: Request, res: Response) => {
  const { id } = req.params;

  if (!id) throw new BadRequest("Product id is required");
  if (!mongoose.Types.ObjectId.isValid(id)) throw new BadRequest("Invalid product id");

  const product = await ProductModel.findById(id);
  if (!product) throw new NotFound("Product not found");

  // Delete stocks and update warehouses
  const stocks = await Product_WarehouseModel.find({ productId: id });

  const warehouseUpdates = new Map<string, number>();
  for (const stock of stocks) {
    const warehouseId = stock.warehouseId.toString();
    warehouseUpdates.set(
      warehouseId,
      (warehouseUpdates.get(warehouseId) || 0) + stock.quantity,
    );
  }

  for (const [warehouseId, totalQuantity] of warehouseUpdates) {
    await WarehouseModel.findByIdAndUpdate(warehouseId, {
      $inc: {
        stock_Quantity: -totalQuantity,
        number_of_products: -1,
      },
    });
  }

  await Product_WarehouseModel.deleteMany({ productId: id });

  // Delete prices and options
  const prices = await ProductPriceModel.find({ productId: id });
  const priceIds = prices.map((p) => p._id);
  await ProductPriceOptionModel.deleteMany({
    product_price_id: { $in: priceIds },
  });
  await ProductPriceModel.deleteMany({ productId: id });

  // Update categories only if the product wasn't already soft deleted
  if (!product.isDeleted) {
    for (const catId of product.categoryId) {
      await CategoryModel.findByIdAndUpdate(catId, {
        $inc: { product_quantity: -1 },
      });
    }
  }

  if (product.image) {
    await deletePhotoFromServer(product.image).catch(() => {});
  }
  if (product.gallery_product && Array.isArray(product.gallery_product)) {
    for (const img of product.gallery_product) {
      await deletePhotoFromServer(img).catch(() => {});
    }
  }

  await ProductModel.findByIdAndDelete(id);
  SuccessResponse(res, {
    message: "Product permanently deleted successfully",
  });
};

// ==================== عرض المنتجات في سلة المحذوفات (Trash List) ====================
export const getTrashedProducts = async (req: Request, res: Response) => {
  const { warehouseId, search, page, limit } = req.query as {
    warehouseId?: string;
    search?: string;
    page?: string;
    limit?: string;
  };

  const productFilter: any = { isDeleted: true };

  if (search) {
    productFilter.$or = [
      { name: { $regex: search, $options: "i" } },
      { ar_name: { $regex: search, $options: "i" } },
      { code: { $regex: search, $options: "i" } },
    ];
  }

  if (warehouseId) {
    const productIdsInWarehouse = await Product_WarehouseModel.distinct(
      "productId",
      { warehouseId },
    );
    productFilter._id = { $in: productIdsInWarehouse };
  }

  const pageNum = page ? Math.max(1, parseInt(page, 10)) : 1;
  const limitNum = limit ? Math.max(1, parseInt(limit, 10)) : 0;

  let query = ProductModel.find(productFilter)
    .populate("categoryId", "name ar_name")
    .populate("brandId", "name ar_name")
    .populate("taxesId")
    .populate("discountId")
    .sort({ deletedAt: -1, updatedAt: -1 });

  if (limitNum > 0) {
    query = query.skip((pageNum - 1) * limitNum).limit(limitNum);
  }

  const [products, total] = await Promise.all([
    query.lean(),
    ProductModel.countDocuments(productFilter),
  ]);

  const productIds = products.map((p) => p._id);
  const stocks = await Product_WarehouseModel.find({
    productId: { $in: productIds },
  })
    .populate("warehouseId", "name address")
    .lean();

  const formattedProducts = products.map((product: any) => {
    const productStocks = stocks.filter(
      (s: any) => String(s.productId) === String(product._id),
    );
    const totalQuantity = productStocks.reduce(
      (sum: number, s: any) => sum + s.quantity,
      0,
    );
    return { ...product, totalQuantity, stocks: productStocks };
  });

  SuccessResponse(res, {
    message: "Trashed products retrieved successfully",
    total,
    page: limitNum > 0 ? pageNum : 1,
    products: formattedProducts,
  });
};

// ==================== استعادة منتج من سلة المحذوفات ====================
export const restoreProduct = async (req: Request, res: Response) => {
  const { id } = req.params;

  if (!id) throw new BadRequest("Product id is required");
  if (!mongoose.Types.ObjectId.isValid(id)) throw new BadRequest("Invalid product id");

  const product = await ProductModel.findById(id);
  if (!product) throw new NotFound("Product not found");

  if (!product.isDeleted) {
    throw new BadRequest("Product is not in trash (already active)");
  }

  product.isDeleted = false;
  product.deletedAt = null;
  await product.save();

  // Restore category active count
  for (const catId of product.categoryId) {
    await CategoryModel.findByIdAndUpdate(catId, {
      $inc: { product_quantity: 1 },
    });
  }

  SuccessResponse(res, {
    message: "Product restored successfully",
    product,
  });
};

// ==================== جلب منتج بالكود ====================
export const getProductByCode = async (req: Request, res: Response) => {
  // نستقبل المتغير (code) والذي قد يحتوي على كود، اسم، أو كلمة "all"
  const { code } = req.body;

  if (!code) throw new BadRequest("Search term (code or name) is required");

  // تنظيف الكلمة والتأكد من حالتها
  const searchTerm = code.toString().trim();
  const isAll = searchTerm.toLowerCase() === "all";

  // ---------------------------------------------------------
  // الحالة الأولى: إذا كانت الكلمة "all"، نرجع كل المنتجات
  // ---------------------------------------------------------
  if (isAll) {
    const products = await ProductModel.find({ isDeleted: { $ne: true } })
      .populate("categoryId")
      .populate("brandId")
      .populate("taxesId")
      .lean();

    const categories = await CategoryModel.find().lean();
    const brands = await BrandModel.find().lean();
    const variations = await VariationModel.find().lean();

    // جلب المخزون لكل المنتجات
    const productIds = products.map((p) => p._id);
    const stocks = await Product_WarehouseModel.find({
      productId: { $in: productIds },
    })
      .populate("warehouseId", "name address")
      .lean();

    // ربط المخزون بكل منتج
    const productsWithStock = products.map((product) => {
      const productStocks = stocks.filter(
        (s) => String(s.productId) === String(product._id),
      );
      const totalQuantity = productStocks.reduce(
        (sum, s) => sum + s.quantity,
        0,
      );
      return { ...product, totalQuantity, stocks: productStocks };
    });

    return SuccessResponse(res, {
      products: productsWithStock, // لاحظ: مصفوفة products
      categories,
      brands,
      variations,
    });
  }

  // ---------------------------------------------------------
  // الحالة الثانية: دور في ProductPrice (نبحث هنا تطابق دقيق بالكود)
  // ---------------------------------------------------------
  const productPrice = await ProductPriceModel.findOne({
    code: searchTerm,
  }).lean();

  if (productPrice) {
    const product = await ProductModel.findById(productPrice.productId)
      .populate("categoryId")
      .populate("brandId")
      .populate("taxesId")
      .lean();

    if (!product) throw new NotFound("Product not found");

    const variations = await VariationModel.find().populate("options").lean();
    const categories = await CategoryModel.find().lean();
    const brands = await BrandModel.find().lean();

    const options = await ProductPriceOptionModel.find({
      product_price_id: productPrice._id,
    })
      .populate("option_id")
      .lean();

    const groupedOptions: Record<string, { name: string; ar_name: string; options: any[] }> = {};

    options.forEach((po: any) => {
      const option = po.option_id;
      if (!option || !option._id) return;

      const variation = variations.find((v: any) =>
        v.options.some((opt: any) => String(opt._id) === String(option._id)),
      );

      if (variation) {
        if (!groupedOptions[variation.name])
          groupedOptions[variation.name] = {
            name: variation.name,
            ar_name: variation.ar_name,
            options: [],
          };
        groupedOptions[variation.name].options.push(option);
      }
    });

    const variationsArray = Object.values(groupedOptions);

    (product as any).price = {
      ...productPrice,
      variations: variationsArray,
    };

    const stocks = await Product_WarehouseModel.find({ productId: product._id })
      .populate("warehouseId", "name address")
      .lean();
    const totalQuantity = stocks.reduce((sum, s) => sum + s.quantity, 0);

    return SuccessResponse(res, {
      product: {
        // هنا ترجع Object واحد لأنه تطابق مع تسعيرة محددة
        ...product,
        totalQuantity,
        stocks,
      },
      categories,
      brands,
      variations,
    });
  }

  // ---------------------------------------------------------
  // الحالة الثالثة: دور في Product بالـ Code أو الـ Name
  // ---------------------------------------------------------
  const products = await ProductModel.find({
    isDeleted: { $ne: true },
    $or: [
      { code: searchTerm }, // بحث دقيق بالكود
      { name: { $regex: searchTerm, $options: "i" } }, // بحث جزئي بالاسم (غير حساس للأحرف)
    ],
  })
    .populate("categoryId")
    .populate("brandId")
    .populate("taxesId")
    .lean();

  if (!products || products.length === 0)
    throw new NotFound("No products found for this search term");

  const categories = await CategoryModel.find().lean();
  const brands = await BrandModel.find().lean();
  const variations = await VariationModel.find().lean();

  // جلب المخزون لكل المنتجات التي طابقت البحث
  const productIds = products.map((p) => p._id);
  const stocks = await Product_WarehouseModel.find({
    productId: { $in: productIds },
  })
    .populate("warehouseId", "name address")
    .lean();

  // تجميع المخزون لكل منتج في المصفوفة
  const productsWithStock = products.map((product) => {
    const productStocks = stocks.filter(
      (s) => String(s.productId) === String(product._id),
    );
    const totalQuantity = productStocks.reduce((sum, s) => sum + s.quantity, 0);
    return { ...product, totalQuantity, stocks: productStocks };
  });

  return SuccessResponse(res, {
    products: productsWithStock, // ترجع كمصفوفة لأن البحث بالاسم قد يحتوي نتائج متعددة
    categories,
    brands,
    variations,
  });
};

export const generateBarcodeImageController = async (
  req: Request,
  res: Response,
) => {
  const { product_price_id } = req.params;
  if (!product_price_id) throw new BadRequest("Product price ID is required");

  const productPrice = await ProductPriceModel.findById(product_price_id);
  if (!productPrice) throw new NotFound("Product price not found");

  const productCode = productPrice.code;
  if (!productCode)
    throw new BadRequest("Product price does not have a code yet");

  const imageLink = await generateBarcodeImage(productCode, productCode);
  const fullImageUrl = `${req.protocol}://${req.get("host")}${imageLink}`;

  SuccessResponse(res, {
    image: fullImageUrl,
    code: productCode,
  });
};

export const generateProductCode = async (req: Request, res: Response) => {
  let newCode = generateEAN13Barcode();

  while (await ProductPriceModel.findOne({ code: newCode })) {
    newCode = generateEAN13Barcode();
  }

  SuccessResponse(res, { code: newCode });
};

export const modelsforselect = async (req: Request, res: Response) => {
  const categories = await CategoryModel.find({ isDeleted: { $ne: true } }).lean();
  const brands = await BrandModel.find().lean();
  const variations = await VariationModel.find().lean().populate("options");
  const warehouses = await WarehouseModel.find().lean();
  const units = await UnitModel.find().lean();
  const discounts = await DiscountModel.find({
    status: true,
    applyIn: "E-commerce",
  }).lean();

  SuccessResponse(res, {
    categories,
    brands,
    variations,
    warehouses,
    units,
    discounts,
  });
};

// ═══════════════════════════════════════════════════════════
// DOWNLOAD PRODUCTS EXCEL TEMPLATE
// ═══════════════════════════════════════════════════════════
export const downloadProductImportTemplate = async (
  req: Request,
  res: Response,
) => {
  const buffer = await generateProductImportTemplate();
  res.setHeader(
    "Content-Type",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  );
  res.setHeader(
    "Content-Disposition",
    'attachment; filename="systego-products-import-template.xlsx"',
  );
  res.send(buffer);
};

// ═══════════════════════════════════════════════════════════
// IMPORT PRODUCTS FROM EXCEL (validate & commit, LIKE %name%)
// ═══════════════════════════════════════════════════════════
export const importProductsFromExcel = async (req: Request, res: Response) => {
  if (!req.file) {
    throw new BadRequest("Excel file is required");
  }

  const rawMode = String(
    req.query.mode || req.body?.mode || (req.query.dryRun === "true" ? "validate" : "commit"),
  ).toLowerCase();
  const mode: "validate" | "commit" = rawMode === "validate" ? "validate" : "commit";
  const skipExisting =
    String(req.query.skipExisting ?? req.body?.skipExisting ?? "true").toLowerCase() !== "false";

  const result = await processProductExcelImport(req.file.buffer, {
    mode,
    skipExisting,
  });

  if (mode === "commit" && !result.valid) {
    return res.status(400).json({
      success: false,
      message: "Import validation failed. No products were saved.",
      data: result,
    });
  }

  return SuccessResponse(res, {
    message:
      mode === "validate"
        ? result.valid
          ? "Validation passed. Ready to import."
          : "Validation finished with errors."
        : "Import completed successfully",
    ...result,
  });
};

export const deletemanyproducts = async (req: Request, res: Response) => {
  const { ids, force, permanent } = req.body;
  if (!ids || !Array.isArray(ids) || ids.length === 0) {
    throw new BadRequest("At least one product ID is required");
  }

  if (force === true || permanent === true) {
    // Hard delete
    for (const id of ids) {
      const product = await ProductModel.findById(id);
      if (!product) continue;
      const stocks = await Product_WarehouseModel.find({ productId: id });
      for (const stock of stocks) {
        await WarehouseModel.findByIdAndUpdate(stock.warehouseId, {
          $inc: { number_of_products: -1, stock_Quantity: -stock.quantity },
        });
      }
      await Product_WarehouseModel.deleteMany({ productId: id });
      const prices = await ProductPriceModel.find({ productId: id });
      const priceIds = prices.map((p) => p._id);
      await ProductPriceOptionModel.deleteMany({ product_price_id: { $in: priceIds } });
      await ProductPriceModel.deleteMany({ productId: id });
      if (!product.isDeleted) {
        for (const catId of product.categoryId) {
          await CategoryModel.findByIdAndUpdate(catId, { $inc: { product_quantity: -1 } });
        }
      }
      if (product.image) await deletePhotoFromServer(product.image).catch(() => {});
      await ProductModel.findByIdAndDelete(id);
    }
    return SuccessResponse(res, { message: "Products permanently deleted successfully" });
  }

  // Soft delete
  const products = await ProductModel.find({ _id: { $in: ids }, isDeleted: { $ne: true } });
  for (const product of products) {
    for (const catId of product.categoryId) {
      await CategoryModel.findByIdAndUpdate(catId, {
        $inc: { product_quantity: -1 },
      });
    }
  }

  const result = await ProductModel.updateMany(
    { _id: { $in: ids }, isDeleted: { $ne: true } },
    { $set: { isDeleted: true, deletedAt: new Date() } }
  );

  SuccessResponse(res, {
    message: "Products moved to trash successfully",
    deletedCount: result.modifiedCount,
  });
};

export const getLowStockProducts = async (req: Request, res: Response) => {
  const { warehouseId } = req.query;

  // Get all products with their low_stock threshold (exclude deleted)
  const products = await ProductModel.find({
    isDeleted: { $ne: true },
    low_stock: { $exists: true, $gt: 0 },
  })
    .select("name ar_name code low_stock image categoryId brandId")
    .populate("categoryId", "name ar_name")
    .populate("brandId", "name ar_name")
    .lean();

  const lowStockProducts = [];

  for (const product of products) {
    // Build stock query
    const stockQuery: any = { productId: product._id };
    if (warehouseId) {
      stockQuery.warehouseId = warehouseId;
    }

    // Get stocks for this product
    const stocks = await Product_WarehouseModel.find(stockQuery)
      .populate("warehouseId", "name")
      .lean();

    const totalQuantity = stocks.reduce((sum, s) => sum + s.quantity, 0);
    const lowStockThreshold = product.low_stock ?? 0;

    // Check if total stock is below threshold
    if (totalQuantity <= lowStockThreshold) {
      lowStockProducts.push({
        _id: product._id,
        name: product.name,
        ar_name: product.ar_name,
        code: product.code,
        image: product.image,
        actual_stock: totalQuantity,
        minimum_stock: lowStockThreshold,
        shortage: lowStockThreshold - totalQuantity,
        category: product.categoryId,
        brand: product.brandId,
        stocks,
      });
    }
  }

  SuccessResponse(res, {
    message: "Low stock products retrieved successfully",
    count: lowStockProducts.length,
    products: lowStockProducts,
  });
};
