const { S3Client } = require("@aws-sdk/client-s3");
const multer = require("multer");
const multerS3 = require("multer-s3");
const { configDotenv } = require("dotenv");

configDotenv();

const VIDEO_MIME_TYPES = ["video/mp4", "video/quicktime", "video/webm"];
const THUMBNAIL_MIME_TYPES = ["image/jpeg", "image/jpg", "image/png", "image/webp"];

const MAX_MB = Number(process.env.PRODUCT_VIDEO_MAX_MB || 50);

// Separate multer instance — its own size limit (50 MB), MIME allowlist
// (video/*), and Spaces folder (uploads/videos, uploads/video-thumbnails).
// Mounted only on the productVideo upload routes. Keeps the existing
// `upload.js` middleware (10 MB / image-only / global) untouched so
// product-image uploads don't regress. See plan risk R5.
const uploadProductVideo = multer({
    storage: multerS3({
        s3: new S3Client({
            region: process.env.DO_SPACES_REGION,
            endpoint: process.env.DO_SPACES_ENDPOINT,
            credentials: {
                accessKeyId: process.env.DO_SPACES_KEY,
                secretAccessKey: process.env.DO_SPACES_SECRET,
            },
            forcePathStyle: true,
        }),
        bucket: process.env.DO_SPACES_BUCKET_NAME,
        acl: "public-read",
        contentType(_req, file, cb) {
            cb(null, file.mimetype);
        },
        key(_req, file, cb) {
            const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
            const folder = file.fieldname === "thumbnail" ? "video-thumbnails" : "videos";
            const ext = file.mimetype.split("/")[1] || "bin";
            cb(null, `uploads/${folder}/${file.fieldname}-${uniqueSuffix}.${ext}`);
        },
    }),
    limits: { fileSize: 1024 * 1024 * MAX_MB },
    fileFilter(_req, file, cb) {
        if (file.fieldname === "video" && VIDEO_MIME_TYPES.includes(file.mimetype)) {
            return cb(null, true);
        }
        if (file.fieldname === "thumbnail" && THUMBNAIL_MIME_TYPES.includes(file.mimetype)) {
            return cb(null, true);
        }
        const error = new Error(
            `نوع الملف غير مدعوم (${file.mimetype}). الفيديو: MP4/MOV/WebM. الغلاف: JPEG/PNG/WebP`,
        );
        error.statusCode = 400;
        return cb(error);
    },
});

module.exports = { uploadProductVideo };
