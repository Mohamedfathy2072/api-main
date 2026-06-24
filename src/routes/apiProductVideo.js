const express = require("express");

const ctrl = require("../controllers/productVideoFeed");

const router = express.Router();

router.get("/feed", ctrl.feed);
router.get("/:id", ctrl.getOne);
router.post("/:id/view", ctrl.recordView);

module.exports = router;
