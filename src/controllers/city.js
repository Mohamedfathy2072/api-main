const Alert = require("../models/alert");
const City = require("../models/city");
const Logger = require("../util/logger");

exports.createCity = async (req, res, next) => {
    const { name, topic, phone, location } = req.body;

    try {
        const city = await City.create({
            name,
            topic,
            phone,
            location,
        });

        await Alert.create({
            cityId: city.id,
            name: "app_status",
            content: "لا يوجد",
            active: false,
        });

        await Alert.create({
            cityId: city.id,
            name: "alert",
            content: "لا يوجد",
            active: false,
        });

        return res.status(201).json({ message: "city created!", city });
    } catch (err) {
        if (!err.statusCode) {
            err.statusCode = 500;
        }
        next(err);
    }
};

exports.getAll = async (req, res, _next) => {
    try {
        const cities = await City.findAll();

        return res.status(200).json({
            results: cities,
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.getOne = async (req, res) => {
    const { id } = req.params;

    City.findByPk(id)
        .then((city) =>
            res.json({
                ...city.toJSON(),
            }),
        )
        .catch((error) => res.status(400).json({ error }));
};

exports.editOne = async (req, res) => {
    const { id } = req.params;

    try {
        const city = await City.findByPk(id);

        await city.update(req.body);

        return res.status(200).json(city);
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.deleteOne = async (req, res, _next) => {
    const { id } = req.params;

    City.destroy({ where: { id } })
        .then(() => res.json({ message: "city deleted" }))
        .catch((error) => res.status(400).json({ error }));
};
