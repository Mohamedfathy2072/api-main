/**
 * Account statements (كشوف الحسابات) controller. Builds, sends, and reads
 * the periodic settlement summaries that an admin issues to a vendor (and,
 * in a future phase, to a delivery driver).
 *
 * v1 only services audience='vendor'. The endpoints accept and validate
 * the audience field anyway so the delivery-statement phase becomes an
 * additive change with no contract break.
 *
 * ─── PROJECT CONVENTION: vendorId in API payloads is User.id ───────────────
 * Across this codebase (`getAllOrders`, `getVendorOrder`, `getVendorStatic`,
 * `deleteOrders`, the admin vendors-dropdown, etc.) the value passed around
 * as `vendorId` in HTTP requests, search params, and Redux is the **User**
 * primary key — NOT the `vendors` row primary key. The actual vendor row is
 * always resolved with `Vendor.findOne({ where: { userId: vendorId } })`.
 *
 * Do NOT use `Vendor.findByPk(vendorId)` here: User.id and Vendor.id are
 * independent autoincrement sequences, so a wrong-table lookup will silently
 * succeed for some vendors (when the numbers happen to collide) and 404 for
 * others — silently archiving the wrong vendor's orders in the worst case.
 *
 * The `Statement.vendor_id` column does store the actual Vendor PK; convert
 * via the resolved row's `.id` after the lookup, never from the request input.
 */

const { Op, fn, col } = require("sequelize");

const Statement = require("../models/statement");
const Order = require("../models/order");
const Vendor = require("../models/vendor");
const User = require("../models/user");
const Admin = require("../models/admin");
const City = require("../models/city");
const sequelize = require("../util/database");
const Logger = require("../util/logger");
const { getUserByToken, getTokenFromRequest } = require("../util/auth");
const { getPaginationParams } = require("../util/pagination");
const { formatMysqlDateTime } = require("../util/time");
const { renderStatementWhatsappBody, sendStatementWhatsappMessage } = require("../util/statementWhatsapp");

/**
 * Order types that count toward a vendor statement BY DEFAULT.
 *
 * `type="delivery"` orders come from `createDeliveryOrder` (the Talabatk
 * Taxi / طلباتك تاكسي flow) — these are ad-hoc delivery requests where
 * the vendor isn't a normal seller, so they're excluded by default.
 *
 * The admin can override this per-statement via the `includeDeliveryType`
 * flag on the preview/create body — when true, delivery-type orders
 * are added to the eligible set.
 */
const VENDOR_STATEMENT_DEFAULT_ORDER_TYPES = ["normal", "whatsapp"];
const VENDOR_STATEMENT_OPTIONAL_ORDER_TYPES = ["delivery"];

/**
 * Order statuses that count toward a vendor statement. Cancelled and
 * trash-deleted orders aren't billable. We intentionally include unfinished
 * statuses (preparing, in the way, etc.) — admins choose the date range,
 * so anything inside it that wasn't actively cancelled is fair game.
 */
const VENDOR_STATEMENT_EXCLUDED_STATUSES = ["cancel", "deleted"];

/**
 * Authenticate an admin caller. Returns the admin User row, or sends a
 * 401/403 response and returns null so the caller can early-out.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @returns {Promise<import("sequelize").Model|null>}
 */
async function authenticateAdmin(req, res) {
    const token = getTokenFromRequest(req);
    if (!token) {
        res.status(401).json({ message: "unauthorized" });
        return null;
    }

    const user = await getUserByToken(token, [{ model: Admin }]);
    if (!user || !user.admin) {
        res.status(403).json({ message: "forbidden" });
        return null;
    }

    return user;
}

/**
 * Authenticate either an admin OR a vendor caller — used by the read-only
 * statements endpoints (list + detail) so vendors can see their own
 * statements through the same UI page admins use.
 *
 * Returns `{ user, isAdmin, vendor }`:
 * - `user` is the User row (with the matching role association eager-loaded)
 * - `isAdmin` true when the caller has a row in `admins`
 * - `vendor` is the caller's Vendor row when `isAdmin === false` and the
 *   user has role='vendor'; null otherwise.
 *
 * Sends 401/403 and returns null on auth failure.
 */
async function authenticateAdminOrVendor(req, res) {
    const token = getTokenFromRequest(req);
    if (!token) {
        res.status(401).json({ message: "unauthorized" });
        return null;
    }

    const user = await getUserByToken(token, [{ model: Admin }, { model: Vendor }]);
    if (!user) {
        res.status(403).json({ message: "forbidden" });
        return null;
    }

    if (user.admin) {
        return { user, isAdmin: true, vendor: null };
    }

    if (user.role === "vendor" && user.vendor) {
        return { user, isAdmin: false, vendor: user.vendor };
    }

    res.status(403).json({ message: "forbidden" });
    return null;
}

/**
 * Build the WHERE clause that selects orders eligible for a vendor
 * statement. Used by both preview and create paths so they're guaranteed
 * to match the same set of orders.
 *
 * @param {object} params
 * @param {number} params.vendorId   Vendor.id
 * @param {Date|string} params.startDate
 * @param {Date|string} params.endDate
 * @param {boolean} [params.includeDeliveryType] When true, also include
 *   `type='delivery'` (Talabatk Taxi) orders in the statement. Defaults
 *   to false — admins opt in per-statement via the modal toggle.
 * @returns {object}
 */
function buildVendorStatementOrdersWhere({ vendorId, startDate, endDate, includeDeliveryType = false }) {
    const eligibleTypes = includeDeliveryType
        ? [...VENDOR_STATEMENT_DEFAULT_ORDER_TYPES, ...VENDOR_STATEMENT_OPTIONAL_ORDER_TYPES]
        : VENDOR_STATEMENT_DEFAULT_ORDER_TYPES;

    return {
        vendorId,
        type: { [Op.in]: eligibleTypes },
        status: { [Op.notIn]: VENDOR_STATEMENT_EXCLUDED_STATUSES },
        vendor_statement_id: null,
        deleted_for_vendor: false,
        createdAt: {
            [Op.gte]: formatMysqlDateTime(new Date(startDate)),
            [Op.lte]: formatMysqlDateTime(new Date(endDate)),
        },
    };
}

/**
 * Compute the totals/commission/net for a (subtotal, shipping, percentage)
 * triple, dispatched by audience. Pure function. The same math runs in
 * both preview and create so they always agree.
 *
 * @param {object} args
 * @param {"vendor"|"delivery"} args.audience
 * @param {number} args.subtotal
 * @param {number} args.shippingTotal
 * @param {number} args.percentage   0..100
 * @returns {{ commission: number, netAmount: number, baseLabel: string }}
 */
function computeStatementBreakdown({ audience, subtotal, shippingTotal, percentage }) {
    const safePercentage = Number.isFinite(percentage) ? percentage : 0;

    if (audience === "vendor") {
        const commission = (Number(subtotal) * safePercentage) / 100;
        return {
            commission: Number(commission.toFixed(2)),
            netAmount: Number((Number(subtotal) - commission).toFixed(2)),
            baseLabel: "subtotal",
        };
    }

    // audience === "delivery" (future)
    const commission = (Number(shippingTotal) * safePercentage) / 100;
    return {
        commission: Number(commission.toFixed(2)),
        netAmount: Number((Number(shippingTotal) - commission).toFixed(2)),
        baseLabel: "shipping",
    };
}

/**
 * Validate and normalize the body of preview/create requests. Returns
 * `{ ok: true, data }` on success or `{ ok: false, status, message }` on
 * failure so callers can early-out cleanly.
 *
 * @param {object} body
 */
function validateStatementBody(body) {
    const audience = body?.audience;
    if (audience !== "vendor" && audience !== "delivery") {
        return { ok: false, status: 400, message: "audience must be 'vendor' or 'delivery'" };
    }

    if (audience === "delivery") {
        // Reserved for the future phase; reject explicitly so callers don't
        // think it works silently.
        return { ok: false, status: 400, message: "delivery statements are not enabled yet" };
    }

    const vendorId = body.vendorId !== undefined ? Number(body.vendorId) : null;
    if (audience === "vendor" && (!vendorId || !Number.isFinite(vendorId))) {
        return { ok: false, status: 400, message: "vendorId is required for vendor statements" };
    }

    const startDateRaw = body.startDate;
    const endDateRaw = body.endDate;
    const startDate = startDateRaw ? new Date(startDateRaw) : null;
    const endDate = endDateRaw ? new Date(endDateRaw) : null;
    if (!startDate || Number.isNaN(startDate.getTime())) {
        return { ok: false, status: 400, message: "startDate is required" };
    }
    if (!endDate || Number.isNaN(endDate.getTime())) {
        return { ok: false, status: 400, message: "endDate is required" };
    }
    if (endDate < startDate) {
        return { ok: false, status: 400, message: "endDate must be on or after startDate" };
    }

    const percentage = Number(body.percentage);
    if (!Number.isFinite(percentage) || percentage < 0 || percentage > 100) {
        return { ok: false, status: 400, message: "percentage must be between 0 and 100" };
    }

    // `includeDeliveryType` is the toggle "إحتساب طلبات الدلفري التابعة
    // للمطعم (اطلب دلفري)" from the modal. Default false — only count
    // Talabatk Taxi orders if the admin explicitly opts in. Accept either
    // the boolean true or the string "true" so JSON and form callers both
    // work cleanly.
    const includeDeliveryType = body.includeDeliveryType === true || body.includeDeliveryType === "true";

    return {
        ok: true,
        data: { audience, vendorId, startDate, endDate, percentage, includeDeliveryType },
    };
}

/**
 * Aggregate orders eligible for a vendor statement and compute the
 * breakdown. Pure read — no DB writes. Returns the snapshot the preview
 * endpoint surfaces and that the create endpoint persists.
 *
 * @param {object} params
 */
async function buildVendorStatementSnapshot({
    vendorId,
    startDate,
    endDate,
    percentage,
    includeDeliveryType,
}) {
    const where = buildVendorStatementOrdersWhere({
        vendorId,
        startDate,
        endDate,
        includeDeliveryType,
    });

    // One query for IDs (caller may want them) + one aggregate query.
    const [rows, aggregate] = await Promise.all([
        Order.findAll({
            attributes: ["id"],
            where,
            order: [["createdAt", "ASC"]],
            raw: true,
        }),
        Order.findOne({
            attributes: [
                [fn("COUNT", col("id")), "ordersCount"],
                [fn("COALESCE", fn("SUM", col("subtotal")), 0), "subtotal"],
                [fn("COALESCE", fn("SUM", col("shipping")), 0), "shippingTotal"],
                [fn("COALESCE", fn("SUM", col("total")), 0), "total"],
            ],
            where,
            raw: true,
        }),
    ]);

    const ordersCount = Number(aggregate?.ordersCount) || 0;
    const subtotal = Number(aggregate?.subtotal) || 0;
    const shippingTotal = Number(aggregate?.shippingTotal) || 0;
    const total = Number(aggregate?.total) || 0;

    const { commission, netAmount } = computeStatementBreakdown({
        audience: "vendor",
        subtotal,
        shippingTotal,
        percentage,
    });

    return {
        ordersCount,
        subtotal,
        shippingTotal,
        total,
        percentage,
        commission,
        netAmount,
        orderIds: rows.map((r) => r.id),
    };
}

/**
 * POST /api/statements/preview
 *
 * Read-only. Returns the exact orderIds and totals that a subsequent POST
 * /api/statements with the same body would archive. Also returns the
 * rendered WhatsApp body that would be sent, so the admin sees what the
 * vendor will receive.
 */
exports.previewStatement = async (req, res, next) => {
    try {
        const adminUser = await authenticateAdmin(req, res);
        if (!adminUser) {
            return undefined;
        }

        const validation = validateStatementBody(req.body);
        if (!validation.ok) {
            return res.status(validation.status).json({ message: validation.message });
        }

        const { audience, vendorId, startDate, endDate, percentage, includeDeliveryType } = validation.data;

        // `vendorId` from the request is User.id (project convention — see
        // header docstring). Resolve via the Vendor.userId index, never
        // findByPk.
        const vendor = await Vendor.findOne({
            where: { userId: vendorId },
            include: [{ model: User, attributes: ["id", "name", "phone", "cityId"] }],
        });
        if (!vendor || !vendor.user) {
            return res.status(404).json({ message: "vendor not found" });
        }

        // Non-super admins are scoped to their own city.
        if (!adminUser.admin.super_admin && Number(vendor.user.cityId) !== Number(adminUser.cityId)) {
            return res.status(403).json({ message: "vendor is in a different city" });
        }

        const snapshot = await buildVendorStatementSnapshot({
            vendorId: vendor.id,
            startDate,
            endDate,
            percentage,
            includeDeliveryType,
        });

        const whatsappMessage = renderStatementWhatsappBody({
            audience,
            start_date: startDate,
            end_date: endDate,
            orders_count: snapshot.ordersCount,
            subtotal: snapshot.subtotal,
            commission: snapshot.commission,
            net_amount: snapshot.netAmount,
        });

        return res.status(200).json({
            audience,
            vendorId: vendor.id,
            vendorName: vendor.user.name,
            vendorPhone: vendor.user.phone,
            cityId: vendor.user.cityId,
            startDate,
            endDate,
            percentage,
            ordersCount: snapshot.ordersCount,
            subtotal: snapshot.subtotal,
            shippingTotal: snapshot.shippingTotal,
            total: snapshot.total,
            commission: snapshot.commission,
            netAmount: snapshot.netAmount,
            orderIds: snapshot.orderIds,
            whatsappMessage,
        });
    } catch (error) {
        Logger.error("previewStatement failed:", error);
        return next(error);
    }
};

/**
 * POST /api/statements
 *
 * Atomic flow:
 *   1. Recompute the snapshot inside a transaction.
 *   2. INSERT the Statement row with whatsapp_send_status='pending' and
 *      the rendered body.
 *   3. UPDATE matching orders SET vendor_statement_id=<new>,
 *      deleted_for_vendor=true. Re-check that the affected row count
 *      matches the snapshot — if another admin raced us to archive
 *      overlapping orders, ROLLBACK and return 409.
 *   4. COMMIT, then send WhatsApp outside the transaction.
 *   5. Update the Statement row with the final whatsapp_send_status.
 */
exports.createStatement = async (req, res, next) => {
    try {
        const adminUser = await authenticateAdmin(req, res);
        if (!adminUser) {
            return undefined;
        }

        const validation = validateStatementBody(req.body);
        if (!validation.ok) {
            return res.status(validation.status).json({ message: validation.message });
        }

        const { audience, vendorId, startDate, endDate, percentage, includeDeliveryType } = validation.data;

        // `vendorId` from the request is User.id (project convention — see
        // header docstring). Resolve via the Vendor.userId index, never
        // findByPk.
        const vendor = await Vendor.findOne({
            where: { userId: vendorId },
            include: [{ model: User, attributes: ["id", "name", "phone", "cityId"] }],
        });
        if (!vendor || !vendor.user) {
            return res.status(404).json({ message: "vendor not found" });
        }
        if (!adminUser.admin.super_admin && Number(vendor.user.cityId) !== Number(adminUser.cityId)) {
            return res.status(403).json({ message: "vendor is in a different city" });
        }
        if (!vendor.user.phone) {
            return res.status(400).json({ message: "vendor has no phone on file; cannot send statement" });
        }

        // Inside one transaction so the archival is atomic with the
        // statement row insertion. The WhatsApp send happens AFTER commit
        // because it's external I/O and we don't want a slow API call to
        // hold a DB transaction open.
        const created = await sequelize.transaction(async (transaction) => {
            const where = buildVendorStatementOrdersWhere({
                vendorId: vendor.id,
                startDate,
                endDate,
                includeDeliveryType,
            });

            const aggregate = await Order.findOne({
                attributes: [
                    [fn("COUNT", col("id")), "ordersCount"],
                    [fn("COALESCE", fn("SUM", col("subtotal")), 0), "subtotal"],
                    [fn("COALESCE", fn("SUM", col("shipping")), 0), "shippingTotal"],
                    [fn("COALESCE", fn("SUM", col("total")), 0), "total"],
                ],
                where,
                raw: true,
                transaction,
            });

            const ordersCount = Number(aggregate?.ordersCount) || 0;
            if (ordersCount === 0) {
                const error = new Error("no orders match this date range");
                error.statusCode = 400;
                throw error;
            }

            const subtotal = Number(aggregate?.subtotal) || 0;
            const shippingTotal = Number(aggregate?.shippingTotal) || 0;
            const total = Number(aggregate?.total) || 0;

            const { commission, netAmount } = computeStatementBreakdown({
                audience,
                subtotal,
                shippingTotal,
                percentage,
            });

            // Render once and persist. Future re-sends will replay this
            // exact body.
            const whatsappMessage = renderStatementWhatsappBody({
                audience,
                start_date: startDate,
                end_date: endDate,
                orders_count: ordersCount,
                subtotal,
                commission,
                net_amount: netAmount,
            });

            const statement = await Statement.create(
                {
                    audience,
                    vendor_id: vendor.id,
                    delivery_user_id: null,
                    cityId: vendor.user.cityId,
                    start_date: startDate,
                    end_date: endDate,
                    orders_count: ordersCount,
                    subtotal,
                    shipping_total: shippingTotal,
                    total,
                    percentage,
                    commission,
                    net_amount: netAmount,
                    whatsapp_phone: vendor.user.phone,
                    whatsapp_message: whatsappMessage,
                    whatsapp_send_status: "pending",
                    whatsapp_response_id: null,
                    whatsapp_error: null,
                    sent_at: null,
                    sent_by_admin_user_id: adminUser.id,
                },
                { transaction },
            );

            // Re-fetch the IDs so the UPDATE targets exactly what the
            // aggregate counted. We require vendor_statement_id IS NULL in
            // the WHERE so a concurrent send can't double-archive.
            const targetRows = await Order.findAll({
                attributes: ["id"],
                where,
                transaction,
            });

            if (targetRows.length !== ordersCount) {
                // Concurrent change between aggregate and ID fetch — bail.
                const error = new Error("orders changed during statement creation; please retry");
                error.statusCode = 409;
                throw error;
            }

            const orderIds = targetRows.map((r) => r.id);

            const [affected] = await Order.update(
                {
                    vendor_statement_id: statement.id,
                    deleted_for_vendor: true,
                },
                {
                    where: {
                        id: { [Op.in]: orderIds },
                        vendor_statement_id: null,
                    },
                    transaction,
                },
            );

            if (affected !== ordersCount) {
                const error = new Error("orders changed during statement creation; please retry");
                error.statusCode = 409;
                throw error;
            }

            return statement;
        });

        // After commit: send WhatsApp. We refresh the row at the end with
        // the actual delivery status so the listing/detail pages show
        // accurate state regardless of UltraMsg outcome.
        const sendResult = await sendStatementWhatsappMessage(created, vendor.user.cityId);

        await created.update({
            whatsapp_send_status: sendResult.ok ? "sent" : "failed",
            whatsapp_response_id: sendResult.responseId,
            whatsapp_error: sendResult.ok ? null : sendResult.error,
            sent_at: sendResult.ok ? new Date() : null,
        });

        const fresh = await Statement.findByPk(created.id);
        return res.status(201).json({
            message: sendResult.ok ? "statement sent" : "statement created; whatsapp send failed",
            statement: fresh,
        });
    } catch (error) {
        if (error?.statusCode) {
            return res.status(error.statusCode).json({ message: error.message });
        }
        Logger.error("createStatement failed:", error);
        return next(error);
    }
};

/**
 * GET /api/statements
 *
 * Visible to:
 * - admins (super_admin sees all cities; non-super scoped to own cityId)
 * - vendor users (audience and vendor_id forced to their own — vendors
 *   see only their own statements through the same UI page admins use)
 *
 * Filters from query string (admin only): audience (default 'vendor'),
 * vendorId, deliveryUserId, startDate, endDate, cityId.
 */
exports.listStatements = async (req, res, next) => {
    try {
        const ctx = await authenticateAdminOrVendor(req, res);
        if (!ctx) {
            return undefined;
        }

        const { limit, offset } = getPaginationParams(req.query);

        const filters = {};

        if (ctx.isAdmin) {
            const audience = req.query.audience || "vendor";
            if (audience !== "vendor" && audience !== "delivery") {
                return res.status(400).json({ message: "audience must be 'vendor' or 'delivery'" });
            }
            filters.audience = audience;

            if (req.query.vendorId) {
                // `vendorId` from the frontend is User.id (project convention
                // — see header docstring). Resolve to the actual Vendor.id
                // before applying, since `statements.vendor_id` stores the
                // Vendor row PK, not User.id. Unknown vendor → unmatchable
                // filter (returns zero rows rather than silently dropping).
                const vendor = await Vendor.findOne({
                    where: { userId: req.query.vendorId },
                    attributes: ["id"],
                });
                filters.vendor_id = vendor ? vendor.id : -1;
            }
            if (req.query.deliveryUserId) {
                // delivery_user_id stores users.id directly, so no
                // conversion needed.
                filters.delivery_user_id = Number(req.query.deliveryUserId);
            }

            // City scoping
            if (ctx.user.admin.super_admin) {
                if (req.query.cityId) {
                    filters.cityId = Number(req.query.cityId);
                }
            } else {
                filters.cityId = Number(ctx.user.cityId);
            }
        } else {
            // Vendor caller: forced to audience='vendor' + their own
            // vendor_id. Any audience/vendorId/cityId in the query string
            // is ignored — vendors don't get to widen the filter.
            filters.audience = "vendor";
            filters.vendor_id = ctx.vendor.id;
        }

        if (req.query.startDate) {
            filters.createdAt = filters.createdAt || {};
            filters.createdAt[Op.gte] = formatMysqlDateTime(new Date(req.query.startDate));
        }
        if (req.query.endDate) {
            filters.createdAt = filters.createdAt || {};
            filters.createdAt[Op.lte] = formatMysqlDateTime(new Date(req.query.endDate));
        }

        // Payment-status filter: "true" → only paid, "false" → only
        // unpaid, missing → both. Available to both admin and vendor
        // callers (vendors want to filter "what am I still owed").
        if (req.query.isPaid === "true" || req.query.isPaid === "false") {
            filters.is_paid = req.query.isPaid === "true";
        }

        const [rows, count] = await Promise.all([
            Statement.findAll({
                where: filters,
                limit,
                offset,
                order: [
                    ["sent_at", "DESC"],
                    ["createdAt", "DESC"],
                ],
                include: [
                    {
                        model: Vendor,
                        include: [{ model: User, attributes: ["id", "name", "phone"] }],
                    },
                    { model: City, attributes: ["id", "name"] },
                    { model: User, as: "sentBy", attributes: ["id", "name"] },
                    { model: User, as: "paidBy", attributes: ["id", "name"] },
                ],
            }),
            Statement.count({ where: filters }),
        ]);

        return res.status(200).json({
            count,
            pages: Math.ceil(count / limit),
            results: rows,
        });
    } catch (error) {
        Logger.error("listStatements failed:", error);
        return next(error);
    }
};

/**
 * GET /api/statements/:id
 *
 * Returns a single statement plus the orders included in it.
 */
exports.getStatement = async (req, res, next) => {
    try {
        const ctx = await authenticateAdminOrVendor(req, res);
        if (!ctx) {
            return undefined;
        }

        const statement = await Statement.findByPk(req.params.id, {
            include: [
                {
                    model: Vendor,
                    include: [{ model: User, attributes: ["id", "name", "phone"] }],
                },
                { model: City, attributes: ["id", "name"] },
                { model: User, as: "sentBy", attributes: ["id", "name"] },
                { model: User, as: "paidBy", attributes: ["id", "name"] },
            ],
        });
        if (!statement) {
            return res.status(404).json({ message: "statement not found" });
        }

        if (ctx.isAdmin) {
            if (!ctx.user.admin.super_admin && Number(statement.cityId) !== Number(ctx.user.cityId)) {
                return res.status(403).json({ message: "forbidden" });
            }
        } else {
            // Vendor caller — must own the statement.
            if (statement.audience !== "vendor" || Number(statement.vendor_id) !== Number(ctx.vendor.id)) {
                return res.status(403).json({ message: "forbidden" });
            }
        }

        const orderForeignKey =
            statement.audience === "vendor" ? "vendor_statement_id" : "delivery_statement_id";
        const orders = await Order.findAll({
            where: { [orderForeignKey]: statement.id },
            order: [["createdAt", "ASC"]],
        });

        return res.status(200).json({
            statement,
            orders,
        });
    } catch (error) {
        Logger.error("getStatement failed:", error);
        return next(error);
    }
};

/**
 * POST /api/statements/:id/resend
 *
 * Re-send the persisted WhatsApp body (snapshot) to the persisted phone.
 * Updates whatsapp_send_status, whatsapp_response_id, whatsapp_error and
 * (on success) sent_at. The rest of the row is immutable.
 */
exports.resendStatement = async (req, res, next) => {
    try {
        const adminUser = await authenticateAdmin(req, res);
        if (!adminUser) {
            return undefined;
        }

        const statement = await Statement.findByPk(req.params.id);
        if (!statement) {
            return res.status(404).json({ message: "statement not found" });
        }
        if (!adminUser.admin.super_admin && Number(statement.cityId) !== Number(adminUser.cityId)) {
            return res.status(403).json({ message: "forbidden" });
        }

        const sendResult = await sendStatementWhatsappMessage(statement, statement.cityId);

        await statement.update({
            whatsapp_send_status: sendResult.ok ? "sent" : "failed",
            whatsapp_response_id: sendResult.responseId,
            whatsapp_error: sendResult.ok ? null : sendResult.error,
            sent_at: sendResult.ok ? new Date() : statement.sent_at,
        });

        return res.status(200).json({
            message: sendResult.ok ? "statement resent" : "resend failed",
            statement,
        });
    } catch (error) {
        Logger.error("resendStatement failed:", error);
        return next(error);
    }
};

/**
 * PATCH /api/statements/:id/payment
 *
 * Marks a statement paid or unpaid. Admin-only — same tier as create /
 * resend; not super-admin-only because the action is internal book-
 * keeping (it does NOT trigger any external effect like a WhatsApp).
 * Vendors can SEE the paid status via getStatement / listStatements but
 * can't change it.
 *
 * Body: { isPaid: boolean }
 *
 * Behavior:
 * - flipping to true: stamps `paid_at = now()` and
 *   `paid_by_admin_user_id = <caller>`.
 * - flipping to false: clears `paid_by_admin_user_id` (no current marker)
 *   but leaves `paid_at` alone so we keep the audit signal of "this WAS
 *   paid at some point." A fresh re-mark overwrites both.
 * - Idempotent for "already in that state" — returns the row unchanged.
 */
exports.setStatementPayment = async (req, res, next) => {
    try {
        const adminUser = await authenticateAdmin(req, res);
        if (!adminUser) {
            return undefined;
        }

        const raw = req.body?.isPaid;
        const isPaid = raw === true || raw === "true";
        const isUnpaid = raw === false || raw === "false";
        if (!isPaid && !isUnpaid) {
            return res.status(400).json({ message: "isPaid is required (boolean true/false)" });
        }

        const statement = await Statement.findByPk(req.params.id);
        if (!statement) {
            return res.status(404).json({ message: "statement not found" });
        }
        if (!adminUser.admin.super_admin && Number(statement.cityId) !== Number(adminUser.cityId)) {
            return res.status(403).json({ message: "forbidden" });
        }

        if (isPaid) {
            await statement.update({
                is_paid: true,
                paid_at: new Date(),
                paid_by_admin_user_id: adminUser.id,
            });
        } else {
            await statement.update({
                is_paid: false,
                paid_by_admin_user_id: null,
                // paid_at intentionally left intact — see docstring.
            });
        }

        const fresh = await Statement.findByPk(statement.id, {
            include: [
                {
                    model: Vendor,
                    include: [{ model: User, attributes: ["id", "name", "phone"] }],
                },
                { model: City, attributes: ["id", "name"] },
                { model: User, as: "sentBy", attributes: ["id", "name"] },
                { model: User, as: "paidBy", attributes: ["id", "name"] },
            ],
        });

        return res.status(200).json({
            message: isPaid ? "statement marked paid" : "statement marked unpaid",
            statement: fresh,
        });
    } catch (error) {
        Logger.error("setStatementPayment failed:", error);
        return next(error);
    }
};
