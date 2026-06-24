const CartProduct = require("../models/cartProduct");
const Option = require("../models/option");

/**
 * Find an existing CartProduct in the cart that has the same product, notes,
 * and exact same set of options. Returns the matching CartProduct or null.
 */
async function findMatchingCartProduct(cartId, productId, notes, optionIds) {
    const existingCartProducts = await CartProduct.findAll({
        where: {
            cartId,
            productId,
            ordered: false,
            notes: notes || "",
        },
        include: [Option],
    });

    const sortedNewOptions = [...(optionIds || [])].map(Number).sort((a, b) => a - b);

    for (const cp of existingCartProducts) {
        const existingOptionIds = cp.options.map((o) => o.id).sort((a, b) => a - b);

        if (existingOptionIds.length !== sortedNewOptions.length) continue;

        const isSame = existingOptionIds.every((id, index) => id === sortedNewOptions[index]);

        if (isSame) return cp;
    }

    return null;
}

module.exports = { findMatchingCartProduct };
