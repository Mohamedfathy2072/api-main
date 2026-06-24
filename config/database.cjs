const { buildDatabaseConfig } = require("../src/util/databaseConfig");

module.exports = {
    development: buildDatabaseConfig({
        logging: false,
    }),
    test: {
        ...buildDatabaseConfig({
            logging: false,
        }),
        database: process.env.DB_NAME_TEST || process.env.DB_NAME,
    },
    production: buildDatabaseConfig({
        logging: false,
    }),
};
