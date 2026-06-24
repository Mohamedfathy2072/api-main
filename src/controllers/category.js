const Category = require("../models/category");
const Product = require("../models/product");
const ProductImage = require("../models/productImage");
const Vendor = require("../models/vendor");
const User = require("../models/user");
const Logger = require("../util/logger");
const Area = require("../models/area");
const { Sequelize } = require("sequelize");

const { getPaginationParams } = require("../util/pagination");

exports.createCategory = async (req, res, next) => {
    const { name, order, type } = req.body;

    try {
        const maxOrder = await Category.max("order");
        const category = await Category.create({
            name,
            order: order ? order : +maxOrder + 1,
            image: req.files[0] ? req.files[0].location : null,
            type: type ? type : "restaurant",
        });

        return res.status(201).json({ message: "Category created!", category });
    } catch (err) {
        if (!err.statusCode) {
            err.statusCode = 500;
        }
        next(err);
    }
};

exports.getAll = async (req, res, _next) => {
    const { size, page, type } = req.query;
    try {
        let categories = null;
        if (page) {
            const limit = size ? Number.parseInt(size) : 1000;
            const offset = size ? (Number.parseInt(page) - 1) * limit : 1000;

            categories = await Category.findAll({
                limit: limit,
                offset: offset,
                where: type
                    ? {
                          type: type,
                      }
                    : {},
                attributes: ["id", "order", "name", "image", "type"],
                order: [["order"]],
            });

            const count = await Category.count({
                where: type
                    ? {
                          type: type,
                      }
                    : {},
            }); // Get total number of products

            const numOfPages = Math.ceil(count / limit); // Calculate number of pages

            return res.status(200).json({
                count,
                pages: numOfPages,
                results: categories,
            });
        }
        categories = await Category.findAll({
            where: type
                ? {
                      type: type,
                  }
                : {},
            attributes: ["id", "order", "name", "image", "type"],
            order: [["order"]],
        });

        return res.status(200).json({
            results: categories,
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "فشل تعديل القسم" });
    }
};

exports.getOne = async (req, res) => {
    const { id } = req.params;

    Category.findByPk(id)
        .then((category) =>
            res.json({
                ...category.toJSON(),
                image: category.image ? category.image : null,
            }),
        )
        .catch((error) => res.status(400).json({ error }));
};

exports.editOne = async (req, res) => {
    const { id } = req.params;

    try {
        const category = await Category.findByPk(id);

        if (!category) {
            return res.status(404).json({ message: "Category not found" });
        }

        const { name, order, type } = req.body;
        const updates = {};
        if (name !== undefined) updates.name = name;
        if (order !== undefined) updates.order = order;
        if (type !== undefined) updates.type = type;
        if (req.files[0]) updates.image = req.files[0].location;

        await category.update(updates);

        return res.status(200).json({
            ...category.toJSON(),
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: error.message || "فشل تعديل القسم" });
    }
};

exports.getOneWithVendors = async (req, res) => {
    const { id } = req.params;

    try {
        // page absent = old mobile app → return up to COMPAT_MAX results.
        const { limit, offset } = getPaginationParams(req.query);

        const vendors = await User.findAll({
            limit: limit,
            offset: offset,
            attributes: ["id", "name", "image"],
            include: [
                {
                    model: Product,
                    where: {
                        categoryId: id,
                    },
                    include: [
                        {
                            model: ProductImage,
                            attributes: ["id", "image"],
                        },
                    ],
                },
                // Vendor join so we can surface the rating aggregates next
                // to each vendor user on the response.
                {
                    model: Vendor,
                    attributes: ["id", "rating_avg", "rating_count"],
                },
            ],
        });

        const count = await User.count({
            include: [
                {
                    model: Product,
                    where: { categoryId: id },
                    attributes: [],
                },
            ],
        });
        const numOfPages = Math.ceil(count / limit);

        const results = vendors.map((u) => {
            const json = u.toJSON();
            return {
                ...json,
                ratingAvg:
                    u.vendor?.rating_avg !== null && u.vendor?.rating_avg !== undefined
                        ? Number(u.vendor.rating_avg)
                        : null,
                ratingCount: u.vendor?.rating_count ?? 0,
            };
        });

        return res.status(200).json({ count, pages: numOfPages, results });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.getCategoryWithVendors = async (req, res) => {
    const { id } = req.params;
    const { areaId, cityId } = req.query;
    try {
        const vendors = await User.findAll({
            attributes: ["id", "name", "image", "email", "phone", "address"], // Exclude product attributes from results
            where: {
                active: true,
                ...(cityId && cityId !== "" ? { cityId: +cityId } : {}),
            },
            include: [
                {
                    model: Product,
                    attributes: [], // Exclude product attributes from results
                    where: {
                        categoryId: id,
                    },
                },
                {
                    model: Vendor,
                },
                {
                    model: Area,
                    where: areaId ? { id: +areaId } : {},
                },
            ],
        });

        const results = vendors.map((user) => {
            const { id, name, email, phone, address } = user;

            return {
                id,
                name,
                email,
                phone,
                address,
                status: user.vendor.status,
                role: "vendor",
                description: user.vendor.description,
                direction: user.vendor.direction,
                distance: user.vendor.distance,
                delivery_time: user.vendor.delivery_time,
                free_delivery_enabled: user.vendor.free_delivery_enabled,
                free_delivery_limit: user.vendor.free_delivery_limit,
                image: user.image,
                cover: user.vendor.cover,
                areas: user.areas,
                ratingAvg:
                    user.vendor.rating_avg !== null && user.vendor.rating_avg !== undefined
                        ? Number(user.vendor.rating_avg)
                        : null,
                ratingCount: user.vendor.rating_count ?? 0,
            };
        });

        return res.status(200).json({ count: vendors.length, results });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.deleteOne = async (req, res, _next) => {
    const { id } = req.params;

    Category.destroy({ where: { id } })
        .then(() => res.json({ message: "Category deleted" }))
        .catch((error) => res.status(400).json({ error }));
};

exports.getVendorCategories = async (req, res) => {
    const { vendorId, page, size } = req.query;

    try {
        let filter = {};
        const limit = Number.parseInt(size) || 1000;
        const offset = (Number.parseInt(page) - 1) * limit || 0;
        if (vendorId) {
            filter = { vendorId };
        }

        const categories = await Category.findAll({
            attributes: [
                "id",
                "name",
                "order",
                "image",
                [
                    Sequelize.literal(`(
          SELECT COUNT(*)
          FROM products AS p
          WHERE p.categoryId = category.id AND p.vendorId = ${vendorId}
        )`),
                    "totalProducts",
                ],
            ],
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
                            include: Vendor,
                        },
                    ],
                    where: filter,
                    order: [["order", "ASC"]],
                    limit: limit || 1000,
                    offset: offset || 0,
                },
            ],
            order: [["order"]],
        });

        const sortedCategories = categories
            .filter((c) => c.products.length > 0)
            .map((category) => {
                const sortedProducts = category.products.sort((a, b) => a.order - b.order);
                return {
                    ...category.toJSON(), // convert Sequelize model to plain object
                    products: sortedProducts,
                };
            });

        return res.status(200).json({ results: sortedCategories });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};
exports.getVendorCategories2 = async (req, res) => {
    const { vendorId, page, size } = req.query;

    try {
        let filter = {};
        const limit = Number.parseInt(size) || 1000;
        const offset = (Number.parseInt(page) - 1) * limit || 0;
        if (vendorId) {
            filter = { vendorId };
        }

        const categories = await Category.findAll({
            attributes: ["id", "name", "order", "image"],
            include: [
                {
                    model: Product,
                    where: filter,
                    order: [["order", "ASC"]],
                    include: [
                        {
                            model: ProductImage,
                            attributes: ["id", "image"],
                        },
                    ],
                    limit: limit || 1000,
                    offset: offset || 0,
                },
            ],
            order: [["order"]],
        });

        const sortedCategories = categories
            .filter((c) => c.products.length > 0)
            .map((category) => {
                const sortedProducts = category.products.sort((a, b) => a.order - b.order);
                return {
                    ...category.toJSON(), // convert Sequelize model to plain object
                    products: sortedProducts,
                };
            });

        return res.status(200).json({ results: sortedCategories });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};
