const Sequelize = require("sequelize");
const sequelize = require("../util/database");

const UserToken = sequelize.define(
    "user_token",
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
            unique: true, // unique index — fast lookup by token
        },
    },
    {
        indexes: [
            { fields: ["userId"], name: "user_tokens_userId_idx" }, // fast destroy-by-user
        ],
    },
);

module.exports = UserToken;
