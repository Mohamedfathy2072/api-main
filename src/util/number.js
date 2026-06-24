/**
 * Coerce a value (e.g. a Sequelize SUM result that may be null or a string)
 * into a finite number, falling back to 0 if the value can't be represented.
 *
 * @param {*} value
 * @returns {number}
 */
function toFiniteNumberOrZero(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
}

module.exports = { toFiniteNumberOrZero };
