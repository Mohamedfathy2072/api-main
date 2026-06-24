"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface, Sequelize) {
        const columns = await queryInterface.describeTable("vendors");

        if (!columns.forcedClosedAt) {
            await queryInterface.addColumn("vendors", "forcedClosedAt", {
                type: Sequelize.DATE,
                allowNull: true,
                defaultValue: null,
            });
        }

        if (!columns.forcedOpenAt) {
            await queryInterface.addColumn("vendors", "forcedOpenAt", {
                type: Sequelize.DATE,
                allowNull: true,
                defaultValue: null,
            });
        }
    },

    async down(queryInterface) {
        const columns = await queryInterface.describeTable("vendors");

        if (columns.forcedOpenAt) {
            await queryInterface.removeColumn("vendors", "forcedOpenAt");
        }

        if (columns.forcedClosedAt) {
            await queryInterface.removeColumn("vendors", "forcedClosedAt");
        }
    },
};
