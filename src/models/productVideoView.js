const Sequelize = require("sequelize");

const sequelize = require("../util/database");

const ProductVideoView = sequelize.define("productVideoView", {
    id: {
        type: Sequelize.BIGINT,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
    },
    viewedOn: {
        type: Sequelize.DATEONLY,
        allowNull: false,
    },
});

module.exports = ProductVideoView;
