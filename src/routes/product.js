const express = require("express");
const ProductController = require("../controllers/product");

const router = express.Router();

router.post("/product", ProductController.createProduct);

router.post("/product-excel", ProductController.bulkCreate);

router.post("/product-copy", ProductController.copyProducts);

router.get("/product", ProductController.getAll);

router.get("/products-dropdown", ProductController.getProductsForDropdown);

router.get("/product/:id", ProductController.getOne);

router.get("/product/getOne/:id", ProductController.getOneProduct);

router.get("/numbers", ProductController.dataAnalysis);

router.patch("/product/:id", ProductController.editOne);

router.delete("/product/vendor/:vendorId", ProductController.deleteAllVendorProducts);

router.delete("/product/:id", ProductController.deleteOne);

router.delete("/productImage/:id", ProductController.deleteProductImage);

module.exports = router;
