const express = require("express");

const ctrl = require("../controllers/productVideo");
const { uploadProductVideo } = require("../middlewares/uploadProductVideo");

const router = express.Router();

router.post(
    "/",
    uploadProductVideo.fields([
        { name: "video", maxCount: 1 },
        { name: "thumbnail", maxCount: 1 },
    ]),
    ctrl.adminCreate,
);
router.get("/", ctrl.adminList);
router.patch("/:id", ctrl.adminUpdate);
router.delete("/:id", ctrl.adminDelete);

module.exports = router;
