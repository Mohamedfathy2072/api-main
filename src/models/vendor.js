const Sequelize = require("sequelize");

const sequelize = require("../util/database");

const Vendor = sequelize.define("vendor", {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
    },
    status: {
        type: Sequelize.ENUM,
        values: ["open", "close", "busy", "soon"],
        allowNull: false,
        defaultValue: "open",
    },
    description: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    cover: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    delivery_time: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    direction: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    free_delivery_enabled: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    free_delivery_limit: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0,
    },
    /**
     * Business default percentage used by admins when reviewing a vendor's orders.
     *
     * This is not charged automatically on order creation. It represents the
     * saved default rate that should be prefilled in the admin "vendor orders"
     * screen for this specific vendor when calculating the vendor-side share,
     * commission, or settlement amount from the orders total.
     *
     * Admins can still override the value temporarily in the UI without
     * persisting it. This column only stores the vendor's saved default.
     */
    order_percentage: {
        type: Sequelize.DECIMAL(5, 2),
        allowNull: true,
        defaultValue: null,
    },
    distance: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    type: {
        type: Sequelize.STRING,
        allowNull: false,
        defaultValue: "restaurant",
    },
    /**
     * Set by the admin when they force-close a vendor before its scheduled close time.
     * While set, the cron will not reopen the vendor until the next scheduled open time
     * that comes after this timestamp. Cleared automatically by the cron on the next
     * open cycle, or by the admin manually setting status to a non-close value.
     */
    forcedClosedAt: {
        type: Sequelize.DATE,
        allowNull: true,
        defaultValue: null,
    },
    /**
     * Set by the admin when they force-open a vendor before its scheduled open time.
     * While set, the cron will not close the vendor outside working hours. Cleared
     * automatically by the cron once the scheduled open window is reached, after which
     * normal schedule logic takes over (including closing at the scheduled close time).
     */
    forcedOpenAt: {
        type: Sequelize.DATE,
        allowNull: true,
        defaultValue: null,
    },
    /**
     * Denormalized average of all visible (status='visible') reviews where
     * target_type='vendor' AND target_id=vendors.id.
     *
     * NULL when rating_count = 0 — distinguishes "no reviews yet" from any
     * real value. Two decimals. Maintained transactionally by
     * util/reviewAggregates.js#recomputeVendorRating; a nightly cron at
     * 04:00 catches drift. Do not write to this column directly — go
     * through the recompute helper.
     */
    rating_avg: {
        type: Sequelize.DECIMAL(3, 2),
        allowNull: true,
        defaultValue: null,
    },
    /**
     * Count of visible reviews backing rating_avg. Maintained alongside
     * rating_avg by the same recompute helper.
     */
    rating_count: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
});

module.exports = Vendor;
