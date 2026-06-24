/**
 * @module util/whatsappMessages
 * @description WhatsApp send helper + per-city policy table.
 *
 * All city-specific behavior (which UltraMsg instance to use, whether to
 * suppress the vendor "new order" or user-facing messages, whether to
 * include the cancellation/help line in the user order WhatsApp) is
 * encoded once in CITY_WHATSAPP_CONFIG keyed by `cities.id`. Using ids
 * instead of names removes the per-send DB lookup and the fragility of
 * matching Arabic names with trailing whitespace.
 *
 * To onboard a new city: add an entry to CITY_WHATSAPP_CONFIG. Cities
 * not listed get DEFAULT_CITY_WHATSAPP_CONFIG (instance 2, no skips, no
 * cancellation notice).
 */

const Logger = require("./logger");

/**
 * @typedef {Object} CityWhatsappConfig
 * @property {string} name
 *   Arabic city name copied from `cities.name`. Informational — the
 *   policy lookup is by id, never by name.
 * @property {1 | 2} instance
 *   Which UltraMsg instance number this city's outbound messages go
 *   through. Maps to INSTANCE_1 / INSTANCE_2 below.
 * @property {boolean} skipVendorOrderCreatedWhatsapp
 *   When true, do NOT send the "new order" WhatsApp to the vendor for
 *   orders in this city.
 * @property {boolean} skipUserWhatsapp
 *   When true, do NOT send any user-facing WhatsApp (order-created or
 *   status-change) for orders in this city.
 * @property {boolean} includeUserOrderWhatsappCancellationNotice
 *   When true, the user-facing order-created WhatsApp body includes the
 *   extra cancellation/help line that points the customer at the vendor
 *   phone number.
 */

/**
 * Default policy applied to any city not explicitly listed in
 * CITY_WHATSAPP_CONFIG: instance 2, no skips, no cancellation notice.
 *
 * @type {CityWhatsappConfig}
 */
const DEFAULT_CITY_WHATSAPP_CONFIG = {
    name: "",
    instance: 2,
    skipVendorOrderCreatedWhatsapp: false,
    skipUserWhatsapp: false,
    includeUserOrderWhatsappCancellationNotice: false,
};

/**
 * Per-city WhatsApp policy. Keys are `cities.id`.
 *
 * NOTE on OTP messages: the OTP send path (`controllers/user.js`) calls
 * `sendWhatsappMessage` directly and does NOT consult any of these
 * skip-flags. So a city with `skipUserWhatsapp: true` still receives
 * OTPs — only the order-flow customer messages are suppressed. That's
 * how cities like شعفاط end up "OTP only" in practice.
 *
 * @type {Record<number, CityWhatsappConfig>}
 */
const CITY_WHATSAPP_CONFIG = {
    1: {
        name: "مخيم شعفاط",
        instance: 1,
        // No vendors operate in this city, so the vendor-skip flag is
        // moot — set true defensively in case anything ever routes a
        // vendor message here. Customer order messages are skipped per
        // product policy; OTPs still send (not gated by these flags).
        skipVendorOrderCreatedWhatsapp: true,
        skipUserWhatsapp: true,
        includeUserOrderWhatsappCancellationNotice: false,
    },
    4: {
        name: "كفر عقب",
        instance: 2,
        skipVendorOrderCreatedWhatsapp: false,
        skipUserWhatsapp: false,
        includeUserOrderWhatsappCancellationNotice: true,
    },
    10: {
        name: "نابلس",
        instance: 2,
        skipVendorOrderCreatedWhatsapp: false,
        skipUserWhatsapp: false,
        includeUserOrderWhatsappCancellationNotice: false,
    },
    12: {
        name: "حزما",
        instance: 2,
        skipVendorOrderCreatedWhatsapp: false,
        skipUserWhatsapp: false,
        includeUserOrderWhatsappCancellationNotice: false,
    },
    15: {
        name: "الرام",
        instance: 2,
        skipVendorOrderCreatedWhatsapp: false,
        skipUserWhatsapp: false,
        includeUserOrderWhatsappCancellationNotice: true,
    },
    16: {
        name: "مخيم العروب",
        // Routed through INSTANCE_1 explicitly per product request.
        // No vendors operate here either, so the vendor-skip flag is
        // moot — set true defensively. Customer order messages and OTPs
        // both go through.
        instance: 1,
        skipVendorOrderCreatedWhatsapp: false,
        skipUserWhatsapp: false,
        includeUserOrderWhatsappCancellationNotice: false,
    },
};

/**
 * Look up the WhatsApp policy for a given city id. Returns
 * DEFAULT_CITY_WHATSAPP_CONFIG when the city is unknown or `cityId` is
 * missing — callers don't need to special-case nulls.
 *
 * @param {number|string|null|undefined} cityId
 * @returns {CityWhatsappConfig}
 */
function getCityWhatsappConfig(cityId) {
    if (cityId === null || cityId === undefined || cityId === "") {
        return DEFAULT_CITY_WHATSAPP_CONFIG;
    }
    return CITY_WHATSAPP_CONFIG[+cityId] ?? DEFAULT_CITY_WHATSAPP_CONFIG;
}

// UltraMsg instance credentials. Each city's config picks one of these
// via the `instance` field.
const INSTANCE_1 = {
    token: process.env.ULTRAMSG_INSTANCE_1_TOKEN,
    instanceId: process.env.ULTRAMSG_INSTANCE_1_ID,
};
const INSTANCE_2 = {
    token: process.env.ULTRAMSG_INSTANCE_2_TOKEN,
    instanceId: process.env.ULTRAMSG_INSTANCE_2_ID,
};

if (!INSTANCE_1.token || !INSTANCE_1.instanceId || !INSTANCE_2.token || !INSTANCE_2.instanceId) {
    throw new Error("ULTRAMSG_INSTANCE_{1,2}_{ID,TOKEN} env vars are required");
}

function pickInstance(cityId) {
    return getCityWhatsappConfig(cityId).instance === 1 ? INSTANCE_1 : INSTANCE_2;
}

/**
 * Canonicalize an Israeli phone number to +972XXXXXXXXX.
 * Returns null if the number can't be made to fit the 9-digit-body shape.
 */
function normalizeIsraeliPhone(phone) {
    if (!phone) return null;
    let digits = String(phone).replace(/\D/g, "");
    if (digits.startsWith("0")) digits = digits.slice(1);
    if (!digits.startsWith("972")) digits = `972${digits}`;
    const body = digits.slice(3);
    if (!/^\d{9}$/.test(body)) return null;
    return `+${digits}`;
}

/**
 * Send a WhatsApp message via UltraMsg. Fire-and-forget safe: errors are
 * logged and `null` is returned instead of throwing.
 *
 * @param {string} phone Recipient phone in any common format; normalized internally.
 * @param {string} body  Message body.
 * @param {number|string} [cityId] Selects which UltraMsg instance to use.
 * @returns {Promise<object|null>} UltraMsg API response JSON, or null on failure.
 */
async function sendWhatsappMessage(phone, body, cityId) {
    try {
        const formattedPhone = normalizeIsraeliPhone(phone);
        if (!formattedPhone) {
            Logger.warn(`sendWhatsappMessage: invalid phone ${phone}`);
            return null;
        }

        const { token, instanceId } = pickInstance(cityId);
        const formBody = new URLSearchParams({
            token,
            to: formattedPhone.replace(/\s|-/g, ""),
            body,
        });

        const response = await fetch(`https://api.ultramsg.com/${instanceId}/messages/chat`, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: formBody,
        });

        return await response.json();
    } catch (error) {
        Logger.error("sendWhatsappMessage failed:", error);
        return null;
    }
}

/**
 * Whether to suppress the vendor-facing "new order" WhatsApp for a given city.
 *
 * @param {number|string|null|undefined} cityId
 * @returns {boolean}
 */
function shouldSkipVendorOrderCreatedWhatsapp(cityId) {
    return getCityWhatsappConfig(cityId).skipVendorOrderCreatedWhatsapp;
}

/**
 * Whether to suppress all user-facing WhatsApp (order-created, status changes)
 * for a given city.
 *
 * @param {number|string|null|undefined} cityId
 * @returns {boolean}
 */
function shouldSkipUserWhatsapp(cityId) {
    return getCityWhatsappConfig(cityId).skipUserWhatsapp;
}

/**
 * Whether the user-facing order-created WhatsApp should include the
 * cancellation/help line, based on city.
 *
 * @param {number|string|null|undefined} cityId
 * @returns {boolean}
 */
function shouldIncludeUserOrderWhatsappCancellationNotice(cityId) {
    return getCityWhatsappConfig(cityId).includeUserOrderWhatsappCancellationNotice;
}

module.exports = {
    sendWhatsappMessage,
    normalizeIsraeliPhone,
    shouldSkipVendorOrderCreatedWhatsapp,
    shouldSkipUserWhatsapp,
    shouldIncludeUserOrderWhatsappCancellationNotice,
    getCityWhatsappConfig,
    CITY_WHATSAPP_CONFIG,
    DEFAULT_CITY_WHATSAPP_CONFIG,
};
