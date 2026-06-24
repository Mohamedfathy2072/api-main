const Admin = require("../models/admin");
const Alert = require("../models/alert");
const City = require("../models/city");

const Logger = require("../util/logger");
const { getUserByToken } = require("../util/auth");

exports.editAlert = async (req, res) => {
    const { id } = req.body;

    try {
        const alert = await Alert.findOne({
            where: {
                id: +id,
            },
        });

        if (alert.name === "banner") {
            const data = await Alert.update(
                {
                    content: req.body.content,
                    discription: req.body.discription,
                    status: req.body.status,
                    image: req.files[0] ? req.files[0].location : undefined,
                },
                {
                    where: {
                        id: +id,
                    },
                },
            );

            return res.status(200).json({ data });
        }

        const data = await Alert.update(req.body, {
            where: {
                id: +id,
            },
        });

        return res.status(200).json({ data });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.getAll = async (req, res) => {
    try {
        let cityId = null;
        const token = req.headers.authorization?.split(" ")[1]; // get token from Authorization header

        if (token) {
            const user = await getUserByToken(token, [{ model: Admin }]);

            if (user && user?.admin && !user.admin?.super_admin) {
                cityId = +user.cityId;
            }
        }

        const app_status = await Alert.findAll({
            attributes: ["id", "content", "active"],
            where: cityId
                ? {
                      name: "app_status",
                      cityId: +cityId,
                  }
                : {
                      name: "app_status",
                  },
            include: [{ model: City, attributes: ["id", "name"] }],
        });

        const alert = await Alert.findAll({
            attributes: ["id", "content", "active"],
            where: cityId
                ? {
                      name: "alert",
                      cityId: +cityId,
                  }
                : {
                      name: "alert",
                  },
            include: [{ model: City, attributes: ["id", "name"] }],
        });

        const banner = await Alert.findOne({
            attributes: ["id", "content", "status", "image", "discription"],
            where: {
                name: "banner",
            },
            include: [City],
        });

        const banners = await Alert.findAll({
            attributes: ["id", "content", "status", "image", "discription"],
            where: {
                name: "banner",
            },
            include: [City],
        });

        return res.status(200).json({ app_status, alert, banner, banners });
    } catch (error) {
        Logger.info(error);
        return res.status(500).json({ message: "error" });
    }
};
