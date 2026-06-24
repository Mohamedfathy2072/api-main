const Logger = require("../util/logger");
const VendorCategory = require("../models/VendorCategory");
const Vendor = require("../models/vendor");
const User = require("../models/user");
const Alert = require("../models/alert");
const Area = require("../models/area");
const Product = require("../models/product");
const City = require("../models/city");

exports.createVendorCategory = async (req, res, next) => {
    const { name, order } = req.body;

    try {
        const maxOrder = await VendorCategory.max("order");
        const vendorCategory = await VendorCategory.create({
            name,
            order: order ? order : +maxOrder + 1,
            image: req.files[0] ? req.files[0].location : null,
        });

        return res.status(201).json({ message: "Vendor Category created!", vendorCategory });
    } catch (err) {
        if (!err.statusCode) {
            err.statusCode = 500;
        }
        next(err);
    }
};

// ! TODO: DELETE THIS FUNCTION ONCE MOBILE APP IS UPDATED
exports.getAll = async (req, res, _next) => {
    const { supermarket, categoryId, cityId, areaId } = req.query;
    try {
        const userIncludes = [];

        if (areaId) {
            userIncludes.push({
                model: Area,
                where: { id: +areaId },
            });
        }

        if (categoryId) {
            userIncludes.push({
                model: Product,
                attributes: [],
                where: { categoryId },
            });
        }

        let categories = await VendorCategory.findAll({
            attributes: ["id", "order", "name", "image"],
            include: [
                {
                    model: Vendor,
                    where: {
                        type: supermarket === "true" ? "supermarket" : "restaurant",
                    },
                    include: [
                        {
                            model: User,
                            where: {
                                active: true,
                                ...(cityId && cityId !== "" ? { cityId: +cityId } : {}),
                            },
                            include: userIncludes,
                        },
                    ],
                },
            ],
            order: [["order"]],
        });

        categories = categories
            .filter((c) => c.vendors.length > 0)
            .map((category) => {
                const vendors = category.vendors
                    .map((vendor) => {
                        return {
                            id: vendor.user?.id,
                            status: vendor.status,
                            name: vendor.user?.name,
                            image: vendor.user?.image,
                            email: vendor.user?.email,
                            phone: vendor.user?.phone,
                            address: vendor.user?.address,
                            role: "vendor",
                            vendorId: vendor.id,
                            description: vendor.description,
                            direction: vendor.direction,
                            distance: vendor.distance,
                            delivery_time: vendor.delivery_time,
                            free_delivery_enabled: vendor.free_delivery_enabled,
                            free_delivery_limit: vendor.free_delivery_limit,
                            cover: vendor.cover,
                            areas: vendor.user?.areas,
                            ratingAvg:
                                vendor.rating_avg !== null && vendor.rating_avg !== undefined
                                    ? Number(vendor.rating_avg)
                                    : null,
                            ratingCount: vendor.rating_count ?? 0,
                        };
                    })
                    .sort((a, b) => {
                        // "open" first, others after
                        if (a.status === "open" && b.status !== "open") return -1;
                        if (a.status !== "open" && b.status === "open") return 1;
                        return 0;
                    });

                return {
                    ...category.toJSON(),
                    vendors,
                };
            });

        const alert = await Alert.findOne({
            attributes: ["content", "active"],
            where: {
                name: "alert",
            },
            include: [City],
        });

        const banner = await Alert.findOne({
            attributes: ["content", "status", "image", "discription"],
            where: {
                name: "banner",
            },
            include: [City],
        });

        const app_status = await Alert.findOne({
            attributes: ["content", "active"],
            where: {
                name: "app_status",
            },
            include: [City],
        });

        return res.status(200).json({ results: categories, app_status, alert, banner });
    } catch (error) {
        Logger.info(error);
        return res.status(500).json({ message: "error" });
    }
};

exports.getAll2 = async (req, res, _next) => {
    const { supermarket, cityId, areaId, cart } = req.query;

    try {
        const filters = {};
        filters.active = true;
        if (cityId) {
            filters.cityId = cityId;
        }

        if (cart) {
            filters.email = cart;
        }

        let categories = await VendorCategory.findAll({
            attributes: ["id", "order", "name", "image"],
            include: [
                {
                    model: Vendor,
                    where: {
                        type: supermarket === "true" ? "supermarket" : "restaurant",
                    },
                    include: [
                        {
                            model: User,
                            where: filters,
                            include: [
                                {
                                    model: Area,
                                    attributes: ["id"],
                                    where: areaId ? { id: +areaId } : {},
                                },
                            ],
                        },
                    ],
                },
            ],
            order: [["order"]],
        });

        categories = categories
            .filter((c) => c.vendors.length > 0)
            .map((category) => {
                const vendors = category.vendors
                    .map((vendor) => {
                        return {
                            id: vendor.user?.id,
                            status: vendor.status,
                            name: vendor.user?.name,
                            image: vendor.user?.image,
                            email: vendor.user?.email,
                            phone: vendor.user?.phone,
                            address: vendor.user?.address,
                            role: "vendor",
                            vendorId: vendor.id,
                            description: vendor.description,
                            direction: vendor.direction,
                            distance: vendor.distance,
                            delivery_time: vendor.delivery_time,
                            free_delivery_enabled: vendor.free_delivery_enabled,
                            free_delivery_limit: vendor.free_delivery_limit,
                            cover: vendor.cover,
                            areas: vendor.user?.areas,
                            ratingAvg:
                                vendor.rating_avg !== null && vendor.rating_avg !== undefined
                                    ? Number(vendor.rating_avg)
                                    : null,
                            ratingCount: vendor.rating_count ?? 0,
                        };
                    })
                    .sort((a, b) => {
                        // "open" first, others after
                        if (a.status === "open" && b.status !== "open") return -1;
                        if (a.status !== "open" && b.status === "open") return 1;
                        return 0;
                    });

                return {
                    ...category.toJSON(),
                    vendors,
                };
            });

        return res.status(200).json({ results: categories });
    } catch (error) {
        Logger.info(error);
        return res.status(500).json({ message: "error" });
    }
};
exports.getAllForAdmin = async (req, res, _next) => {
    try {
        const categories = await VendorCategory.findAll({
            attributes: ["id", "order", "name", "image"],
            order: [["order"]],
        });

        return res.status(200).json({ results: categories });
    } catch (error) {
        Logger.info(error);
        return res.status(500).json({ message: "error" });
    }
};
exports.getOne = async (req, res) => {
    const { id } = req.params;

    VendorCategory.findByPk(id, {
        include: [
            {
                model: Vendor,
                attributes: ["id", "status"],
                include: { model: User, attributes: ["id", "name", "image"] },
            },
        ],
    })
        .then((VendorCategory) =>
            res.json({
                ...VendorCategory.toJSON(),
                image: VendorCategory.image ? VendorCategory.image : null,
            }),
        )
        .catch((error) => res.status(400).json({ error }));
};

exports.editOne = async (req, res) => {
    const { id } = req.params;

    try {
        const vendorCategory = await VendorCategory.findByPk(id);

        await vendorCategory.update(req.body);

        if (req.files[0]) {
            await vendorCategory.update({
                image: req.files[0].location,
            });
        }

        return res.status(200).json({
            ...vendorCategory.toJSON(),
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.deleteOne = async (req, res, _next) => {
    const { id } = req.params;

    VendorCategory.destroy({ where: { id } })
        .then(() => res.json({ message: "VendorCategory deleted" }))
        .catch((error) => res.status(400).json({ error }));
};
