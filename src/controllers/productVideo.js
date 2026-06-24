const { Op } = require("sequelize");
const { S3Client, DeleteObjectCommand } = require("@aws-sdk/client-s3");

const ProductVideo = require("../models/productVideo");
const Product = require("../models/product");
const ProductImage = require("../models/productImage");
const User = require("../models/user");
const Admin = require("../models/admin");
const AdminRole = require("../models/adminRole");
const { getUserByToken } = require("../util/auth");
const Logger = require("../util/logger");

const MAX_PER_PRODUCT = Number(process.env.PRODUCT_VIDEO_MAX_PER_PRODUCT || 5);

const s3 = new S3Client({
    region: process.env.DO_SPACES_REGION,
    endpoint: process.env.DO_SPACES_ENDPOINT,
    credentials: {
        accessKeyId: process.env.DO_SPACES_KEY,
        secretAccessKey: process.env.DO_SPACES_SECRET,
    },
    forcePathStyle: true,
});

/**
 * Best-effort delete of a DO Spaces object. Always resolves — a leftover
 * object is preferable to a 500 on the user-visible delete flow.
 */
async function deleteFromSpaces(url) {
    if (!url) return;
    const marker = `${process.env.DO_SPACES_BUCKET_NAME}/`;
    const idx = url.indexOf(marker);
    if (idx === -1) return;
    const key = url.slice(idx + marker.length);
    if (!key) return;
    try {
        await s3.send(
            new DeleteObjectCommand({
                Bucket: process.env.DO_SPACES_BUCKET_NAME,
                Key: key,
            }),
        );
    } catch (err) {
        Logger.error(`productVideo deleteFromSpaces failed for ${key}: ${err.message}`);
    }
}

/**
 * Require an authenticated admin with `manage_product_videos` (or super_admin).
 * Mirrors the pattern in `menuExtraction.js#requireManageVendorsAdmin`.
 *
 * @returns {Promise<import("sequelize").Model | null>} the user, or null if a
 *   response was already sent.
 */
async function requireManageProductVideosAdmin(req, res) {
    const token = req.headers.authorization ? req.headers.authorization.split(" ")[1] : undefined;
    if (!token) {
        res.status(401).json({ message: "Unauthorized" });
        return null;
    }
    const user = await getUserByToken(token, [{ model: Admin }, AdminRole]);
    if (!user) {
        res.status(401).json({ message: "Unauthorized" });
        return null;
    }
    const isSuper = user.admin?.super_admin === true;
    const canManage = user.adminRole?.manage_product_videos === true;
    if (!isSuper && !canManage) {
        res.status(403).json({ message: "Forbidden: manage_product_videos required" });
        return null;
    }
    return user;
}

/**
 * Require an authenticated vendor user. Returns the user, or null if a
 * response was already sent.
 */
async function requireVendor(req, res) {
    const token = req.headers.authorization ? req.headers.authorization.split(" ")[1] : undefined;
    if (!token) {
        res.status(401).json({ message: "Unauthorized" });
        return null;
    }
    const user = await getUserByToken(token);
    if (!user) {
        res.status(401).json({ message: "Unauthorized" });
        return null;
    }
    if (user.role !== "vendor") {
        res.status(403).json({ message: "Forbidden: vendor only" });
        return null;
    }
    return user;
}

async function countActiveVideosForProduct(productId) {
    return ProductVideo.count({
        where: { productId, status: { [Op.ne]: "rejected" } },
    });
}

// POST /admin/product-videos
exports.adminCreate = async (req, res) => {
    try {
        const admin = await requireManageProductVideosAdmin(req, res);
        if (!admin) return;

        const video = req.files?.video?.[0];
        const thumbnail = req.files?.thumbnail?.[0];
        if (!video) return res.status(400).json({ message: "ملف الفيديو مطلوب" });

        const productId = Number(req.body.productId);
        if (!productId) return res.status(400).json({ message: "productId مطلوب" });

        const product = await Product.findByPk(productId);
        if (!product) return res.status(404).json({ message: "المنتج غير موجود" });

        const existing = await countActiveVideosForProduct(productId);
        if (existing >= MAX_PER_PRODUCT) {
            return res
                .status(400)
                .json({ message: `لا يمكن إضافة أكثر من ${MAX_PER_PRODUCT} فيديوهات لكل منتج` });
        }

        const now = new Date();
        const productVideo = await ProductVideo.create({
            productId,
            vendorId: product.vendorId,
            videoUrl: video.location,
            thumbnailUrl: thumbnail?.location ?? null,
            caption: req.body.caption || null,
            fileSizeBytes: video.size ?? null,
            uploadedByUserId: admin.id,
            uploadedByAdminId: admin.admin?.id ?? null,
            // Admin uploads auto-approve (see open-questions.md Q2). Audit
            // preserved via uploadedByAdminId + moderatedByAdminId both set
            // to the same admin.
            status: "approved",
            moderatedByAdminId: admin.admin?.id ?? null,
            approvedAt: now,
        });

        Logger.info(
            `productVideo ${productVideo.id} created+approved by admin ${admin.id} for product ${productId}`,
        );

        return res.status(201).json(productVideo);
    } catch (err) {
        Logger.error("adminCreate productVideo failed", err);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

// POST /vendor/product-videos
exports.vendorCreate = async (req, res) => {
    try {
        const vendor = await requireVendor(req, res);
        if (!vendor) return;

        const video = req.files?.video?.[0];
        const thumbnail = req.files?.thumbnail?.[0];
        if (!video) return res.status(400).json({ message: "ملف الفيديو مطلوب" });

        const productId = Number(req.body.productId);
        if (!productId) return res.status(400).json({ message: "productId مطلوب" });

        const product = await Product.findByPk(productId);
        if (!product) return res.status(404).json({ message: "المنتج غير موجود" });
        if (Number(product.vendorId) !== Number(vendor.id)) {
            return res.status(403).json({ message: "المنتج ليس تابع لك" });
        }

        const existing = await countActiveVideosForProduct(productId);
        if (existing >= MAX_PER_PRODUCT) {
            return res
                .status(400)
                .json({ message: `لا يمكن إضافة أكثر من ${MAX_PER_PRODUCT} فيديوهات لكل منتج` });
        }

        const productVideo = await ProductVideo.create({
            productId,
            vendorId: vendor.id,
            videoUrl: video.location,
            thumbnailUrl: thumbnail?.location ?? null,
            caption: req.body.caption || null,
            fileSizeBytes: video.size ?? null,
            uploadedByUserId: vendor.id,
            // Vendor uploads land in moderation queue.
            status: "pending",
        });

        Logger.info(
            `productVideo ${productVideo.id} created pending by vendor ${vendor.id} for product ${productId}`,
        );

        return res.status(201).json(productVideo);
    } catch (err) {
        Logger.error("vendorCreate productVideo failed", err);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

// GET /admin/product-videos
exports.adminList = async (req, res) => {
    try {
        const admin = await requireManageProductVideosAdmin(req, res);
        if (!admin) return;

        const { status, vendorId, q, page = 1, limit = 50 } = req.query;
        const where = {};
        if (status) where.status = status;
        if (vendorId) where.vendorId = Number(vendorId);

        const productInclude = {
            model: Product,
            attributes: ["id", "title", "price", "vendorId"],
            include: [{ model: ProductImage, attributes: ["image"], limit: 1 }],
        };
        if (q) {
            productInclude.where = { title: { [Op.like]: `%${q}%` } };
            productInclude.required = true;
        }

        const offset = (Number(page) - 1) * Number(limit);
        const { rows, count } = await ProductVideo.findAndCountAll({
            where,
            include: [productInclude, { model: User, as: "vendor", attributes: ["id", "name", "image"] }],
            order: [["createdAt", "DESC"]],
            limit: Number(limit),
            offset,
            distinct: true,
        });

        // Pending count surfaces in the UI badge — separate query so it's
        // not affected by the current filter.
        const pendingCount = await ProductVideo.count({ where: { status: "pending" } });

        return res.json({
            rows,
            count,
            pendingCount,
            page: Number(page),
            limit: Number(limit),
        });
    } catch (err) {
        Logger.error("adminList productVideo failed", err);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

// GET /vendor/product-videos
exports.vendorList = async (req, res) => {
    try {
        const vendor = await requireVendor(req, res);
        if (!vendor) return;

        const { status, page = 1, limit = 50 } = req.query;
        const where = { vendorId: vendor.id };
        if (status) where.status = status;

        const offset = (Number(page) - 1) * Number(limit);
        const { rows, count } = await ProductVideo.findAndCountAll({
            where,
            include: [
                {
                    model: Product,
                    attributes: ["id", "title", "price"],
                    include: [{ model: ProductImage, attributes: ["image"], limit: 1 }],
                },
            ],
            order: [["createdAt", "DESC"]],
            limit: Number(limit),
            offset,
        });

        return res.json({ rows, count, page: Number(page), limit: Number(limit) });
    } catch (err) {
        Logger.error("vendorList productVideo failed", err);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

// PATCH /admin/product-videos/:id
//
// Editable fields:
//   - status              moderation decision (pending/approved/rejected)
//   - caption             free text overlay shown in the feed
//   - order               per-product ordering knob
//   - adminNotes          rejection reason / moderation comment
//   - productId           re-assign to a different product. vendorId follows
//                         from the new product automatically. Useful when a
//                         vendor uploaded against the wrong product, or an
//                         admin needs to migrate content between vendors.
exports.adminUpdate = async (req, res) => {
    try {
        const admin = await requireManageProductVideosAdmin(req, res);
        if (!admin) return;

        const video = await ProductVideo.findByPk(req.params.id);
        if (!video) return res.status(404).json({ message: "غير موجود" });

        const { status, caption, order, adminNotes, productId } = req.body;
        const oldStatus = video.status;
        const oldProductId = video.productId;

        // Re-assign to a different product. vendorId follows from the
        // new product's vendorId — keeping the two fields in sync.
        // Status is preserved (moderation was about the content, not the
        // product slot it sits in).
        if (productId !== undefined && Number(productId) !== Number(video.productId)) {
            const newProductId = Number(productId);
            if (!Number.isFinite(newProductId) || newProductId <= 0) {
                return res.status(400).json({ message: "productId غير صالح" });
            }
            const newProduct = await Product.findByPk(newProductId);
            if (!newProduct) {
                return res.status(404).json({ message: "المنتج الجديد غير موجود" });
            }
            const existing = await ProductVideo.count({
                where: {
                    productId: newProductId,
                    status: { [Op.ne]: "rejected" },
                    id: { [Op.ne]: video.id },
                },
            });
            if (existing >= MAX_PER_PRODUCT) {
                return res.status(400).json({
                    message: `لا يمكن إضافة أكثر من ${MAX_PER_PRODUCT} فيديوهات لكل منتج`,
                });
            }
            video.productId = newProductId;
            video.vendorId = newProduct.vendorId;
        }

        if (status !== undefined) {
            if (!["pending", "approved", "rejected"].includes(status)) {
                return res.status(400).json({ message: "حالة غير مدعومة" });
            }
            video.status = status;
            video.moderatedByAdminId = admin.admin?.id ?? null;
            if (status === "approved") {
                if (!video.approvedAt) video.approvedAt = new Date();
            } else {
                // Clearing approvedAt removes the video from the mobile feed
                // immediately even if it was previously approved.
                video.approvedAt = null;
            }
        }
        if (caption !== undefined) video.caption = caption || null;
        if (order !== undefined) video.order = Number(order);
        if (adminNotes !== undefined) video.adminNotes = adminNotes || null;

        await video.save();

        if (oldStatus !== video.status) {
            Logger.info(`productVideo ${video.id} ${oldStatus} → ${video.status} by admin ${admin.id}`);
        }
        if (oldProductId !== video.productId) {
            Logger.info(
                `productVideo ${video.id} reassigned product ${oldProductId} → ${video.productId} by admin ${admin.id}`,
            );
        }

        return res.json(video);
    } catch (err) {
        Logger.error("adminUpdate productVideo failed", err);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

// PATCH /vendor/product-videos/:id
//
// Vendor can edit their own video:
//   - caption             free text overlay
//   - productId           re-assign within own products (must own the new
//                         product, must not exceed per-product cap)
//
// Status is preserved. If you want to escalate a rejected video back to
// pending, delete + re-upload — that path goes through normal moderation.
exports.vendorUpdate = async (req, res) => {
    try {
        const vendor = await requireVendor(req, res);
        if (!vendor) return;

        const video = await ProductVideo.findByPk(req.params.id);
        if (!video) return res.status(404).json({ message: "غير موجود" });
        if (Number(video.vendorId) !== Number(vendor.id)) {
            return res.status(403).json({ message: "الفيديو ليس تابع لك" });
        }

        const { caption, productId } = req.body;
        const oldProductId = video.productId;

        if (productId !== undefined && Number(productId) !== Number(video.productId)) {
            const newProductId = Number(productId);
            if (!Number.isFinite(newProductId) || newProductId <= 0) {
                return res.status(400).json({ message: "productId غير صالح" });
            }
            const newProduct = await Product.findByPk(newProductId);
            if (!newProduct) {
                return res.status(404).json({ message: "المنتج الجديد غير موجود" });
            }
            if (Number(newProduct.vendorId) !== Number(vendor.id)) {
                return res.status(403).json({ message: "المنتج الجديد ليس تابع لك" });
            }
            const existing = await ProductVideo.count({
                where: {
                    productId: newProductId,
                    status: { [Op.ne]: "rejected" },
                    id: { [Op.ne]: video.id },
                },
            });
            if (existing >= MAX_PER_PRODUCT) {
                return res.status(400).json({
                    message: `لا يمكن إضافة أكثر من ${MAX_PER_PRODUCT} فيديوهات لكل منتج`,
                });
            }
            video.productId = newProductId;
            // vendorId stays the same — we already verified the new product
            // belongs to this vendor.
        }

        if (caption !== undefined) video.caption = caption || null;

        await video.save();

        if (oldProductId !== video.productId) {
            Logger.info(
                `productVideo ${video.id} reassigned product ${oldProductId} → ${video.productId} by vendor ${vendor.id}`,
            );
        }

        return res.json(video);
    } catch (err) {
        Logger.error("vendorUpdate productVideo failed", err);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

// DELETE /admin/product-videos/:id
exports.adminDelete = async (req, res) => {
    try {
        const admin = await requireManageProductVideosAdmin(req, res);
        if (!admin) return;

        const video = await ProductVideo.findByPk(req.params.id);
        if (!video) return res.status(404).json({ message: "غير موجود" });

        await Promise.all([deleteFromSpaces(video.videoUrl), deleteFromSpaces(video.thumbnailUrl)]);
        await video.destroy();

        Logger.info(`productVideo ${req.params.id} deleted by admin ${admin.id}`);

        return res.json({ ok: true });
    } catch (err) {
        Logger.error("adminDelete productVideo failed", err);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

// DELETE /vendor/product-videos/:id
exports.vendorDelete = async (req, res) => {
    try {
        const vendor = await requireVendor(req, res);
        if (!vendor) return;

        const video = await ProductVideo.findByPk(req.params.id);
        if (!video) return res.status(404).json({ message: "غير موجود" });
        if (Number(video.vendorId) !== Number(vendor.id)) {
            return res.status(403).json({ message: "الفيديو ليس تابع لك" });
        }

        await Promise.all([deleteFromSpaces(video.videoUrl), deleteFromSpaces(video.thumbnailUrl)]);
        await video.destroy();

        Logger.info(`productVideo ${req.params.id} deleted by vendor ${vendor.id}`);

        return res.json({ ok: true });
    } catch (err) {
        Logger.error("vendorDelete productVideo failed", err);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};
