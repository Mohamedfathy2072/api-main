const Sequelize = require("sequelize");

const sequelize = require("../util/database");

const City = sequelize.define("city", {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
    },
    name: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    topic: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    phone: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    location: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    new_user_free_delivery_enabled: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    new_user_free_delivery_order_limit: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
    free_delivery_after_n_orders_enabled: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    free_delivery_after_n_orders_count: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
});
module.exports = City;
