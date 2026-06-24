const Sequelize = require("sequelize");

const sequelize = require("../util/database");

/**
 * Slider model — homepage promotional banners in the mobile app.
 *
 * A slider can point to either a vendor (internal navigation) OR an external link,
 * but never both simultaneously. The `isHidden` flag allows admins to temporarily
 * remove a slider from the mobile feed without deleting it. The optional `cityId`
 * restricts slider visibility to users browsing a specific city — sliders
 * without a city are shown everywhere (global sliders).
 *
 * Associations (defined in app.js):
 * - belongsTo User (as vendor, via vendorId FK)
 * - belongsTo Product (via productId FK)
 * - belongsTo City (via cityId FK) — for geo-targeting
 */
const Slider = sequelize.define("slider", {
    id: {
        type: Sequelize.INTEGER,
        autoIncrement: true,
        allowNull: false,
        primaryKey: true,
    },
    title: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    image: {
        type: Sequelize.STRING,
        allowNull: false,
    },
    link: {
        type: Sequelize.STRING,
        allowNull: true,
        defaultValue: null,
    },
    /** When true, the slider is excluded from the mobile app feed but remains visible in admin. */
    isHidden: {
        type: Sequelize.BOOLEAN,
        allowNull: false,
        defaultValue: false,
    },
});
module.exports = Slider;
