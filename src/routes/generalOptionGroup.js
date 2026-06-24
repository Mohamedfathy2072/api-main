const express = require("express");
const router = express.Router();

const controller = require("../controllers/generalOptionGroup");

router.post("/general-option-groups", controller.createGroup);
router.post("/general-option-groups/copy", controller.copyGroups);
router.get("/general-option-groups", controller.getAllGroups);
router.get("/general-option-groups/:id", controller.getOneGroup);
router.patch("/general-option-groups/:id", controller.updateGroup);
router.delete("/general-option-groups/:id", controller.deleteGroup);

module.exports = router;
