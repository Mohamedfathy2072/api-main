const jwt = require("jsonwebtoken");
const Logger = require("./logger");
const UserToken = require("../models/userToken");

const JWT_SECRET = process.env.JWT_SECRET;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "5400h";

if (!JWT_SECRET) {
    throw new Error("JWT_SECRET env var is required");
}

/**
 * Sign a new JWT and persist it in user_tokens. Returns the token string.
 * One session per call — we support multiple concurrent sessions per user,
 * so existing tokens are left alone.
 *
 * @param {number} userId
 * @returns {Promise<string>}
 */
async function registerUserToken(userId) {
    const token = jwt.sign({ userId }, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN });
    await UserToken.create({ userId, token });
    return token;
}

/**
 * Unregister a specific session (logout one device).
 */
async function unregisterUserToken(token) {
    if (!token) return;
    try {
        await UserToken.destroy({ where: { token } });
    } catch (error) {
        Logger.error("unregisterUserToken failed:", error);
    }
}

/**
 * Unregister every session for a user (force-logout everywhere — used when
 * blocking an account).
 */
async function unregisterAllUserTokensForUser(userId) {
    if (!userId) return;
    try {
        await UserToken.destroy({ where: { userId } });
    } catch (error) {
        Logger.error("unregisterAllUserTokensForUser failed:", error);
    }
}

/**
 * Verify a JWT and return the decoded payload, or null if invalid/expired.
 * Does NOT check user_tokens — for that, use getUserByToken() in util/auth.
 */
function verifyUserToken(token) {
    if (!token) return null;
    try {
        return jwt.verify(token, JWT_SECRET);
    } catch {
        return null;
    }
}

module.exports = {
    registerUserToken,
    unregisterUserToken,
    unregisterAllUserTokensForUser,
    verifyUserToken,
    JWT_SECRET,
    JWT_EXPIRES_IN,
};
