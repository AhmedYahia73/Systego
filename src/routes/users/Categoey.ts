import { Router } from 'express';
import { getAllCategorys, getCategoryById, getLiteCategories } from '../../controller/users/Category'

const categoryRoute = Router();

categoryRoute.get("/lite", getLiteCategories);
categoryRoute.get("/", getAllCategorys);
categoryRoute.get("/:id", getCategoryById);


export default categoryRoute;