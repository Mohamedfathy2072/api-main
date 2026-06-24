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
    ctrl.vendorCreate,
);
router.get("/", ctrl.vendorList);
router.patch("/:id", ctrl.vendorUpdate);
router.delete("/:id", ctrl.vendorDelete);

module.exports = router;
