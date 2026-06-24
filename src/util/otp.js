/**
 * Generate a 6-digit numeric OTP as a string.
 * @returns {string} e.g. "493812"
 */
function generateOtp() {
    return Math.floor(100000 + Math.random() * 900000).toString();
}

module.exports = { generateOtp };
