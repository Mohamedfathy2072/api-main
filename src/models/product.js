const Sequelize = require("sequelize");

const sequelize = require("../util/database");

const Product = sequelize.define("product", {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
    },
    title: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    description: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    price: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
    },
    show_price: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
    },
    available: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
    },
    featured: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    orders: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
    offerPrice: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0,
    },
    isOffer: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    order: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 1,
    },
    isNewCart: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: true,
    },
    barcode: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: null,
    },
    /**
     * Denormalized average of all visible (status='visible') reviews where
     * target_type='product' AND target_id=products.id. NULL when
     * rating_count = 0. See models/vendor.js#rating_avg for the full
     * contract — same shape, maintained the same way.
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
module.exports = Product;
