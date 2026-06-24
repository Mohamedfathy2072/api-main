const express = require("express");
const multer = require("multer");
const ctrl = require("../controllers/menuExtraction");

const router = express.Router();

// Memory storage — image bytes flow through Express to DO Inference, never
// persisted to disk or DO Spaces.
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB per image — high-res menus need pixels
    fileFilter: (_req, file, cb) => {
        const allowed = ["image/jpeg", "image/jpg", "image/png", "image/webp"];
        if (!allowed.includes(file.mimetype)) {
            const error = new Error(
                `نوع الملف غير مدعوم (${file.mimetype}). الأنواع المدعومة: JPEG، PNG، WebP`,
            );
            error.statusCode = 400;
            return cb(error);
        }
        cb(null, true);
    },
});

router.post("/extract", upload.array("images", 20), ctrl.extract);
router.post("/commit", ctrl.commit);

module.exports = router;
