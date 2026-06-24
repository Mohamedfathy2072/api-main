/**
 * @module util/dayjs
 * @description Pre-configured dayjs instance with UTC and timezone plugins.
 * Import this module instead of importing dayjs directly to ensure
 * plugins are always loaded and consistent across the codebase.
 *
 * @example
 * const dayjs = require("../util/dayjs");
 * const now = dayjs().tz("Asia/Gaza");
 * console.log(now.format("HH:mm:ss")); // "14:30:00"
 */

const dayjs = require("dayjs");
const utc = require("dayjs/plugin/utc");
const timezone = require("dayjs/plugin/timezone");

dayjs.extend(utc);
dayjs.extend(timezone);

module.exports = dayjs;
