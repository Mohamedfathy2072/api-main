const express = require("express");
const adminController = require("../controllers/admin");
const validateUser = require("../middlewares/validateUser");
const router = express.Router();

router.post("/login", adminController.login);

router.post("/verify-password", adminController.verifyPassword);

router.post("/create-admin", validateUser, adminController.createAdmin);

router.get("/get-admins", adminController.getAllAdmins);

router.patch("/updated-roles", adminController.updateRoles);

router.patch("/update-admin", adminController.editAdmin);

router.post("/impersonate/:userId", adminController.impersonateUser);

module.exports = router;
