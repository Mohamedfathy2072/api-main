const Sequelize = require("sequelize");
const sequelize = require("../util/database");

const UserFcmToken = sequelize.define(
    "user_fcm_token",
    {
        id: {
            type: Sequelize.INTEGER,
            autoIncrement: true,
            allowNull: false,
            primaryKey: true,
        },
        userId: {
            type: Sequelize.INTEGER,
            allowNull: false,
        },
        token: {
            type: Sequelize.STRING(512),
            allowNull: false,
        },
    },
    {
        indexes: [
            { fields: ["userId"], name: "user_fcm_tokens_userId_idx" },
            {
                fields: ["userId", "token"],
                unique: true,
                name: "user_fcm_tokens_userId_token_unique",
            },
            { fields: ["token"], name: "user_fcm_tokens_token_idx" },
        ],
    },
);

module.exports = UserFcmToken;
