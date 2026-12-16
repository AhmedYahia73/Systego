import { Router } from "express";
import {
  getPurchaseById,
  createPurchase,
  getAllPurchases,
  updatePurchase,
  getLowStockProducts,
  getCriticalExpiryProducts,
  getExpiringProducts,
  getExpiredProducts,
  selection,
  createPurchaseDraft,
  getPurchaseDraftsByAdmin,
  updatePurchaseDraft,
  deletePurchaseDraft,
} from "../../controller/admin/Purchase";
import { validate } from "../../middlewares/validation";
import {
  createPurchaseSchema,
  updatePurchaseSchema,
  createPurchaseDraftSchema,
  updatePurchaseDraftSchema,
} from "../../validation/admin/Purchase";
import { catchAsync } from "../../utils/catchAsync";
import { authenticated } from "../../middlewares/authenticated";
import { authorizePermissions } from "../../middlewares/haspremission";

const route = Router();

// Selection route - حطه في الأول عشان مايتعارضش مع /:id
route.get("/selection", authorizePermissions("purchase", "View"), catchAsync(selection));

route.post("/", authorizePermissions("purchase", "Add"), validate(createPurchaseSchema), catchAsync(createPurchase));
route.get("/low-stock", authorizePermissions("purchase", "View"), catchAsync(getLowStockProducts));
route.get("/critical-expiry", authorizePermissions("purchase", "View"), catchAsync(getCriticalExpiryProducts));
route.get("/expiring", authorizePermissions("purchase", "View"), catchAsync(getExpiringProducts));
route.get("/expired", authorizePermissions("purchase", "View"), catchAsync(getExpiredProducts));
route.get("/", authorizePermissions("purchase", "View"), catchAsync(getAllPurchases));

route.post("/draft", authorizePermissions("purchase", "Add"), validate(createPurchaseDraftSchema), catchAsync(createPurchaseDraft));
route.get("/draft/:admin_id", authorizePermissions("purchase", "View"), catchAsync(getPurchaseDraftsByAdmin));
route.put("/draft/:id", authorizePermissions("purchase", "Edit"), validate(updatePurchaseDraftSchema), catchAsync(updatePurchaseDraft));
route.delete("/draft/:id", authorizePermissions("purchase", "Delete"), catchAsync(deletePurchaseDraft));

route.get("/:id", authorizePermissions("purchase", "View"), catchAsync(getPurchaseById));
route.put("/:id", authorizePermissions("purchase", "Edit"), validate(updatePurchaseSchema), catchAsync(updatePurchase));

export default route;
