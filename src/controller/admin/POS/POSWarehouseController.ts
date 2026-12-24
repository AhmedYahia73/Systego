import { Request, Response } from "express";
import { WarehouseModel } from "../../../models/schema/admin/Warehouse";
import { Product_WarehouseModel } from "../../../models/schema/admin/Product_Warehouse";
import { BadRequest } from "../../../Errors/BadRequest";
import { SuccessResponse } from "../../../utils/response";
import { buildWarehouseProducts } from "../product_warehouse";

const getScopedWarehouseId = (
  req: Request,
  allowQuery = false,
  paramWarehouseId?: string,
): string => {
  const user = req.user as any;
  const assignedWarehouseId = user?.warehouse_id;

  if (allowQuery) {
    const requested =
      paramWarehouseId ||
      req.query.warehouseId ||
      req.query.warehouse_id ||
      assignedWarehouseId;

    if (!requested) {
      throw new BadRequest("warehouse_id is required");
    }

    return String(requested);
  }

  if (!assignedWarehouseId) {
    throw new BadRequest("Warehouse is not assigned to this user");
  }

  return String(assignedWarehouseId);
};

// GET /api/admin/pos/warehouse/products
// GET /api/admin/pos/warehouse/:warehouseId  (same response shape as the
// admin product-warehouse page; `:warehouseId` is mainly for superadmin)
// Same response shape as GET /api/admin/product_warehouse/:warehouseId.
export const getPOSWarehouseProducts = async (req: Request, res: Response) => {
  const warehouseId = getScopedWarehouseId(
    req,
    true,
    req.params?.warehouseId ? String(req.params.warehouseId) : undefined,
  );
  const page = Math.max(1, Number(req.query.page) || 1);
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));

  const [data, allStocks] = await Promise.all([
    buildWarehouseProducts(warehouseId, { page, limit }),
    Product_WarehouseModel.find({ warehouseId })
      .populate("productId", "price")
      .populate("productPriceId", "price")
      .select("quantity productId productPriceId")
      .lean(),
  ]);

  const summary = (allStocks as any[]).reduce(
    (acc, stock) => {
      if (!stock.productId) return acc;
      const quantity = Number(stock.quantity ?? 0);
      const unitPrice = Number(
        stock.productPriceId?.price ?? stock.productId?.price ?? 0,
      );

      acc.totalQuantity += quantity;
      acc.totalAmount += unitPrice * quantity;
      return acc;
    },
    { totalQuantity: 0, totalAmount: 0 },
  );

  SuccessResponse(res, {
    ...data,
    summary,
  });
};

// GET /api/admin/pos/warehouse/destinations
// Branches that the current POS user is allowed to transfer stock to.
export const getPOSWarehouseDestinations = async (
  req: Request,
  res: Response,
) => {
  const user = req.user as any;
  const assignedWarehouseId = user?.warehouse_id
    ? String(user.warehouse_id)
    : null;

  const filter: any = { enabled: { $ne: false } };

  if (user?.role !== "superadmin" && assignedWarehouseId) {
    filter._id = { $ne: assignedWarehouseId };
  }

  const warehouses = await WarehouseModel.find(filter)
    .select("name ar_name phone stock_Quantity Is_Online")
    .sort({ name: 1 })
    .lean();

  SuccessResponse(res, {
    message: "Destination warehouses list",
    warehouses,
  });
};
