const bcrypt = require("bcryptjs");
//models===================
const User = require("../models/user");
const Vendor = require("../models/vendor");
const Admin = require("../models/admin");
const Otp = require("../models/otps");
const AdminRole = require("../models/adminRole");
const { Op } = require("sequelize");
const Logger = require("../util/logger");
const { getTokenFromRequest, getUserByToken } = require("../util/auth");
const {
    registerUserToken,
    unregisterUserToken,
    unregisterAllUserTokensForUser,
    verifyUserToken,
} = require("../util/userTokens");
const {
    registerFcmToken,
    unregisterFcmTokenForUser,
    unregisterAllFcmTokensForUser,
} = require("../util/fcmTokens");
const { sendWhatsappMessage } = require("../util/whatsappMessages");
const { getPaginationParams } = require("../util/pagination");
const { generateOtp } = require("../util/otp");
const City = require("../models/city");
const Delivery = require("../models/delivery");
const DeliveryArea = require("../models/deliveryArea");
const Area = require("../models/area");

exports.register = async (req, res) => {
    const { phone, email, address, name, fcm, password, confirm_password, active } = req.body;

    if (password !== confirm_password) {
        return res.status(400).json({ error: "passwords not matched" });
    }

    try {
        const blockedUser = await User.findOne({
            where: { phone, [Op.or]: [{ isBlocked: true }, { active: false }] },
        });

        if (blockedUser) {
            return res.status(403).json({ message: "تم ايقاف حسابك مؤقتا" });
        }

        const hashedPassword = await bcrypt.hash(password, 12);

        const user = await User.create({
            name,
            address,
            email,
            password: hashedPassword,
            image: req.files?.image ? req.files.image[0].location : null,
            role: "customer",
            phone,
            active: active || true,
        });

        if (fcm) {
            await registerFcmToken(user.id, fcm);
        }

        const token = await registerUserToken(user.id);

        return res.status(200).json({
            message: "signup process success",
            user: {
                id: user.id,
                name,
                address,
                email,
                role: "customer",
                image: user.image ? user.image : null,
                phone,
                token,
                active,
            },
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

/**
 * Log out the current session. Role-agnostic — the JWT only carries userId, so
 * the same endpoint serves users, vendors, delivery, and admin clients.
 *
 * Body:
 *   fcm?:        string  — device FCM token to unregister (scoped to this user)
 *   logoutAll?:  boolean — if true, revoke every session + FCM token for the user
 *
 * Idempotent: always returns 200, even if the session row was already gone.
 */
exports.logout = async (req, res) => {
    try {
        const token = getTokenFromRequest(req);
        const decoded = verifyUserToken(token);
        if (!decoded?.userId) {
            return res.status(401).json({ message: "invalid token" });
        }

        const { fcm, logoutAll } = req.body || {};

        if (logoutAll) {
            await unregisterAllUserTokensForUser(decoded.userId);
            await unregisterAllFcmTokensForUser(decoded.userId);
        } else {
            await unregisterUserToken(token);
            if (fcm) {
                await unregisterFcmTokenForUser(decoded.userId, fcm);
            }
        }

        return res.status(200).json({ message: "logged out" });
    } catch (error) {
        Logger.error("logout failed:", error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.login = async (req, res) => {
    const { key, password } = req.body;

    try {
        let user = null;

        if (key.includes("@")) {
            user = await User.findOne({
                where: { email: key },
            });
        } else {
            user = await User.findOne({
                where: { phone: key },
            });
        }

        if (!user) {
            // Prevent signup with a blocked phone number
            const blockedUser = await User.findOne({
                where: { phone: key, [Op.or]: [{ isBlocked: true }, { active: false }] },
            });

            if (blockedUser) {
                return res.status(403).json({ message: "تم ايقاف حسابك مؤقتا" });
            }

            const hashedPassword = await bcrypt.hash(password, 12);

            user = await User.create({
                name: key,
                address: null,
                email: key,
                password: hashedPassword,
                image: req.files?.image ? req.files.image[0].location : null,
                role: "customer",
                phone: key,
                active: true,
            });
        }

        if (user.isBlocked || !user.active) {
            return res.status(403).json({ message: "تم ايقاف حسابك مؤقتا" });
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
                active: user.active,
                image: user.image ? user.image : null,
                token,
                role: "customer",
            },
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.smsLogin = async (req, res) => {
    const { phone } = req.body;

    try {
        const [user] = await User.findOrCreate({
            where: { phone },
            defaults: {
                name: phone,
                phone,
                role: "customer",
            },
            attributes: ["id", "name", "role", "phone", "active", "isBlocked"],
        });

        if (user.isBlocked || !user.active) {
            return res.status(403).json({ message: "تم ايقاف حسابك مؤقتا" });
        }

        if (req.body.fcm) {
            await registerFcmToken(user.id, req.body.fcm);
        }

        const token = await registerUserToken(user.id);

        return res.status(200).json({
            message: "success",
            user: { ...user.toJSON(), token },
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.sendOtp = async (req, res) => {
    const { phone, cityId } = req.body;

    try {
        if (!phone) {
            return res.status(400).json({ message: "Phone number is required" });
        }

        const otp = generateOtp();

        const result = await sendWhatsappMessage(phone, `Your verification code is: ${otp}`, cityId);

        // حفظ أو تحديث OTP في قاعدة البيانات
        const [otpRecord, created] = await Otp.findOrCreate({
            where: { phone: phone },
            defaults: { otp: otp },
        });

        if (!created) {
            await otpRecord.update({ otp: otp });
        }

        return res.status(200).json({
            message: "OTP sent successfully",
            otp: otp,
            apiResponse: result,
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.confirmOtp = async (req, res) => {
    const { phone, otp } = req.body;

    try {
        if (!phone) {
            return res.status(400).json({ message: "Phone number is required" });
        }
        const otpRecord = await Otp.findOne({ where: { phone: phone } });

        if (!otpRecord) {
            return res.status(400).json({ message: "هذا الرقم غير صالح" });
        }

        if (otpRecord.otp !== `${otp}`) {
            return res.status(400).json({ message: "رمز التحقق غير صحيح" });
        }

        // حذف OTP بعد التأكيد
        await otpRecord.destroy();

        return res.status(200).json({
            message: "valid",
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.getUserByToken = async (req, res) => {
    try {
        const token = req.headers.authorization.split(" ")[1]; // get token from Authorization header

        const user = await getUserByToken(token, [
            Vendor,
            { model: Delivery },
            { model: Admin },
            AdminRole,
            Area,
        ]);

        if (!user) {
            return res.status(404).json({ message: "notfound" });
        }

        if (user.isBlocked || !user.active) {
            return res.status(403).json({ message: "تم ايقاف حسابك مؤقتا" });
        }

        let data = {
            id: user.id,
            name: user.name,
            email: user.email,
            phone: user.phone,
            address: user.address,
            cityId: user.cityId,
            role: user.role,
            image: user.image ? user.image : null,
            active: user.active,
        };

        if (user.vendor) {
            data = {
                ...data,
                description: user.vendor.description,
                order_percentage: user.vendor.order_percentage,
                open: user.vendor.open,
                vendorId: user.vendor?.id,
                areas: user.areas,
            };
        } else if (user.admin) {
            data = {
                ...data,
                super_admin: user.admin.super_admin,
                roles: !user.admin.super_admin ? user.adminRole : null,
            };
        } else if (user.delivery) {
            data = {
                ...data,
                shipping_percentage: user.delivery.shipping_percentage,
            };
        } else {
            data = {
                ...data,
                points: user.points,
            };
        }

        return res.status(200).json({ ...data });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.getAllUsers = async (req, res, _next) => {
    const { role, search } = req.query;
    try {
        const token = getTokenFromRequest(req);

        const user = await getUserByToken(token, [{ model: Admin }]);

        const { limit, offset } = getPaginationParams(req.query);

        const filters = {};

        if (role) {
            filters.role = role;
        }

        if (user && user?.admin && !user.admin.super_admin) {
            filters.cityId = user.cityId;
        }

        if (search) {
            filters.phone = { [Op.like]: `%${search}%` };
        }

        const userIncludes = [
            City,
            AdminRole,
            Admin,
            { model: Delivery, include: [{ model: Area, attributes: ["id", "name"] }] },
        ];

        const users = await User.findAll({
            limit,
            offset,
            where: filters,
            attributes: { exclude: ["password"] },
            include: userIncludes,
        });

        const count = await User.count({ where: filters });
        const numOfPages = Math.ceil(count / limit);

        return res.status(200).json({ count: count, pages: numOfPages, results: users });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

/**
 * Lightweight user list for dropdown menus.
 * Returns only id, name, cityId — no deep includes, no pagination.
 */
exports.getUsersDropdown = async (req, res) => {
    try {
        const { role, cityId } = req.query;
        const token = getTokenFromRequest(req);

        const currentUser = await getUserByToken(token, [{ model: Admin }]);

        const where = { active: true };
        if (role) where.role = role;
        if (currentUser?.admin?.super_admin) {
            if (cityId) {
                where.cityId = +cityId;
            }
        } else if (currentUser?.admin && !currentUser.admin.super_admin) {
            where.cityId = currentUser.cityId;
        } else if (cityId) {
            where.cityId = +cityId;
        }

        const users = await User.findAll({
            where,
            attributes: ["id", "name", "cityId"],
            include: [{ model: Delivery, attributes: ["shipping_percentage"], required: false }],
            order: [["name", "ASC"]],
        });

        const results = users.map((u) => ({
            id: u.id,
            name: u.name,
            cityId: u.cityId,
            shipping_percentage: u.delivery?.shipping_percentage ?? null,
        }));

        return res.status(200).json({ results });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.updateProfile = async (req, res) => {
    const { id, super_admin, areas } = req.body;

    try {
        let user = null;
        const roles = JSON.parse(req.body.roles || "[]");
        const reformedRoles = {};

        if (id) {
            user = await User.findByPk(id, {
                include: [Admin, Delivery],
            });
        } else {
            const token = getTokenFromRequest(req);
            user = await getUserByToken(token, [Admin]);
        }

        if (!user) {
            return res.status(404).json({ message: "notfound" });
        }

        // Check if email or phone exists and belongs to someone else
        const { email, phone } = req.body;
        if (email && email !== user.email && (await User.findOne({ where: { email } }))) {
            return res.status(400).json({ message: "email already exist" });
        }
        if (phone && phone !== user.phone && (await User.findOne({ where: { phone } }))) {
            return res.status(400).json({ message: "phone number already exist" });
        }

        // Route fcm through registerFcmToken so it lands in the tokens table
        // and doesn't overwrite other devices' tokens via the mass update.
        const { fcm: incomingFcm, ...profileFields } = req.body;
        const updatedUser = await user.update(profileFields);
        if (incomingFcm) {
            await registerFcmToken(user.id, incomingFcm);
        }

        roles.forEach((role) => {
            reformedRoles[role] = true;
        });

        if (user.delivery && !areas) {
            await DeliveryArea.destroy({ where: { deliveryId: user.delivery.id } });
        }
        if (areas && user.delivery) {
            await DeliveryArea.destroy({ where: { deliveryId: user.delivery.id } });
            areas.forEach(async (area) => {
                await DeliveryArea.create({
                    deliveryId: user.delivery.id,
                    areaId: +area,
                });
            });
        }
        if (req.body.role === "admin") {
            await user.admin.update({
                super_admin: super_admin === "true" ? true : false,
            });

            let adminRole = await AdminRole.findOne({
                where: {
                    userId: user.id,
                },
            });
            if (!adminRole) {
                adminRole = await AdminRole.create({
                    userId: user.id,
                });
            }
            await adminRole.update({
                manage_orders: false,
                manage_products: false,
                manage_users: false,
                manage_cities: false,
                manage_categories: false,
                manage_deliveries: false,
                manage_vendors: false,
            });

            await adminRole.update(reformedRoles);

            if (!adminRole) {
                adminRole = await AdminRole.create({
                    ...reformedRoles,
                    userId: user.id,
                });
            }
        }
        // if (req.files && req.files[0]) {
        //   await user.update({
        //     image: req.files[0].location,
        //   });
        // }

        return res.status(200).json(updatedUser);
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.resetPassword = async (req, res) => {
    const { old_password, new_password, confirm_password } = req.body;

    try {
        const token = getTokenFromRequest(req);
        const user = await getUserByToken(token);

        if (!user) {
            return res.status(404).json({ message: "user not found" });
        }

        const isEqual = await bcrypt.compare(old_password, user.password);

        if (!isEqual) {
            return res.status(401).json({ error: "wrong password" });
        }

        if (new_password !== confirm_password) {
            return res.status(400).json({ error: "password not matched" });
        }
        const hashedPassword = await bcrypt.hash(new_password, 12);

        user.password = hashedPassword;

        await user.save();
        // send email with new password
        return res.status(200).json({ message: "password reset successfully" });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.forgetPassword = async (req, res) => {
    const { phone, password, confirm_password } = req.body;

    try {
        const user = await User.findOne({
            where: { phone },
        });

        if (!user) {
            return res.status(404).json({ message: "user not found" });
        }
        if (password !== confirm_password) {
            return res.status(400).json({ error: "password not matched" });
        }
        const hashedPassword = await bcrypt.hash(password, 12);

        user.password = hashedPassword;

        await user.save();
        // send email with new password
        return res.status(200).json({ message: "password reset successfully" });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.deleteUser = async (req, res) => {
    const { id } = req.params;
    try {
        await Vendor.destroy({ where: { userId: id } });

        await User.destroy({ where: { id } });

        return res.status(200).json("success");
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.changeStatus = async (req, res) => {
    const { online } = req.body;
    try {
        const token = getTokenFromRequest(req);
        const user = await getUserByToken(token);

        if (!user) {
            return res.status(404).json({ message: "user not found" });
        }

        user.online = online;

        await user.save();
        return res.status(200).json("success");
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

/**
 * Toggle the isBlocked status for a user. Admin-only endpoint.
 * Finds the user by ID, flips isBlocked, clears token to force logout, and returns the updated user.
 * @param {import('express').Request} req - Express request with userId in params.
 * @param {import('express').Response} res - Express response.
 * @param {import('express').NextFunction} next - Express next middleware.
 */
exports.adminChangeUserPassword = async (req, res, _next) => {
    const { id } = req.params;
    const { password, confirm_password } = req.body;

    try {
        const token = req.headers.authorization?.split(" ")[1];

        if (!token) {
            return res.status(401).json({ message: "Unauthorized: No token provided." });
        }

        const admin = await getUserByToken(token, [{ model: Admin }]);

        if (!admin || !admin.admin) {
            return res.status(403).json({ message: "Forbidden: Admins only." });
        }

        if (!password || password.length < 6) {
            return res.status(400).json({ message: "كلمة المرور يجب أن تكون 6 أحرف على الأقل" });
        }

        if (password !== confirm_password) {
            return res.status(400).json({ message: "كلمتا المرور غير متطابقتين" });
        }

        const user = await User.findByPk(id);

        if (!user) {
            return res.status(404).json({ message: "user not found" });
        }

        user.password = await bcrypt.hash(password, 12);
        await user.save();

        // Force re-login on all devices after a password change
        await unregisterAllUserTokensForUser(user.id);
        await unregisterAllFcmTokensForUser(user.id);

        return res.status(200).json({
            message: "تم تغيير كلمة المرور بنجاح",
            user: { id: user.id, name: user.name },
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.toggleBlockUser = async (req, res, _next) => {
    const { id } = req.params;

    try {
        const token = req.headers.authorization?.split(" ")[1];

        if (!token) {
            return res.status(401).json({ message: "Unauthorized: No token provided." });
        }

        const admin = await getUserByToken(token, [{ model: Admin }]);

        if (!admin || !admin.admin) {
            return res.status(403).json({ message: "Forbidden: Admins only." });
        }

        const user = await User.findByPk(id);

        if (!user) {
            return res.status(404).json({ message: "user not found" });
        }

        user.isBlocked = !user.isBlocked;
        user.active = !user.isBlocked;

        // Destroy all sessions to force logout when blocking
        if (user.isBlocked) {
            await unregisterAllUserTokensForUser(user.id);
            await unregisterAllFcmTokensForUser(user.id);
        }

        await user.save();

        return res.status(200).json({
            message: user.isBlocked ? "تم حظر المستخدم" : "تم إلغاء حظر المستخدم",
            user: {
                id: user.id,
                name: user.name,
                isBlocked: user.isBlocked,
            },
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};
