"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.createTable("productVideoViews", {
            id: {
                type: Sequelize.BIGINT,
                autoIncrement: true,
                allowNull: false,
                primaryKey: true,
            },
            productVideoId: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: "productVideos", key: "id" },
                onDelete: "CASCADE",
            },
            userId: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: "users", key: "id" },
                onDelete: "CASCADE",
            },
            viewedOn: {
                type: Sequelize.DATEONLY,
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

        // Dedup guarantee: one row per (video, user, day).
        await queryInterface.addIndex("productVideoViews", ["productVideoId", "userId", "viewedOn"], {
            name: "product_video_views_uq_user_video_day",
            unique: true,
        });
        await queryInterface.addIndex("productVideoViews", ["productVideoId"], {
            name: "product_video_views_video_idx",
        });
        await queryInterface.addIndex("productVideoViews", ["userId"], {
            name: "product_video_views_user_idx",
        });
    },

    async down(queryInterface) {
        await queryInterface
            .removeIndex("productVideoViews", "product_video_views_user_idx")
            .catch(() => undefined);
        await queryInterface
            .removeIndex("productVideoViews", "product_video_views_video_idx")
            .catch(() => undefined);
        await queryInterface
            .removeIndex("productVideoViews", "product_video_views_uq_user_video_day")
            .catch(() => undefined);
        await queryInterface.dropTable("productVideoViews");
    },
};
