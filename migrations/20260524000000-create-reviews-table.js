"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface, Sequelize) {
        // 1. Create the `reviews` table backing the three-target review
        //    system (product / vendor / delivery). One row per
        //    (user, order, target_type, target_id) — enforced by the
        //    UNIQUE index below. target_id is polymorphic and has no FK;
        //    the controller validates the pair against the order on every
        //    write. See talabatk-data/plans/reviews-and-ratings/design/
        //    02-database-schema.md for the design rationale.
        await queryInterface.createTable("reviews", {
            id: {
                type: Sequelize.INTEGER,
                autoIncrement: true,
                allowNull: false,
                primaryKey: true,
            },
            user_id: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: "users", key: "id" },
                onDelete: "CASCADE",
            },
            order_id: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: "orders", key: "id" },
                onDelete: "CASCADE",
            },
            target_type: {
                type: Sequelize.ENUM("product", "vendor", "delivery"),
                allowNull: false,
            },
            // Polymorphic — no DB-level FK. For target_type='product' →
            // products.id, for 'vendor' → vendors.id, for 'delivery' →
            // users.id of the driver (matches Order.deliveryId per
            // app.js:186).
            target_id: {
                type: Sequelize.INTEGER,
                allowNull: false,
            },
            rating: {
                type: Sequelize.TINYINT.UNSIGNED,
                allowNull: false,
            },
            comment: {
                type: Sequelize.TEXT,
                allowNull: true,
                defaultValue: null,
            },
            status: {
                type: Sequelize.ENUM("visible", "hidden"),
                allowNull: false,
                defaultValue: "visible",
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

        // 2. Defense-in-depth CHECK constraint matching the controller
        //    validation. Raw SQL since queryInterface has no CHECK helper.
        await queryInterface.sequelize.query(
            "ALTER TABLE reviews ADD CONSTRAINT chk_reviews_rating_range CHECK (rating BETWEEN 1 AND 5)",
        );

        // 3. Indexes — see design/02-database-schema.md §1 "Index strategy".
        //    UNIQUE on (user, order, target) is the primary lookup for the
        //    upsert path and the data-integrity gate.
        await queryInterface.addIndex("reviews", ["user_id", "order_id", "target_type", "target_id"], {
            name: "reviews_unique_idx",
            unique: true,
        });
        // Hot read path: "all visible reviews for vendor 42" → public feed
        // AND covering index for the aggregate AVG+COUNT recompute query.
        await queryInterface.addIndex("reviews", ["target_type", "target_id", "status"], {
            name: "reviews_target_status_idx",
        });
        // "My reviews" screen.
        await queryInterface.addIndex("reviews", ["user_id", "createdAt"], {
            name: "reviews_user_created_idx",
        });
        // Admin moderation queue ordering / filtering by status.
        await queryInterface.addIndex("reviews", ["status", "createdAt"], {
            name: "reviews_status_created_idx",
        });
        // Prefill endpoint ("what did I rate for this order?").
        await queryInterface.addIndex("reviews", ["order_id", "user_id"], { name: "reviews_order_user_idx" });
    },

    async down(queryInterface) {
        // Reverse order: indexes, then the CHECK constraint, then the table.
        // Use .catch(() => undefined) defensively since some MySQL versions
        // remove indexes when the table is dropped.
        await queryInterface.removeIndex("reviews", "reviews_order_user_idx").catch(() => undefined);
        await queryInterface.removeIndex("reviews", "reviews_status_created_idx").catch(() => undefined);
        await queryInterface.removeIndex("reviews", "reviews_user_created_idx").catch(() => undefined);
        await queryInterface.removeIndex("reviews", "reviews_target_status_idx").catch(() => undefined);
        await queryInterface.removeIndex("reviews", "reviews_unique_idx").catch(() => undefined);

        await queryInterface.sequelize
            .query("ALTER TABLE reviews DROP CONSTRAINT chk_reviews_rating_range")
            .catch(() => undefined);

        await queryInterface.dropTable("reviews");
    },
};
