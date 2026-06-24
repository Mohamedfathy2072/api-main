const Logger = require("./logger");
const { getIO } = require("../socket");

/**
 * Emit a realtime notification to the admin dashboard via Socket.io.
 *
 * Fans out to any combination of the three rooms the dashboard listens on:
 *   - "admins"           — always on unless `toAdmins: false`
 *   - `city_${cityId}`   — if `cityId` supplied
 *   - `vendor_${vendorUserId}` — if `vendorUserId` supplied (vendor User.id, not Vendor.id)
 *
 * Fire-and-forget: failures are logged and swallowed so callers don't need
 * to wrap in try/catch.
 *
 * @param {object} options
 * @param {string} options.event        Socket event name (e.g. "new-order-admin").
 * @param {*}      options.payload      Arbitrary JSON payload the dashboard receives.
 * @param {number|string} [options.cityId]        Emit to that city's room.
 * @param {number|string} [options.vendorUserId]  Emit to that vendor's room.
 * @param {boolean} [options.toAdmins=true]       Emit to the global admins room.
 */
function sendDashboardNotification({ event, payload, cityId, vendorUserId, toAdmins = true }) {
    if (!event) {
        Logger.warn("sendDashboardNotification called without event name");
        return;
    }

    try {
        const io = getIO();
        if (toAdmins) io.to("admins").emit(event, payload);
        if (cityId) io.to(`city_${cityId}`).emit(event, payload);
        if (vendorUserId) io.to(`vendor_${vendorUserId}`).emit(event, payload);
    } catch (error) {
        Logger.error("sendDashboardNotification failed:", error);
    }
}

module.exports = { sendDashboardNotification };
