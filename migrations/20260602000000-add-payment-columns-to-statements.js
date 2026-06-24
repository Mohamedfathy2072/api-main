"use strict";

/** @type {import('sequelize-cli').Migration} */
module.exports = {
    async up(queryInterface, Sequelize) {
        // Add three columns that track whether the statement has been
        // settled with the audience (vendor / future-delivery):
        //
        //   is_paid: boolean — current state. Toggled by admins from the
        //                      statement detail page. Defaults false on
        //                      new statements (created statements are
        //                      unpaid until the admin confirms payment).
        //   paid_at: datetime — stamp of the most recent flip to is_paid=true.
        //                      Stays set after a later un-mark so we keep
        //                      the audit signal of "we did pay at some point";
        //                      a fresh re-mark overwrites it.
        //   paid_by_admin_user_id: int — the admin who last marked it paid.
        //                      ON DELETE SET NULL so deleting an admin
        //                      account doesn't cascade-delete payment audit.
        const cols = await queryInterface.describeTable("statements");

        if (!cols.is_paid) {
            await queryInterface.addColumn("statements", "is_paid", {
                type: Sequelize.BOOLEAN,
                allowNull: false,
                defaultValue: false,
            });
        }

        if (!cols.paid_at) {
            await queryInterface.addColumn("statements", "paid_at", {
                type: Sequelize.DATE,
                allowNull: true,
                defaultValue: null,
            });
        }

        if (!cols.paid_by_admin_user_id) {
            await queryInterface.addColumn("statements", "paid_by_admin_user_id", {
                type: Sequelize.INTEGER,
                allowNull: true,
                defaultValue: null,
                references: { model: "users", key: "id" },
                onDelete: "SET NULL",
            });
        }

        // List page filters / sorts by is_paid frequently — index it.
        await queryInterface.addIndex("statements", ["is_paid"], {
            name: "statements_is_paid_idx",
        });
    },

    async down(queryInterface) {
        const cols = await queryInterface.describeTable("statements");

        await queryInterface.removeIndex("statements", "statements_is_paid_idx").catch(() => undefined);

        if (cols.paid_by_admin_user_id) {
            await queryInterface.removeColumn("statements", "paid_by_admin_user_id");
        }
        if (cols.paid_at) {
            await queryInterface.removeColumn("statements", "paid_at");
        }
        if (cols.is_paid) {
            await queryInterface.removeColumn("statements", "is_paid");
        }
    },
};
