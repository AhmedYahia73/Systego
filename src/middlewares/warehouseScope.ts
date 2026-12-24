import { NextFunction, Request, Response } from "express";
import { UnauthorizedError } from "../Errors/unauthorizedError";
import { ForbiddenError } from "../Errors/forbiddenError";

const WAREHOUSE_KEYS = ["warehouse_id", "warehouseId", "WarehouseId", "fromWarehouseId", "toWarehouseId"];

function normalizeId(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }

  const str = String(value).trim();
  return str.length ? str : null;
}

function collectWarehouseIds(input: unknown, output: string[], depth = 0): void {
  if (!input || depth > 5) {
    return;
  }

  if (Array.isArray(input)) {
    input.forEach((item) => collectWarehouseIds(item, output, depth + 1));
    return;
  }

  if (typeof input !== "object") {
    return;
  }

  const record = input as Record<string, unknown>;

  Object.keys(record).forEach((key) => {
    const value = record[key];

    if (WAREHOUSE_KEYS.includes(key)) {
      const normalized = normalizeId(value);
      if (normalized) {
        output.push(normalized);
      }
    }

    if (value && typeof value === "object") {
      collectWarehouseIds(value, output, depth + 1);
    }
  });
}

export function enforceWarehouseScope(req: Request, res: Response, next: NextFunction) {
  const user = req.user;

  if (!user) {
    throw new UnauthorizedError("Not authenticated");
  }

  if (user.role === "superadmin") {
    return next();
  }

  const scopedWarehouseId = normalizeId(user.warehouse_id);
  if (!scopedWarehouseId) {
    return next();
  }

  // =========================================================
  // POS transfers are scoped inside POSTransferController:
  // - create always forces fromWarehouseId = the cashier's warehouse
  // - receive/reject always forces warehouseId = the cashier's warehouse
  // The destination is intentionally allowed to be another warehouse,
  // so the generic body-scope check below must not run for this route.
  // =========================================================
  const isPOSTransferRoute = /^\/api\/admin\/pos\/transfer(?:\/|$|\?)/.test(
    req.originalUrl || "",
  );

  if (isPOSTransferRoute) {
    return next();
  }

  // =========================================================
  // POS warehouse product lookup defaults to the user's assigned
  // warehouse inside POSWarehouseController, while allowing an
  // explicit warehouse_id filter for viewing other warehouses.
  // =========================================================
  const isPOSWarehouseReadRoute =
    req.method === "GET" &&
    /^\/api\/admin\/pos\/warehouse(?:\/|$|\?)/.test(req.originalUrl || "");

  if (isPOSWarehouseReadRoute) {
    return next();
  }

  // =========================================================
  // Transfers are cross-warehouse by nature:
  // - A scoped user can only SEND from their own warehouse.
  // - A scoped user can only RECEIVE into their own warehouse.
  // - Other warehouse IDs in the payload (destination on create,
  //   source on receive) are allowed.
  // =========================================================
  const isTransferRoute =
    req.path === "/transfer" ||
    req.path.startsWith("/transfer/") ||
    /^\/api\/admin\/transfer(?:\/|$|\?)/.test(req.originalUrl || "");

  if (isTransferRoute) {
    if (req.method === "POST") {
      const fromWarehouseId = normalizeId(
        (req.body as Record<string, unknown> | undefined)?.fromWarehouseId,
      );

      if (fromWarehouseId !== scopedWarehouseId) {
        throw new ForbiddenError(
          "You can only create transfers from your assigned warehouse",
          {
            code: "WAREHOUSE_SCOPE_DENIED",
            required_warehouse_id: scopedWarehouseId,
            received_warehouse_id: fromWarehouseId,
          },
        );
      }

      return next();
    }

    if (["PUT", "PATCH"].includes(req.method)) {
      const targetWarehouseId = normalizeId(
        (req.body as Record<string, unknown> | undefined)?.warehouseId,
      );

      if (targetWarehouseId !== scopedWarehouseId) {
        throw new ForbiddenError(
          "You can only update transfers for your assigned warehouse",
          {
            code: "WAREHOUSE_SCOPE_DENIED",
            required_warehouse_id: scopedWarehouseId,
            received_warehouse_id: targetWarehouseId,
          },
        );
      }

      return next();
    }

    // GET / DELETE: any warehouse id in params/query must match the scope
    const transferIds: string[] = [];
    collectWarehouseIds(req.params, transferIds);
    collectWarehouseIds(req.query, transferIds);

    if (transferIds.some((warehouseId) => warehouseId !== scopedWarehouseId)) {
      throw new ForbiddenError(
        "You are not allowed to access another warehouse",
        {
          code: "WAREHOUSE_SCOPE_DENIED",
          required_warehouse_id: scopedWarehouseId,
          received_warehouse_ids: transferIds,
        },
      );
    }

    return next();
  }

  const foundIds: string[] = [];
  collectWarehouseIds(req.params, foundIds);
  collectWarehouseIds(req.query, foundIds);
  collectWarehouseIds(req.body, foundIds);

  const hasViolation = foundIds.some((warehouseId) => warehouseId !== scopedWarehouseId);
  if (hasViolation) {
    throw new ForbiddenError("You are not allowed to access another warehouse", {
      code: "WAREHOUSE_SCOPE_DENIED",
      required_warehouse_id: scopedWarehouseId,
      received_warehouse_ids: foundIds,
    });
  }

  if (["GET", "DELETE"].includes(req.method)) {
    if (!("warehouse_id" in req.query) && !("warehouseId" in req.query)) {
      (req.query as Record<string, unknown>).warehouse_id = scopedWarehouseId;
    }
    return next();
  }

  if (["POST", "PUT", "PATCH"].includes(req.method) && req.body && typeof req.body === "object") {
    const body = req.body as Record<string, unknown>;
    if (!("warehouse_id" in body) && !("warehouseId" in body)) {
      body.warehouse_id = scopedWarehouseId;
    }
  }
  
  return next();
}
