const { Op } = require("sequelize");

const sequelize = require("../util/database");
const ProductVideo = require("../models/productVideo");
const Product = require("../models/product");
const ProductImage = require("../models/productImage");
const User = require("../models/user");
const { getUserByToken } = require("../util/auth");
const Logger = require("../util/logger");

const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 20;

/**
 * Decode the opaque base64-JSON cursor. Returns null for missing / malformed
 * cursors — caller treats null as "first page".
 */
function decodeCursor(cursor) {
    if (!cursor) return null;
    try {
        const decoded = JSON.parse(Buffer.from(String(cursor), "base64").toString("utf8"));
        const approvedAt = new Date(decoded.approvedAt);
        const id = Number(decoded.id);
        if (Number.isNaN(approvedAt.valueOf()) || !Number.isFinite(id)) return null;
        return { approvedAt, id };
    } catch {
        return null;
    }
}

function encodeCursor(row) {
    return Buffer.from(
        JSON.stringify({
            approvedAt: row.approvedAt instanceof Date ? row.approvedAt.toISOString() : row.approvedAt,
            id: row.id,
        }),
    ).toString("base64");
}

/**
 * Shape a ProductVideo row into the mobile-facing payload documented in
 * `talabatk-data/plans/product-videos/mobile-api.md`. Keep this in sync
 * with the contract — the mobile app depends on the exact field names.
 */
function shapeFeedItem(row) {
    const product = row.product;
    const vendor = row.vendor;
    return {
        id: row.id,
        videoUrl: row.videoUrl,
        thumbnailUrl: row.thumbnailUrl,
        caption: row.caption,
        duration: row.durationSeconds,
        viewCount: row.viewCount,
        approvedAt: row.approvedAt,
        product: product
            ? {
                  id: product.id,
                  title: product.title,
                  image: product.productImages?.[0]?.image ?? null,
                  price: product.price,
                  isOffer: product.isOffer,
                  offerPrice: product.offerPrice,
              }
            : null,
        vendor: vendor
            ? {
                  id: vendor.id,
                  name: vendor.name,
                  image: vendor.image ?? null,
                  cityId: vendor.cityId ?? null,
              }
            : null,
    };
}

// GET /api/product-videos/feed
//
// Auth is OPTIONAL — the Talabatk mobile app runs in guest mode for
// unauthenticated users and the feed must work for them too. We still
// accept (and ignore) a bearer token if one is sent; it's just not
// required.
exports.feed = async (req, res) => {
    try {
        const { cursor, limit: limitRaw, vendorId, categoryId, cityId, q, sort = "recent" } = req.query;

        const limit = Math.min(Math.max(Number(limitRaw) || DEFAULT_LIMIT, 1), MAX_LIMIT);
        const decoded = decodeCursor(cursor);

        const where = { status: "approved" };
        if (vendorId) where.vendorId = Number(vendorId);

        if (decoded && sort !== "top") {
            // Stable cursor on (approvedAt, id) — newer approvals can land at
            // the top safely without producing duplicates mid-scroll.
            where[Op.or] = [
                { approvedAt: { [Op.lt]: decoded.approvedAt } },
                {
                    approvedAt: decoded.approvedAt,
                    id: { [Op.lt]: decoded.id },
                },
            ];
        }

        // Top-by-views uses a different cursor shape; for v1 we only encode
        // (approvedAt, id) so the trending tab paginates by id-only as a
        // tiebreaker. Most apps drop pagination on trending entirely.
        if (decoded && sort === "top") {
            where.id = { [Op.lt]: decoded.id };
        }

        const productWhere = { available: true };
        if (categoryId) productWhere.categoryId = Number(categoryId);
        if (q) productWhere.title = { [Op.like]: `%${q}%` };

        // Vendors are User rows with role='vendor'. cityId lives on User,
        // confirmed at app.js:169-170 (City.hasMany(User); User.belongsTo(City);).
        const vendorWhere = { active: true, isBlocked: false };
        if (cityId) vendorWhere.cityId = Number(cityId);

        const order =
            sort === "top"
                ? [
                      ["viewCount", "DESC"],
                      ["id", "DESC"],
                  ]
                : [
                      ["approvedAt", "DESC"],
                      ["id", "DESC"],
                  ];

        const rows = await ProductVideo.findAll({
            where,
            include: [
                {
                    model: Product,
                    where: productWhere,
                    required: true,
                    attributes: ["id", "title", "price", "isOffer", "offerPrice", "categoryId"],
                    include: [
                        {
                            model: ProductImage,
                            attributes: ["image"],
                            limit: 1,
                            separate: true,
                        },
                    ],
                },
                {
                    model: User,
                    as: "vendor",
                    where: vendorWhere,
                    required: true,
                    attributes: ["id", "name", "image", "cityId"],
                },
            ],
            order,
            limit,
        });

        const items = rows.map(shapeFeedItem);
        const nextCursor = rows.length === limit ? encodeCursor(rows[rows.length - 1]) : null;

        return res.json({ items, nextCursor });
    } catch (err) {
        Logger.error("feed productVideo failed", err);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

// GET /api/product-videos/:id
//
// Auth is OPTIONAL — guests can deep-link to a single video. Same
// rationale as `feed` above.
exports.getOne = async (req, res) => {
    try {
        const row = await ProductVideo.findOne({
            where: { id: req.params.id, status: "approved" },
            include: [
                {
                    model: Product,
                    required: true,
                    attributes: ["id", "title", "price", "isOffer", "offerPrice", "categoryId"],
                    include: [
                        {
                            model: ProductImage,
                            attributes: ["image"],
                            limit: 1,
                            separate: true,
                        },
                    ],
                },
                {
                    model: User,
                    as: "vendor",
                    attributes: ["id", "name", "image", "cityId"],
                },
            ],
        });
        if (!row) return res.status(404).json({ message: "غير موجود" });

        return res.json(shapeFeedItem(row));
    } catch (err) {
        Logger.error("getOne productVideo failed", err);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};

// POST /api/product-videos/:id/view
//
// Idempotent per (user, video, day). Uses INSERT IGNORE + a conditional
// counter bump so duplicate calls on the same day are silent no-ops.
//
// Guest mode: if the request has no bearer token (or an expired one),
// we return success without counting the view — guests can't be
// deduped per-user. This lets the mobile app fire the endpoint on
// every video regardless of auth state.
exports.recordView = async (req, res) => {
    try {
        const videoId = Number(req.params.id);
        if (!videoId) return res.status(400).json({ message: "bad id" });

        const token = req.headers.authorization ? req.headers.authorization.split(" ")[1] : undefined;
        const user = await getUserByToken(token);
        if (!user) {
            // Guest view: succeed silently. The video's view counter
            // tracks unique (user, day) views; guests don't qualify
            // because we have no stable identity to dedup on.
            return res.json({ ok: true, counted: false });
        }

        const t = await sequelize.transaction();
        try {
            const [, meta] = await sequelize.query(
                `INSERT IGNORE INTO productVideoViews
                   (productVideoId, userId, viewedOn, createdAt, updatedAt)
                 VALUES (?, ?, CURDATE(), NOW(), NOW())`,
                { replacements: [videoId, user.id], transaction: t },
            );
            const inserted = (meta?.affectedRows ?? 0) > 0;
            if (inserted) {
                await sequelize.query(`UPDATE productVideos SET viewCount = viewCount + 1 WHERE id = ?`, {
                    replacements: [videoId],
                    transaction: t,
                });
            }
            await t.commit();
            return res.json({ ok: true, counted: inserted });
        } catch (txErr) {
            await t.rollback();
            throw txErr;
        }
    } catch (err) {
        Logger.error("recordView productVideo failed", err);
        return res.status(err.statusCode || 500).json({ message: err.message });
    }
};
