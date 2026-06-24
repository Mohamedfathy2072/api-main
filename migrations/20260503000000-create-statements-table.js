"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface, Sequelize) {
        // 1. Create the `statements` table that backs the account-statements
        //    flow (كشف حساب). audience='vendor' is the v1 path; 'delivery'
        //    is reserved for the future delivery-statement phase, schema
        //    provisioned now to avoid migrating a hot table later.
        await queryInterface.createTable("statements", {
            id: {
                type: Sequelize.INTEGER,
                autoIncrement: true,
                allowNull: false,
                primaryKey: true,
            },
            audience: {
                type: Sequelize.ENUM("vendor", "delivery"),
                allowNull: false,
            },
            // Exactly one of (vendor_id, delivery_user_id) is set, matching
            // `audience`. Kept as separate FK columns rather than a
            // polymorphic single FK so Sequelize associations stay simple.
            vendor_id: {
                type: Sequelize.INTEGER,
                allowNull: true,
                defaultValue: null,
                references: { model: "vendors", key: "id" },
                onDelete: "RESTRICT",
            },
            delivery_user_id: {
                type: Sequelize.INTEGER,
                allowNull: true,
                defaultValue: null,
                references: { model: "users", key: "id" },
                onDelete: "RESTRICT",
            },
            cityId: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: "cities", key: "id" },
                onDelete: "RESTRICT",
            },

            start_date: { type: Sequelize.DATE, allowNull: false },
            end_date: { type: Sequelize.DATE, allowNull: false },

            // Snapshot fields — captured at send time, never recomputed.
            orders_count: {
                type: Sequelize.INTEGER,
                allowNull: false,
                defaultValue: 0,
            },
            subtotal: {
                type: Sequelize.DECIMAL(12, 2),
                allowNull: false,
                defaultValue: 0,
            },
            shipping_total: {
                type: Sequelize.DECIMAL(12, 2),
                allowNull: false,
                defaultValue: 0,
            },
            total: {
                type: Sequelize.DECIMAL(12, 2),
                allowNull: false,
                defaultValue: 0,
            },
            percentage: {
                type: Sequelize.DECIMAL(5, 2),
                allowNull: false,
            },
            commission: {
                type: Sequelize.DECIMAL(12, 2),
                allowNull: false,
                defaultValue: 0,
            },
            net_amount: {
                type: Sequelize.DECIMAL(12, 2),
                allowNull: false,
                defaultValue: 0,
            },

            whatsapp_phone: {
                type: Sequelize.STRING,
                allowNull: true,
                defaultValue: null,
            },
            whatsapp_message: {
                type: Sequelize.TEXT,
                allowNull: false,
            },
            whatsapp_send_status: {
                type: Sequelize.ENUM("pending", "sent", "failed"),
                allowNull: false,
                defaultValue: "pending",
            },
            whatsapp_response_id: {
                type: Sequelize.STRING,
                allowNull: true,
                defaultValue: null,
            },
            whatsapp_error: {
                type: Sequelize.TEXT,
                allowNull: true,
                defaultValue: null,
            },

            sent_at: {
                type: Sequelize.DATE,
                allowNull: true,
                defaultValue: null,
            },
            sent_by_admin_user_id: {
                type: Sequelize.INTEGER,
                allowNull: false,
                references: { model: "users", key: "id" },
                onDelete: "RESTRICT",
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

        // 2. Indexes — list page filters by (audience, vendor_id) /
        //    (audience, delivery_user_id) and by date range; super-admin
        //    city filter benefits from the cityId index.
        await queryInterface.addIndex("statements", ["audience", "vendor_id"], {
            name: "statements_audience_vendor_idx",
        });
        await queryInterface.addIndex("statements", ["audience", "delivery_user_id"], {
            name: "statements_audience_delivery_idx",
        });
        await queryInterface.addIndex("statements", ["cityId"], {
            name: "statements_city_idx",
        });
        await queryInterface.addIndex("statements", ["start_date", "end_date"], {
            name: "statements_dates_idx",
        });

        // 3. Add the two FK columns on `orders` linking each order back to
        //    the statement that archived it. ON DELETE SET NULL so deleting
        //    a Statement reverts the orders to "no statement" without
        //    touching deleted_for_* flags. delivery_statement_id is added
        //    now even though no v1 code writes to it — adding it later on
        //    a hot table is more expensive than adding it ahead of time.
        const ordersColumns = await queryInterface.describeTable("orders");

        if (!ordersColumns.vendor_statement_id) {
            await queryInterface.addColumn("orders", "vendor_statement_id", {
                type: Sequelize.INTEGER,
                allowNull: true,
                defaultValue: null,
                references: { model: "statements", key: "id" },
                onDelete: "SET NULL",
            });
        }

        if (!ordersColumns.delivery_statement_id) {
            await queryInterface.addColumn("orders", "delivery_statement_id", {
                type: Sequelize.INTEGER,
                allowNull: true,
                defaultValue: null,
                references: { model: "statements", key: "id" },
                onDelete: "SET NULL",
            });
        }

        await queryInterface.addIndex("orders", ["vendor_statement_id"], {
            name: "orders_vendor_statement_idx",
        });
        await queryInterface.addIndex("orders", ["delivery_statement_id"], {
            name: "orders_delivery_statement_idx",
        });
    },

    async down(queryInterface) {
        // Reverse order: indexes + FK columns on orders first (their FKs
        // reference statements), then the table itself.
        const ordersColumns = await queryInterface.describeTable("orders");

        await queryInterface.removeIndex("orders", "orders_delivery_statement_idx").catch(() => undefined);
        await queryInterface.removeIndex("orders", "orders_vendor_statement_idx").catch(() => undefined);

        if (ordersColumns.delivery_statement_id) {
            await queryInterface.removeColumn("orders", "delivery_statement_id");
        }
        if (ordersColumns.vendor_statement_id) {
            await queryInterface.removeColumn("orders", "vendor_statement_id");
        }

        await queryInterface.dropTable("statements");
    },
};
