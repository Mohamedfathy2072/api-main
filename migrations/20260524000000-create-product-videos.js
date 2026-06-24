"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.createTable("productVideos", {
            id: {
                type: Sequelize.INTEGER,
                autoIncrement: true,
                allowNull: false,
                primaryKey: true,
            },
            productId: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: "products", key: "id" },
                onDelete: "CASCADE",
            },
            vendorId: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: "users", key: "id" },
                onDelete: "CASCADE",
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
                type: Sequelize.ENUM("pending", "approved", "rejected"),
                allowNull: false,
                defaultValue: "pending",
            },
            uploadedByUserId: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: "users", key: "id" },
                onDelete: "RESTRICT",
            },
            uploadedByAdminId: {
                type: Sequelize.INTEGER,
                allowNull: true,
                defaultValue: null,
                references: { model: "admins", key: "id" },
                onDelete: "SET NULL",
            },
            moderatedByAdminId: {
                type: Sequelize.INTEGER,
                allowNull: true,
                defaultValue: null,
                references: { model: "admins", key: "id" },
                onDelete: "SET NULL",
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

        await queryInterface.addIndex("productVideos", ["productId"], {
            name: "product_videos_product_idx",
        });
        await queryInterface.addIndex("productVideos", ["vendorId"], {
            name: "product_videos_vendor_idx",
        });
        await queryInterface.addIndex("productVideos", ["status"], {
            name: "product_videos_status_idx",
        });
        // Workhorse for the mobile feed: WHERE status='approved' ORDER BY approvedAt DESC, id DESC
        await queryInterface.addIndex("productVideos", ["status", "approvedAt", "id"], {
            name: "product_videos_feed_idx",
        });
        await queryInterface.addIndex("productVideos", ["createdAt"], {
            name: "product_videos_created_idx",
        });
    },

    async down(queryInterface) {
        await queryInterface
            .removeIndex("productVideos", "product_videos_created_idx")
            .catch(() => undefined);
        await queryInterface.removeIndex("productVideos", "product_videos_feed_idx").catch(() => undefined);
        await queryInterface.removeIndex("productVideos", "product_videos_status_idx").catch(() => undefined);
        await queryInterface.removeIndex("productVideos", "product_videos_vendor_idx").catch(() => undefined);
        await queryInterface
            .removeIndex("productVideos", "product_videos_product_idx")
            .catch(() => undefined);
        await queryInterface.dropTable("productVideos");
    },
};
