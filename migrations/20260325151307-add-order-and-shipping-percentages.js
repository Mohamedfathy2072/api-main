"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.addColumn("vendors", "order_percentage", {
            type: Sequelize.DECIMAL(5, 2),
            allowNull: true,
            defaultValue: null,
        });

        await queryInterface.addColumn("deliveries", "shipping_percentage", {
            type: Sequelize.DECIMAL(5, 2),
            allowNull: true,
            defaultValue: null,
        });
    },

    async down(queryInterface) {
        await queryInterface.removeColumn("deliveries", "shipping_percentage");
        await queryInterface.removeColumn("vendors", "order_percentage");
    },
};
