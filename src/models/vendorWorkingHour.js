const Sequelize = require("sequelize");
const sequelize = require("../util/database");

const VendorWorkingHour = sequelize.define(
    "vendor_working_hour",
    {
        id: {
            type: Sequelize.INTEGER,
            autoIncrement: true,
            primaryKey: true,
        },

        vendorId: {
            type: Sequelize.INTEGER,
            allowNull: false,
        },

        day: {
            type: Sequelize.ENUM(
                "sunday",
                "monday",
                "tuesday",
                "wednesday",
                "thursday",
                "friday",
                "saturday",
            ),
            allowNull: false,
        },

        openTime: {
            type: Sequelize.TIME, // MySQL TIME ✅
            allowNull: true,
        },

        closeTime: {
            type: Sequelize.TIME,
            allowNull: true,
        },

        isClosed: {
            type: Sequelize.BOOLEAN,
            defaultValue: false,
        },
    },
    {
        tableName: "vendor_working_hours",
        timestamps: false,
        indexes: [
            {
                unique: true,
                fields: ["vendorId", "day"], // 🔥 REQUIRED for upsert
            },
        ],
    },
);

module.exports = VendorWorkingHour;
