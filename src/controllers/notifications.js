const admin = require("../util/firebaseAdmin");
const Logger = require("../util/logger");

const Notification = require("../models/notifications");

const { getPaginationParams } = require("../util/pagination");
const { getUserByToken } = require("../util/auth");
const { verifyUserToken } = require("../util/userTokens");
const { Op } = require("sequelize");
const { sendFcmToUser, getAdminFcmTokens } = require("../util/fcmTokens");
exports.sendNotification = async (req, res) => {
    const { title, description, topic, fcm, userId } = req.body;

    try {
        const messaging = admin.messaging();

        let result = null;
        if (topic) {
            result = await messaging.send({
                notification: {
                    title,
                    body: description,
                },
                topic: topic,
            });
            await Notification.create({
                topic,
                title,
                description,
            });
        } else if (userId) {
            // Fan out to every device registered for this user.
            result = await sendFcmToUser(userId, {
                notification: {
                    title,
                    body: description,
                },
            });
            await Notification.create({
                userId,
                title,
                description,
            });
        } else {
            // Legacy path: caller supplied a raw FCM token.
            result = await messaging.send({
                notification: {
                    title,
                    body: description,
                },
                token: fcm,
            });
            await Notification.create({
                userId,
                title,
                description,
            });
        }

        return res.status(200).json({ message: "success", result });
    } catch (error) {
        return res.status(400).json(error);
    }
};

exports.getUserNotification = async (req, res) => {
    try {
        // page absent = old mobile app → return up to COMPAT_MAX results.
        const { limit, offset } = getPaginationParams(req.query);

        const token = req.headers.authorization.split(" ")[1]; // get token from Authorization header

        const user = await getUserByToken(token);

        if (!user) {
            return res.status(404).json({ message: "المستخدم غير موجود" });
        }

        const notifications = await Notification.findAll({
            limit: limit,
            offset: offset,
            where: {
                [Op.or]: [
                    { userId: user.id },
                    {
                        topic: {
                            [Op.in]: ["all", user.role === "vendor" ? "restaurant" : user.role],
                        },
                    },
                ],
            },
            order: [["createdAt", "DESC"]],
        });

        const count = await Notification.count({
            where: { userId: user.id },
        }); // Get total number of products
        const notSeen = await Notification.count({
            where: { seen: false, userId: user.id },
        }); // Get total number of products

        const numOfPages = Math.ceil(count / limit); // Calculate number of pages

        return res.status(200).json({ count, notSeen, numOfPages, results: notifications });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Invalid token" });
    }
};
exports.updateNotification = async (req, res) => {
    try {
        const token = req.headers.authorization.split(" ")[1]; // get token from Authorization header

        const decodedToken = verifyUserToken(token);

        if (!decodedToken?.userId) {
            return res.status(404).json({ message: "المستخدم غير موجود" });
        }

        await Notification.update(
            { seen: true },
            {
                where: {
                    userId: decodedToken.userId,
                },
            },
        );
        return res.status(200).json({ message: "success" });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Invalid token" });
    }
};
exports.subscribeAdminsToTopic = async () => {
    try {
        const fcmTokens = await getAdminFcmTokens();

        if (fcmTokens.length === 0) {
            Logger.info("No admin FCM tokens found");
            return;
        }

        // Subscribe FCM tokens to 'admin' topic
        const response = await admin.messaging().subscribeToTopic(fcmTokens, "admin");

        Logger.info("Successfully subscribed to topic:", response);
    } catch (error) {
        Logger.error("Error subscribing to topic:", error);
    }
};
