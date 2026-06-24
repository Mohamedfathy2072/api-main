/**
 * @module util/time
 * @description Timezone-aware time utilities for Palestine (Asia/Gaza) and UTC.
 * Provides helpers for getting the current time, day of week,
 * formatted date-time strings, and comparing time ranges
 * that may cross midnight.
 */

const dayjs = require("./dayjs");

/** @constant {string} IANA timezone identifier for Palestine */
const TIMEZONE = "Asia/Gaza";

/**
 * Days of the week indexed by JS `day()` value (0 = Sunday).
 * @constant {string[]}
 */
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

/**
 * Returns the current dayjs instance in Palestine timezone.
 *
 * @returns {import("dayjs").Dayjs} Current time in Asia/Gaza
 */
function now() {
    return dayjs().tz(TIMEZONE);
}

/**
 * Returns the current day name in Palestine timezone (e.g. "monday").
 *
 * @returns {string} Lowercase day name
 */
function getCurrentDay() {
    return DAYS[now().day()];
}

/**
 * Returns the previous day name relative to Palestine timezone.
 * Used by the cron to check midnight-crossing working hours
 * that started yesterday but extend into today.
 *
 * @returns {string} Lowercase day name (e.g. if today is "monday", returns "sunday")
 */
function getPreviousDay() {
    return DAYS[(now().day() + 6) % 7];
}

/**
 * Returns the current time in Palestine timezone as "HH:mm:ss".
 * This format matches MySQL TIME columns for direct comparison.
 *
 * @returns {string} Time string in "HH:mm:ss" format
 */
function getCurrentTime() {
    return now().format("HH:mm:ss");
}

/**
 * Normalizes a MySQL TIME value to "HH:mm:ss" format.
 * Handles both "HH:mm:ss" and "HH:mm" inputs.
 *
 * @param {string} time - Time string from the database (e.g. "13:00:00" or "13:00")
 * @returns {string} Normalized time in "HH:mm:ss" format
 */
function normalizeTime(time) {
    if (!time) return "00:00:00";
    const trimmed = time.trim().slice(0, 8);
    // "HH:mm" → "HH:mm:00"
    if (trimmed.length === 5) return `${trimmed}:00`;
    return trimmed;
}

/**
 * Checks whether a given time falls within an open/close range,
 * correctly handling ranges that cross midnight.
 *
 * @param {string} currentTime - Current time as "HH:mm:ss"
 * @param {string} openTime   - Opening time as "HH:mm:ss" (or "HH:mm")
 * @param {string} closeTime  - Closing time as "HH:mm:ss" (or "HH:mm")
 * @returns {boolean} `true` if currentTime is within the working hours
 *
 * @example
 * // Normal range (09:00 – 22:00)
 * isWithinWorkingHours("14:00:00", "09:00:00", "22:00:00"); // true
 *
 * @example
 * // Midnight-crossing range (20:00 – 02:00)
 * isWithinWorkingHours("23:00:00", "20:00:00", "02:00:00"); // true
 * isWithinWorkingHours("01:30:00", "20:00:00", "02:00:00"); // true
 * isWithinWorkingHours("15:00:00", "20:00:00", "02:00:00"); // false
 */
function isWithinWorkingHours(currentTime, openTime, closeTime) {
    const current = normalizeTime(currentTime);
    const open = normalizeTime(openTime);
    const close = normalizeTime(closeTime);

    if (close > open) {
        // Normal range: e.g. 09:00:00 – 22:00:00
        return current >= open && current < close;
    }
    // Midnight-crossing range: e.g. 20:00:00 – 02:00:00
    return current >= open || current < close;
}

/**
 * Returns a Date representing today's date at the given open time in Palestine timezone.
 * Used by the cron to determine whether a forcedClosedAt timestamp falls before or
 * within the current open period.
 *
 * @param {string} openTime - Opening time from the DB (e.g. "10:00:00" or "10:00")
 * @returns {Date} Native JS Date for today at openTime in Asia/Gaza
 */
function getTodayOpenDatetime(openTime) {
    const normalized = normalizeTime(openTime);
    const [hours, minutes, seconds] = normalized.split(":").map(Number);
    return now().hour(hours).minute(minutes).second(seconds).millisecond(0).toDate();
}

/**
 * Returns a Date representing yesterday's date at the given open time in Palestine timezone.
 * Used by the cron for midnight-crossing shifts that started yesterday.
 *
 * @param {string} openTime - Opening time from the DB (e.g. "23:00:00" or "23:00")
 * @returns {Date} Native JS Date for yesterday at openTime in Asia/Gaza
 */
function getYesterdayOpenDatetime(openTime) {
    const normalized = normalizeTime(openTime);
    const [hours, minutes, seconds] = normalized.split(":").map(Number);
    return now().subtract(1, "day").hour(hours).minute(minutes).second(seconds).millisecond(0).toDate();
}

/**
 * Validates whether a time string is in "HH:mm" format
 * with valid hour (00–23) and minute (00–59) values.
 *
 * @param {string} value - The time string to validate
 * @returns {boolean} `true` if the format is valid
 */
function isValidHHmm(value) {
    if (typeof value !== "string") return false;
    const match = value.match(/^(\d{2}):(\d{2})$/);
    if (!match) return false;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}

/**
 * Returns the current date-time in UTC timezone as a
 * human-readable locale string (English, 12-hour format).
 * Used for display purposes (e.g. order timestamps).
 *
 * @returns {string} Formatted date-time string
 *
 * @example
 * getFormattedDateTimeInUTC();
 * // "Monday, February 24, 2026, 02:30:00 PM"
 *
 * ! TODO: Consider whether we want this to be in Palestine timezone instead of UTC
 */
function getFormattedDateTimeInUTC() {
    const utcNow = dayjs();
    return utcNow.toDate().toLocaleString("en-US", {
        timeZone: TIMEZONE,
        hour12: true,
        weekday: "long",
        year: "numeric",
        month: "long",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
    });
}

/**
 * Returns a native Date for the start of the month N months ago
 * Useful for building date-range queries
 * (e.g. "last 12 months of sales").
 *
 * @param {number} monthsAgo - How many months to subtract from the current month
 * @returns {Date} Native JS Date at the first moment of that month (UTC TZ)
 *
 * @example
 * // If today is 2026-02-23:
 * getStartOfMonthAgo(11); // → Date for 2025-03-01T00:00:00 (UTC)
 * getStartOfMonthAgo(0);  // → Date for 2026-02-01T00:00:00 (UTC)
 */
function getStartOfMonthAgo(monthsAgo) {
    return dayjs().subtract(monthsAgo, "month").startOf("month").toDate();
}

/**
 * Format a Date into MySQL-compatible "YYYY-MM-DD HH:mm:ss".
 * Uses the Date's local fields (not UTC) — callers that need a specific TZ
 * should convert before calling.
 *
 * @param {Date} date
 * @returns {string}
 */
function formatMysqlDateTime(date) {
    return (
        `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
            date.getDate(),
        ).padStart(2, "0")} ` +
        `${String(date.getHours()).padStart(2, "0")}` +
        `:` +
        `${String(date.getMinutes()).padStart(2, "0")}` +
        `:` +
        `${String(date.getSeconds()).padStart(2, "0")}`
    );
}

module.exports = {
    TIMEZONE,
    DAYS,
    now,
    getCurrentDay,
    getPreviousDay,
    getCurrentTime,
    normalizeTime,
    isWithinWorkingHours,
    isValidHHmm,
    getFormattedDateTimeInUTC,
    getStartOfMonthAgo,
    getTodayOpenDatetime,
    getYesterdayOpenDatetime,
    formatMysqlDateTime,
};
