const bcrypt = require("bcryptjs");
const Logger = require("../util/logger");

//models===============================
const User = require("../models/user");
const Delivery = require("../models/delivery");
const DeliveryArea = require("../models/deliveryArea");
const { Op } = require("sequelize");
const { registerUserToken } = require("../util/userTokens");
const { registerFcmToken } = require("../util/fcmTokens");
const { normalizePercentage } = require("../util/validation");

exports.login = async (req, res) => {
    const { key, password } = req.body;

    try {
        let user = null;

        if (key.includes("@")) {
            user = await User.findOne({
                where: { email: key, role: "delivery" },
                include: [Delivery],
            });
        } else {
            user = await User.findOne({
                where: { phone: key, role: "delivery" },
                include: [Delivery],
            });
        }

        if (!user) {
            return res.status(404).json({ message: "user with this email not exist" });
        }

        if (!user.delivery) {
            return res.status(401).json({ error: "you are not delivery" });
        }

        const isEqual = await bcrypt.compare(password, user.password);

        if (!isEqual) {
            return res.status(401).json({ error: "password is not correct" });
        }

        if (req.body.fcm) {
            await registerFcmToken(user.id, req.body.fcm);
        }

        const token = await registerUserToken(user.id);

        return res.status(200).json({
            message: "login success",
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                active: user.active,
                phone: user.phone,
                role: user.role,
                cityId: user.cityId,
                shipping_percentage: user.delivery?.shipping_percentage ?? null,
                image: user.image ? user.image : null,
                token,
            },
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.createDelivery = async (req, res) => {
    const { name, email, phone, fcm, password, confirm_password, active, cityId, areas } = req.body;

    if (password !== confirm_password) {
        return res.status(400).json({ message: "passwords not matched" });
    }

    try {
        const hashedPassword = await bcrypt.hash(password, 12);

        const user = await User.create({
            name,
            email,
            phone,
            image: req.files[0] ? req.files[0].location : null,
            role: "delivery",
            password: hashedPassword,
            active,
            cityId,
        });

        const delivery = await Delivery.create({
            userId: user.id,
            shipping_percentage: req.body.shipping_percentage ?? null,
        });

        if (areas) {
            areas.forEach(async (area) => {
                await DeliveryArea.create({
                    deliveryId: delivery.id,
                    areaId: +area,
                });
            });
        }
        if (fcm) {
            await registerFcmToken(user.id, fcm);
        }

        const token = await registerUserToken(user.id);

        return res.status(201).json({
            message: "delivery created",
            user: {
                id: user.id,
                name,
                email,
                phone,
                image: user.image ? user.image : null,
                token,
                active,
                role: "delivery",
                cityId,
                shipping_percentage: delivery.shipping_percentage,
            },
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.addAreas = async (req, res) => {
    const { areas, deliveryIds } = req.body;
    try {
        if (!Array.isArray(deliveryIds) || deliveryIds.length === 0) {
            return res.status(400).json({ message: "vendorIds required" });
        }
        const rows = [];

        const deliveries = await Delivery.findAll({
            where: {
                userId: {
                    [Op.in]: deliveryIds,
                },
            },
            attributes: ["id"], // only what you need
            raw: true,
        });

        const deliveryIdsFromDB = deliveries.map((d) => d.id);
        Logger.info(deliveryIdsFromDB);

        await DeliveryArea.destroy({ where: { deliveryId: deliveryIdsFromDB } });

        for (const Id of deliveryIdsFromDB) {
            for (const area of areas) {
                rows.push({
                    deliveryId: Id,
                    areaId: +area,
                });
            }
        }

        await DeliveryArea.bulkCreate(rows);

        return res.json({
            message: "areas is updated success",
            vendors: deliveryIds.length,
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.getAllDeliveries = async (req, res) => {
    try {
        const users = await User.findAll({
            where: {
                role: "delivery",
            },
            include: [Delivery],
            attributes: { exclude: ["password"] },
        });

        const results = users.map((user) => {
            return {
                ...user.toJSON(),
                image: user.image ? user.image : null,
                shipping_percentage: user.delivery?.shipping_percentage ?? null,
            };
        });

        const count = await User.count({
            where: {
                role: "delivery",
            },
        }); // Get total number of admins

        return res.status(200).json({ count: count, results: results });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.updateShippingPercentage = async (req, res) => {
    const shippingPercentage = normalizePercentage(req.body.shipping_percentage);

    if (Number.isNaN(shippingPercentage)) {
        return res.status(400).json({ message: "shipping_percentage must be between 0 and 100" });
    }

    try {
        const delivery = await Delivery.findOne({
            where: { userId: +req.params.userId },
        });

        if (!delivery) {
            return res.status(404).json({ message: "delivery not found" });
        }

        await delivery.update({
            shipping_percentage: shippingPercentage,
        });

        return res.status(200).json({
            message: "shipping percentage updated",
            userId: +req.params.userId,
            shipping_percentage: delivery.shipping_percentage,
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};
