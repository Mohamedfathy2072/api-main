const Sequelize = require("sequelize");

const sequelize = require("../util/database");

/**
 * Account statement (كشف حساب) sent to either a vendor (restaurant) or — in
 * the future — a delivery driver. A statement is a finalized, periodic
 * settlement summary covering a date range of orders for a single payee
 * audience. When sent, the included orders are archived out of that
 * audience's active view (see Order.vendor_statement_id /
 * Order.delivery_statement_id).
 *
 * Important invariants:
 * - Once sent, a statement is immutable. Corrections are made by issuing a
 *   new corrective statement.
 * - All numeric totals are SNAPSHOTS taken at send time. They do not
 *   recompute if the underlying orders change.
 * - Orders are linked back to the statement via Order.vendor_statement_id
 *   (audience='vendor') or Order.delivery_statement_id (audience='delivery').
 *   ON DELETE SET NULL on those FKs — deleting a Statement row reverts the
 *   orders to "no statement" but does not change deleted_for_* flags.
 */
const Statement = sequelize.define("statement", {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
    },

    /**
     * Channel discriminator. Determines which payee this statement settles:
     * - "vendor"   → vendor_id is set, commission applies to subtotal,
     *                Order.vendor_statement_id links the included orders.
     * - "delivery" → delivery_user_id is set, commission applies to
     *                shipping_total, Order.delivery_statement_id links the
     *                included orders.
     *
     * v1 only writes "vendor". "delivery" is reserved for the future
     * delivery-statement phase; the schema is provisioned to support it
     * without further migrations.
     */
    audience: {
        type: Sequelize.ENUM,
        values: ["vendor", "delivery"],
        allowNull: false,
    },

    /**
     * FK to vendors.id. Set when audience='vendor', NULL otherwise.
     * Kept as a plain INTEGER (not a polymorphic field) so Sequelize
     * associations remain straightforward.
     */
    vendor_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: null,
    },

    /**
     * FK to users.id (a user with role='delivery'). Set when
     * audience='delivery', NULL otherwise. Reserved for the future
     * delivery-statement phase.
     */
    delivery_user_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: null,
    },

    /**
     * City scope copied from the audience at send time. Used so super-admin
     * city filtering on the statements list page works without joining
     * through vendor/user every time.
     */
    cityId: {
        type: Sequelize.INTEGER,
        allowNull: false,
    },

    /**
     * Inclusive lower bound of the order-creation window covered by this
     * statement.
     */
    start_date: {
        type: Sequelize.DATE,
        allowNull: false,
    },

    /**
     * Inclusive upper bound of the order-creation window covered by this
     * statement.
     */
    end_date: {
        type: Sequelize.DATE,
        allowNull: false,
    },

    /**
     * Number of orders included. Snapshot taken at send time.
     */
    orders_count: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
    },

    /**
     * Sum of the included orders' subtotals (excludes shipping). For vendor
     * statements this is the basis of vendor revenue. Snapshot.
     */
    subtotal: {
        type: Sequelize.DECIMAL(12, 2),
        allowNull: false,
        defaultValue: 0,
    },

    /**
     * Sum of the included orders' shipping fees. For delivery statements
     * this is the basis of the delivery driver's revenue. Snapshot.
     */
    shipping_total: {
        type: Sequelize.DECIMAL(12, 2),
        allowNull: false,
        defaultValue: 0,
    },

    /**
     * Sum of the included orders' totals (subtotal + shipping). Snapshot.
     */
    total: {
        type: Sequelize.DECIMAL(12, 2),
        allowNull: false,
        defaultValue: 0,
    },

    /**
     * The percentage applied at send time. For vendor statements this is
     * the app's commission rate; for delivery statements it is the
     * platform's cut of the delivery fee.
     *
     * Defaults from Vendor.order_percentage (or Delivery.shipping_percentage
     * in future) but the admin can override per-statement in the send
     * modal. The override does NOT save back to the underlying default.
     */
    percentage: {
        type: Sequelize.DECIMAL(5, 2),
        allowNull: false,
    },

    /**
     * Computed app commission on this period. Snapshot.
     * - audience='vendor':   subtotal * percentage / 100
     * - audience='delivery': shipping_total * percentage / 100
     */
    commission: {
        type: Sequelize.DECIMAL(12, 2),
        allowNull: false,
        defaultValue: 0,
    },

    /**
     * Net amount due to the audience after the app's commission. Snapshot.
     * - audience='vendor':   subtotal - commission
     * - audience='delivery': shipping_total - commission
     */
    net_amount: {
        type: Sequelize.DECIMAL(12, 2),
        allowNull: false,
        defaultValue: 0,
    },

    /**
     * Snapshotted recipient phone (the audience's User.phone at send time).
     * Stored explicitly so re-sends always go to the same number even if
     * the user later updates their phone.
     */
    whatsapp_phone: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: null,
    },

    /**
     * The exact WhatsApp body that was rendered and sent. Stored verbatim
     * so audits and re-sends always show what the recipient saw.
     */
    whatsapp_message: {
        type: Sequelize.TEXT,
        allowNull: false,
    },

    /**
     * WhatsApp delivery status. "pending" between row creation and the
     * first send attempt; "sent" once UltraMsg accepts; "failed" if the
     * call errored. Resending updates this in place.
     */
    whatsapp_send_status: {
        type: Sequelize.ENUM,
        values: ["pending", "sent", "failed"],
        allowNull: false,
        defaultValue: "pending",
    },

    /**
     * UltraMsg message id from the most recent successful send, when the
     * provider returns one.
     */
    whatsapp_response_id: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: null,
    },

    /**
     * Last error message from a failed WhatsApp send attempt. NULL when
     * the most recent attempt succeeded.
     */
    whatsapp_error: {
        type: Sequelize.TEXT,
        allowNull: true,
        defaultValue: null,
    },

    /**
     * Timestamp of the most recent successful send attempt. NULL while
     * whatsapp_send_status='pending' or has only ever been 'failed'.
     */
    sent_at: {
        type: Sequelize.DATE,
        allowNull: true,
        defaultValue: null,
    },

    /**
     * FK to users.id of the admin who created and sent the statement.
     */
    sent_by_admin_user_id: {
        type: Sequelize.INTEGER,
        allowNull: false,
    },

    /**
     * Payment tracking. Statements are created unpaid; an admin flips
     * this to true via PATCH /api/statements/:id/payment once the vendor
     * (or future delivery driver) has actually been paid the
     * `net_amount`. The toggle is reversible — an accidental mark can
     * be undone.
     */
    is_paid: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },

    /**
     * Timestamp of the most recent flip to is_paid=true. Survives a
     * later un-mark — we keep the audit signal of "we paid at some
     * point" until a fresh mark overwrites it. NULL until first paid.
     */
    paid_at: {
        type: Sequelize.DATE,
        allowNull: true,
        defaultValue: null,
    },

    /**
     * FK to users.id of the admin who most recently marked the statement
     * paid. Nullable so deleting an admin account doesn't cascade-delete
     * payment audit information.
     */
    paid_by_admin_user_id: {
        type: Sequelize.INTEGER,
        allowNull: true,
        defaultValue: null,
    },
});

module.exports = Statement;
