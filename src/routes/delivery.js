const express = require("express");
const deliveryController = require("../controllers/delivery");
const validateUser = require("../middlewares/validateUser");
const router = express.Router();

router.post("/login", deliveryController.login);

router.post("/add-areas", deliveryController.addAreas);

router.post("/create-delivery", validateUser, deliveryController.createDelivery);

router.get("/get-deliveries", deliveryController.getAllDeliveries);

router.patch("/:userId/shipping-percentage", deliveryController.updateShippingPercentage);

module.exports = router;
