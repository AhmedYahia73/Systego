import { Router } from "express";
import {
  getAllProducts,
  getProductById,
  getBestSellingProducts,
  getProductsByCategory,
  getGalleryByOptions,
  getLiteProductsByCategory,
  getLiteProductById,
} from "../../controller/users/products";
import { optionalAuthenticated } from "../../middlewares/optionalAuthenticated";

const productRoute = Router();

productRoute.post("/gallery", getGalleryByOptions);
productRoute.get("/lite/category/:id", getLiteProductsByCategory);
productRoute.get("/lite/:id", getLiteProductById);

productRoute.use(optionalAuthenticated);

productRoute.get("/best-sellers", getBestSellingProducts);
productRoute.get("/", getAllProducts);
productRoute.get("/category/:id", getProductsByCategory);
productRoute.get("/:id", getProductById);

export default productRoute;
