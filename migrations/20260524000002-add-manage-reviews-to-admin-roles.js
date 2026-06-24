"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface, Sequelize) {
        // Add the new permission flag. Defaults to false so existing
        // admins don't suddenly gain moderation access.
        const cols = await queryInterface.describeTable("adminRoles");
        if (!cols.manage_reviews) {
            await queryInterface.addColumn("adminRoles", "manage_reviews", {
                type: Sequelize.BOOLEAN,
                allowNull: false,
                defaultValue: false,
            });
        }

        // Sensible seed: admins who already manage vendors typically
        // also handle review moderation (same operational team). This
        // keeps the rollout silent for the existing vendor-managers
        // and avoids a "where did the reviews tab go?" support thread
        // on day one.
        await queryInterface.sequelize.query(
            "UPDATE adminRoles SET manage_reviews = true WHERE manage_vendors = true",
        );
    },

    async down(queryInterface) {
        const cols = await queryInterface.describeTable("adminRoles");
        if (cols.manage_reviews) {
            await queryInterface.removeColumn("adminRoles", "manage_reviews");
        }
    },
};
