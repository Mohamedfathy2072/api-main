/**
 * Arabic display names for the `order.status` enum. Source of truth for
 * user-facing status text in WhatsApp messages, FCM notifications, and the
 * order timeline.
 */
const orderStatusArabicNames = {
    "not started": "لم يتم البدء",
    started: "تم بدء طلبك",
    preparing: "طلبك قيد التحضير الان",
    finished: "تم الانتهاء من تحضير طلبك",
    "in the way": "الشوفير في الطريق لاستلام الطلبيه",
    complete: "تم توصيل طلبك",
    cancel: "تم الغاء طلبك",
    deleted: "تم حذف طلبك",
};

module.exports = { orderStatusArabicNames };
