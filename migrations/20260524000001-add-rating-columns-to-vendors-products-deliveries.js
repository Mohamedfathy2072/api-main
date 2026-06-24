"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface, Sequelize) {
        // Denormalized aggregate columns on the three target tables.
        // Kept in sync via reviewAggregates.js helpers inside the same
        // transaction as the review write; nightly recompute cron at
        // 04:00 catches any drift. See talabatk-data/plans/
        // reviews-and-ratings/design/02-database-schema.md §3.
        //
        // rating_avg is NULL (not 0) when rating_count = 0 so the mobile
        // UI can distinguish "no ratings yet" from any real value.
        const targets = ["vendors", "products", "deliveries"];

        for (const table of targets) {
            const cols = await queryInterface.describeTable(table);

            if (!cols.rating_avg) {
                await queryInterface.addColumn(table, "rating_avg", {
                    type: Sequelize.DECIMAL(3, 2),
                    allowNull: true,
                    defaultValue: null,
                });
            }

            if (!cols.rating_count) {
                await queryInterface.addColumn(table, "rating_count", {
                    type: Sequelize.INTEGER,
                    allowNull: false,
                    defaultValue: 0,
                });
            }
        }
    },

    async down(queryInterface) {
        const targets = ["vendors", "products", "deliveries"];

        for (const table of targets) {
            const cols = await queryInterface.describeTable(table);
            if (cols.rating_count) {
                await queryInterface.removeColumn(table, "rating_count");
            }
            if (cols.rating_avg) {
                await queryInterface.removeColumn(table, "rating_avg");
            }
        }
    },
};
