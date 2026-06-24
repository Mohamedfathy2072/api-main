/**
 * Coerce a user-supplied percentage field to a valid 0–100 number.
 *
 *  - Empty string / null / undefined → null (treat as "not set")
 *  - Non-numeric or out-of-range (< 0 or > 100) → NaN (caller should reject)
 *  - Finite numeric value in range → the numeric value
 *
 * @param {string|number|null|undefined} value
 * @returns {number|null}  null for "not set", NaN for invalid, number otherwise.
 */
function normalizePercentage(value) {
    if (value === "" || value === null || typeof value === "undefined") {
        return null;
    }

    const numericValue = Number(value);

    if (!Number.isFinite(numericValue) || numericValue < 0 || numericValue > 100) {
        return Number.NaN;
    }

    return Number(numericValue.toFixed(2));
}

module.exports = { normalizePercentage };
