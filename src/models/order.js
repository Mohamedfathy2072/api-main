const Sequelize = require("sequelize");

const sequelize = require("../util/database");
const { normalizePhoneToLocal } = require("../util/phone");

const Order = sequelize.define("order", {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
    },
    status: {
        type: Sequelize.ENUM,
        values: [
            "not started",
            "started",
            "preparing",
            "finished",
            "in the way",
            "complete",
            "cancel",
            "deleted",
        ],
        defaultValue: "not started",
    },
    name: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    address: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    location: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    phone: {
        type: Sequelize.STRING,
        allowNull: true,
        get() {
            const val = this.getDataValue("phone");
            return normalizePhoneToLocal(val);
        },
    },
    /**
     * delivery or pickup
     */
    lang: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    /**
     * normal, delivery, or whatsapp.
     */
    type: {
        type: Sequelize.ENUM,
        values: ["normal", "delivery", "whatsapp"],
        defaultValue: "normal",
    },
    /**
     * 2nd Phone Number
     */
    lat: {
        type: Sequelize.STRING,
        allowNull: true,
        get() {
            const val = this.getDataValue("lat");
            return normalizePhoneToLocal(val);
        },
    },
    notes: {
        type: Sequelize.STRING,
        allowNull: true,
    },
    total_quantity: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
    time: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },
    updatedTime: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: null,
    },
    subtotal: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0,
    },
    shipping: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0,
    },
    total: {
        type: Sequelize.DECIMAL(10, 2),
        allowNull: false,
        defaultValue: 0,
    },
    /**
     * Soft-delete flag for vendor users. When true, this order is hidden
     * from vendor listings and stats.
     *
     * Set in two ways:
     *   1. (Legacy) Bulk admin delete via DELETE /api/delete-orders with
     *      deleteFor=vendor. Was historically the way to scrub a vendor's
     *      view; the orders-page UI button for it has been removed in favor
     *      of the statements flow, but the endpoint stays alive for one-off
     *      admin cleanup and for the per-row soft-delete-for-vendor tool.
     *   2. (Statements flow) Automatically set inside the same transaction
     *      that links the order to a sent vendor statement (see
     *      vendor_statement_id). All NEW writes from the orders page
     *      happen via path (2).
     *
     * Whether the order is in a sent statement is the canonical signal —
     * use vendor_statement_id for that. This column purely controls vendor
     * portal visibility.
     */
    deleted_for_vendor: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    /**
     * Soft-delete flag for delivery users. When true, this order is hidden
     * from delivery listings.
     *
     * Currently set only via bulk admin delete (DELETE /api/delete-orders
     * with deleteFor=delivery). When the delivery-statement phase ships
     * this column will additionally be set automatically when an order is
     * included in a sent delivery statement (see delivery_statement_id).
     */
    deleted_for_delivery: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
    /**
     * If non-null, this order has been included in a sent vendor account
     * statement (Statement row with audience='vendor'). The row is set in
     * the same transaction that flips deleted_for_vendor=true, so the two
     * always move together for orders archived via the statements flow.
     *
     * Cleared back to NULL only via ON DELETE SET NULL when the parent
     * statement row is deleted.
     */
    vendor_statement_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: null,
    },
    /**
     * Reserved for the future delivery-statement phase. Same semantics as
     * vendor_statement_id but for the delivery audience. No code currently
     * writes to this column; the schema is provisioned ahead of time to
     * avoid a future migration on a hot table.
     */
    delivery_statement_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: null,
    },
    isFree: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
});
module.exports = Order;
