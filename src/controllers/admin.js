const bcrypt = require("bcryptjs");
const Logger = require("../util/logger");

//models===================
const User = require("../models/user");
const Admin = require("../models/admin");
const AdminRole = require("../models/adminRole");
const UserToken = require("../models/userToken");
const { Op } = require("sequelize");
const Vendor = require("../models/vendor");
const Area = require("../models/area");
const { getUserByToken } = require("../util/auth");
const { registerUserToken } = require("../util/userTokens");
const { registerFcmToken } = require("../util/fcmTokens");

exports.login = async (req, res) => {
    const { key, password } = req.body;

    try {
        let user = null;

        if (key.includes("@")) {
            user = await User.findOne({
                where: { email: key, role: { [Op.in]: ["admin", "vendor"] } },
                include: [{ model: Admin }, AdminRole, { model: Vendor }, Area],
            });
        } else {
            user = await User.findOne({
                where: {
                    phone: key,
                    role: { [Op.in]: ["admin", "vendor"] },
                },
                include: [{ model: Admin }, AdminRole, { model: Vendor }, Area],
            });
        }

        if (!user) {
            return res.status(404).json({ message: "user with this email not exist" });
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
                cityId: user.cityId,
                phone: user.phone,
                role: user.role,
                super_admin: user.admin?.super_admin,
                image: user.image ? user.image : null,
                roles: !user.admin?.super_admin ? user.adminRole : null,
                vendorId: user.vendor?.id,
                areas: user.areas,
                token,
            },
        });
    } catch (error) {
        Logger.info(error);

        return res.status(500).json({ message: "internal server error" });
    }
};

exports.createAdmin = async (req, res) => {
    const { name, email, phone, fcm, password, confirm_password, super_admin, cityId } = req.body;

    if (password !== confirm_password) {
        return res.status(400).json({ error: "passwords not matched" });
    }

    try {
        const hashedPassword = await bcrypt.hash(password, 12);
        const roles = JSON.parse(req.body.roles || "[]");

        const reformedRoles = {};
        const user = await User.create({
            name,
            email,
            phone,
            image: req.files[0] ? req.files[0].location : null,
            role: "admin",
            cityId: +cityId,
            password: hashedPassword,
        });

        const admin = await Admin.create({
            super_admin: super_admin === "true" ? true : false,
            userId: user.id,
        });

        roles.forEach((role) => {
            reformedRoles[role] = true;
        });

        const adminRoles = await AdminRole.create({
            ...reformedRoles,
            userId: user.id,
        });

        if (fcm) {
            await registerFcmToken(user.id, fcm);
        }

        const token = await registerUserToken(user.id);

        return res.status(201).json({
            message: "admin created",
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                image: user.image ? user.image : null,
                phone,
                super_admin: admin.super_admin,
                role: "admin",
                roles: !admin.super_admin ? adminRoles : null,
                token,
            },
        });
    } catch {
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.getAllAdmins = async (req, res) => {
    try {
        const users = await User.findAll({
            where: {
                role: "admin",
            },
            include: [{ model: Admin, include: AdminRole }],
            attributes: { exclude: ["password"] },
        });

        const results = users.map((user) => {
            return {
                ...user.toJSON(),
                image: user.image ? user.image : null,
            };
        });

        const count = await User.count({
            where: {
                role: "admin",
            },
        }); // Get total number of admins

        return res.status(200).json({ count: count, results: results });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.updateRoles = async (req, res) => {
    const { userId } = req.query;
    try {
        const admin = await Admin.findOne({
            where: { userId },
        });

        await AdminRole.update(req.body, { where: { adminId: admin.id } });

        return res.status(200).json({ message: "roles updated successfully" });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.impersonateUser = async (req, res) => {
    const token = req.headers.authorization ? req.headers.authorization.split(" ")[1] : undefined;
    const { userId } = req.params;

    try {
        const requester = await getUserByToken(token, [{ model: Admin }]);

        if (!requester || !requester.admin?.super_admin) {
            return res.status(403).json({ message: "Forbidden: Super admin access required." });
        }

        const targetUser = await User.findByPk(userId, {
            include: [{ model: Admin }, AdminRole, { model: Vendor }, Area],
            attributes: { exclude: ["password"] },
        });

        if (!targetUser) {
            return res.status(404).json({ message: "User not found." });
        }

        if (targetUser.isBlocked || !targetUser.active) {
            return res.status(403).json({ message: "Cannot impersonate a blocked or inactive user." });
        }

        const impersonationToken = await registerUserToken(targetUser.id);

        return res.status(200).json({
            message: "Impersonation successful",
            user: {
                id: targetUser.id,
                name: targetUser.name,
                email: targetUser.email,
                cityId: targetUser.cityId,
                phone: targetUser.phone,
                role: targetUser.role,
                super_admin: targetUser.admin?.super_admin,
                image: targetUser.image ? targetUser.image : null,
                roles: !targetUser.admin?.super_admin ? targetUser.adminRole : null,
                vendorId: targetUser.vendor?.id,
                areas: targetUser.areas,
                token: impersonationToken,
            },
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.editAdmin = async (req, res) => {
    const { id } = req.body;

    const token = req.headers.authorization ? req.headers.authorization.split(" ")[1] : undefined;

    try {
        let admin = null;
        const roles = JSON.parse(req.body.roles || "[]");

        const reformedRoles = {};

        if (id) {
            admin = await User.findByPk(id, {
                include: [Admin],
            });
        } else {
            admin = await getUserByToken(token, [Admin]);
        }

        if (!admin) {
            return res.status(404).json({ message: "notfound" });
        }

        roles.forEach((role) => {
            reformedRoles[role] = true;
        });

        let adminRole = await AdminRole.findOne({
            where: {
                userId: admin.id,
            },
        });

        await adminRole.update({
            manage_orders: false,
            manage_products: false,
            manage_users: false,
            manage_cities: false,
            manage_categories: false,
            manage_deliveries: false,
            manage_vendors: false,
        });
        Logger.info(reformedRoles);

        await adminRole.update(reformedRoles);

        if (!adminRole) {
            adminRole = await AdminRole.create({
                ...reformedRoles,
                userId: admin.id,
            });
        }
        // Check if email or phone exists and belongs to someone else
        const { email, phone } = req.body;
        if (email && email !== admin.email && (await User.findOne({ where: { email } }))) {
            return res.status(400).json({ message: "email already exist" });
        }
        if (phone && phone !== admin.phone && (await User.findOne({ where: { phone } }))) {
            return res.status(400).json({ message: "phone number already exist" });
        }

        const updatedAdmin = await admin.update(req.body);

        if (req.files[0]) {
            await admin.update({
                image: req.files[0].location,
            });
        }

        return res.status(200).json(updatedAdmin);
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

/**
 * POST /admin/verify-password
 *
 * Re-verifies the caller's own password without rotating their token.
 * Used by the admin frontend to gate access to the statements pages —
 * each statements-page mount triggers a fresh prompt; on success the
 * frontend keeps a local boolean in component state (no persistence,
 * no separate elevation token), so navigating away and back re-prompts.
 *
 * Returns 200 on match, 401 on mismatch, 401 if no auth token.
 *
 * Body: { password }
 */
exports.verifyPassword = async (req, res) => {
    try {
        const token = req.headers.authorization ? req.headers.authorization.split(" ")[1] : undefined;
        if (!token) {
            return res.status(401).json({ message: "unauthorized" });
        }

        // NOTE: do NOT use the shared `getUserByToken(token)` helper here —
        // it deliberately excludes the `password` column from its SELECT
        // for safety (so generic auth lookups never accidentally leak the
        // hash). Password verification needs the hash, so we run a direct
        // query that includes only the two fields we need.
        const user = await User.findOne({
            include: [{ model: UserToken, where: { token }, required: true, attributes: [] }],
            attributes: ["id", "password"],
        });
        if (!user) {
            return res.status(401).json({ message: "unauthorized" });
        }
        if (!user.password) {
            // No password set on the account — nothing to compare against.
            return res.status(401).json({ message: "كلمة المرور غير صحيحة" });
        }

        const { password } = req.body || {};
        if (typeof password !== "string" || password.length === 0) {
            return res.status(400).json({ message: "password is required" });
        }

        const isEqual = await bcrypt.compare(password, user.password);
        if (!isEqual) {
            return res.status(401).json({ message: "كلمة المرور غير صحيحة" });
        }

        return res.status(200).json({ message: "ok" });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};
