const { S3Client } = require("@aws-sdk/client-s3");
const multer = require("multer");
const multerS3 = require("multer-s3");
const { configDotenv } = require("dotenv");

configDotenv();

const upload = multer({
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
        contentType(_req, file, callback) {
            callback(null, file.mimetype);
        },
        key: (_request, file, cb) => {
            const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
            cb(
                null,
                `uploads/${file.fieldname}s/${file.fieldname}-${uniqueSuffix}.${file.mimetype.split("/")[1]}`,
            );
        },
    }),

    limits: { fileSize: 1024 * 1024 * 10 },
    fileFilter: (_req, file, cb) => {
        const allowedTypes = [
            "image/jpeg",
            "image/jpg",
            "image/png",
            "image/webp",
            "image/svg+xml",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", // .xlsx
            "application/vnd.ms-excel",
        ];
        if (!allowedTypes.includes(file.mimetype)) {
            const error = new Error(
                `نوع الملف غير مدعوم (${file.mimetype}). الأنواع المدعومة: JPEG، PNG، WebP، SVG`,
            );
            error.statusCode = 400;
            return cb(error);
        }
        cb(null, true);
    },
});

module.exports = { upload };
