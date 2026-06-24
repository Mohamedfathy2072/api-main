const { configDotenv } = require("dotenv");

configDotenv();

const buildDatabaseConfig = (overrides = {}) => ({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    database: process.env.DB_NAME,
    username: process.env.DB_USER,
    password: process.env.DB_PASS,
    dialect: process.env.DB_DIALECT,
    timezone: process.env.DB_TIMEZONE,
    dialectOptions: {
        connectTimeout: 20000,
    },
    ...overrides,
});

module.exports = {
    buildDatabaseConfig,
};
