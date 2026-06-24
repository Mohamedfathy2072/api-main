const Cart = require("../models/cart");
const CartProduct = require("../models/cartProduct");
const Product = require("../models/product");
const Option = require("../models/option");
const { Op } = require("sequelize");
const CartProductOption = require("../models/cartProductOption");
const ProductImage = require("../models/productImage");
const Logger = require("../util/logger");
const Vendor = require("../models/vendor");
const User = require("../models/user");
const { verifyUserToken } = require("../util/userTokens");
const { findMatchingCartProduct } = require("../util/cartProducts");

exports.getUserCart = async (req, res) => {
    try {
        const token = req.headers.authorization.split(" ")[1]; // get token from Authorization header

        const decodedToken = verifyUserToken(token);

        const [cart] = await Cart.findOrCreate({
            where: { userId: decodedToken.userId },
            include: [
                {
                    model: CartProduct,
                    required: false,
                    include: [
                        {
                            model: Product,
                            include: [
                                {
                                    model: ProductImage,
                                    attributes: ["id", "image"],
                                },
                                {
                                    model: User,
                                    attributes: ["id"],
                                    include: [
                                        {
                                            model: Vendor,
                                            attributes: ["free_delivery_enabled", "free_delivery_limit"],
                                        },
                                    ],
                                },
                            ],
                        },
                        Option,
                    ],
                    where: { ordered: false },
                },
            ],
            defaults: {
                userId: decodedToken.userId,
            },
        });

        return res.status(200).json({ message: "success", cart });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.addToCart = async (req, res) => {
    const { productId, quantity, notes, options } = req.body;
    try {
        let subtotal = 0;

        let total = 0;

        const token = req.headers.authorization.split(" ")[1]; // get token from Authorization header

        const decodedToken = verifyUserToken(token);

        const [cart] = await Cart.findOrCreate({
            where: { userId: decodedToken.userId },
            defaults: {
                userId: decodedToken.userId,
            },
        });

        const product = await Product.findByPk(productId);

        if (!product) {
            return res.status(404).json({ message: "product not found" });
        }

        const cartProducts = await CartProduct.findAll({
            where: {
                ordered: false,
                cartId: cart.id,
            },
            include: [Product],
        });
        // calculate shipping cost
        for (const e of cartProducts) {
            if (+e.product.vendorId !== +product.vendorId) {
                return res.status(400).json({ message: "لا يمكنك طلب طلبيه بأكثر من مطعم في نفس الطلبيه" });
            }
        }
        if (product.isOffer) {
            subtotal += Number(product.offerPrice); // Convert explicitly to a number
        } else {
            subtotal += Number(product.price); // Convert explicitly to a number
        }

        let optionsRes = [];
        if (options) {
            optionsRes = await Option.findAll({
                where: { id: { [Op.in]: options } },
            });
            for (const option of optionsRes) {
                subtotal = subtotal + +option.value;
            }
        }

        total = total + quantity * subtotal;

        // Check if an identical item (same product, notes, and options) already exists in cart
        const existingCartProduct = await findMatchingCartProduct(cart.id, productId, notes, options);

        let cartProduct;
        let cartProductOption = [];

        if (existingCartProduct) {
            // Merge: increment quantity and update totals
            existingCartProduct.quantity = +existingCartProduct.quantity + +quantity;
            existingCartProduct.total = +existingCartProduct.quantity * +existingCartProduct.subtotal;
            await existingCartProduct.save();
            cartProduct = existingCartProduct;
        } else {
            // Create new cart product
            cartProduct = await CartProduct.create({
                quantity,
                productId,
                notes: notes || "",
                subtotal,
                total,
                cartId: cart.id,
                vendorId: product.vendorId,
            });

            cartProductOption = await CartProductOption.bulkCreate(
                optionsRes?.map((option) => {
                    return {
                        optionId: option.id,
                        cartProductId: cartProduct.id,
                    };
                }),
            );
        }

        cart.total = +cart.total + total;
        cart.total_quantity = +cart.total_quantity + +quantity;

        await cart.save();

        return res.status(201).json({ message: "success", cart, cartProduct, cartProductOption });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.addToCartV2 = async (req, res) => {
    const { productId, items } = req.body;

    try {
        const token = req.headers.authorization.split(" ")[1];
        const decodedToken = verifyUserToken(token);

        const [cart] = await Cart.findOrCreate({
            where: { userId: decodedToken.userId },
            defaults: { userId: decodedToken.userId },
        });

        const product = await Product.findByPk(productId);
        if (!product) {
            return res.status(404).json({ message: "product not found" });
        }

        // ✅ Check same vendor
        const existing = await CartProduct.findAll({
            where: { ordered: false, cartId: cart.id },
            include: [Product],
        });

        for (const cp of existing) {
            if (+cp.product.vendorId !== +product.vendorId) {
                return res.status(400).json({
                    message: "لا يمكنك الطلب من أكثر من مطعم في نفس الطلب",
                });
            }
        }

        let cartTotalIncrease = 0;
        let cartQuantityIncrease = 0;

        // 🔥 Create ONE cart product per unique item, merge duplicates
        for (const item of items) {
            let subtotal = product.isOffer ? Number(product.offerPrice) : Number(product.price);

            const optionsRes = await Option.findAll({
                where: { id: { [Op.in]: item.options } },
            });

            // calculate options price
            for (const option of optionsRes) {
                subtotal += Number(option.value);
            }

            // Check if an identical item already exists in cart (including items created earlier in this loop)
            const existingCartProduct = await findMatchingCartProduct(
                cart.id,
                productId,
                item.notes || "",
                item.options,
            );

            if (existingCartProduct) {
                // Merge: increment quantity
                existingCartProduct.quantity = +existingCartProduct.quantity + 1;
                existingCartProduct.total = +existingCartProduct.quantity * +existingCartProduct.subtotal;
                await existingCartProduct.save();
            } else {
                const cartProduct = await CartProduct.create({
                    productId,
                    quantity: 1,
                    notes: item.notes || "",
                    subtotal,
                    total: subtotal,
                    cartId: cart.id,
                    vendorId: product.vendorId,
                });

                // save options
                await CartProductOption.bulkCreate(
                    item.options.map((opt) => ({
                        cartProductId: cartProduct.id,
                        optionId: opt,
                    })),
                );
            }

            cartTotalIncrease += subtotal;
            cartQuantityIncrease += 1;
        }

        cart.total = Number(cart.total) + cartTotalIncrease;
        cart.total_quantity = +cart.total_quantity + cartQuantityIncrease;
        await cart.save();

        return res.status(201).json({
            message: "success",
            cart,
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.updateCartProduct = async (req, res) => {
    const { quantity } = req.body;
    const { id } = req.params;

    try {
        const token = req.headers.authorization.split(" ")[1]; // get token from Authorization header

        const decodedToken = verifyUserToken(token);

        const cart = await Cart.findOne({ where: { userId: decodedToken.userId } });

        const cartProduct = await CartProduct.findByPk(id);

        const oldTotal = +cartProduct.total;

        const oldQuantity = +cartProduct.quantity;

        cartProduct.total = +quantity * +cartProduct.subtotal;

        cartProduct.quantity = quantity;

        await cartProduct.save();

        cart.total = +cart.total + cartProduct.total - oldTotal;

        cart.total_quantity = +cart.total_quantity + +quantity - oldQuantity;

        await cart.save();

        return res.status(200).json({ message: "success" });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.deleteCartProduct = async (req, res) => {
    const { id } = req.params;

    try {
        const token = req.headers.authorization.split(" ")[1]; // get token from Authorization header

        const decodedToken = verifyUserToken(token);

        const cart = await Cart.findOne({ where: { userId: decodedToken.userId } });

        const cartProduct = await CartProduct.findByPk(id);

        if (!cart || !cartProduct) {
            return res.status(500).json({ message: "internal server error" });
        }
        cart.total = +cart.total - +cartProduct.total;

        cart.total_quantity = +cart.total_quantity - +cartProduct.quantity;

        await cart.save();

        CartProduct.destroy({ where: { id } }).then(() => res.json({ message: "cart product deleted" }));
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};
