const express = require("express");
const orderController = require("../controllers/order");
const router = express.Router();

router.post("/shipping", orderController.calculateShipping);

router.post("/order", orderController.createOrder);

router.post("/order/createDeliveryOrder", orderController.createDeliveryOrder);

router.post("/order/createWhatsappOrder", orderController.createWhatsappOrder);

router.get("/order", orderController.getAllOrders);

router.get("/vendor-orders", orderController.getVendorOrder);

router.get("/vendor-orders/:id", orderController.getVendorOrderById);

router.get("/order/:id", orderController.getOne);

router.get("/testNotification/:id", orderController.testNotification);

router.post("/order/:id/notify-vendor", orderController.notifyVendor);

router.patch("/order/:id", orderController.updateOrder);
router.patch("/order/:id/soft-delete", orderController.softDeleteOrder);

router.get("/start-order/:id", orderController.assignDelivery);

router.get("/user-orders", orderController.getUserOrders);

router.delete("/order/:id", orderController.deleteOrder);

router.delete("/delete-orders/", orderController.deleteOrders);

router.get("/vendor-statics/:id", orderController.getVendorStatic);

module.exports = router;
