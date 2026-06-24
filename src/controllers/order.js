const Area = require("../models/area");
const Cart = require("../models/cart");
const CartProduct = require("../models/cartProduct");
const Product = require("../models/product");
const Order = require("../models/order");
const User = require("../models/user");
const Vendor = require("../models/vendor");
const Option = require("../models/option");
const admin = require("../util/firebaseAdmin");
const Notification = require("../models/notifications");
const { Op, Sequelize } = require("sequelize");
const Delivery = require("../models/delivery");
const Logger = require("../util/logger");
const { calculateShippingCost } = require("../util/shipping");
const { normalizePhoneToLocal } = require("../util/phone");
// const { getIO } = require("../app");
const OrderTimeLine = require("../models/orderTimeLine");
const ProductImage = require("../models/productImage");
const Alert = require("../models/alert");
const Admin = require("../models/admin");
const { getFormattedDateTimeInUTC } = require("../util/time");
const { getPaginationParams } = require("../util/pagination");
const { getUserByToken } = require("../util/auth");
const { verifyUserToken } = require("../util/userTokens");
const { sendFcmToUser, FCM_DEFAULT_ALARM_PAYLOAD, FCM_CRITICAL_ALARM_PAYLOAD } = require("../util/fcmTokens");
const {
    sendWhatsappMessage,
    shouldSkipVendorOrderCreatedWhatsapp,
    shouldSkipUserWhatsapp,
    shouldIncludeUserOrderWhatsappCancellationNotice,
} = require("../util/whatsappMessages");
const { sendDashboardNotification } = require("../util/dashboardNotifications");
const { formatMysqlDateTime } = require("../util/time");
const { toFiniteNumberOrZero } = require("../util/number");
const { orderStatusArabicNames } = require("../util/orderStatus");

const getOrderListTotals = async (where) => {
    const [total, totalShipping] = await Promise.all([
        Order.sum("subtotal", { where }),
        Order.sum("shipping", { where }),
    ]);

    return {
        total: toFiniteNumberOrZero(total),
        totalShipping: toFiniteNumberOrZero(totalShipping),
    };
};

exports.createOrder = async (req, res) => {
    const { areaId, address, name, phone, location, notes, lang, lat } = req.body;

    try {
        let vendor = null;

        let shipping = 0,
            total = 0,
            total_quantity = 0,
            products = "",
            isFree = false;

        const token = req.headers.authorization.split(" ")[1]; // get token from Authorization header

        const decodedToken = verifyUserToken(token);

        const user = await User.findByPk(decodedToken.userId);

        if (!user) {
            return res.status(404).json({ message: "user not found" });
        }

        if (!user.active || user.isBlocked) {
            return res.status(403).json({ message: "تم ايقاف حسابك مؤقتا" });
        }

        const cart = await Cart.findOne({
            where: { userId: decodedToken.userId },
            include: [
                {
                    model: CartProduct,
                    include: [
                        {
                            model: Product,
                            include: {
                                model: User,
                                attributes: ["id", "name", "cityId", "phone"],
                                include: [{ model: Area }, Vendor],
                            },
                        },
                        Option,
                    ],
                    where: { ordered: false },
                },
            ],
        });

        if (!cart) {
            return res.status(400).json({ message: "no items in cart" });
        }

        const area = cart.cart_products[0]?.product.user.areas.find((item) => item.id === +areaId);

        if (!area) {
            return res.status(400).json({ message: "المطعم لا يدعم التوصيل لهذه المنطقه" });
        }

        if (cart.cart_products[0]?.product.user.vendor.status !== "open") {
            return res.status(400).json({ message: "هذا المطعم مغلق حاليا!" });
        }

        const cityClosed = await Alert.findOne({
            where: { name: "app_status", cityId: cart.cart_products[0]?.product.user.cityId },
        });
        if (cityClosed?.active) {
            return res.status(400).json({ message: "المدينه مغلقه حاليا" });
        }
        // calculate shipping cost
        products += `
    اسم المطعم:${cart.cart_products[0]?.product.user.name}
    ----------------------------------
    `;
        for (const e of cart.cart_products) {
            total += +e.total;
            total_quantity += +e.quantity;
            products += `الكميه:${e.quantity}
      ${e.product.title}
      -----------------------------
      الاضافات:
      `;
            e.options?.forEach((e) => {
                products += `
        ${e.name}
        `;
            });
            if (typeof e.notes === "string" && e.notes.trim()) {
                products += `
      ملاحظات المنتج: ${e.notes.trim()}`;
            }
            products += `
      -----------------------------`;
            await Product.update(
                { orders: +e.product.orders + +e.quantity },
                { where: { id: e.product.id } },
            );

            if (vendor && vendor?.id && +e.product.user.id !== +vendor?.id) {
                return res.status(400).json({ message: "لا يمكنك طلب طلبيه بأكثر من مطعم في نفس الطلبيه" });
            }
            vendor = e.product.user;
        }

        if (lang !== "delivery") {
            shipping = 0;
        } else {
            shipping = await calculateShippingCost({
                userId: decodedToken.userId,
                cityId: vendor.cityId,
                vendor: vendor.vendor,
                cartTotal: cart.total,
                areaDeliveryCost: area.delivery_cost.cost,
            });
        }
        const currentDate = getFormattedDateTimeInUTC();

        const points = await Alert.findOne({
            attributes: ["content", "active"],
            where: {
                name: "points",
            },
        });

        if (+user.points >= +shipping + +total) {
            isFree = true;
            await user.update({
                points: +user.points - +shipping + +total,
            });
        }

        //save order
        const order = await Order.create({
            address,
            total_quantity,
            subtotal: +total,
            shipping,
            name,
            phone: normalizePhoneToLocal(phone),
            location,
            notes,
            total: shipping + +total,
            userId: decodedToken.userId,
            areaId,
            updatedTime: currentDate,
            status: "not started",
            vendorId: vendor.vendor.id,
            cityId: vendor.cityId,
            lang: lang,
            lat,
            isFree,
        });

        if (+points.content > 0 && points.active && !isFree) {
            await user.update({
                points: +points.content + user.points,
            });
        }

        sendDashboardNotification({
            event: "new-order-admin",
            payload: order,
            cityId: order.cityId,
            vendorUserId: vendor.id,
        });
        //assign order id to cart product
        await CartProduct.update(
            {
                ordered: true,
                orderId: order.id,
            },
            { where: { ordered: false, cartId: cart.id } },
        );

        cart.total_quantity = 0;

        cart.total = 0;

        await cart.save();

        //send order to vendor

        // const admins = await User.findAll({
        //   attributes: ["id", "fcm", "cityId"],
        //   where: { role: { [Op.in]: ["admin"] } },
        //   include: [{ model: Admin }],
        // });

        await OrderTimeLine.create({
            orderId: order.id,
            content: `لقد تم انشاء الطلب من قبل ${name}`,
        });

        const messaging = admin.messaging();
        const skipVendorOrderCreatedWhatsapp = shouldSkipVendorOrderCreatedWhatsapp(vendor.cityId);
        const skipUserWhatsapp = shouldSkipUserWhatsapp(vendor.cityId);
        const includeUserOrderWhatsappCancellationNotice = shouldIncludeUserOrderWhatsappCancellationNotice(
            vendor.cityId,
        );

        try {
            const deliveries = await User.findAll({
                where: {
                    cityId: +order.cityId,
                    role: "delivery",
                },
                attributes: ["id"],
                include: [{ model: Delivery, include: [Area] }],
            });
            await Promise.all(
                deliveries.map(async (delivery) => {
                    if (!delivery.delivery) return;
                    const areaIds = delivery.delivery.areas.map((a) => +a.id);
                    const orderAreaId = +order.areaId;
                    if (areaIds.length !== 0 && !areaIds.includes(orderAreaId)) return;
                    await sendFcmToUser(delivery.id, {
                        notification: {
                            title: "طلب جديد",
                            body: `هناك طلب جديد من ${order.name}`,
                        },
                        ...FCM_CRITICAL_ALARM_PAYLOAD,
                    });
                }),
            );
            await sendFcmToUser(vendor.id, {
                notification: {
                    title: "طلب جديد",
                    body: `هناك طلب جديد من ${name}`,
                },
                ...FCM_CRITICAL_ALARM_PAYLOAD,
            });

            await messaging.send({
                topic: `vendor_${vendor.phone}`,
                notification: {
                    title: "طلب جديد",
                    body: `هناك طلب جديد من ${name}`,
                },
                ...FCM_CRITICAL_ALARM_PAYLOAD,
            });
        } catch (error) {
            Logger.warn("createOrder notifications failed:", error);
        }

        await Notification.create({
            userId: vendor.userId,
            title: "طلب جديد",
            description: `هناك طلب جديد من ${name}`,
            orderId: order.id,
        });
        const orderNotes = typeof notes === "string" && notes.trim() ? notes.trim() : "لا يوجد";
        if (!skipUserWhatsapp) {
            sendWhatsappMessage(
                phone,
                `
      مرحبا طلبت طلبيه من طلباتك .
      قيمه الطلب:
      ${total} شيكل
      الشحن:
      ${shipping} شيكل
      المجموع :
      ${total + shipping} شيكل
      --------------------------
      ${products}
      ملاحظات الطلب:
      ${orderNotes}
      --------------------------
      ${
          includeUserOrderWhatsappCancellationNotice
              ? `اذا كان لديك مشكله بالطلب او تريد الغاء الطلب (كحد اقصى 3 دقائق من طلب الطلبيه ) التواصل مع المطعم : ${vendor.phone}`
              : ""
      }
      `,
                +order.cityId,
            );
        }
        if (!skipVendorOrderCreatedWhatsapp) {
            sendWhatsappMessage(
                vendor.phone,
                `
      مرحبا هناك طلبيه جديده من طلباتك .
      قيمه الطلب:
      ${total} شيكل
      الشحن:
      ${shipping} شيكل
      المجموع : 
      ${total + shipping} شيكل
      --------------------------
      ${products}
      ملاحظات الطلب:
      ${orderNotes}
      --------------------------
      `,
                +order.cityId,
            );
        }
        return res.status(200).json({ message: "success", order });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

/**
 * Creates a delivery-type order. Serves two use cases:
 *
 * 1. **Vendor-initiated**: A vendor creates a delivery request for one of their
 *    pending orders (e.g., the vendor wants a driver to pick up and deliver).
 *    The vendor is identified automatically from the authenticated user's
 *    Vendor association.
 *
 * 2. **User-initiated**: A regular user requests an on-demand service such as
 *    Talabatk Taxi or طلباتك اطلب اي غرض (order anything). The user passes
 *    `vendorId` in the request body to specify which service vendor to use.
 *    The order is linked to both the service vendor and the requesting user.
 *
 * Caller type is detected automatically: if the authenticated user has a
 * Vendor association, they are treated as a vendor caller; otherwise, as a
 * user caller who must provide `vendorId` in the request body.
 *
 * @param {object} req.body
 * @param {number} req.body.areaId - Delivery area ID
 * @param {string} req.body.address - Delivery address
 * @param {string} req.body.name - Recipient name
 * @param {string} req.body.phone - Recipient phone
 * @param {string} [req.body.location] - Location coordinates
 * @param {string} [req.body.notes] - Order notes
 * @param {number} req.body.total - Order subtotal
 * @param {number} [req.body.time] - Estimated time
 * @param {number} [req.body.vendorId] - Required for user callers. The **user ID** of the
 *   service vendor (e.g., Talabatk Taxi, طلباتك اطلب اي غرض). This is the vendor's
 *   user ID (not the Vendor table PK). Ignored for vendor callers.
 */
exports.createDeliveryOrder = async (req, res) => {
    const { areaId, address, name, phone, location, notes, total, time, vendorId: bodyVendorId } = req.body;

    try {
        let shipping = 0;
        const isFree = false;

        const token = req.headers.authorization.split(" ")[1]; // get token from Authorization header

        const decodedToken = verifyUserToken(token);

        const user = await User.findByPk(decodedToken.userId, {
            include: [Vendor, Area],
        });

        if (!user) {
            return res.status(404).json({ message: "user not found" });
        }

        if (user.isBlocked || !user.active) {
            return res.status(403).json({ message: "تم ايقاف حسابك مؤقتا" });
        }

        /** @type {boolean} Whether the caller is a vendor */
        const isVendorCaller = !!user.vendor;
        /** @type {number} Resolved vendor ID for the order */
        let resolvedVendorId;
        /** @type {Array} Vendor's delivery areas with cost info */
        let vendorAreas;
        /** @type {string} Vendor's current open/close status */
        let vendorStatus;

        if (isVendorCaller) {
            // Vendor-initiated: use the vendor's own areas and ID
            resolvedVendorId = user.vendor.id;
            vendorAreas = user.areas;
            vendorStatus = user.vendor.status;
        } else {
            // User-initiated (Talabatk Taxi / طلباتك اطلب اي غرض): load the referenced vendor's areas
            if (!bodyVendorId) {
                return res.status(400).json({ message: "vendorId is required" });
            }

            const vendorUser = await User.findByPk(bodyVendorId, {
                include: [Vendor, Area],
            });

            if (!vendorUser || !vendorUser.vendor) {
                return res.status(404).json({ message: "vendor not found" });
            }

            resolvedVendorId = vendorUser.vendor.id;
            vendorAreas = vendorUser.areas;
            vendorStatus = vendorUser.vendor.status;
        }

        if (vendorStatus !== "open") {
            return res.status(400).json({ message: "هذا المطعم مغلق حاليا!" });
        }

        const area = vendorAreas.find((item) => item.id === +areaId);

        if (!area || !area.delivery_cost) {
            return res.status(400).json({ message: "المطعم لا يدعم التوصيل لهذه المنطقه" });
        }

        shipping = +area.delivery_cost.cost;

        const currentDate = getFormattedDateTimeInUTC();

        //save order
        const order = await Order.create({
            address,
            total_quantity: 0,
            subtotal: +total,
            shipping,
            name,
            phone: normalizePhoneToLocal(phone),
            location,
            notes,
            total: shipping + +total,
            areaId,
            time,
            updatedTime: currentDate,
            status: "preparing",
            vendorId: resolvedVendorId,
            userId: isVendorCaller ? null : user.id,
            cityId: user.cityId,
            lang: "delivery",
            isFree,
            type: "delivery",
        });

        sendDashboardNotification({
            event: "new-notification-admin",
            payload: order,
            cityId: user.cityId,
        });

        await OrderTimeLine.create({
            orderId: order.id,
            content: `لقد تم انشاء الطلب من قبل ${user.name}`,
        });

        try {
            const deliveries = await User.findAll({
                where: {
                    cityId: +order.cityId,
                    role: "delivery",
                },
                attributes: ["id"],
                include: [{ model: Delivery, include: [Area] }],
            });
            await Promise.all(
                deliveries.map(async (delivery) => {
                    if (!delivery.delivery) return;
                    const areaIds = delivery.delivery.areas.map((a) => +a.id);
                    const orderAreaId = +order.areaId;
                    if (areaIds.length !== 0 && !areaIds.includes(orderAreaId)) return;
                    await sendFcmToUser(delivery.id, {
                        notification: {
                            title: "طلب جديد",
                            body: `هناك طلب جديد من ${user.name}`,
                        },
                        ...FCM_CRITICAL_ALARM_PAYLOAD,
                    });
                }),
            );
        } catch (error) {
            Logger.warn("createDeliveryOrder notifications failed:", error);
        }

        return res.status(200).json({ message: "success", order });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.createWhatsappOrder = async (req, res) => {
    const { areaId, address, name, phone, vendorId, notes, total, shipping } = req.body;

    try {
        const token = req.headers.authorization.split(" ")[1]; // get token from Authorization header

        const decodedToken = verifyUserToken(token);

        const user = await User.findByPk(decodedToken.userId);

        if (!user) {
            return res.status(404).json({ message: "user not found" });
        }

        if (user.isBlocked || !user.active) {
            return res.status(403).json({ message: "تم ايقاف حسابك مؤقتا" });
        }

        const vendor = await User.findByPk(+vendorId, {
            include: [Vendor],
        });

        if (!vendor || !vendor.vendor) {
            return res.status(404).json({ message: "vendor not found" });
        }

        if (vendor.vendor.status !== "open") {
            return res.status(400).json({ message: "هذا المطعم مغلق حاليا!" });
        }

        const currentDate = getFormattedDateTimeInUTC();

        //save order
        const order = await Order.create({
            address,
            total_quantity: 0,
            subtotal: +total,
            shipping: +shipping,
            name,
            phone: normalizePhoneToLocal(phone),
            notes,
            total: +shipping + +total,
            areaId,
            updatedTime: currentDate,
            status: "finished",
            vendorId: vendor.vendor.id,
            cityId: vendor.cityId,
            lang: "delivery",
            isFree: false,
            type: "whatsapp",
        });

        sendDashboardNotification({
            event: "new-notification-admin",
            payload: order,
            cityId: vendor.cityId,
        });

        await OrderTimeLine.create({
            orderId: order.id,
            content: `لقد تم انشاء الطلب من قبل ${user.name}`,
        });

        try {
            const deliveries = await User.findAll({
                where: {
                    cityId: +order.cityId,
                    role: "delivery",
                },
                attributes: ["id"],
                include: [{ model: Delivery, include: [Area] }],
            });
            await Promise.all(
                deliveries.map(async (delivery) => {
                    if (!delivery.delivery) return;
                    const areaIds = delivery.delivery.areas.map((a) => +a.id);
                    const orderAreaId = +order.areaId;
                    if (areaIds.length !== 0 && !areaIds.includes(orderAreaId)) return;
                    await sendFcmToUser(delivery.id, {
                        notification: {
                            title: "طلب جديد",
                            body: `هناك طلب جديد من ${user.name}`,
                        },
                        ...FCM_CRITICAL_ALARM_PAYLOAD,
                    });
                }),
            );
        } catch (error) {
            Logger.warn("createWhatsappOrder notifications failed:", error);
        }

        return res.status(200).json({ message: "success", order });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.calculateShipping = async (req, res) => {
    const { areaId } = req.body;

    try {
        const time = 0;

        const token = req.headers.authorization.split(" ")[1]; // get token from Authorization header

        const decodedToken = verifyUserToken(token);

        const cart = await Cart.findOne({
            where: { userId: decodedToken.userId },
            include: [
                {
                    model: CartProduct,
                    include: [
                        {
                            model: Product,
                            include: {
                                model: User,
                                attributes: ["id", "cityId"],
                                include: [{ model: Area }, Vendor],
                            },
                        },
                    ],
                    where: { ordered: false },
                },
            ],
        });

        const area = cart.cart_products[0]?.product.user.areas.find((item) => item.id === +areaId);

        if (!area) {
            return res.status(400).json({ message: "المطعم لا يدعم التوصيل لهذه المنطقه" });
        }

        const vendor = cart.cart_products[0]?.product.user;

        const shipping = await calculateShippingCost({
            userId: decodedToken.userId,
            cityId: vendor.cityId,
            vendor: vendor.vendor,
            cartTotal: cart.total,
            areaDeliveryCost: area.delivery_cost.cost,
        });

        return res.status(200).json({
            message: "success",
            shipping,
            subtotal: +cart.total,
            total: +cart.total + shipping,
            time: time,
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.getAllOrders = async (req, res) => {
    const { status, deliveryId, vendorId, startDate, endDate, search, cityId, type } = req.query;
    try {
        const token = req.headers.authorization.split(" ")[1]; // get token from Authorization header

        const user = await getUserByToken(token, [
            { model: Admin },
            { model: Delivery, include: [Area] },
            { model: Vendor },
        ]);

        // page absent = old client (no app update) → return up to COMPAT_MAX results.
        // page present = new client → proper pagination.
        const { limit, offset } = getPaginationParams(req.query);

        let orders = null;

        const filters = {};

        const countfilters = {};

        /**
         * Role-based soft-delete filtering:
         * - Delivery users: hide orders where deleted_for_delivery = true.
         * - Vendor users: hide orders where deleted_for_vendor = true.
         * - Admin users: see all orders by default (can filter via query params).
         * - End-user orders are handled by getUserOrders which never filters on deletion.
         */
        if (user && user.role === "delivery") {
            filters.deleted_for_delivery = false;
            countfilters.deleted_for_delivery = false;
        } else if (user && user.role === "vendor") {
            filters.deleted_for_vendor = false;
            countfilters.deleted_for_vendor = false;
        }

        /**
         * Admin filters for "is this hidden from $audience" and "is this in
         * a sent statement" — two related but distinct facts:
         *
         * - `deletedForVendor` / `deletedForDelivery` filter on the
         *   `deleted_for_*` boolean. This is the gate that hides orders
         *   from the vendor / delivery portal. Set by either the manual
         *   per-row / bulk soft-delete tools OR by the statement-create
         *   flow (which flips the flag in the same transaction as
         *   `vendor_statement_id`). The orders-page "الطلبات المحذوفة"
         *   dropdown sources from here.
         *
         * - `hasVendorStatement` filters on `vendor_statement_id IS [NOT]
         *   NULL`. Strictly "is this archived as part of a sent
         *   statement?" — does NOT include manually soft-deleted orders.
         *   No UI surfaces this filter today; it's plumbed for callers
         *   that need to slice that population specifically.
         *
         * All filters are independent — admins can combine them.
         */
        if (req.query.hasVendorStatement === "true") {
            filters.vendor_statement_id = { [Op.ne]: null };
            countfilters.vendor_statement_id = { [Op.ne]: null };
        } else if (req.query.hasVendorStatement === "false") {
            filters.vendor_statement_id = null;
            countfilters.vendor_statement_id = null;
        }

        if (req.query.deletedForVendor !== undefined) {
            const val = req.query.deletedForVendor === "true";
            filters.deleted_for_vendor = val;
            countfilters.deleted_for_vendor = val;
        }
        if (req.query.deletedForDelivery !== undefined) {
            const val = req.query.deletedForDelivery === "true";
            filters.deleted_for_delivery = val;
            countfilters.deleted_for_delivery = val;
        }

        // filters.type = "normal";

        /**
         * Order-type filter:
         * - If the caller passes an explicit `type=` it wins (existing
         *   behavior).
         * - Otherwise, callers can opt to **exclude** Talabatk Taxi orders
         *   (`type='delivery'`, created by `createDeliveryOrder` — these are
         *   ad-hoc delivery requests, NOT regular vendor sales) by passing
         *   `includeDeliveryType=false`. The admin orders page sends this
         *   by default; mobile and other callers don't, so they keep
         *   seeing all types.
         */
        if (type) {
            filters.type = type;
            if (type !== "normal") {
                countfilters.type = type;
            }
        } else if (req.query.includeDeliveryType === "false") {
            filters.type = { [Op.ne]: "delivery" };
            countfilters.type = { [Op.ne]: "delivery" };
        }

        if (search) {
            filters.name = { [Op.like]: `%${search}%` };
            countfilters.name = { [Op.like]: `%${search}%` };
        }

        if (deliveryId) {
            filters.deliveryId = deliveryId;
            countfilters.deliveryId = deliveryId;
        }

        if (cityId) {
            filters.cityId = +cityId;
            countfilters.cityId = +cityId;
        }

        if (vendorId) {
            const vendor = await Vendor.findOne({
                where: { userId: vendorId },
            });
            filters.vendorId = vendor.id;
            countfilters.vendorId = vendor.id;
        }
        if (status) {
            filters.status = status;
            countfilters.status = status;
        }

        if (user && user?.admin && !user.admin?.super_admin) {
            filters.cityId = +user.cityId;
            countfilters.cityId = +user.cityId;
        }

        if (user && user.role === "vendor") {
            filters.vendorId = user.vendor.id;
            countfilters.vendorId = user.vendor.id;
        }
        if (startDate || endDate) {
            const dateFilter = {};
            if (startDate) {
                dateFilter[Op.gte] = formatMysqlDateTime(new Date(startDate));
            }
            if (endDate) {
                dateFilter[Op.lte] = formatMysqlDateTime(new Date(endDate));
            }
            filters.createdAt = dateFilter;
            countfilters.createdAt = dateFilter;
        }

        if (user && user?.delivery && user?.delivery.areas.length > 0) {
            const areas = user?.delivery.areas.map((a) => +a.id);
            filters.areaId = {
                [Op.in]: areas,
            };
        }

        orders = await Order.findAll({
            limit: limit,
            offset: offset,
            include: [
                { model: User, attributes: ["id", "name", "phone", "address"] },
                {
                    model: CartProduct,
                    required: false,
                    include: [
                        {
                            model: Product,
                            include: [
                                {
                                    model: User,
                                    attributes: ["id", "name", "email", "phone", "address"],
                                    include: {
                                        model: Vendor,
                                        attributes: [
                                            "id",
                                            "direction",
                                            "distance",
                                            "rating_avg",
                                            "rating_count",
                                        ],
                                    },
                                },
                                {
                                    model: ProductImage,
                                    attributes: ["id", "image"],
                                },
                            ],
                        },
                        Option,
                    ],
                    where: { ordered: true },
                },
                {
                    model: Vendor,
                    include: { model: User, attributes: ["id", "name", "phone"] },
                },
                {
                    model: Delivery,
                    include: {
                        model: User,
                        attributes: ["id", "name", "phone"],
                    },
                },
                Area,
                OrderTimeLine,
            ],
            where: filters,
            order: [["id", "DESC"]],
        });

        const count = await Order.count({ where: filters });
        const count2 = await Order.count({ where: countfilters });
        const { total, totalShipping } = await getOrderListTotals(countfilters);

        const numOfPages = Math.ceil(count / limit);

        return res.status(200).json({
            count: count2,
            pages: numOfPages,
            total,
            totalShipping,
            results: orders,
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.updateOrder = async (req, res) => {
    const { id } = req.params;
    const { status, time, deliveryId } = req.body;
    try {
        // Validate order status
        const validOrderStatuses = [
            "not started",
            "started",
            "preparing",
            "finished",
            "in the way",
            "complete",
            "cancel",
            "deleted",
        ];

        if (status && !validOrderStatuses.includes(status)) {
            return res.status(400).json({ message: "Invalid order status value" });
        }

        const order = await Order.findByPk(id, {
            include: [
                User,
                {
                    model: Vendor,
                    include: [
                        {
                            model: User,
                            attributes: ["name"],
                        },
                    ],
                },
                {
                    model: CartProduct,
                    include: [
                        {
                            model: Product,
                        },
                        Option,
                    ],
                },
                Area,
                { model: Delivery, include: User },
            ],
        });

        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }

        if (status && status !== order.status) {
            // Fire-and-forget: timeline, WhatsApp, user FCM, and notification
            // These are non-critical side effects that should not block the response
            OrderTimeLine.create({
                orderId: order.id,
                content: `لقد تم تغيير حاله طلبك من ${
                    orderStatusArabicNames[order.status]
                } الى ${orderStatusArabicNames[status]}`,
                lastStatus: orderStatusArabicNames[status],
            }).catch((err) => Logger.error("OrderTimeLine.create failed:", err));

            if (status === "preparing" || status === "cancel") {
                if (!shouldSkipUserWhatsapp(+order.cityId)) {
                    sendWhatsappMessage(
                        order.phone,
                        status === "preparing" ? "طلبك قيد التحضير" : "تم رفض طلبك",
                        +order.cityId,
                    );
                }
            }
            if (order.type === "normal" && order.user && status !== "finished") {
                sendFcmToUser(order.user.id, {
                    notification: {
                        title: "تحديث للطلب",
                        body: orderStatusArabicNames[status],
                    },
                    ...FCM_DEFAULT_ALARM_PAYLOAD,
                }).catch((err) => Logger.warn("User FCM send failed:", err.message || err));

                Notification.create({
                    userId: order.user.id,
                    title: "تحديث للطلب",
                    orderId: id,
                    description:
                        req.body.status === "in the way"
                            ? "تم بدء توصيل طلبك , في الطريق اليك"
                            : req.body.status === "complete"
                              ? "تم توصيل طلبك ,شكرا لك"
                              : req.body.status === "preparing"
                                ? "تم بدء تحضير طلبك"
                                : "تم الانتهاء من طلبك",
                }).catch((err) => Logger.error("Notification.create failed:", err));
            }
            if (
                status === "finished" ||
                (order.cityId === 4 && status === "preparing") ||
                (order.cityId === 15 && status === "preparing")
            ) {
                // Fire-and-forget: notify delivery drivers in parallel (not sequentially)
                User.findAll({
                    where: {
                        cityId: +order.cityId,
                        role: "delivery",
                    },
                    attributes: ["id"],
                    include: [{ model: Delivery, include: [Area] }],
                })
                    .then((deliveries) => {
                        const sends = [];
                        const orderAreaId = +order.areaId;
                        for (const delivery of deliveries) {
                            if (!delivery.delivery) continue;
                            const areaIds = delivery.delivery.areas.map((a) => +a.id);
                            if (areaIds.length !== 0 && !areaIds.includes(orderAreaId)) continue;
                            sends.push(
                                sendFcmToUser(delivery.id, {
                                    notification: {
                                        title: "طلب جديد",
                                        body: `هناك طلب جديد من ${order.name}`,
                                    },
                                    ...FCM_CRITICAL_ALARM_PAYLOAD,
                                }),
                            );
                        }
                        return Promise.allSettled(sends);
                    })
                    .catch((err) => Logger.error("Delivery notification failed:", err));
            }
        }

        // Build update fields once, then do a single DB write
        const updateFields = {};
        if (status) updateFields.status = status;
        // Empty string / null on `deliveryId` means "clear the assignment"
        // (admin reset). Skip the field entirely when undefined.
        if (deliveryId !== undefined) {
            updateFields.deliveryId = deliveryId === "" || deliveryId === null ? null : deliveryId;
        }

        // Sanitize time: empty string is invalid for integer column
        if (req.body.time !== "" && req.body.time !== undefined) {
            if (+time && +order.time < +time) {
                updateFields.time = time;
                updateFields.updatedTime = getFormattedDateTimeInUTC();
            }
        }

        if (req.body.total) {
            updateFields.subtotal = +req.body.total;
            updateFields.total = +req.body.total + +req.body.shipping;
            updateFields.shipping = +req.body.shipping;
        }

        await order.update(updateFields);

        sendDashboardNotification({
            event: "update-order-admin",
            payload: order,
            cityId: order.cityId,
        });
        sendDashboardNotification({
            event: "new-order-admin",
            payload: order,
            vendorUserId: order.vendor.user.id,
            toAdmins: false,
        });
        return res.status(200).json({ message: "success", order });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error", error: error.message });
    }
};

exports.assignDelivery = async (req, res) => {
    const { id } = req.params;
    try {
        const token = req.headers.authorization.split(" ")[1]; // get token from Authorization header

        const decodedToken = verifyUserToken(token);

        const order = await Order.findByPk(id, {
            include: [
                User,
                Vendor,
                {
                    model: CartProduct,
                    include: [
                        {
                            model: Product,
                        },
                        Option,
                    ],
                },
                Area,
            ],
        });

        if (order.deliveryId) {
            return res.status(400).json({ message: "order was taken" });
        }

        if (order.user) {
            await sendFcmToUser(order.user.id, {
                notification: {
                    title: "تحديث للطلب",
                    body: "تم بدء توصيل طلبك",
                },
            });

            await Notification.create({
                userId: order.user.id,
                title: "تحديث للطلب",
                description: "تم بدء توصيل طلبك",
                orderId: id,
            });
        }

        await order.update({
            status: "in the way",
            deliveryId: decodedToken.userId,
        });

        sendDashboardNotification({
            event: "update-order-admin",
            payload: order,
            cityId: order.cityId,
        });

        return res.status(200).json({ message: "success", order });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.getVendorOrder = async (req, res) => {
    const { status, vendorId, startDate, endDate } = req.query;

    try {
        const vendor = await Vendor.findOne({ where: { userId: vendorId } });

        // page absent = old vendor app → return up to COMPAT_MAX results.
        const { limit, offset } = getPaginationParams(req.query);

        const filters = {};

        if (status) {
            filters.status = status;
        }
        filters.deleted_for_vendor = false;

        filters.vendorId = +vendor.id;

        if (startDate) {
            filters.createdAt = {
                [Op.between]: [new Date(startDate), endDate ? new Date(endDate) : Date.now()],
            };
        }

        const orders = await Order.findAll({
            limit: limit,
            offset: offset,
            include: [
                {
                    model: CartProduct,
                    // required: true,
                    include: [
                        {
                            model: Product,
                            include: [
                                {
                                    model: ProductImage,
                                    attributes: ["id", "image"],
                                },
                            ],
                        },
                        Option,
                    ],
                    // where: { ordered: true, vendorId },
                },
                Area,
                {
                    model: Delivery,
                    // Include the rating aggregates so the mobile delivery-
                    // tracking UI can show the driver's stars without an
                    // extra fetch — see talabatk-data/plans/reviews-and-
                    // ratings/mobile-api-contract.md §"Augmented existing
                    // endpoints".
                    attributes: ["id", "userId", "rating_avg", "rating_count"],
                    include: [{ model: User, attributes: ["id", "phone", "name"] }],
                },
            ],
            where: filters,
            order: [["createdAt", "DESC"]],
        });

        const count = await Order.count({
            where: { vendorId: vendor.id, deleted_for_vendor: false },
        });

        const numOfPages = Math.ceil(count / limit);

        const { total, totalShipping } = await getOrderListTotals(filters);

        return res.status(200).json({ count, pages: numOfPages, total, totalShipping, results: orders });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.getVendorOrderById = async (req, res) => {
    const { vendorId } = req.query;
    const { id } = req.params;
    try {
        const orders = await Order.findByPk(id, {
            include: [
                {
                    model: CartProduct,
                    required: true,
                    include: [
                        {
                            model: Product,
                        },
                        Option,
                    ],
                    where: { ordered: true, vendorId },
                },
                Area,
            ],
        });

        let total = 0;
        let total_quantity = 0;

        for (const e of orders.cart_products) {
            total = total + +e.total;
            total_quantity = total_quantity + +e.quantity;
        }

        return res.status(200).json({
            order: {
                ...orders.toJSON(),
                subtotal: total,
                total: total + +orders.shipping,
                shipping: orders.shipping,
                total_quantity,
            },
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.getOne = async (req, res) => {
    const { id } = req.params;

    try {
        const order = await Order.findByPk(id, {
            include: [
                { model: User, attributes: ["id", "name", "phone", "address"] },
                {
                    model: Delivery,
                    // Include the rating aggregates so the mobile delivery-
                    // tracking UI can show the driver's stars without an
                    // extra fetch — see talabatk-data/plans/reviews-and-
                    // ratings/mobile-api-contract.md §"Augmented existing
                    // endpoints".
                    attributes: ["id", "userId", "rating_avg", "rating_count"],
                    include: [{ model: User, attributes: ["id", "phone", "name"] }],
                },
                {
                    model: CartProduct,
                    include: [
                        {
                            model: Product,
                            include: [
                                {
                                    model: User,
                                    attributes: ["id", "name", "email", "phone", "address"],
                                    include: {
                                        model: Vendor,
                                        attributes: [
                                            "id",
                                            "direction",
                                            "distance",
                                            "rating_avg",
                                            "rating_count",
                                        ],
                                    },
                                },
                            ],
                        },
                        Option,
                    ],
                    // where: { ordered: true },
                },
                {
                    model: Vendor,
                    include: { model: User, attributes: ["id", "name", "phone"] },
                },
                OrderTimeLine,
                { model: Area, attributes: ["id", "name"] },
            ],
        });

        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }

        let delivery = null;

        if (order.deliveryId) {
            delivery = await User.findByPk(order.deliveryId, {
                attributes: ["id", "name", "phone", "email"],
            });
        }

        return res.status(200).json({ message: "success", order, delivery });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.getUserOrders = async (req, res) => {
    try {
        const token = req.headers.authorization.split(" ")[1]; // get token from Authorization header

        const decodedToken = verifyUserToken(token);

        // page absent = old mobile app → return up to COMPAT_MAX results.
        const { limit, offset } = getPaginationParams(req.query);

        const filters = { userId: decodedToken.userId };

        const orders = await Order.findAll({
            limit: limit,
            offset: offset,
            include: [
                {
                    model: CartProduct,
                    include: [
                        {
                            model: Product,
                            include: [
                                {
                                    model: User,
                                    attributes: ["id", "name", "email", "phone", "address"],
                                    include: {
                                        model: Vendor,
                                        attributes: [
                                            "id",
                                            "direction",
                                            "distance",
                                            "rating_avg",
                                            "rating_count",
                                        ],
                                    },
                                },
                                {
                                    model: ProductImage,
                                    attributes: ["id", "image"],
                                },
                            ],
                        },
                        Option,
                    ],
                    where: { ordered: true },
                },
                { model: Delivery, include: User },
                OrderTimeLine,
            ],
            where: filters,
            order: [["id", "DESC"]],
        });

        const count = await Order.count({ where: filters });
        const { total, totalShipping } = await getOrderListTotals(filters);
        const numOfPages = Math.ceil(count / limit);

        return res
            .status(200)
            .json({ message: "success", count, pages: numOfPages, total, totalShipping, results: orders });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.deleteOrder = async (req, res) => {
    const { id } = req.params;

    try {
        await Order.destroy({ where: { id } });

        await Notification.destroy({ where: { orderId: id } });

        return res.status(200).json({ message: "order deleted" });
    } catch (error) {
        return res.status(400).json({ error });
    }
};

/**
 * Soft-delete a single order for one audience (vendor or delivery) without affecting the other.
 *
 * @param {string} req.params.id - Order id.
 * @param {string} req.body.deleteFor - Required. Either "vendor" or "delivery".
 */
exports.softDeleteOrder = async (req, res) => {
    const { id } = req.params;
    const { deleteFor } = req.body;

    if (deleteFor !== "vendor" && deleteFor !== "delivery") {
        return res.status(400).json({ message: "deleteFor body param is required ('vendor' or 'delivery')" });
    }

    try {
        const order = await Order.findByPk(id);

        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }

        if (deleteFor === "vendor") {
            await order.update({ deleted_for_vendor: true });
        } else {
            await order.update({ deleted_for_delivery: true });
        }

        return res.status(200).json({ message: "order soft deleted" });
    } catch (error) {
        Logger.error(error);
        return res.status(400).json({ error });
    }
};

/**
 * Bulk soft-delete orders for a specific audience (vendor or delivery).
 *
 * @param {string} req.query.deleteFor - Required. Either "vendor" or "delivery" — declares which
 *   soft-delete column to set. This is the deletion intent, independent of the filters.
 * @param {string} [req.query.orderId] - Optional. When provided, soft-deletes only this specific order.
 * @param {string} [req.query.vendorId] - Filter: target orders belonging to this vendor's userId.
 * @param {string} [req.query.deliveryId] - Filter: target orders assigned to this delivery user.
 * @param {string} [req.query.startDate] - Filter: orders created on or after this date.
 * @param {string} [req.query.endDate] - Filter: orders created on or before this date.
 */
exports.deleteOrders = async (req, res) => {
    const { orderId, vendorId, deliveryId, startDate, endDate, deleteFor } = req.query;

    if (deleteFor !== "vendor" && deleteFor !== "delivery") {
        return res
            .status(400)
            .json({ message: "deleteFor query param is required ('vendor' or 'delivery')" });
    }

    try {
        const filters = {};

        if (orderId) {
            filters.id = orderId;
        }

        if (vendorId) {
            const vendor = await Vendor.findOne({
                where: { userId: vendorId },
            });
            filters.vendorId = vendor.id;
        }

        if (deliveryId) {
            filters.deliveryId = deliveryId;
        }

        if (startDate || endDate) {
            const dateFilter = {};
            if (startDate) {
                dateFilter[Op.gte] = formatMysqlDateTime(new Date(startDate));
            }
            if (endDate) {
                dateFilter[Op.lte] = formatMysqlDateTime(new Date(endDate));
            }
            filters.createdAt = dateFilter;
        }
        Logger.info(filters);

        if (deleteFor === "vendor") {
            await Order.update({ deleted_for_vendor: true }, { where: filters });
        } else if (deleteFor === "delivery") {
            await Order.update({ deleted_for_delivery: true }, { where: filters });
        }

        return res.status(200).json({ message: "order deleted" });
    } catch (error) {
        return res.status(400).json({ error });
    }
};

exports.getVendorStatic = async (req, res) => {
    const { id } = req.params;

    try {
        const vendor = await Vendor.findOne({ where: { userId: id } });
        const stats = await Order.findAll({
            attributes: [
                "status",
                [Sequelize.fn("COUNT", Sequelize.col("status")), "order_count"],
                [Sequelize.fn("SUM", Sequelize.col("total")), "total_sum"],
            ],
            where: { vendorId: vendor.id, deleted_for_vendor: false },
            group: ["status"],
        });

        res.json({
            success: true,
            data: stats,
        });
    } catch (error) {
        Logger.error("Error fetching order stats:", error);
        res.status(500).json({
            success: false,
            message: "Failed to fetch order stats",
            error: error.message,
        });
    }
};

exports.notifyVendor = async (req, res) => {
    const { id } = req.params;
    try {
        const order = await Order.findByPk(id, {
            include: [
                {
                    model: Vendor,
                    include: [{ model: User, attributes: ["id", "name", "phone"] }],
                },
            ],
        });

        if (!order) {
            return res.status(404).json({ message: "Order not found" });
        }

        const vendorUser = order.vendor?.user;
        if (!vendorUser) {
            return res.status(404).json({ message: "Vendor not found" });
        }

        const messaging = admin.messaging();
        const notificationBody = "لديك طلب جديد داخل التطبيق";
        let sent = false;

        const result = await sendFcmToUser(vendorUser.id, {
            notification: {
                title: "طلب جديد",
                body: notificationBody,
            },
            ...FCM_CRITICAL_ALARM_PAYLOAD,
        });
        if (result.sent > 0) sent = true;

        await messaging
            .send({
                topic: `vendor_${vendorUser.phone}`,
                notification: {
                    title: "طلب جديد",
                    body: notificationBody,
                },
                ...FCM_CRITICAL_ALARM_PAYLOAD,
            })
            .catch((error) => {
                Logger.error("FCM topic send error:", error);
            });
        sent = true;

        await Notification.create({
            userId: vendorUser.id,
            title: "طلب جديد",
            description: notificationBody,
            orderId: order.id,
        });

        return res.status(200).json({ message: "Notification sent successfully", sent });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};

exports.testNotification = async (req, res) => {
    const { id } = req.params;
    try {
        const user = await User.findOne({
            where: {
                id: +id,
            },
            attributes: ["id"],
        });

        if (!user) {
            return res.status(404).json({ message: "not found" });
        }

        const result = await sendFcmToUser(user.id, {
            notification: {
                title: "test",
                body: `test from developer`,
            },
            ...FCM_CRITICAL_ALARM_PAYLOAD,
        });

        return res.status(200).json({ result });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "Internal server error" });
    }
};
