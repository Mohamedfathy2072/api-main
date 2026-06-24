const admin = require("./firebaseAdmin");
const { Op } = require("sequelize");
const Logger = require("./logger");
const User = require("../models/user");
const UserFcmToken = require("../models/userFcmToken");

// firebase-admin error codes that indicate a token should be pruned.
// Other errors (auth, quota, network) are transient and we keep the token.
const INVALID_TOKEN_CODES = new Set([
    "messaging/registration-token-not-registered",
    "messaging/invalid-registration-token",
    "messaging/invalid-argument",
    "messaging/mismatched-credential",
    "messaging/third-party-auth-error",
]);

/**
 * FCM message payload fragment for a standard notification sound + vibration.
 * Spread into an `admin.messaging().send(...)` / `sendFcmToUser(...)` payload.
 * Used for user-facing order status updates.
 */
const FCM_DEFAULT_ALARM_PAYLOAD = {
    android: {
        notification: {
            sound: "alarm.mp3",
            vibrateTimingsMillis: [0, 1000, 500, 1000, 2000, 1250],
            priority: "high",
        },
    },
    apns: {
        payload: {
            aps: {
                sound: "alarm.mp3",
            },
        },
    },
};

/**
 * High-priority FCM payload fragment that breaks through Do-Not-Disturb on
 * iOS/Android. Used for delivery and vendor alerts where the recipient must
 * be notified immediately.
 */
const FCM_CRITICAL_ALARM_PAYLOAD = {
    android: {
        priority: "HIGH",
        notification: {
            channel_id: "critical_alerts",
            sound: "alarm",
            notification_priority: "PRIORITY_MAX",
            default_vibrate_timings: true,
            default_light_settings: true,
        },
    },
    apns: {
        headers: {
            "apns-priority": "10",
            "apns-push-type": "alert",
        },
        payload: {
            aps: {
                sound: {
                    name: "alarm.caf",
                },
            },
        },
    },
};

function isInvalidFcmTokenError(error) {
    if (!error) return false;
    if (error.code && INVALID_TOKEN_CODES.has(error.code)) return true;
    const nested = error.errorInfo && error.errorInfo.code;
    if (nested && INVALID_TOKEN_CODES.has(nested)) return true;
    return false;
}

/**
 * Register an FCM token for a user.
 *  - If the token was previously registered to a different user (same device,
 *    different account logged in), remove it from that user so push doesn't
 *    leak across accounts.
 *  - Idempotent: re-registering the same (user, token) is a no-op.
 */
async function registerFcmToken(userId, token) {
    if (!userId || !token || typeof token !== "string") return;
    const trimmed = token.trim();
    if (!trimmed) return;

    try {
        await UserFcmToken.destroy({
            where: { token: trimmed, userId: { [Op.ne]: userId } },
        });
        await UserFcmToken.findOrCreate({
            where: { userId, token: trimmed },
            defaults: { userId, token: trimmed },
        });
    } catch (error) {
        Logger.error("registerFcmToken failed:", error);
    }
}

async function unregisterFcmToken(token) {
    if (!token) return;
    try {
        await UserFcmToken.destroy({ where: { token } });
    } catch (error) {
        Logger.error("unregisterFcmToken failed:", error);
    }
}

/**
 * Remove an FCM token, scoped to a specific user. Use this for user-initiated
 * flows (e.g. logout) so a client can only ever drop its own account's token,
 * never another user's.
 */
async function unregisterFcmTokenForUser(userId, token) {
    if (!userId || !token) return;
    try {
        await UserFcmToken.destroy({ where: { userId, token } });
    } catch (error) {
        Logger.error("unregisterFcmTokenForUser failed:", error);
    }
}

async function unregisterAllFcmTokensForUser(userId) {
    if (!userId) return;
    try {
        await UserFcmToken.destroy({ where: { userId } });
    } catch (error) {
        Logger.error("unregisterAllFcmTokensForUser failed:", error);
    }
}

async function getUserFcmTokens(userId) {
    if (!userId) return [];
    const rows = await UserFcmToken.findAll({
        where: { userId },
        attributes: ["token"],
        raw: true,
    });
    return rows.map((r) => r.token).filter(Boolean);
}

/**
 * Send a push to every FCM token registered for this user. Dead tokens are
 * pruned from the table so we don't keep attempting them.
 *
 * @param {number} userId
 * @param {object} message firebase-admin Message without `token`
 * @returns {Promise<{sent: number, pruned: number, failed: number}>}
 */
async function sendFcmToUser(userId, message) {
    const tokens = await getUserFcmTokens(userId);
    if (tokens.length === 0) return { sent: 0, pruned: 0, failed: 0 };

    const messaging = admin.messaging();
    let sent = 0;
    let failed = 0;
    const toPrune = [];

    await Promise.all(
        tokens.map(async (token) => {
            try {
                await messaging.send({ ...message, token });
                sent += 1;
            } catch (error) {
                if (isInvalidFcmTokenError(error)) {
                    toPrune.push(token);
                } else {
                    failed += 1;
                    const code = (error && error.code) || (error && error.errorInfo && error.errorInfo.code);
                    Logger.warn(
                        `sendFcmToUser: send failed for user ${userId} (code=${code}): ${error && error.message ? error.message : error}`,
                    );
                }
            }
        }),
    );

    if (toPrune.length > 0) {
        try {
            await UserFcmToken.destroy({ where: { token: toPrune } });
            Logger.info(`FCM: pruned ${toPrune.length} dead token(s) for user ${userId}`);
        } catch (error) {
            Logger.error("FCM token prune failed:", error);
        }
    }

    return { sent, pruned: toPrune.length, failed };
}

/**
 * Fetch all currently-registered FCM tokens for users matching a Sequelize
 * `where` on the User table. Used for bulk operations like topic subscriptions.
 */
async function getFcmTokensForUsersWhere(userWhere) {
    const users = await User.findAll({
        where: userWhere,
        attributes: ["id"],
        raw: true,
    });
    if (users.length === 0) return [];
    const tokens = await UserFcmToken.findAll({
        where: { userId: users.map((u) => u.id) },
        attributes: ["token"],
        raw: true,
    });
    return tokens.map((t) => t.token).filter(Boolean);
}

/**
 * Fetch all currently-registered FCM tokens for admin users.
 * Swallows errors and returns `[]` so callers (e.g. topic subscription on
 * startup) don't blow up if the DB is briefly unavailable.
 */
async function getAdminFcmTokens() {
    try {
        return await getFcmTokensForUsersWhere({ role: "admin" });
    } catch (error) {
        Logger.error("Error fetching admin FCM tokens:", error);
        return [];
    }
}

module.exports = {
    registerFcmToken,
    unregisterFcmToken,
    unregisterFcmTokenForUser,
    unregisterAllFcmTokensForUser,
    getUserFcmTokens,
    getFcmTokensForUsersWhere,
    getAdminFcmTokens,
    sendFcmToUser,
    isInvalidFcmTokenError,
    FCM_DEFAULT_ALARM_PAYLOAD,
    FCM_CRITICAL_ALARM_PAYLOAD,
};
