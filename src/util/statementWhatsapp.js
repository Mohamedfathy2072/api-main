/**
 * @module util/statementWhatsapp
 * @description Renders and sends the WhatsApp body for an account statement
 * (كشف حساب). Channel-explicit naming per project convention — every helper
 * carries the `Whatsapp` channel word, mirroring `whatsappMessages.js`.
 *
 * The renderer is exported separately so the admin send-statement modal
 * preview can show the exact same body that will go to the audience —
 * single source of truth, no front/back drift.
 */

const Logger = require("./logger");
const { sendWhatsappMessage } = require("./whatsappMessages");

/**
 * Format a `DECIMAL(12,2)`-shaped numeric value for the user-facing
 * message. Falls back to "0.00" for null/undefined/NaN.
 *
 * @param {number|string|null|undefined} value
 * @returns {string}
 */
function formatStatementMoney(value) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) {
        return "0.00";
    }
    return numeric.toFixed(2);
}

/**
 * Format a Date / ISO string as `DD/MM/YYYY` for the message body. The
 * statement period bounds are inclusive dates the admin chose; we display
 * them in the locale-friendly day-first format used elsewhere in the app.
 *
 * @param {Date|string} value
 * @returns {string}
 */
function formatStatementDate(value) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
        return "";
    }
    const day = String(date.getDate()).padStart(2, "0");
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const year = date.getFullYear();
    return `${day}/${month}/${year}`;
}

/**
 * Render the vendor-audience WhatsApp body. Pure function — does not send.
 * The exact same renderer is invoked by both the admin preview API and the
 * actual send path so what the admin sees is what the vendor receives.
 *
 * @param {object} statement Snapshot fields from the Statement row.
 * @param {Date|string} statement.start_date
 * @param {Date|string} statement.end_date
 * @param {number} statement.orders_count
 * @param {number|string} statement.subtotal
 * @param {number|string} statement.commission
 * @param {number|string} statement.net_amount
 * @returns {string}
 */
function renderVendorStatementWhatsappBody(statement) {
    const period = `من ${formatStatementDate(statement.start_date)} إلى ${formatStatementDate(
        statement.end_date,
    )}`;

    return [
        "مرحباً 🌟",
        "هذا كشف الحساب الخاص بكم:",
        "",
        `📅 الفترة: ${period}`,
        `📦 عدد الطلبات: ${statement.orders_count}`,
        `💰 إجمالي المبيعات: ${formatStatementMoney(statement.subtotal)} شيكل`,
        `📉 عمولة التطبيق: ${formatStatementMoney(statement.commission)} شيكل`,
        `💵 الصافي المستحق: ${formatStatementMoney(statement.net_amount)} شيكل`,
        "",
        "يرجى المراجعة، وفي حال وجود أي استفسار نحن بالخدمة",
    ].join("\n");
}

/**
 * Render the appropriate WhatsApp body for any audience. Dispatches by
 * `audience`. Future delivery-audience renderer plugs in here.
 *
 * @param {object} statement
 * @param {"vendor"|"delivery"} statement.audience
 * @returns {string}
 */
function renderStatementWhatsappBody(statement) {
    if (statement.audience === "vendor") {
        return renderVendorStatementWhatsappBody(statement);
    }

    // Future: renderDeliveryStatementWhatsappBody(statement). Until that
    // ships we fall back to the vendor template — which is fine because v1
    // never sends with audience="delivery".
    Logger.warn(`renderStatementWhatsappBody called with unsupported audience: ${statement.audience}`);
    return renderVendorStatementWhatsappBody(statement);
}

/**
 * Send the statement WhatsApp to the audience's phone. Fire-and-forget:
 * errors are caught and surfaced via the returned `{ ok, error }` shape so
 * the caller can persist the send status on the statement row without a
 * try/catch.
 *
 * The body is taken from `statement.whatsapp_message` (already snapshotted
 * at row-creation time). This guarantees that re-sends of an existing
 * statement always send the original body, even if our template logic
 * changes later.
 *
 * @param {object} statement Persisted Statement row.
 * @param {string} statement.whatsapp_phone
 * @param {string} statement.whatsapp_message
 * @param {number|string} cityId City id for picking the UltraMsg instance.
 * @returns {Promise<{ ok: boolean, responseId: string|null, error: string|null }>}
 */
async function sendStatementWhatsappMessage(statement, cityId) {
    if (!statement?.whatsapp_phone) {
        return { ok: false, responseId: null, error: "missing whatsapp_phone" };
    }
    if (!statement?.whatsapp_message) {
        return { ok: false, responseId: null, error: "missing whatsapp_message" };
    }

    try {
        const response = await sendWhatsappMessage(
            statement.whatsapp_phone,
            statement.whatsapp_message,
            cityId,
        );

        if (!response) {
            return { ok: false, responseId: null, error: "ultramsg returned no response" };
        }

        // UltraMsg response shape varies; accept either { sent: "true" } or
        // a numeric id. Treat anything that isn't an explicit error as ok.
        if (response.error) {
            return { ok: false, responseId: null, error: String(response.error) };
        }

        const responseId = response.id ? String(response.id) : null;
        return { ok: true, responseId, error: null };
    } catch (error) {
        Logger.error("sendStatementWhatsappMessage failed:", error);
        return { ok: false, responseId: null, error: error?.message || String(error) };
    }
}

module.exports = {
    formatStatementMoney,
    formatStatementDate,
    renderVendorStatementWhatsappBody,
    renderStatementWhatsappBody,
    sendStatementWhatsappMessage,
};
