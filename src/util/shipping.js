const { Op } = require("sequelize");
const Order = require("../models/order");
const City = require("../models/city");

/**
 * Calculate the shipping cost for an order, applying free delivery promotions.
 *
 * Priority:
 * 1. Vendor free delivery — vendor has it enabled and cart total meets the
 *    minimum spend threshold → shipping = 0 (checked first, no DB queries)
 * 2. City new user promo — city has it enabled and user has fewer non-cancelled
 *    orders in this city than the limit → shipping = 0
 * 3. After-N-orders reward — city has it enabled and user has exactly N
 *    non-cancelled orders (one-time free delivery for order N+1) → shipping = 0
 * 4. Otherwise — charge the area delivery cost
 *
 * @param {object} params
 * @param {number} params.userId - The ordering user's ID
 * @param {number} params.cityId - The vendor's city ID
 * @param {object} params.vendor - The Sequelize vendor instance (must expose free_delivery_enabled and free_delivery_limit)
 * @param {number} params.cartTotal - The cart subtotal
 * @param {number} params.areaDeliveryCost - The raw delivery cost from the area
 * @returns {Promise<number>} The final shipping cost (0 if any promo applies)
 */
async function calculateShippingCost({ userId, cityId, vendor, cartTotal, areaDeliveryCost }) {
    // 1. Vendor free delivery (no DB queries needed — check first)
    if (vendor.free_delivery_enabled && +vendor.free_delivery_limit <= +cartTotal) {
        return 0;
    }

    // 2 & 3 require city lookup — skip if no cityId
    const city = cityId ? await City.findByPk(cityId) : null;

    if (city && (city.new_user_free_delivery_enabled || city.free_delivery_after_n_orders_enabled)) {
        const userOrdersInCity = await Order.count({
            where: {
                userId: userId,
                cityId: cityId,
                status: { [Op.notIn]: ["cancel", "deleted"] },
            },
        });

        // 2. City new user promo
        if (
            city.new_user_free_delivery_enabled &&
            userOrdersInCity < +city.new_user_free_delivery_order_limit
        ) {
            return 0;
        }

        // 3. After-N-orders reward (one-time: order N+1 is free)
        if (
            city.free_delivery_after_n_orders_enabled &&
            +city.free_delivery_after_n_orders_count > 0 &&
            userOrdersInCity === +city.free_delivery_after_n_orders_count
        ) {
            return 0;
        }
    }

    // 4. No promo applies
    return +areaDeliveryCost;
}

module.exports = { calculateShippingCost };
