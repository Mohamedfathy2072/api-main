const { Op } = require("sequelize");

const sequelize = require("../util/database");
const Review = require("../models/review");
const Order = require("../models/order");
const CartProduct = require("../models/cartProduct");
const Vendor = require("../models/vendor");
const Product = require("../models/product");
const Delivery = require("../models/delivery");
const User = require("../models/user");
const Admin = require("../models/admin");
const AdminRole = require("../models/adminRole");
const { getUserByToken } = require("../util/auth");
const Logger = require("../util/logger");
const {
    recomputeVendorRating,
    recomputeProductRating,
    recomputeDeliveryRating,
    recomputeForReview,
} = require("../util/reviewAggregates");
const { ReviewBatchSchema, ReviewSingleSchema, ReviewStatusSchema } = require("../schemas/review");

// ─── helpers ──────────────────────────────────────────────────────────────

function getToken(req) {
    return req.headers.authorization ? req.headers.authorization.split(" ")[1] : undefined;
}

/**
 * Standard error envelope used across this controller. The mobile contract
 * (talabatk-data/plans/reviews-and-ratings/mobile-api-contract.md) commits
 * to switching on `code`; `message` can change without notice.
 */
function fail(res, status, code, message) {
    return res.status(status).json({ message, code });
}

function serializeReviewForMobile(review) {
    return {
        id: review.id,
        orderId: review.order_id,
        targetType: review.target_type,
        targetId: review.target_id,
        rating: review.rating,
        comment: review.comment,
        createdAt: review.createdAt,
        updatedAt: review.updatedAt,
    };
}

function serializeReviewForAdmin(review) {
    return {
        id: review.id,
        userId: review.user_id,
        orderId: review.order_id,
        targetType: review.target_type,
        targetId: review.target_id,
        rating: review.rating,
        comment: review.comment,
        status: review.status,
        createdAt: review.createdAt,
        updatedAt: review.updatedAt,
        user: review.user
            ? {
                  id: review.user.id,
                  name: review.user.name,
                  phone: review.user.phone,
              }
            : null,
    };
}

/**
 * Resolve the target's display name + phone for an admin row. Async
 * because we have to fetch from the target's table — there's no FK
 * association on Review (polymorphic target_id).
 *
 * Used by the admin endpoints so the moderation queue shows
 *   "مطعم: بيتزا هت #218" instead of just "مطعم #218".
 *
 * For target_type='vendor': vendors → users (vendor.userId → User.name).
 *   Vendor.findByPk(target_id).user.name
 * For target_type='product': products.title (and a vendor name for context).
 * For target_type='delivery': users.name + users.phone for the driver.
 */
async function resolveTargetInfo(targetType, targetId) {
    if (targetType === "vendor") {
        const vendor = await Vendor.findByPk(targetId, {
            include: [{ model: User, attributes: ["id", "name", "phone"] }],
        });
        if (!vendor) return null;
        return {
            id: vendor.id,
            name: vendor.user?.name ?? null,
            phone: vendor.user?.phone ?? null,
            userId: vendor.user?.id ?? null,
        };
    }
    if (targetType === "product") {
        const product = await Product.findByPk(targetId, {
            attributes: ["id", "title", "vendorId"],
            include: [{ model: User, attributes: ["id", "name"] }],
        });
        if (!product) return null;
        return {
            id: product.id,
            name: product.title,
            vendorName: product.user?.name ?? null,
            vendorUserId: product.user?.id ?? null,
        };
    }
    if (targetType === "delivery") {
        const driver = await User.findByPk(targetId, {
            attributes: ["id", "name", "phone"],
        });
        if (!driver) return null;
        return {
            id: driver.id,
            name: driver.name,
            phone: driver.phone,
        };
    }
    return null;
}

/**
 * Attach a `target` object to an admin-serialized review.
 *
 * Uses Promise.all on the caller's side when enriching a list — see
 * getAdminReviewsList — to keep N+1 latency tolerable. Could be batched
 * by target_type later if it ever shows up in slow logs.
 */
async function enrichReviewForAdmin(review) {
    const target = await resolveTargetInfo(review.target_type, review.target_id);
    return { ...serializeReviewForAdmin(review), target };
}

/**
 * Privacy-default display name format for the public per-vendor /
 * per-product feed: first name + last-initial. "أحمد محمد علي" → "أحمد ع.".
 * See open-questions.md Q5.
 */
function formatDisplayName(name) {
    if (!name) return "مستخدم";
    const parts = String(name).trim().split(/\s+/);
    if (parts.length === 0) return "مستخدم";
    if (parts.length === 1) return parts[0];
    const first = parts[0];
    const last = parts[parts.length - 1];
    return `${first} ${last.charAt(0)}.`;
}

function paginate(query) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(query.limit) || 20));
    return { page, limit, offset: (page - 1) * limit };
}

function adminPaginate(query) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(query.limit) || 20));
    return { page, limit, offset: (page - 1) * limit };
}

function isAdminWithReviewPermission(user) {
    return !!(user.admin?.super_admin || user.adminRole?.manage_reviews);
}

/**
 * Validate one rating item against the order it's anchored to. Returns
 * true if the target legitimately belongs to the order, false otherwise.
 *
 * For `product`: the product must be in at least one CartProduct row of
 * this order. For `vendor`: must match order.vendorId. For `delivery`:
 * must match order.deliveryId (the driver's User.id).
 */
function validateTargetAgainstOrder(rating, order) {
    if (rating.targetType === "vendor") {
        return order.vendorId === rating.targetId;
    }
    if (rating.targetType === "delivery") {
        return order.deliveryId === rating.targetId;
    }
    if (rating.targetType === "product") {
        // Sequelize uses the snake_cased pluralized table name for the
        // auto-generated hasMany accessor — `order.cart_products`, NOT
        // `order.cartProducts`. Existing code (order.js, product.js)
        // confirms this convention. Falling back to the camelCase form
        // defensively in case some Sequelize version aliases both.
        const cps = order.cart_products || order.cartProducts || [];
        return cps.some((cp) => cp.productId === rating.targetId);
    }
    return false;
}

/**
 * Enrich a Review row with a small `target` object so the mobile UI can
 * render "you rated X" without an extra fetch. Shape matches the mobile
 * contract §"Endpoint 5".
 */
async function enrichReviewWithTarget(review) {
    let target = null;

    if (review.target_type === "product") {
        const product = await Product.findByPk(review.target_id, {
            attributes: ["id", "title"],
        });
        if (product) target = { id: product.id, title: product.title, image: null };
    } else if (review.target_type === "vendor") {
        const vendor = await Vendor.findByPk(review.target_id, {
            attributes: ["id", "cover"],
            include: [{ model: User, attributes: ["name"] }],
        });
        if (vendor) {
            target = {
                id: vendor.id,
                name: vendor.user?.name ?? null,
                image: vendor.cover ?? null,
            };
        }
    } else if (review.target_type === "delivery") {
        const driver = await User.findByPk(review.target_id, {
            attributes: ["id", "name"],
        });
        if (driver) target = { id: driver.id, name: driver.name };
    }

    return { ...serializeReviewForMobile(review), target };
}

async function enrichReviewForVendorPortal(review) {
    let target = null;

    if (review.target_type === "product") {
        const product = await Product.findByPk(review.target_id, {
            attributes: ["id", "title"],
        });
        if (product) target = { id: product.id, title: product.title };
    } else if (review.target_type === "delivery") {
        const driver = await User.findByPk(review.target_id, {
            attributes: ["id", "name"],
        });
        if (driver) target = { id: driver.id, name: driver.name };
    }

    const user = review.user
        ? { displayName: formatDisplayName(review.user.name) }
        : { displayName: "مستخدم" };

    return { ...serializeReviewForMobile(review), target, user };
}

// ─── mobile user endpoints ────────────────────────────────────────────────

/**
 * POST /api/reviews — batch upsert. The primary mobile write path.
 *
 * Validation order:
 *   1. Auth
 *   2. Zod payload shape
 *   3. Order exists + owned by user + status='complete'
 *   4. Each rating's target belongs to the order
 *   5. Upsert all rows + recompute touched aggregates, atomically
 *
 * Idempotent: re-submitting with the same (user, order, target_type,
 * target_id) updates the existing row.
 */
exports.batchUpsertReviews = async (req, res) => {
    try {
        const user = await getUserByToken(getToken(req));
        if (!user) return fail(res, 401, "UNAUTHORIZED", "unauthorized");

        const parsed = ReviewBatchSchema.safeParse(req.body);
        if (!parsed.success) {
            const code = parsed.error.issues[0]?.path?.includes("rating")
                ? "INVALID_RATING"
                : parsed.error.issues[0]?.path?.includes("comment")
                  ? "COMMENT_TOO_LONG"
                  : parsed.error.issues[0]?.path?.includes("targetType")
                    ? "INVALID_TARGET_TYPE"
                    : "INVALID_PAYLOAD";
            return fail(res, 400, code, "بيانات غير صالحة");
        }

        const { orderId, ratings } = parsed.data;

        const order = await Order.findByPk(orderId, {
            include: [{ model: CartProduct, attributes: ["id", "productId"] }],
        });
        if (!order) return fail(res, 404, "ORDER_NOT_FOUND", "order not found");
        if (order.userId !== user.id) {
            return fail(res, 403, "NOT_ORDER_OWNER", "not your order");
        }
        if (order.status !== "complete") {
            return fail(res, 400, "ORDER_NOT_COMPLETE", "الطلب لم يكتمل بعد");
        }

        for (const r of ratings) {
            if (!validateTargetAgainstOrder(r, order)) {
                return fail(
                    res,
                    400,
                    "TARGET_NOT_IN_ORDER",
                    `${r.targetType} ${r.targetId} not in this order`,
                );
            }
        }

        const savedReviews = await sequelize.transaction(async (t) => {
            const touched = {
                vendor: new Set(),
                product: new Set(),
                delivery: new Set(),
            };
            const out = [];

            for (const r of ratings) {
                const [row] = await Review.findOrCreate({
                    where: {
                        user_id: user.id,
                        order_id: order.id,
                        target_type: r.targetType,
                        target_id: r.targetId,
                    },
                    defaults: {
                        rating: r.rating,
                        comment: r.comment ?? null,
                        status: "visible",
                    },
                    transaction: t,
                });

                row.rating = r.rating;
                row.comment = r.comment ?? null;
                // Re-submission does NOT un-hide a previously moderated row.
                // The admin's hide decision sticks until the admin un-hides.
                await row.save({ transaction: t });

                touched[r.targetType].add(r.targetId);
                out.push(row);
            }

            for (const id of touched.vendor) {
                await recomputeVendorRating(id, { transaction: t });
            }
            for (const id of touched.product) {
                await recomputeProductRating(id, { transaction: t });
            }
            for (const id of touched.delivery) {
                await recomputeDeliveryRating(id, { transaction: t });
            }

            return out;
        });

        Logger.info(`[review] upsert user=${user.id} order=${orderId} count=${ratings.length}`);

        return res.status(200).json({
            message: "تم حفظ التقييم",
            reviews: savedReviews.map(serializeReviewForMobile),
        });
    } catch (err) {
        Logger.error("[review] batchUpsertReviews failed", err);
        return fail(res, 500, "INTERNAL_ERROR", "internal error");
    }
};

/**
 * POST /api/reviews/single — convenience wrapper around the batch endpoint
 * for the "user changed only one rating" case. Returns the single saved
 * row under a `review` key (not `reviews`).
 */
exports.singleUpsertReview = async (req, res) => {
    try {
        const parsed = ReviewSingleSchema.safeParse(req.body);
        if (!parsed.success) {
            const code = parsed.error.issues[0]?.path?.includes("rating")
                ? "INVALID_RATING"
                : parsed.error.issues[0]?.path?.includes("comment")
                  ? "COMMENT_TOO_LONG"
                  : parsed.error.issues[0]?.path?.includes("targetType")
                    ? "INVALID_TARGET_TYPE"
                    : "INVALID_PAYLOAD";
            return fail(res, 400, code, "بيانات غير صالحة");
        }

        // Delegate to the batch handler by reshaping req.body. We intercept
        // res.json to extract the single review and rewrap the envelope so
        // the mobile contract's `{ review }` shape is honored.
        const { orderId, targetType, targetId, rating, comment } = parsed.data;
        req.body = {
            orderId,
            ratings: [{ targetType, targetId, rating, comment }],
        };

        const originalJson = res.json.bind(res);
        let intercepted = false;
        res.json = (body) => {
            if (!intercepted && Array.isArray(body?.reviews)) {
                intercepted = true;
                return originalJson({
                    message: body.message,
                    review: body.reviews[0] ?? null,
                });
            }
            return originalJson(body);
        };

        return await exports.batchUpsertReviews(req, res);
    } catch (err) {
        Logger.error("[review] singleUpsertReview failed", err);
        return fail(res, 500, "INTERNAL_ERROR", "internal error");
    }
};

/**
 * GET /api/reviews/order/:orderId — returns the current user's own ratings
 * for one of their orders. Used by the mobile UI to prefill the rating
 * screen when the user reopens an already-rated order.
 */
exports.getReviewsForOrder = async (req, res) => {
    try {
        const user = await getUserByToken(getToken(req));
        if (!user) return fail(res, 401, "UNAUTHORIZED", "unauthorized");

        const orderId = Number(req.params.orderId);
        if (!Number.isInteger(orderId) || orderId <= 0) {
            return fail(res, 400, "INVALID_PAYLOAD", "invalid order id");
        }

        const order = await Order.findByPk(orderId);
        if (!order) return fail(res, 404, "ORDER_NOT_FOUND", "order not found");
        if (order.userId !== user.id) {
            return fail(res, 403, "NOT_ORDER_OWNER", "not your order");
        }

        const reviews = await Review.findAll({
            where: { order_id: orderId, user_id: user.id },
            order: [["createdAt", "ASC"]],
        });

        return res.status(200).json({
            orderId,
            reviews: reviews.map(serializeReviewForMobile),
        });
    } catch (err) {
        Logger.error("[review] getReviewsForOrder failed", err);
        return fail(res, 500, "INTERNAL_ERROR", "internal error");
    }
};

exports.getMyReviews = async (req, res) => {
    try {
        const user = await getUserByToken(getToken(req));
        if (!user) return fail(res, 401, "UNAUTHORIZED", "unauthorized");

        const { page, limit, offset } = paginate(req.query);

        const where = { user_id: user.id };
        if (req.query.targetType) {
            if (!["product", "vendor", "delivery"].includes(req.query.targetType)) {
                return fail(res, 400, "INVALID_TARGET_TYPE", "invalid targetType");
            }
            where.target_type = req.query.targetType;
        }

        const { rows, count } = await Review.findAndCountAll({
            where,
            order: [["createdAt", "DESC"]],
            limit,
            offset,
        });

        const enriched = await Promise.all(rows.map(enrichReviewWithTarget));

        return res.status(200).json({
            page,
            limit,
            totalPages: Math.ceil(count / limit) || 0,
            totalCount: count,
            reviews: enriched,
        });
    } catch (err) {
        Logger.error("[review] getMyReviews failed", err);
        return fail(res, 500, "INTERNAL_ERROR", "internal error");
    }
};

/**
 * Internal helper for the two public feeds (vendor + product). Pulls
 * visible reviews keyed on (target_type, target_id), enriches with the
 * user displayName.
 */
async function publicFeed(targetType, targetId, query) {
    const { page, limit, offset } = paginate(query);

    const where = {
        target_type: targetType,
        target_id: targetId,
        status: "visible",
    };

    if (query.minRating) {
        const min = Number(query.minRating);
        if (Number.isInteger(min) && min >= 1 && min <= 5) {
            where.rating = { [Op.gte]: min };
        }
    }

    const { rows, count } = await Review.findAndCountAll({
        where,
        include: [{ model: User, attributes: ["id", "name"] }],
        order: [["createdAt", "DESC"]],
        limit,
        offset,
    });

    return {
        page,
        limit,
        totalPages: Math.ceil(count / limit) || 0,
        totalCount: count,
        reviews: rows.map((r) => ({
            id: r.id,
            rating: r.rating,
            comment: r.comment,
            createdAt: r.createdAt,
            user: { displayName: formatDisplayName(r.user?.name) },
        })),
    };
}

exports.getVendorReviews = async (req, res) => {
    try {
        // Token optional — matches the existing getAllVendors convention.
        const vendorId = Number(req.params.vendorId);
        if (!Number.isInteger(vendorId) || vendorId <= 0) {
            return fail(res, 400, "INVALID_PAYLOAD", "invalid vendor id");
        }

        const vendor = await Vendor.findByPk(vendorId);
        if (!vendor) return fail(res, 404, "VENDOR_NOT_FOUND", "vendor not found");

        const feed = await publicFeed("vendor", vendorId, req.query);

        return res.status(200).json({
            vendorId,
            ratingAvg: vendor.rating_avg !== null ? Number(vendor.rating_avg) : null,
            ratingCount: vendor.rating_count ?? 0,
            ...feed,
        });
    } catch (err) {
        Logger.error("[review] getVendorReviews failed", err);
        return fail(res, 500, "INTERNAL_ERROR", "internal error");
    }
};

exports.getProductReviews = async (req, res) => {
    try {
        const productId = Number(req.params.productId);
        if (!Number.isInteger(productId) || productId <= 0) {
            return fail(res, 400, "INVALID_PAYLOAD", "invalid product id");
        }

        const product = await Product.findByPk(productId);
        if (!product) return fail(res, 404, "PRODUCT_NOT_FOUND", "product not found");

        const feed = await publicFeed("product", productId, req.query);

        return res.status(200).json({
            productId,
            ratingAvg: product.rating_avg !== null ? Number(product.rating_avg) : null,
            ratingCount: product.rating_count ?? 0,
            ...feed,
        });
    } catch (err) {
        Logger.error("[review] getProductReviews failed", err);
        return fail(res, 500, "INTERNAL_ERROR", "internal error");
    }
};

/**
 * GET /api/reviews/delivery/:driverId — public feed of reviews for a
 * delivery driver. Mirror of getVendorReviews / getProductReviews.
 *
 * `driverId` is the driver's User.id (matches Order.deliveryId and what
 * Review.target_id stores for target_type='delivery'). The Delivery row
 * is fetched via { userId } since that's its FK shape.
 *
 * Public per mobile-dev request — the prior plan decision (R12) gated
 * this admin-only, but the customer mobile app needs to show driver
 * ratings on delivery-tracking and post-order screens for trust signal.
 * Only visible reviews appear.
 */
exports.getDeliveryReviews = async (req, res) => {
    try {
        const driverId = Number(req.params.driverId);
        if (!Number.isInteger(driverId) || driverId <= 0) {
            return fail(res, 400, "INVALID_PAYLOAD", "invalid driver id");
        }

        // Pull both the Delivery row (for aggregates) and the User row
        // (for the driver's display name + role gate) in parallel.
        const [delivery, driver] = await Promise.all([
            Delivery.findOne({ where: { userId: driverId } }),
            User.findByPk(driverId, { attributes: ["id", "name", "role"] }),
        ]);

        // Gate on role='delivery' so the endpoint can't be used to
        // exfiltrate ratings (or non-ratings) of arbitrary users.
        if (!driver || driver.role !== "delivery") {
            return fail(res, 404, "USER_NOT_FOUND", "driver not found");
        }

        const feed = await publicFeed("delivery", driverId, req.query);

        return res.status(200).json({
            deliveryUserId: driverId,
            name: driver?.name ?? null,
            ratingAvg: delivery && delivery.rating_avg !== null ? Number(delivery.rating_avg) : null,
            ratingCount: delivery?.rating_count ?? 0,
            ...feed,
        });
    } catch (err) {
        Logger.error("[review] getDeliveryReviews failed", err);
        return fail(res, 500, "INTERNAL_ERROR", "internal error");
    }
};

// ─── admin endpoints ──────────────────────────────────────────────────────

/**
 * Admin auth helper — returns the admin User or null. Loads Admin +
 * AdminRole for permission checks.
 */
async function authAdmin(req) {
    return getUserByToken(getToken(req), [{ model: Admin }, { model: AdminRole }]);
}

exports.getAdminReviewsList = async (req, res) => {
    try {
        const user = await authAdmin(req);
        if (!user) return fail(res, 401, "UNAUTHORIZED", "unauthorized");
        if (!isAdminWithReviewPermission(user)) {
            return fail(res, 403, "FORBIDDEN", "forbidden");
        }

        const { page, limit, offset } = adminPaginate(req.query);

        const where = {};
        if (req.query.status && ["visible", "hidden"].includes(req.query.status)) {
            where.status = req.query.status;
        }
        if (req.query.targetType && ["product", "vendor", "delivery"].includes(req.query.targetType)) {
            where.target_type = req.query.targetType;
        }
        if (req.query.targetId) {
            const t = Number(req.query.targetId);
            if (Number.isInteger(t) && t > 0) where.target_id = t;
        }
        if (req.query.minRating) {
            const min = Number(req.query.minRating);
            if (Number.isInteger(min) && min >= 1 && min <= 5) {
                where.rating = { ...(where.rating || {}), [Op.gte]: min };
            }
        }
        if (req.query.maxRating) {
            const max = Number(req.query.maxRating);
            if (Number.isInteger(max) && max >= 1 && max <= 5) {
                where.rating = { ...(where.rating || {}), [Op.lte]: max };
            }
        }
        if (req.query.search) {
            where.comment = { [Op.like]: `%${String(req.query.search).slice(0, 200)}%` };
        }

        const { rows, count } = await Review.findAndCountAll({
            where,
            include: [
                { model: User, attributes: ["id", "name", "phone"] },
                {
                    model: Order,
                    attributes: ["id", "vendorId", "deliveryId", "createdAt"],
                },
            ],
            order: [["createdAt", "DESC"]],
            limit,
            offset,
        });

        const enriched = await Promise.all(rows.map(enrichReviewForAdmin));

        return res.status(200).json({
            page,
            limit,
            totalPages: Math.ceil(count / limit) || 0,
            totalCount: count,
            reviews: enriched,
        });
    } catch (err) {
        Logger.error("[review] getAdminReviewsList failed", err);
        return fail(res, 500, "INTERNAL_ERROR", "internal error");
    }
};

exports.getAdminReviewById = async (req, res) => {
    try {
        const user = await authAdmin(req);
        if (!user) return fail(res, 401, "UNAUTHORIZED", "unauthorized");
        if (!isAdminWithReviewPermission(user)) {
            return fail(res, 403, "FORBIDDEN", "forbidden");
        }

        const review = await Review.findByPk(req.params.id, {
            include: [
                { model: User, attributes: ["id", "name", "phone", "email"] },
                {
                    model: Order,
                    attributes: ["id", "vendorId", "deliveryId", "createdAt", "total", "status"],
                },
            ],
        });

        if (!review) return fail(res, 404, "REVIEW_NOT_FOUND", "review not found");

        const enriched = await enrichReviewForAdmin(review);
        return res.status(200).json({ review: enriched });
    } catch (err) {
        Logger.error("[review] getAdminReviewById failed", err);
        return fail(res, 500, "INTERNAL_ERROR", "internal error");
    }
};

exports.setReviewStatus = async (req, res) => {
    try {
        const user = await authAdmin(req);
        if (!user) return fail(res, 401, "UNAUTHORIZED", "unauthorized");
        if (!isAdminWithReviewPermission(user)) {
            return fail(res, 403, "FORBIDDEN", "forbidden");
        }

        const parsed = ReviewStatusSchema.safeParse(req.body);
        if (!parsed.success) {
            return fail(res, 400, "INVALID_STATUS", "invalid status");
        }

        const review = await Review.findByPk(req.params.id);
        if (!review) return fail(res, 404, "REVIEW_NOT_FOUND", "review not found");

        await sequelize.transaction(async (t) => {
            review.status = parsed.data.status;
            await review.save({ transaction: t });
            await recomputeForReview(review, { transaction: t });
        });

        Logger.info(
            `[review] admin status change id=${review.id} status=${parsed.data.status} admin=${user.id}`,
        );

        const enriched = await enrichReviewForAdmin(review);
        return res.status(200).json({
            message: "تم تحديث الحالة",
            review: enriched,
        });
    } catch (err) {
        Logger.error("[review] setReviewStatus failed", err);
        return fail(res, 500, "INTERNAL_ERROR", "internal error");
    }
};

/**
 * Internal helper for the three per-target admin feeds (vendor / product
 * / driver). Always includes hidden reviews — admins need to see what
 * they hid in order to unhide it.
 */
async function adminTargetFeed(req, res, targetType, errCode) {
    try {
        const user = await authAdmin(req);
        if (!user) return fail(res, 401, "UNAUTHORIZED", "unauthorized");
        if (!isAdminWithReviewPermission(user)) {
            return fail(res, 403, "FORBIDDEN", "forbidden");
        }

        const idParam = targetType === "delivery" ? req.params.userId : req.params[`${targetType}Id`];
        const targetId = Number(idParam);
        if (!Number.isInteger(targetId) || targetId <= 0) {
            return fail(res, 400, "INVALID_PAYLOAD", "invalid target id");
        }

        // Existence check for cleaner 404s on the per-target endpoints.
        if (targetType === "vendor") {
            const v = await Vendor.findByPk(targetId);
            if (!v) return fail(res, 404, errCode, "vendor not found");
        } else if (targetType === "product") {
            const p = await Product.findByPk(targetId);
            if (!p) return fail(res, 404, errCode, "product not found");
        } else if (targetType === "delivery") {
            const u = await User.findByPk(targetId);
            if (!u) return fail(res, 404, errCode, "driver not found");
        }

        const { page, limit, offset } = adminPaginate(req.query);

        const where = { target_type: targetType, target_id: targetId };
        if (req.query.status && ["visible", "hidden"].includes(req.query.status)) {
            where.status = req.query.status;
        }

        const { rows, count } = await Review.findAndCountAll({
            where,
            include: [{ model: User, attributes: ["id", "name", "phone"] }],
            order: [["createdAt", "DESC"]],
            limit,
            offset,
        });

        // All rows in this feed share the same (targetType, targetId), so
        // resolve once and attach to each instead of doing N identical
        // lookups.
        const sharedTarget = await resolveTargetInfo(targetType, targetId);
        const enriched = rows.map((r) => ({ ...serializeReviewForAdmin(r), target: sharedTarget }));

        return res.status(200).json({
            targetType,
            targetId,
            target: sharedTarget,
            page,
            limit,
            totalPages: Math.ceil(count / limit) || 0,
            totalCount: count,
            reviews: enriched,
        });
    } catch (err) {
        Logger.error(`[review] adminTargetFeed(${targetType}) failed`, err);
        return fail(res, 500, "INTERNAL_ERROR", "internal error");
    }
}

exports.getAdminVendorReviews = (req, res) => adminTargetFeed(req, res, "vendor", "VENDOR_NOT_FOUND");
exports.getAdminProductReviews = (req, res) => adminTargetFeed(req, res, "product", "PRODUCT_NOT_FOUND");
exports.getAdminDeliveryReviews = (req, res) => adminTargetFeed(req, res, "delivery", "USER_NOT_FOUND");

/**
 * POST /api/reviews/admin/recompute-all — manual safety-net recompute.
 * Super-admin only. Sync — returns when done.
 *
 * Mirrors the nightly cron in cron/reviewAggregateRecomputeCron.js, but
 * usable on demand if drift is suspected. Idempotent; running it twice
 * back-to-back produces the same result.
 */
exports.recomputeAllAggregates = async (req, res) => {
    try {
        const user = await authAdmin(req);
        if (!user) return fail(res, 401, "UNAUTHORIZED", "unauthorized");
        if (!user.admin?.super_admin) {
            return fail(res, 403, "FORBIDDEN", "super admin only");
        }

        const [vendors] = await sequelize.query("SELECT id FROM vendors");
        for (const { id } of vendors) {
            await recomputeVendorRating(id);
        }

        const [products] = await sequelize.query("SELECT id FROM products");
        for (const { id } of products) {
            await recomputeProductRating(id);
        }

        const [deliveries] = await sequelize.query("SELECT userId FROM deliveries WHERE userId IS NOT NULL");
        for (const { userId } of deliveries) {
            await recomputeDeliveryRating(userId);
        }

        Logger.info(
            `[review] admin recompute-all by user=${user.id} — ${vendors.length}/${products.length}/${deliveries.length}`,
        );

        return res.status(200).json({
            message: "تم إعادة احتساب التقييمات",
            vendors: vendors.length,
            products: products.length,
            deliveries: deliveries.length,
        });
    } catch (err) {
        Logger.error("[review] recomputeAllAggregates failed", err);
        return fail(res, 500, "INTERNAL_ERROR", "internal error");
    }
};

// ─── vendor-role endpoint ─────────────────────────────────────────────────

/**
 * GET /api/reviews/vendor-portal — single endpoint serving a vendor-role
 * user's entire "my reviews" screen. Scoped to:
 *
 *   - target_type='vendor' AND target_id = the user's Vendor.id
 *   - target_type='product' AND target_id IN (user's products)
 *   - target_type='delivery' AND target_id IN (drivers who delivered orders
 *     for this vendor)
 *
 * Visible reviews only (vendors cannot see what was moderated out).
 * Includes the vendor's own aggregate (rating_avg / rating_count) for the
 * stats header on the page.
 */
exports.getVendorPortalReviews = async (req, res) => {
    try {
        const user = await getUserByToken(getToken(req));
        if (!user) return fail(res, 401, "UNAUTHORIZED", "unauthorized");
        if (user.role !== "vendor") {
            return fail(res, 403, "FORBIDDEN", "vendors only");
        }

        const vendorProfile = await Vendor.findOne({ where: { userId: user.id } });
        if (!vendorProfile) {
            return fail(res, 404, "VENDOR_NOT_FOUND", "vendor profile missing");
        }

        const products = await Product.findAll({
            where: { vendorId: user.id },
            attributes: ["id"],
        });
        const productIds = products.map((p) => p.id);

        // Distinct delivery driver IDs across this vendor's orders.
        const driverRows = await Order.findAll({
            where: { vendorId: user.id, deliveryId: { [Op.ne]: null } },
            attributes: [[sequelize.fn("DISTINCT", sequelize.col("deliveryId")), "deliveryId"]],
            raw: true,
        });
        const driverIds = driverRows.map((r) => r.deliveryId).filter(Boolean);

        const orClauses = [{ target_type: "vendor", target_id: vendorProfile.id }];
        if (productIds.length > 0) {
            orClauses.push({
                target_type: "product",
                target_id: { [Op.in]: productIds },
            });
        }
        if (driverIds.length > 0) {
            orClauses.push({
                target_type: "delivery",
                target_id: { [Op.in]: driverIds },
            });
        }

        const where = { status: "visible", [Op.or]: orClauses };
        const { page, limit, offset } = paginate(req.query);

        const { rows, count } = await Review.findAndCountAll({
            where,
            include: [{ model: User, attributes: ["id", "name"] }],
            order: [["createdAt", "DESC"]],
            limit,
            offset,
        });

        const enriched = await Promise.all(rows.map(enrichReviewForVendorPortal));

        return res.status(200).json({
            page,
            limit,
            totalPages: Math.ceil(count / limit) || 0,
            totalCount: count,
            ratingAvg: vendorProfile.rating_avg !== null ? Number(vendorProfile.rating_avg) : null,
            ratingCount: vendorProfile.rating_count ?? 0,
            reviews: enriched,
        });
    } catch (err) {
        Logger.error("[review] getVendorPortalReviews failed", err);
        return fail(res, 500, "INTERNAL_ERROR", "internal error");
    }
};
