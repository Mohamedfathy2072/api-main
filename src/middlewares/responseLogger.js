const { AsyncLocalStorage } = require("node:async_hooks");
const { serialize } = require("node:v8");
const { DiagnosticsLogger } = require("../util/logger");

const requestDiagnosticsStorage = new AsyncLocalStorage();
const BYTES_IN_MB = 1024 * 1024;
const RESPONSE_LOG_THRESHOLD = getThresholdFromEnv("FETCH_RESPONSE_LOG_MIN_BYTES", BYTES_IN_MB);
const QUERY_LOG_THRESHOLD = getThresholdFromEnv("FETCH_QUERY_LOG_MIN_BYTES", BYTES_IN_MB);

/**
 * Middleware that intercepts res.json() to log response payload size
 * and record counts for data-fetching endpoints.
 * Helps diagnose OOM crashes by showing which routes return large payloads.
 */
function responseLogger(req, res, next) {
    if (!shouldTrackRequest(req)) {
        return next();
    }

    const requestStartedAt = process.hrtime.bigint();
    const clientDetails = getClientDetails(req);

    requestDiagnosticsStorage.run(
        {
            method: req.method,
            url: req.originalUrl,
            clientSource: clientDetails.source,
            requestOrigin: clientDetails.origin,
            userAgent: clientDetails.userAgent,
        },
        () => {
            const originalJson = res.json.bind(res);

            res.json = function (body) {
                try {
                    if (res.statusCode < 400) {
                        logResponseMetrics(req, res, body, requestStartedAt);
                    }
                } catch {
                    // Never block the response on diagnostics.
                }

                return originalJson(body);
            };

            next();
        },
    );
}

/**
 * Registers a global Sequelize afterFind hook that logs the in-memory size
 * of query results. Sequelize model instances are 3-10x larger in memory
 * than their JSON representation due to metadata, prototypes, _previousDataValues, etc.
 *
 * Uses v8.serialize() for accurate memory measurement.
 */
function registerQuerySizeHook(sequelize) {
    if (sequelize.__fetchDiagnosticsHookRegistered) {
        return;
    }

    sequelize.__fetchDiagnosticsHookRegistered = true;

    sequelize.addHook("afterFind", "fetch-diagnostics", (result, options = {}) => {
        const requestContext = requestDiagnosticsStorage.getStore();
        if (!requestContext || requestContext.method !== "GET" || !result) {
            return;
        }

        try {
            const normalizedResult = normalizeFindResult(result);
            if (!normalizedResult) {
                return;
            }

            const modelName = options.model?.name || options.tableName || "Unknown";
            const { v8SizeBytes, jsonSizeBytes, ratio } = getObjectSizes(normalizedResult.payload);

            if (v8SizeBytes < QUERY_LOG_THRESHOLD && jsonSizeBytes < QUERY_LOG_THRESHOLD) {
                return;
            }

            const includeDepth = countIncludes(options.include);
            const processStats = getProcessMemoryStats();

            DiagnosticsLogger.info(
                `[DB-FETCH] ${requestContext.method} ${requestContext.url} | model=${modelName} | ` +
                    `client=${requestContext.clientSource} | origin=${requestContext.requestOrigin} | ` +
                    `ua=${requestContext.userAgent} | ` +
                    `returned=${normalizedResult.returnedCount} | total=${normalizedResult.totalCount ?? "N/A"} | ` +
                    `v8=${formatBytes(v8SizeBytes)} | json=${formatBytes(jsonSizeBytes)} | ` +
                    `ratio=${ratio}x | includes=${includeDepth} | heap=${processStats.heapUsed} ` +
                    `rss=${processStats.rss}`,
            );
        } catch {
            // Never break queries due to logging
        }
    });
}

/**
 * Logs a single GET response with payload size, inferred record count, and process memory.
 * This gives route-level visibility even when a controller performs multiple DB queries.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @param {unknown} body
 * @param {bigint} requestStartedAt
 */
function logResponseMetrics(req, res, body, requestStartedAt) {
    const jsonString = JSON.stringify(body);
    const sizeBytes = Buffer.byteLength(jsonString, "utf8");

    if (sizeBytes < RESPONSE_LOG_THRESHOLD) {
        return;
    }

    const collectionSummary = summarizeResponseBody(body);
    const durationMs = Number(process.hrtime.bigint() - requestStartedAt) / 1e6;
    const processStats = getProcessMemoryStats();
    const requestContext = requestDiagnosticsStorage.getStore();
    const clientDetails = requestContext || getClientDetails(req);

    DiagnosticsLogger.info(
        `[FETCH-RES] ${req.method} ${req.originalUrl} | status=${res.statusCode} | ` +
            `client=${clientDetails.clientSource || clientDetails.source} | ` +
            `origin=${clientDetails.requestOrigin || clientDetails.origin} | ` +
            `ua=${clientDetails.userAgent} | ` +
            `returned=${collectionSummary.returnedCount} | total=${collectionSummary.totalCount ?? "N/A"} | ` +
            `payload=${formatBytes(sizeBytes)} | duration=${durationMs.toFixed(1)}ms | ` +
            `heap=${processStats.heapUsed} rss=${processStats.rss}`,
    );
}

/**
 * Classifies the caller as browser, mobile-app, or unknown using cheap header heuristics.
 * This avoids extra DB reads while still making OOM diagnostics actionable.
 *
 * @param {import("express").Request} req
 * @returns {{ source: string, origin: string, userAgent: string }}
 */
function getClientDetails(req) {
    const userAgent = getSingleHeaderValue(req.headers["user-agent"]);
    const origin = getSingleHeaderValue(req.headers.origin) || getSingleHeaderValue(req.headers.referer);
    const explicitClientHeader =
        getSingleHeaderValue(req.headers["x-client-source"]) ||
        getSingleHeaderValue(req.headers["x-client-platform"]) ||
        getSingleHeaderValue(req.headers["x-app-platform"]);

    if (explicitClientHeader) {
        const normalizedExplicitClient = explicitClientHeader.toLowerCase();

        if (/(browser|web|admin)/.test(normalizedExplicitClient)) {
            return {
                source: "browser",
                origin: origin || "N/A",
                userAgent: summarizeUserAgent(userAgent),
            };
        }

        if (/(mobile|android|ios|app|flutter|react-native)/.test(normalizedExplicitClient)) {
            return {
                source: "mobile-app",
                origin: origin || "N/A",
                userAgent: summarizeUserAgent(userAgent),
            };
        }
    }

    if (isBrowserRequest(req, userAgent, origin)) {
        return {
            source: "browser",
            origin: origin || "N/A",
            userAgent: summarizeUserAgent(userAgent),
        };
    }

    if (isMobileAppRequest(userAgent)) {
        return {
            source: "mobile-app",
            origin: origin || "N/A",
            userAgent: summarizeUserAgent(userAgent),
        };
    }

    return {
        source: "unknown",
        origin: origin || "N/A",
        userAgent: summarizeUserAgent(userAgent),
    };
}

/**
 * Infers a record count from common API response shapes so logs stay useful without
 * touching every controller.
 *
 * @param {unknown} body
 * @returns {{ returnedCount: number | string, totalCount: number | null }}
 */
function summarizeResponseBody(body) {
    if (Array.isArray(body)) {
        return { returnedCount: body.length, totalCount: body.length };
    }

    if (!body || typeof body !== "object") {
        return { returnedCount: "N/A", totalCount: null };
    }

    if (Array.isArray(body.rows)) {
        return {
            returnedCount: body.rows.length,
            totalCount: normalizeTotalCount(body.count),
        };
    }

    const arrayProperty = findFirstArrayProperty(body);
    if (arrayProperty) {
        return {
            returnedCount: arrayProperty.length,
            totalCount: normalizeTotalCount(body.count) ?? arrayProperty.length,
        };
    }

    return { returnedCount: 1, totalCount: 1 };
}

/**
 * Normalizes Sequelize find results so the diagnostics hook can log lists and single-record
 * fetches through one code path.
 *
 * @param {unknown} result
 * @returns {{ payload: unknown, returnedCount: number, totalCount: number | null } | null}
 */
function normalizeFindResult(result) {
    if (!result) {
        return null;
    }

    if (Array.isArray(result)) {
        return {
            payload: result,
            returnedCount: result.length,
            totalCount: result.length,
        };
    }

    if (result.rows && Array.isArray(result.rows)) {
        return {
            payload: result.rows,
            returnedCount: result.rows.length,
            totalCount: normalizeTotalCount(result.count),
        };
    }

    if (typeof result === "object") {
        return {
            payload: result,
            returnedCount: 1,
            totalCount: 1,
        };
    }

    return null;
}

/**
 * Browsers typically send fetch/client-hint headers or an Origin/Referer, while app clients do not.
 *
 * @param {import("express").Request} req
 * @param {string} userAgent
 * @param {string} origin
 * @returns {boolean}
 */
function isBrowserRequest(req, userAgent, origin) {
    const hasBrowserFetchHeaders =
        Boolean(getSingleHeaderValue(req.headers["sec-fetch-site"])) ||
        Boolean(getSingleHeaderValue(req.headers["sec-fetch-mode"])) ||
        Boolean(getSingleHeaderValue(req.headers["sec-ch-ua"]));

    if (hasBrowserFetchHeaders || Boolean(origin)) {
        return true;
    }

    return /mozilla\//i.test(userAgent) && !isMobileAppRequest(userAgent);
}

/**
 * Native mobile HTTP stacks usually identify themselves via platform- or framework-specific
 * user-agent tokens such as okhttp, Dart, CFNetwork, or explicit iOS/Android markers.
 *
 * @param {string} userAgent
 * @returns {boolean}
 */
function isMobileAppRequest(userAgent) {
    return /(okhttp|dalvik|cfnetwork|dart|flutter|react-native|android|iphone|ipad|ios)/i.test(userAgent);
}

/**
 * Measures serialized size both as a V8 object graph and as JSON so we can compare memory
 * amplification introduced by Sequelize instances and nested associations.
 *
 * @param {unknown} value
 * @returns {{ v8SizeBytes: number, jsonSizeBytes: number, ratio: string }}
 */
function getObjectSizes(value) {
    let v8SizeBytes;
    try {
        v8SizeBytes = serialize(value).byteLength;
    } catch {
        v8SizeBytes = Buffer.byteLength(JSON.stringify(value), "utf8");
    }

    const jsonSizeBytes = Buffer.byteLength(JSON.stringify(value), "utf8");
    const safeJsonSize = Math.max(jsonSizeBytes, 1);

    return {
        v8SizeBytes,
        jsonSizeBytes,
        ratio: (v8SizeBytes / safeJsonSize).toFixed(1),
    };
}

/**
 * Extracts a stable total count from Sequelize results. Grouped count queries can return arrays,
 * so the log keeps the field meaningful instead of printing raw internals.
 *
 * @param {unknown} count
 * @returns {number | null}
 */
function normalizeTotalCount(count) {
    if (typeof count === "number") {
        return count;
    }

    if (Array.isArray(count)) {
        return count.length;
    }

    return null;
}

/**
 * Finds the first array-valued property in a plain response object. The API uses many different
 * keys such as results, data, users, orders, and this avoids per-controller instrumentation.
 *
 * @param {Record<string, unknown>} body
 * @returns {unknown[] | null}
 */
function findFirstArrayProperty(body) {
    const preferredKeys = ["results", "result", "data", "items", "rows"];

    for (const key of preferredKeys) {
        if (Array.isArray(body[key])) {
            return body[key];
        }
    }

    for (const value of Object.values(body)) {
        if (Array.isArray(value)) {
            return value;
        }
    }

    return null;
}

/**
 * Returns process memory figures in megabytes for route-level and DB-level diagnostics.
 *
 * @returns {{ heapUsed: string, rss: string }}
 */
function getProcessMemoryStats() {
    const { rss, heapUsed } = process.memoryUsage();

    return {
        heapUsed: `${(heapUsed / BYTES_IN_MB).toFixed(0)}MB`,
        rss: `${(rss / BYTES_IN_MB).toFixed(0)}MB`,
    };
}

/**
 * Formats byte counts in a log-friendly MB string to keep the output compact.
 *
 * @param {number} sizeBytes
 * @returns {string}
 */
function formatBytes(sizeBytes) {
    return `${(sizeBytes / BYTES_IN_MB).toFixed(2)}MB`;
}

/**
 * Normalizes string and array header values into a single string for diagnostics.
 *
 * @param {string | string[] | undefined} headerValue
 * @returns {string}
 */
function getSingleHeaderValue(headerValue) {
    if (Array.isArray(headerValue)) {
        return headerValue[0] || "";
    }

    return headerValue || "";
}

/**
 * Keeps user-agent logging readable and bounded so diagnostics stay searchable.
 *
 * @param {string} userAgent
 * @returns {string}
 */
function summarizeUserAgent(userAgent) {
    if (!userAgent) {
        return "N/A";
    }

    return userAgent.length > 120 ? `${userAgent.slice(0, 117)}...` : userAgent;
}

/**
 * Ensures diagnostic logging stays focused on API data fetches and skips static asset reads.
 *
 * @param {import("express").Request} req
 * @returns {boolean}
 */
function shouldTrackRequest(req) {
    return (
        req.method === "GET" &&
        !req.originalUrl.startsWith("/uploads") &&
        !req.originalUrl.startsWith("/logs")
    );
}

/**
 * Parses numeric thresholds from env vars and falls back cleanly when the value is missing
 * or invalid.
 *
 * @param {string} envName
 * @param {number} fallbackValue
 * @returns {number}
 */
function getThresholdFromEnv(envName, fallbackValue) {
    const rawValue = process.env[envName];
    const parsedValue = Number(rawValue);

    if (!rawValue || Number.isNaN(parsedValue) || parsedValue < 0) {
        return fallbackValue;
    }

    return parsedValue;
}

/** Count total number of include associations (nested) */
function countIncludes(include) {
    if (!include) return 0;
    let count = 0;
    for (const inc of include) {
        count += 1;
        if (inc.include) {
            count += countIncludes(inc.include);
        }
    }
    return count;
}

module.exports = { responseLogger, registerQuerySizeHook };
