"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface, Sequelize) {
        const columns = await queryInterface.describeTable("adminRoles");
        if (!columns.manage_product_videos) {
            await queryInterface.addColumn("adminRoles", "manage_product_videos", {
                type: Sequelize.BOOLEAN,
                allowNull: false,
                defaultValue: false,
            });
        }
    },

    async down(queryInterface) {
        const columns = await queryInterface.describeTable("adminRoles");
        if (columns.manage_product_videos) {
            await queryInterface.removeColumn("adminRoles", "manage_product_videos");
        }
    },
};
