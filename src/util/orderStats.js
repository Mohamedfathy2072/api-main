const { Op, col, fn } = require("sequelize");
const Order = require("../models/order");
const { getStartOfMonthAgo } = require("./time");

/**
 * Aggregate the last 12 months of order totals for a given city/vendor.
 * Returns a map keyed by "YYYY-M" → { total, shipping }.
 *
 * @param {number|string|null} cityId   optional city filter
 * @param {number|string|null} vendorId optional vendor filter
 */
async function getMonthlySales(cityId, vendorId) {
    const startDate = getStartOfMonthAgo(11);

    const where = {
        createdAt: {
            [Op.gte]: startDate,
        },
    };

    if (cityId) {
        where.cityId = +cityId;
    }

    if (vendorId) {
        where.vendorId = +vendorId;
    }

    const result = await Order.findAll({
        attributes: [
            [fn("YEAR", col("createdAt")), "year"],
            [fn("MONTH", col("createdAt")), "month"],
            [fn("SUM", col("total")), "total"],
            [fn("SUM", col("shipping")), "shipping"],
        ],
        where,
        group: [fn("YEAR", col("createdAt")), fn("MONTH", col("createdAt"))],
        order: [
            [fn("YEAR", col("createdAt")), "ASC"],
            [fn("MONTH", col("createdAt")), "ASC"],
        ],
        raw: true,
    });

    return result.reduce((acc, row) => {
        const monthKey = `${row.year}-${row.month}`;
        acc[monthKey] = {
            total: parseFloat(row.total) || 0,
            shipping: parseInt(row.shipping) || 0,
        };
        return acc;
    }, {});
}

module.exports = { getMonthlySales };
