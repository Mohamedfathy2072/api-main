"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface, Sequelize) {
        // 1. Create the user_tokens table
        await queryInterface.createTable("user_tokens", {
            id: {
                type: Sequelize.INTEGER,
                autoIncrement: true,
                allowNull: false,
                primaryKey: true,
            },
            userId: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: "users", key: "id" },
                onDelete: "CASCADE",
            },
            token: {
                type: Sequelize.STRING(512),
                allowNull: false,
                unique: true,
            },
            createdAt: {
                type: Sequelize.DATE,
                allowNull: false,
                defaultValue: Sequelize.literal("CURRENT_TIMESTAMP"),
            },
            updatedAt: {
                type: Sequelize.DATE,
                allowNull: false,
                defaultValue: Sequelize.literal("CURRENT_TIMESTAMP"),
            },
        });

        // 2. Index on userId for fast session lookup/deletion by user
        await queryInterface.addIndex("user_tokens", ["userId"], {
            name: "user_tokens_userId_idx",
        });

        // 3. Backfill: copy every non-null token from users into user_tokens
        await queryInterface.sequelize.query(`
            INSERT INTO user_tokens (userId, token, createdAt, updatedAt)
            SELECT id, token, NOW(), NOW()
            FROM users
            WHERE token IS NOT NULL
        `);

        // 4. Drop the token column from users
        await queryInterface.removeColumn("users", "token");
    },

    async down(queryInterface, Sequelize) {
        // Reverse: re-add token column to users
        await queryInterface.addColumn("users", "token", {
            type: Sequelize.STRING,
            allowNull: true,
            unique: true,
        });

        // Best-effort backfill: restore the most-recent token per user
        await queryInterface.sequelize.query(`
            UPDATE users u
            JOIN (
                SELECT userId, token
                FROM user_tokens
                ORDER BY createdAt DESC
            ) latest ON latest.userId = u.id
            SET u.token = latest.token
        `);

        await queryInterface.removeIndex("user_tokens", "user_tokens_userId_idx");
        await queryInterface.dropTable("user_tokens");
    },
};
