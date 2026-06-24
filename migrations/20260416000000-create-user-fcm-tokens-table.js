"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface, Sequelize) {
        // 1. Create the user_fcm_tokens table
        await queryInterface.createTable("user_fcm_tokens", {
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

        // 2. Fast lookups by userId (send/fan-out) and by token (prune/reassign)
        await queryInterface.addIndex("user_fcm_tokens", ["userId"], {
            name: "user_fcm_tokens_userId_idx",
        });
        await queryInterface.addIndex("user_fcm_tokens", ["token"], {
            name: "user_fcm_tokens_token_idx",
        });

        // 3. One (userId, token) pair can only exist once — re-registering the
        //    same token is a no-op instead of creating duplicates.
        await queryInterface.addIndex("user_fcm_tokens", ["userId", "token"], {
            name: "user_fcm_tokens_userId_token_unique",
            unique: true,
        });

        // 4. Backfill: copy every non-empty users.fcm into user_fcm_tokens.
        //    INSERT IGNORE so the migration is safe to re-run and any rows
        //    already present (e.g. from an earlier sync-based seed) are skipped.
        await queryInterface.sequelize.query(`
            INSERT IGNORE INTO user_fcm_tokens (userId, token, createdAt, updatedAt)
            SELECT id, fcm, NOW(), NOW()
            FROM users
            WHERE fcm IS NOT NULL AND fcm <> ''
        `);

        // 5. Drop the legacy users.fcm column. Nothing reads it anymore — push
        //    fan-out goes through user_fcm_tokens, and all response payloads,
        //    Firestore docs, and admin views have been updated to not include it.
        await queryInterface.removeColumn("users", "fcm");
    },

    async down(queryInterface, Sequelize) {
        // Restore users.fcm as nullable. Best-effort backfill from the most
        // recent token per user so the column isn't completely empty after
        // rollback; if this fails (e.g. no rows) we still want the column back.
        await queryInterface.addColumn("users", "fcm", {
            type: Sequelize.STRING,
            allowNull: true,
        });
        await queryInterface.sequelize.query(`
            UPDATE users u
            JOIN (
                SELECT userId, MAX(id) AS last_id
                FROM user_fcm_tokens
                GROUP BY userId
            ) latest ON latest.userId = u.id
            JOIN user_fcm_tokens t ON t.id = latest.last_id
            SET u.fcm = t.token
        `);

        await queryInterface.removeIndex("user_fcm_tokens", "user_fcm_tokens_userId_token_unique");
        await queryInterface.removeIndex("user_fcm_tokens", "user_fcm_tokens_token_idx");
        await queryInterface.removeIndex("user_fcm_tokens", "user_fcm_tokens_userId_idx");
        await queryInterface.dropTable("user_fcm_tokens");
    },
};
