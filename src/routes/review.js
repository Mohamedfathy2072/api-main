const express = require("express");
const reviewController = require("../controllers/review");

const router = express.Router();

// ─── mobile user ──────────────────────────────────────────────────────────
router.post("/reviews", reviewController.batchUpsertReviews);
router.post("/reviews/single", reviewController.singleUpsertReview);
router.get("/reviews/mine", reviewController.getMyReviews);
router.get("/reviews/order/:orderId", reviewController.getReviewsForOrder);
router.get("/reviews/vendor/:vendorId", reviewController.getVendorReviews);
router.get("/reviews/product/:productId", reviewController.getProductReviews);
router.get("/reviews/delivery/:driverId", reviewController.getDeliveryReviews);

// ─── vendor-role portal ───────────────────────────────────────────────────
router.get("/reviews/vendor-portal", reviewController.getVendorPortalReviews);

// ─── admin moderation ─────────────────────────────────────────────────────
// Order matters: /reviews/admin/recompute-all and /reviews/admin/vendor/:id
// must be registered before /reviews/admin/:id so Express doesn't match the
// path-param route first.
router.post("/reviews/admin/recompute-all", reviewController.recomputeAllAggregates);
router.get("/reviews/admin/vendor/:vendorId", reviewController.getAdminVendorReviews);
router.get("/reviews/admin/product/:productId", reviewController.getAdminProductReviews);
router.get("/reviews/admin/delivery/:userId", reviewController.getAdminDeliveryReviews);
router.get("/reviews/admin", reviewController.getAdminReviewsList);
router.get("/reviews/admin/:id", reviewController.getAdminReviewById);
router.patch("/reviews/admin/:id/status", reviewController.setReviewStatus);

module.exports = router;
