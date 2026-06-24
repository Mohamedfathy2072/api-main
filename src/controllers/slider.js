const Slider = require("../models/slider");
const User = require("../models/user");
const Admin = require("../models/admin");
const { getUserByToken } = require("../util/auth");
const City = require("../models/city");
const Logger = require("../util/logger");

/**
 * Create a new slider.
 *
 * Business rules:
 * - A slider targets EITHER a vendor (internal) OR an external link, never both.
 *   This is a hard constraint because the mobile app renders different tap-handlers
 *   for each case; allowing both would break navigation.
 * - `isHidden` defaults to false (visible). Admins can pre-create sliders that go
 *   live later by setting isHidden=true at creation time.
 * - `cityId` is optional. When set, the slider only appears for users browsing that
 *   city. When null, the slider is global (shown in all cities).
 *
 * @param {import("express").Request} req - body: { title, productId?, vendorId?, link?, isHidden?, cityId? }, files: [image]
 * @param {import("express").Response} res
 */
exports.createSlider = async (req, res) => {
    const { title, productId, vendorId, link, isHidden, cityId } = req.body;

    try {
        if (vendorId && link) {
            return res.status(400).json({ message: "لا يمكن تحديد مطعم ولينك في نفس الوقت" });
        }

        const slider = await Slider.create({
            title,
            productId,
            vendorId: link ? null : vendorId,
            link: vendorId ? null : link,
            image: req.files[0].location,
            isHidden: isHidden === "true" || isHidden === true,
            cityId: cityId || null,
        });
        return res.status(201).json({ message: "slider created", slider });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

/**
 * Get all sliders. Serves BOTH admin dashboard and mobile app.
 *
 * The caller's role determines what they see:
 *
 * - **Admin**: Returns ALL sliders including hidden ones — admins need full
 *   visibility for management.
 *
 * - **Non-admin (mobile app)**: Hidden sliders (`isHidden=true`) are ALWAYS
 *   excluded, regardless of whether `cityId` is provided. If `cityId` is passed,
 *   results are further filtered to only include sliders targeting that city OR
 *   global sliders (no cityId set). This matches the vendor/category endpoints
 *   where the mobile app sends the user's selected area.
 *
 * Admin detection follows the same pattern as `getAllVendors` — decode the JWT,
 * look up the user, check for admin role.
 *
 * @param {import("express").Request} req - query: { userCurrentCityId? }
 * @param {import("express").Response} res
 */
exports.getAll = async (req, res) => {
    const { userCurrentCityId } = req.query;
    const token = req.headers.authorization ? req.headers.authorization.split(" ")[1] : undefined;

    try {
        // Determine if caller is admin — admins see everything including hidden sliders
        let isAdmin = false;
        if (token) {
            const user = await getUserByToken(token, [{ model: Admin }]);
            isAdmin = !!(user && user.admin);
        }

        const where = {};

        // Non-admin callers (mobile app) never see hidden sliders
        if (!isAdmin) {
            where.isHidden = false;
        }

        const sliders = await Slider.findAll({
            where,
            include: [User, City],
        });

        let results = sliders.map((slider) => {
            return {
                ...slider.toJSON(),
                image: slider.image ? slider.image : null,
            };
        });

        // City filtering: show sliders visible in this city (targeted + global)
        if (userCurrentCityId) {
            results = results.filter((slider) => !slider.cityId || slider.cityId === +userCurrentCityId);
        }

        return res.status(200).json({ results: results });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

/**
 * Edit an existing slider.
 *
 * Accepts partial updates — only provided fields are changed. Enforces the same
 * vendor-XOR-link constraint as createSlider. Setting vendorId clears link and
 * vice-versa to maintain mutual exclusivity.
 *
 * `isHidden` and `cityId` can be updated independently of other fields. Sending
 * cityId="" clears the city (makes slider global again).
 *
 * @param {import("express").Request} req - params: { id }, body: partial slider fields, files?: [image]
 * @param {import("express").Response} res
 */
exports.editOne = async (req, res) => {
    const { id } = req.params;
    try {
        const slider = await Slider.findByPk(id);

        if (req.files && req.files[0]) {
            slider.image = req.files[0].location;
        }

        if (req.body.title) {
            slider.title = req.body.title;
        }

        if (req.body.productId) {
            slider.productId = req.body.productId;
        }

        if (req.body.productId === "none") {
            slider.productId = null;
        }

        if (req.body.vendorId && req.body.vendorId !== "" && req.body.link && req.body.link !== "") {
            return res.status(400).json({ message: "لا يمكن تحديد مطعم ولينك في نفس الوقت" });
        }

        if (req.body.link && req.body.link !== "") {
            slider.link = req.body.link;
            slider.vendorId = null;
        } else if (req.body.link === "") {
            slider.link = null;
        }

        if (req.body.vendorId && req.body.vendorId !== "") {
            slider.vendorId = req.body.vendorId;
            slider.link = null;
        } else if (req.body.vendorId === "") {
            slider.vendorId = null;
        }

        if (req.body.isHidden !== undefined) {
            slider.isHidden = req.body.isHidden === "true" || req.body.isHidden === true;
        }

        if (req.body.cityId !== undefined) {
            slider.cityId = req.body.cityId === "" ? null : req.body.cityId;
        }

        await slider.save();

        return res.status(201).json({ message: "updated successfully", slider });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

/**
 * Toggle a slider's visibility (isHidden flag).
 *
 * Quick-action endpoint used by the admin dashboard's inline toggle button.
 * Flips the current boolean value — no body needed, just the slider ID.
 * This avoids the overhead of sending the full slider payload through editOne
 * just to change visibility.
 *
 * @param {import("express").Request} req - params: { id }
 * @param {import("express").Response} res
 */
exports.toggleHidden = async (req, res) => {
    const { id } = req.params;
    try {
        const slider = await Slider.findByPk(id);

        if (!slider) {
            return res.status(404).json({ message: "السلايدر غير موجود" });
        }

        slider.isHidden = !slider.isHidden;
        await slider.save();

        return res.status(200).json({ message: "updated successfully", slider });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

/**
 * Hard-delete a slider by ID.
 *
 * @param {import("express").Request} req - params: { id }
 * @param {import("express").Response} res
 */
exports.deleteOne = async (req, res) => {
    const { id } = req.params;

    Slider.destroy({ where: { id } })
        .then(() => res.json({ message: "deleted" }))
        .catch((error) => res.status(400).json({ error }));
};
