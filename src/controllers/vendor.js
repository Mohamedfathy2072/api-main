const bcrypt = require("bcryptjs");
const { Op } = require("sequelize");

const { getPaginationParams } = require("../util/pagination");

//models===============================
const User = require("../models/user");
const Admin = require("../models/admin");
const Vendor = require("../models/vendor");
const Area = require("../models/area");
const Logger = require("../util/logger");
const { getUserByToken } = require("../util/auth");
const { registerUserToken } = require("../util/userTokens");
const { registerFcmToken } = require("../util/fcmTokens");
const VendorCategory = require("../models/VendorCategory");
const VendorCategories = require("../models/VendorCategories");
const City = require("../models/city");
const VendorWorkingHour = require("../models/vendorWorkingHour");
const sequelize = require("../util/database");
const { DAYS, isValidHHmm } = require("../util/time");
const { normalizePercentage } = require("../util/validation");

exports.login = async (req, res) => {
    const { key, password } = req.body;

    try {
        let user = null;

        if (key.includes("@")) {
            user = await User.findOne({
                where: { email: key, role: "vendor" },
                include: [Vendor, Area],
            });
        } else {
            user = await User.findOne({
                where: { phone: key, role: "vendor" },
                include: [Vendor],
            });
        }

        if (!user) {
            return res.status(404).json({ message: "user with this email not exist" });
        }

        if (!user.vendor) {
            return res.status(401).json({ error: "you are not vendor" });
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
                phone: user.phone,
                address: user.address,
                role: user.role,
                vendorId: user.vendor.id,
                description: user.vendor.description,
                status: user.vendor.status,
                direction: user.vendor.direction,
                distance: user.vendor.distance,
                delivery_time: user.vendor.delivery_time,
                free_delivery_enabled: user.vendor.free_delivery_enabled,
                free_delivery_limit: user.vendor.free_delivery_limit,
                order_percentage: user.vendor.order_percentage,
                image: user.image ? user.image : null,
                cover: user.vendor.cover ? user.vendor.cover : null,
                token,
                areas: user.areas,
            },
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.createVendor = async (req, res) => {
    const {
        name,
        email,
        phone,
        address,
        fcm,
        password,
        confirm_password,
        status,
        description,
        delivery_time,
        free_delivery_enabled,
        free_delivery_limit,
        direction,
        distance,
        categories,
        type,
        cityId,
    } = req.body;

    if (password !== confirm_password) {
        return res.status(400).json({ message: "passwords not matched" });
    }

    try {
        const hashedPassword = await bcrypt.hash(password, 12);
        const cover = req.files.find((file) => file.fieldname === "cover");
        const image = req.files.find((file) => file.fieldname === "image");

        const user = await User.create({
            name,
            email,
            phone,
            address,
            image: image ? image.location : null,
            role: "vendor",
            password: hashedPassword,
            cityId,
        });
        const vendor = await Vendor.create({
            description,
            userId: user.id,
            cover: cover ? cover.location : null,
            status,
            free_delivery_enabled,
            free_delivery_limit,
            order_percentage: req.body.order_percentage ?? null,
            delivery_time,
            direction,
            distance,
            type,
        });

        if (categories) {
            categories.forEach(async (category) => {
                await VendorCategories.create({
                    vendorId: vendor.id,
                    vendorCategoryId: category,
                });
            });
        }

        if (fcm) {
            await registerFcmToken(user.id, fcm);
        }

        const token = await registerUserToken(user.id);

        return res.status(201).json({
            message: "vendor created",
            user: {
                id: user.id,
                name,
                email,
                address,
                phone,
                description,
                image: user.image ? user.image : null,
                cover: vendor.cover ? vendor.cover : null,
                token,
                status,
                direction,
                distance,
                free_delivery_enabled,
                free_delivery_limit,
                order_percentage: vendor.order_percentage,
                delivery_time,
                role: "vendor",
            },
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.getAllVendors = async (req, res) => {
    let { cityId } = req.query;
    const { areaId, cart, name } = req.query;
    const token = req.headers.authorization ? req.headers.authorization.split(" ")[1] : undefined; // get token from Authorization header

    if (token) {
        const user = await getUserByToken(token, [{ model: Admin }]);

        if (user && user?.admin && !user.admin?.super_admin) {
            cityId = user.cityId;
        }
    }

    try {
        // page absent = old mobile app → return up to COMPAT_MAX results.
        const { limit, offset } = getPaginationParams(req.query);

        const filters = {};
        filters.role = "vendor";
        filters.active = true;

        if (cityId) {
            filters.cityId = cityId;
        }

        if (cart) {
            filters.email = cart;
        }

        if (name) {
            filters.name = { [Op.like]: `%${name}%` };
        }

        const users = await User.findAll({
            limit: limit,
            offset: offset,
            where: filters,
            include: [
                { model: Vendor, include: [VendorCategory] },
                { model: Area, where: areaId ? { id: +areaId } : undefined },
                City,
            ],
            attributes: { exclude: ["password"] },
        });

        const count = await User.count({
            where: filters,
        }); // Get total number of admins

        const results = users.map((user) => {
            const { id, name, email, phone, address } = user;

            return {
                id,
                name,
                email,
                phone,
                address,
                city: user.city,
                cityId: user.cityId,
                status: user.vendor ? user.vendor?.status : "opened",
                role: "vendor",
                description: user.vendor.description,
                direction: user.vendor.direction,
                distance: user.vendor.distance,
                type: user.vendor.type,
                delivery_time: user.vendor.delivery_time,
                free_delivery_enabled: user.vendor.free_delivery_enabled,
                free_delivery_limit: user.vendor.free_delivery_limit,
                order_percentage: user.vendor.order_percentage,
                image: user.image,
                cover: user.vendor.cover,
                areas: user.areas,
                vendorCategories: user.vendor.vendor_categories,
                vendorId: user.vendor.id,
                // Reviews aggregates — see talabatk-data/plans/
                // reviews-and-ratings/mobile-api-contract.md
                // §"Augmented existing endpoints". null when count=0
                // so the UI distinguishes "no reviews yet" from any value.
                ratingAvg:
                    user.vendor.rating_avg !== null && user.vendor.rating_avg !== undefined
                        ? Number(user.vendor.rating_avg)
                        : null,
                ratingCount: user.vendor.rating_count ?? 0,
            };
        });

        const numOfPages = Math.ceil(count / limit);

        return res.status(200).json({ count: count, pages: numOfPages, results: results });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.getVendor = async (req, res) => {
    try {
        const users = await User.findAll({
            where: {
                role: "vendor",
                id: req.params.id,
            },
            include: [{ model: Vendor, include: [VendorCategory] }, Area, City],
            attributes: { exclude: ["password"] },
        });

        const results = users.map((user) => {
            const { id, name, email, phone, address } = user;

            return {
                id,
                name,
                email,
                phone,
                address,
                status: user.vendor.status,
                city: user.city,
                role: "vendor",
                vendorId: user.vendor.id,
                description: user.vendor.description,
                direction: user.vendor.direction,
                distance: user.vendor.distance,
                delivery_time: user.vendor.delivery_time,
                type: user.vendor.type,
                free_delivery_enabled: user.vendor.free_delivery_enabled,
                free_delivery_limit: user.vendor.free_delivery_limit,
                order_percentage: user.vendor.order_percentage,
                image: user.image,
                cover: user.vendor.cover,
                areas: user.areas,
                vendorCategories: user.vendor.vendor_categories,
                // Reviews aggregates — see talabatk-data/plans/
                // reviews-and-ratings/mobile-api-contract.md.
                ratingAvg:
                    user.vendor.rating_avg !== null && user.vendor.rating_avg !== undefined
                        ? Number(user.vendor.rating_avg)
                        : null,
                ratingCount: user.vendor.rating_count ?? 0,
            };
        });

        return res.status(200).json({ results: results[0] });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

/**
 * Updates vendor profile fields and optionally replaces category links in one request.
 * `replaceCategories=true` forces a full category sync so inline multi-select edits can also clear all categories.
 */
exports.editVendor = async (req, res) => {
    const { id, password, confirm_password, categories, replaceCategories } = req.body;

    const token = req.headers.authorization ? req.headers.authorization.split(" ")[1] : undefined;

    try {
        let vendor = null;
        const cover = req.files.find((file) => file.fieldname === "cover");
        const image = req.files.find((file) => file.fieldname === "image");
        if (id) {
            vendor = await User.findByPk(id, {
                include: [Vendor, Area],
            });
        } else {
            vendor = await getUserByToken(token, [Vendor, Area]);
        }

        if (!vendor) {
            return res.status(404).json({ message: "notfound" });
        }
        if (password) {
            if (password !== confirm_password) {
                return res.status(400).json({ error: "password not matched" });
            }
            const hashedPassword = await bcrypt.hash(password, 12);

            vendor.password = hashedPassword;

            req.body.password = hashedPassword;
        }
        // Check if email or phone exists and belongs to someone else
        const { phone } = req.body;
        if (phone && phone !== vendor.phone && (await User.findOne({ where: { phone } }))) {
            return res.status(400).json({ message: "phone number already exist" });
        }

        const updatedVendor = await vendor.update(req.body);

        if (image) {
            await vendor.update({
                image: image.location,
            });
        }

        if (cover) {
            await vendor.vendor.update({ cover: cover.location });
        }

        if (replaceCategories === "true") {
            await VendorCategories.destroy({ where: { vendorId: vendor.vendor.id } });
            const normalizedCategories = Array.isArray(categories)
                ? categories
                : categories
                  ? [categories]
                  : [];

            for (const category of normalizedCategories) {
                await VendorCategories.create({
                    vendorId: vendor.vendor.id,
                    vendorCategoryId: category,
                });
            }
        }

        const vendorUpdateData = { ...req.body };
        if (req.body.status === "close") {
            // Admin is manually closing the vendor — record the timestamp so the
            // cron won't reopen it until the next scheduled open period.
            vendorUpdateData.forcedClosedAt = new Date();
            vendorUpdateData.forcedOpenAt = null;
        } else if (req.body.status === "open") {
            // Admin is manually opening the vendor — record the timestamp so the
            // cron won't close it until the scheduled open window is reached.
            vendorUpdateData.forcedOpenAt = new Date();
            vendorUpdateData.forcedClosedAt = null;
        } else if (req.body.status) {
            // busy/soon — clear both force locks.
            vendorUpdateData.forcedClosedAt = null;
            vendorUpdateData.forcedOpenAt = null;
        }

        await vendor.vendor.update(vendorUpdateData);

        return res.status(200).json(updatedVendor);
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.updateOrderPercentage = async (req, res) => {
    const orderPercentage = normalizePercentage(req.body.order_percentage);

    if (Number.isNaN(orderPercentage)) {
        return res.status(400).json({ message: "order_percentage must be between 0 and 100" });
    }

    try {
        const vendor = await Vendor.findOne({
            where: { userId: +req.params.userId },
        });

        if (!vendor) {
            return res.status(404).json({ message: "vendor not found" });
        }

        await vendor.update({
            order_percentage: orderPercentage,
        });

        return res.status(200).json({
            message: "order percentage updated",
            userId: +req.params.userId,
            order_percentage: vendor.order_percentage,
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

/**
 * Sets weekly schedule in bulk for multiple vendors.
 * Each day in the schedule object can be:
 *   - `{ openTime, closeTime }` — set working hours (cron-managed)
 *   - `{ isClosed: true }` — explicitly closed that day
 *   - `{ remove: true }` — delete the row, returning the day to admin-managed
 *
 * @route POST /vendor/weekly-schedule-bulk
 */
exports.setWeeklyScheduleBulk = async (req, res) => {
    const { vendorIds, schedule } = req.body;

    if (!Array.isArray(vendorIds) || vendorIds.length === 0) {
        return res.status(400).json({ message: "vendorIds required" });
    }
    const rows = [];
    const daysToRemove = [];
    for (const day of Object.keys(schedule || {})) {
        if (!DAYS.includes(day)) {
            return res.status(400).json({ message: `Invalid day: ${day}` });
        }

        const d = schedule[day];

        // Remove: collect days to delete from all vendors
        if (d?.remove) {
            daysToRemove.push(day);
            continue;
        }
        if (d?.isClosed) {
            continue;
        }
        const openTime = d?.openTime || null;
        const closeTime = d?.closeTime || null;
        if (openTime && !isValidHHmm(openTime)) {
            return res.status(400).json({
                message: `Invalid time for ${day} (HH:mm required)`,
            });
        }
        if (closeTime && !isValidHHmm(closeTime)) {
            return res.status(400).json({
                message: `Invalid time for ${day} (HH:mm required)`,
            });
        }
        if (openTime && closeTime && openTime === closeTime) {
            return res.status(400).json({
                message: `openTime and closeTime cannot be the same for ${day}`,
            });
        }
    }
    const t = await sequelize.transaction();
    try {
        for (const vendorId of vendorIds) {
            for (const day of DAYS) {
                if (!schedule[day] || schedule[day].remove) continue;
                rows.push({
                    vendorId,
                    day,
                    isClosed: schedule[day].isClosed === true,
                    openTime: schedule[day].openTime || null,
                    closeTime: schedule[day].closeTime || null,
                });
            }
        }

        if (rows.length > 0) {
            await VendorWorkingHour.bulkCreate(rows, {
                updateOnDuplicate: ["openTime", "closeTime", "isClosed"],
                transaction: t,
            });
        }

        if (daysToRemove.length > 0) {
            await VendorWorkingHour.destroy({
                where: {
                    vendorId: { [Op.in]: vendorIds },
                    day: { [Op.in]: daysToRemove },
                },
                transaction: t,
            });
        }

        await t.commit();
        res.json({
            message: "Weekly schedule updated (MySQL)",
            vendors: vendorIds.length,
            records: rows.length,
            removed: daysToRemove.length * vendorIds.length,
        });
    } catch (err) {
        await t.rollback();
        Logger.error(err);
        res.status(500).json({ message: "Database error", error: err.message });
    }
};

/**
 * Updates the weekly schedule for a single vendor.
 * Each day in the schedule object can be:
 *   - `{ openTime, closeTime }` — set working hours (cron-managed)
 *   - `{ isClosed: true }` — explicitly closed that day
 *   - `{ remove: true }` — delete the row, returning the day to admin-managed
 *
 * @route PUT /vendor/weekly-schedule/:id
 */
exports.updateVendorSchedule = async (req, res) => {
    const vendorId = Number(req.params.id);
    const { schedule } = req.body;
    const rows = [];
    const daysToRemove = [];

    try {
        for (const day of Object.keys(schedule)) {
            if (!DAYS.includes(day)) {
                return res.status(400).json({ message: `Invalid day: ${day}` });
            }

            const d = schedule[day];

            // Remove: delete the DB row so the day becomes admin-managed
            if (d?.remove) {
                daysToRemove.push(day);
                continue;
            }
            const openTime = d?.openTime || null;
            const closeTime = d?.closeTime || null;
            if (!d?.isClosed) {
                if (openTime && !isValidHHmm(openTime)) {
                    return res.status(400).json({
                        message: `Invalid time for ${day} (HH:mm required)`,
                    });
                }
                if (closeTime && !isValidHHmm(closeTime)) {
                    return res.status(400).json({
                        message: `Invalid time for ${day} (HH:mm required)`,
                    });
                }
                if (openTime && closeTime && openTime === closeTime) {
                    return res.status(400).json({
                        message: `openTime and closeTime cannot be the same for ${day}`,
                    });
                }
            }
            rows.push({
                vendorId,
                day,
                isClosed: d.isClosed === true,
                openTime,
                closeTime,
            });
        }

        if (rows.length > 0) {
            await VendorWorkingHour.bulkCreate(rows, {
                updateOnDuplicate: ["openTime", "closeTime", "isClosed"],
            });
        }

        if (daysToRemove.length > 0) {
            await VendorWorkingHour.destroy({
                where: { vendorId, day: { [Op.in]: daysToRemove } },
            });
        }
        return res.json({ message: "Schedule updated" });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

// controller snippet
exports.getVendorSchedule = async (req, res) => {
    const vendorId = Number(req.params.id);

    try {
        const data = await VendorWorkingHour.findAll({
            where: { vendorId },
            order: [["day", "ASC"]],
        });
        return res.json({ vendorId, schedule: data });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

/**
 * Lightweight vendor list for dropdown menus.
 * Returns only the fields needed to render a <select>: id, name, cityId, vendorId.
 * No pagination — result set is intentionally small (only id/name per row).
 */
exports.getVendorsForDropdown = async (req, res) => {
    try {
        const { cityId } = req.query;
        const where = { role: "vendor", active: true };

        if (cityId) {
            where.cityId = cityId;
        }

        const users = await User.findAll({
            where,
            attributes: ["id", "name", "cityId"],
            include: [{ model: Vendor, attributes: ["id", "order_percentage"] }],
        });

        const results = users.map((u) => ({
            id: u.id,
            name: u.name,
            cityId: u.cityId,
            vendorId: u.vendor?.id ?? null,
            order_percentage: u.vendor?.order_percentage ?? null,
        }));

        return res.status(200).json({ results });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};
