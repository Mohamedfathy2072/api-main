const Sequelize = require("sequelize");

const sequelize = require("../util/database");

const ProductVideo = sequelize.define("productVideo", {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
    },
    videoUrl: {
        type: Sequelize.STRING(1024),
        allowNull: false,
    },
    thumbnailUrl: {
        type: Sequelize.STRING(1024),
        allowNull: true,
        defaultValue: null,
    },
    caption: {
        type: Sequelize.STRING(500),
        allowNull: true,
        defaultValue: null,
    },
    durationSeconds: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: null,
    },
    fileSizeBytes: {
        type: Sequelize.BIGINT,
        allowNull: true,
        defaultValue: null,
    },
    order: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
    status: {
        type: Sequelize.ENUM,
        values: ["pending", "approved", "rejected"],
        allowNull: false,
        defaultValue: "pending",
    },
    adminNotes: {
        type: Sequelize.STRING(500),
        allowNull: true,
        defaultValue: null,
    },
    viewCount: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
    approvedAt: {
        type: Sequelize.DATE,
        allowNull: true,
        defaultValue: null,
    },
});

module.exports = ProductVideo;
