const Sequelize = require("sequelize");

const sequelize = require("../util/database");

/**
 * Review of one of three target types (product, vendor, delivery)
 * tied to a single completed order owned by a single user.
 *
 * One review per (user_id, order_id, target_type, target_id) — enforced
 * by the UNIQUE index in the table. Upsert is the only write path;
 * do NOT bypass reviewService when writing here, because the
 * denormalized rating_avg / rating_count columns on vendors / products /
 * deliveries are updated in the same transaction via the recompute
 * helpers in `util/reviewAggregates.js`.
 *
 * No Sequelize hooks on this model on purpose — hooks can run outside
 * the controller's transaction in some Sequelize edge cases, which
 * would race the aggregate updater. All aggregate maintenance happens
 * in the controller transaction.
 *
 * target_id is polymorphic and has NO foreign key:
 *   - target_type='product'  → products.id
 *   - target_type='vendor'   → vendors.id
 *   - target_type='delivery' → users.id of the driver
 *     (matches Order.deliveryId per app.js:186)
 *
 * The controller validates the (target_type, target_id) pair against
 * the order on every write so an orphan row can only be created by
 * direct SQL meddling.
 */
const Review = sequelize.define("review", {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
    },
    user_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
    },
    order_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
    },
    target_type: {
        type: Sequelize.ENUM("product", "vendor", "delivery"),
        allowNull: false,
    },
    target_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
    },
    rating: {
        type: Sequelize.TINYINT.UNSIGNED,
        allowNull: false,
        validate: { min: 1, max: 5, isInt: true },
    },
    comment: {
        type: Sequelize.TEXT,
        allowNull: true,
        defaultValue: null,
    },
    status: {
        type: Sequelize.ENUM("visible", "hidden"),
        allowNull: false,
        defaultValue: "visible",
    },
});

module.exports = Review;
