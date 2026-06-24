const Sequelize = require("sequelize");

const sequelize = require("../util/database");

const Delivery = sequelize.define("delivery", {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
    },
    /**
     * Business default percentage used by admins when reviewing a delivery
     * driver's orders.
     *
     * The percentage is applied to the aggregated shipping amount, not the full
     * order total. It exists to store the saved default rate that should be
     * prefilled in the admin "delivery orders" screen for this delivery user
     * when calculating the delivery-side share or payout from shipping revenue.
     *
     * Admins can still enter a temporary override in the UI without saving it.
     * This column only stores the delivery user's persisted default.
     */
    shipping_percentage: {
        type: Sequelize.DECIMAL(5, 2),
        allowNull: true,
        defaultValue: null,
    },
    /**
     * Denormalized average of all visible (status='visible') reviews where
     * target_type='delivery' AND target_id=deliveries.userId (the driver's
     * User PK; matches Order.deliveryId per app.js:186). NULL when
     * rating_count = 0. See models/vendor.js#rating_avg for the contract.
     */
    rating_avg: {
        type: Sequelize.DECIMAL(3, 2),
        allowNull: true,
        defaultValue: null,
    },
    rating_count: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
});

module.exports = Delivery;
