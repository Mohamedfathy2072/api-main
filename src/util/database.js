const Sequelize = require("sequelize");
const Logger = require("./logger");
const { buildDatabaseConfig } = require("./databaseConfig");

const sequelize = new Sequelize(
    buildDatabaseConfig({
        logging: (msg) => Logger.debug(msg),
        pool: {
            max: 15, // 👈 allow up to 15 parallel connections
            min: 0,
            acquire: 30000, // 👈 wait 30s before throwing timeout
            idle: 10000, // release idle connection after 10s
        },
    }),
);

module.exports = sequelize;
