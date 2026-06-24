const cron = require("node-cron");

const sequelize = require("../util/database");
const Logger = require("../util/logger");
const { CronLogger } = require("../util/logger");
const {
    recomputeVendorRating,
    recomputeProductRating,
    recomputeDeliveryRating,
} = require("../util/reviewAggregates");

/**
 * Review aggregate recompute cron — runs daily at 04:00 (server time).
 *
 * The controller upsert path keeps rating_avg / rating_count in sync
 * transactionally on every review write. This cron is the safety net:
 * if some future code path writes / deletes a review without going
 * through reviewService, the next 04:00 sweep will catch the drift.
 *
 * Idempotent: rerunning produces the same result. Logs row counts so
 * we can spot drift in steady state (any non-zero "updated" count
 * suggests a code path bypassing reviewService — investigate).
 *
 * At current scale (~100s of vendors, ~10ks of products, ~100s of
 * drivers, growing slowly) the sweep completes in well under a minute.
 * If that ever changes, switch to "only entities with reviews touched
 * in the last 24h" via the reviews_status_created_idx index.
 */
cron.schedule("0 4 * * *", async () => {
    const startTime = Date.now();
    CronLogger.info("[reviewAggregateRecompute] starting");

    try {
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

        const duration = Date.now() - startTime;
        CronLogger.info(
            `[reviewAggregateRecompute] done — ${vendors.length} vendors, ` +
                `${products.length} products, ${deliveries.length} drivers in ${duration}ms`,
        );
    } catch (err) {
        Logger.error("[reviewAggregateRecompute] failed", err);
    }
});
