const express = require("express");
const vendorController = require("../controllers/vendor");
const router = express.Router();

router.post("/login", vendorController.login);

router.post("/create-vendor", vendorController.createVendor);

router.get("/get-vendors", vendorController.getAllVendors);

router.get("/get-vendors-dropdown", vendorController.getVendorsForDropdown);

router.get("/get-vendor/:id", vendorController.getVendor);

router.get("/weekly-schedule/:id", vendorController.getVendorSchedule);

router.patch("/:userId/order-percentage", vendorController.updateOrderPercentage);

router.patch("/edit-vendor", vendorController.editVendor);

router.patch("/weekly-schedule/bulk", vendorController.setWeeklyScheduleBulk);

router.put("/weekly-schedule/:id", vendorController.updateVendorSchedule);

module.exports = router;
