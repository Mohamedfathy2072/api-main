const User = require("../models/user");
const UserToken = require("../models/userToken");

/**
 * Safely extract the Bearer token from the Authorization header.
 *
 * @param {import("express").Request} req
 * @returns {string | undefined}
 */
function getTokenFromRequest(req) {
    return req.headers.authorization?.split(" ")[1];
}

/**
 * Look up the User who owns this token, via the user_tokens table.
 * Supports multiple concurrent sessions per user.
 *
 * @param {string | undefined} token
 * @param {import("sequelize").IncludeOptions[]} includes - additional models to eager-load on the User
 * @returns {Promise<import("sequelize").Model | null>}
 */
async function getUserByToken(token, includes = []) {
    if (!token) return null;
    return User.findOne({
        include: [{ model: UserToken, where: { token }, required: true, attributes: [] }, ...includes],
        attributes: { exclude: ["password"] },
    });
}

module.exports = { getTokenFromRequest, getUserByToken };
