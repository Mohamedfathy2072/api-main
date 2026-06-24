const sequelize = require("./database");
const Vendor = require("../models/vendor");
const Product = require("../models/product");
const Delivery = require("../models/delivery");

/**
 * Aggregate maintenance for the polymorphic `reviews` table.
 *
 * Three helpers — one per target type, channel-explicit names per the
 * project naming memory (feedback_channel_explicit_naming.md). Each
 * helper recomputes the denormalized rating_avg + rating_count columns
 * on the matching target table by querying the reviews table directly.
 *
 * Idempotent: safe to call any number of times and produces the same
 * result for the same input.
 *
 * **Always pass `transaction` when calling from a controller upsert
 * path.** Without a transaction, the AVG read and the UPDATE write are
 * separate operations and can race a concurrent review write. Inside a
 * transaction with row-level locking, the controller is safe.
 *
 * The nightly recompute cron (cron/reviewAggregateRecomputeCron.js)
 * intentionally does NOT pass a transaction — the cron sweeps every
 * row in the day, and grabbing a long-running transaction for that is
 * worse than the tiny drift window between two concurrent ticks (which
 * doesn't happen in practice since the cron runs once at 04:00).
 *
 * rating_avg returns NULL when the count is 0, not 0.00 — so the mobile
 * UI can distinguish "no reviews yet" from "every reviewer gave 0".
 */

async function recomputeVendorRating(vendorId, { transaction } = {}) {
    const [stats] = await sequelize.query(
        `SELECT COALESCE(AVG(rating), NULL) AS avg, COUNT(*) AS cnt
         FROM reviews
         WHERE target_type = 'vendor' AND target_id = :id AND status = 'visible'`,
        {
            replacements: { id: vendorId },
            type: sequelize.QueryTypes.SELECT,
            transaction,
        },
    );

    const cnt = Number(stats.cnt);

    await Vendor.update(
        {
            rating_avg: cnt > 0 ? Number(stats.avg).toFixed(2) : null,
            rating_count: cnt,
        },
        { where: { id: vendorId }, transaction },
    );
}

async function recomputeProductRating(productId, { transaction } = {}) {
    const [stats] = await sequelize.query(
        `SELECT COALESCE(AVG(rating), NULL) AS avg, COUNT(*) AS cnt
         FROM reviews
         WHERE target_type = 'product' AND target_id = :id AND status = 'visible'`,
        {
            replacements: { id: productId },
            type: sequelize.QueryTypes.SELECT,
            transaction,
        },
    );

    const cnt = Number(stats.cnt);

    await Product.update(
        {
            rating_avg: cnt > 0 ? Number(stats.avg).toFixed(2) : null,
            rating_count: cnt,
        },
        { where: { id: productId }, transaction },
    );
}

/**
 * Delivery rows are keyed by `userId` (the driver's User PK), which is
 * also what we store in Review.target_id for target_type='delivery'.
 * This matches Order.deliveryId per app.js:186.
 */
async function recomputeDeliveryRating(deliveryUserId, { transaction } = {}) {
    const [stats] = await sequelize.query(
        `SELECT COALESCE(AVG(rating), NULL) AS avg, COUNT(*) AS cnt
         FROM reviews
         WHERE target_type = 'delivery' AND target_id = :id AND status = 'visible'`,
        {
            replacements: { id: deliveryUserId },
            type: sequelize.QueryTypes.SELECT,
            transaction,
        },
    );

    const cnt = Number(stats.cnt);

    await Delivery.update(
        {
            rating_avg: cnt > 0 ? Number(stats.avg).toFixed(2) : null,
            rating_count: cnt,
        },
        { where: { userId: deliveryUserId }, transaction },
    );
}

/**
 * Dispatcher used by the moderation status-toggle path, where the
 * caller has a Review row in hand and just needs to refresh whatever
 * aggregate it belongs to.
 */
async function recomputeForReview(review, { transaction } = {}) {
    if (review.target_type === "vendor") {
        return recomputeVendorRating(review.target_id, { transaction });
    }
    if (review.target_type === "product") {
        return recomputeProductRating(review.target_id, { transaction });
    }
    if (review.target_type === "delivery") {
        return recomputeDeliveryRating(review.target_id, { transaction });
    }
}

module.exports = {
    recomputeVendorRating,
    recomputeProductRating,
    recomputeDeliveryRating,
    recomputeForReview,
};
