const express = require("express");

const bodyParser = require("body-parser");
const sequelize = require("./util/database");
const http = require("node:http");
const cors = require("cors");
const { configDotenv } = require("dotenv");
const { upload } = require("./middlewares/upload");
const { morganMiddlewareImmediate, morganMiddleware } = require("./middlewares/morgan");
// const morganBody = require("morgan-body");
const Logger = require("./util/logger");
const { DiagnosticsLogger } = require("./util/logger");
const { initSocket } = require("./socket");
const { responseLogger, registerQuerySizeHook } = require("./middlewares/responseLogger");
require("./cron/vendorStatusCron");
require("./cron/reviewAggregateRecomputeCron");
require("./cron/productVideoCron");

configDotenv();

// Temporary memory monitoring — remove once OOM fix is confirmed stable
setInterval(() => {
    const { rss, heapUsed, heapTotal } = process.memoryUsage();
    DiagnosticsLogger.info(
        `[MEM] RSS=${(rss / 1024 / 1024).toFixed(0)}MB ` +
            `Heap=${(heapUsed / 1024 / 1024).toFixed(0)}/${(heapTotal / 1024 / 1024).toFixed(0)}MB`,
    );
}, 60_000);

const app = express();

const server = http.createServer(app);

initSocket(server);

// app.use(bodyParser.urlencoded({ extended: false }));

app.options("*", cors()); // include before other routes

app.use(cors());

app.use(bodyParser.json());

app.use(morganMiddlewareImmediate);
// morganBody(app, {
//     stream: {
//         // @ts-expect-error Fix later
//         write: (message) => Logger.info(message.replace(/\n$/, "")),
//     },
//     maxBodyLength: 200,
//     immediateReqLog: true,
//     // theme: "lightened",
//     noColors: true,
//     prettify: false,
// });
app.use(morganMiddleware);
app.use(responseLogger);

// Menu extraction (AI) — mounted BEFORE the global `upload.any()` so this
// route's `multer.memoryStorage()` takes the multipart stream first and
// images never get persisted to DO Spaces.
app.use("/api/menu-extraction", require("./routes/menuExtraction"));

// Product videos — mounted BEFORE the global `upload.any()` so the dedicated
// `uploadProductVideo` middleware (50 MB / video MIME types / videos folder)
// takes the multipart stream first, keeping the global image-only middleware
// untouched on every other route.
app.use("/admin/product-videos", require("./routes/adminProductVideo"));
app.use("/vendor/product-videos", require("./routes/vendorProductVideo"));
app.use("/api/product-videos", require("./routes/apiProductVideo"));

// TODO: THIS CAUSED A LOT OF ERRORS WHEN COMMENTED OUT, REQ.BODY WAS EMPTY IN ALL CONTROLLERS, INVESTIGATE LATER
app.use(upload.any());

app.use("/uploads", express.static("uploads"));
app.use("/logs", express.static("logs"));
app.use("/.well-known", express.static(".well-known"));

//---------models---------------------------------
const User = require("./models/user");
const Admin = require("./models/admin");
const AdminRole = require("./models/adminRole");
const Delivery = require("./models/delivery");
const Vendor = require("./models/vendor");
const Category = require("./models/category");
const Slider = require("./models/slider");
const Product = require("./models/product");
const ProductImage = require("./models/productImage");
const UserFavoriteProduct = require("./models/UserFavoriteproduct");
const UserFavoriteVendor = require("./models/userFavoriteVendors");
const Area = require("./models/area");
const DeliveryCost = require("./models/delivery_cost");
const OptionGroup = require("./models/optionGroup");
const Option = require("./models/option");
const Cart = require("./models/cart");
const CartProduct = require("./models/cartProduct");
const VendorCategory = require("./models/VendorCategory");
const VendorCategories = require("./models/VendorCategories");
const CartProductOption = require("./models/cartProductOption");
const Order = require("./models/order");
const Notification = require("./models/notifications");
const Complains = require("./models/complains");
const Alert = require("./models/alert");
const OrderTimeLine = require("./models/orderTimeLine");
const Message = require("./models/messages");
const City = require("./models/city");
const DeliveryArea = require("./models/deliveryArea");
const UserToken = require("./models/userToken");
const UserFcmToken = require("./models/userFcmToken");
const Statement = require("./models/statement");
const ProductVideo = require("./models/productVideo");
const ProductVideoView = require("./models/productVideoView");
const Review = require("./models/review");
//--------routes------------------------------
const userRoutes = require("./routes/user");
const adminRoutes = require("./routes/admin");
const deliveryRoutes = require("./routes/delivery");
const vendorRoutes = require("./routes/vendor");
const notificationsRouts = require("./routes/notification");
const categoryRoutes = require("./routes/category");
const sliderRoutes = require("./routes/slider");
const productRoutes = require("./routes/product");
const favoriteRoutes = require("./routes/favorite");
const areaRoutes = require("./routes/area");
const alertRoutes = require("./routes/alert");
const deliverCostRoutes = require("./routes/deliverCosts");
const optionGroupRoutes = require("./routes/optionsGroup");
const cartRoutes = require("./routes/cart");
const orderRoutes = require("./routes/order");
const complainRoutes = require("./routes/complains");
const VendorCategoryRoutes = require("./routes/vendorCategory");
const messageRoutes = require("./routes/message");
const cityRoutes = require("./routes/city");
const generalOptionGroup = require("./routes/generalOptionGroup");
const GeneralOptionRoutes = require("./routes/generalOption");
const statementRoutes = require("./routes/statement");
const reviewRoutes = require("./routes/review");
const VendorWorkingHour = require("./models/vendorWorkingHour");

//--------relations---------------------------

User.hasMany(UserToken, { foreignKey: "userId", onDelete: "CASCADE" });
UserToken.belongsTo(User, { foreignKey: "userId" });

User.hasMany(UserFcmToken, { foreignKey: "userId", onDelete: "CASCADE" });
UserFcmToken.belongsTo(User, { foreignKey: "userId" });

//assign admin to user profile
User.hasOne(Admin);
Admin.belongsTo(User);

//assign admin to user profile
User.hasOne(Delivery);
Delivery.belongsTo(User);

//assign Cart  to user profile
User.hasOne(Cart);
Cart.belongsTo(User);

User.hasMany(Complains);
Complains.belongsTo(User);

Vendor.hasMany(VendorWorkingHour);
VendorWorkingHour.belongsTo(Vendor);

User.hasMany(Message);
Message.belongsTo(User);

//assign cart product to user cart
Cart.hasMany(CartProduct);
CartProduct.belongsTo(Cart);

//assign cart product to user order
Order.hasMany(CartProduct);
CartProduct.belongsTo(Order);

Area.hasMany(Order);
Order.belongsTo(Area);

City.hasMany(Area);
Area.belongsTo(City);

City.hasMany(User);
User.belongsTo(City);

City.hasMany(Alert);
Alert.belongsTo(City);

City.hasMany(Order);
Order.belongsTo(City);

Order.hasMany(OrderTimeLine);
OrderTimeLine.belongsTo(Order);

// define associations between cartProduct and Option
Vendor.hasMany(Order);
Order.belongsTo(Vendor);

VendorCategory.belongsToMany(Vendor, { through: VendorCategories });
Vendor.belongsToMany(VendorCategory, { through: VendorCategories });
//assign cart product to user order
User.hasMany(Order);
Order.belongsTo(User);

Delivery.hasMany(Order, { foreignKey: "deliveryId" });
Order.belongsTo(Delivery, { foreignKey: "deliveryId", targetKey: "userId" });

Product.hasMany(CartProduct);
CartProduct.belongsTo(Product);

// define associations between cartProduct and Option
CartProduct.belongsToMany(Option, { through: CartProductOption });
Option.belongsToMany(CartProduct, { through: CartProductOption });

//assign roles to admin profile
User.hasOne(AdminRole);
AdminRole.belongsTo(User);

User.hasOne(Vendor);
Vendor.belongsTo(User);

Product.hasMany(Slider);
Slider.belongsTo(Product);

Product.hasMany(OptionGroup);
OptionGroup.belongsTo(Product);

Product.hasMany(ProductImage);
ProductImage.belongsTo(Product);

Product.hasMany(UserFavoriteProduct);
UserFavoriteProduct.belongsTo(Product);

User.hasMany(UserFavoriteVendor, {
    foreignKey: "vendorId",
});
UserFavoriteVendor.belongsTo(User, {
    foreignKey: "vendorId",
});

User.hasMany(Product, {
    foreignKey: "vendorId",
});
Product.belongsTo(User, {
    foreignKey: "vendorId",
});

Category.hasMany(Product);
Product.belongsTo(Category);

User.hasMany(Slider, {
    foreignKey: "vendorId",
});
Slider.belongsTo(User, {
    foreignKey: "vendorId",
});

City.hasMany(Slider);
Slider.belongsTo(City);

// define associations between the models
User.hasMany(Notification);
Notification.belongsTo(User);

// define associations between vendor and area
User.belongsToMany(Area, { through: DeliveryCost });
Area.belongsToMany(User, { through: DeliveryCost });

Delivery.belongsToMany(Area, { through: DeliveryArea });
Area.belongsToMany(Delivery, { through: DeliveryArea });

OptionGroup.hasMany(Option);
Option.belongsTo(OptionGroup);

// --- Account statements (كشف حساب) ---------------------------------------
// Vendor side (audience='vendor'): Statement.vendor_id → Vendor.id
Vendor.hasMany(Statement, { foreignKey: "vendor_id" });
Statement.belongsTo(Vendor, { foreignKey: "vendor_id" });

// Delivery side (audience='delivery'): Statement.delivery_user_id → User.id.
// No code writes here yet — wired now so the future delivery-statement
// phase only adds writes, not associations.
User.hasMany(Statement, { foreignKey: "delivery_user_id", as: "deliveryStatements" });
Statement.belongsTo(User, { foreignKey: "delivery_user_id", as: "deliveryUser" });

// Audit trail: who sent the statement.
User.hasMany(Statement, { foreignKey: "sent_by_admin_user_id", as: "sentStatements" });
Statement.belongsTo(User, { foreignKey: "sent_by_admin_user_id", as: "sentBy" });

User.hasMany(Statement, { foreignKey: "paid_by_admin_user_id", as: "markedPaidStatements" });
Statement.belongsTo(User, { foreignKey: "paid_by_admin_user_id", as: "paidBy" });

City.hasMany(Statement);
Statement.belongsTo(City);

// Orders link back to the statement that archived them. ON DELETE SET
// NULL (declared in the SQL migration) so deleting a Statement reverts
// orders to "no statement" without touching deleted_for_* flags.
Statement.hasMany(Order, { foreignKey: "vendor_statement_id", as: "vendorStatementOrders" });
Order.belongsTo(Statement, { foreignKey: "vendor_statement_id", as: "vendorStatement" });

Statement.hasMany(Order, { foreignKey: "delivery_statement_id", as: "deliveryStatementOrders" });
Order.belongsTo(Statement, { foreignKey: "delivery_statement_id", as: "deliveryStatement" });

// --- Product videos (فيديوهات المنتجات) ----------------------------------
// One product can have many videos; deleting the product cascades the videos
// (and the storage cleanup happens in the controller before destroy).
Product.hasMany(ProductVideo, { foreignKey: "productId", onDelete: "CASCADE" });
ProductVideo.belongsTo(Product, { foreignKey: "productId" });

// vendorId denormalized for fast vendor-scoped queries (moderation filter,
// vendor portal). Resolves to users.id because vendors are User rows with
// role='vendor' — same shape used elsewhere (e.g. Product.vendorId above).
User.hasMany(ProductVideo, { as: "vendorVideos", foreignKey: "vendorId" });
ProductVideo.belongsTo(User, { as: "vendor", foreignKey: "vendorId" });

// Audit trail: who uploaded the video (always a User; usually same as
// vendor for vendor uploads, but admins also upload).
User.hasMany(ProductVideo, { as: "uploadedProductVideos", foreignKey: "uploadedByUserId" });
ProductVideo.belongsTo(User, { as: "uploadedBy", foreignKey: "uploadedByUserId" });

// Admin upload + moderation audit trails. Both nullable.
Admin.hasMany(ProductVideo, { as: "adminProductVideoUploads", foreignKey: "uploadedByAdminId" });
ProductVideo.belongsTo(Admin, { as: "uploadedByAdmin", foreignKey: "uploadedByAdminId" });

Admin.hasMany(ProductVideo, { as: "moderatedProductVideos", foreignKey: "moderatedByAdminId" });
ProductVideo.belongsTo(Admin, { as: "moderatedByAdmin", foreignKey: "moderatedByAdminId" });

// Per-(user, video, day) dedup for view counts. Unique index on the
// migration enforces "one row per day per user per video".
ProductVideo.hasMany(ProductVideoView, { foreignKey: "productVideoId", onDelete: "CASCADE" });
ProductVideoView.belongsTo(ProductVideo, { foreignKey: "productVideoId" });

User.hasMany(ProductVideoView, { foreignKey: "userId", onDelete: "CASCADE" });
ProductVideoView.belongsTo(User, { foreignKey: "userId" });

// --- Reviews (تقييمات) ---------------------------------------------------
// Polymorphic on target_type: 'product' → products.id, 'vendor' → vendors.id,
// 'delivery' → users.id of the driver (matches Order.deliveryId above).
// target_id is intentionally NOT associated to Vendor/Product/Delivery —
// Sequelize can't model a polymorphic FK gracefully, so target lookups
// happen at the controller level via explicit WHERE target_type=? clauses.
//
// CASCADE on both FKs: deleting a user or order tears down their reviews.
// Aggregate columns on vendors/products/deliveries (rating_avg, rating_count)
// are maintained transactionally via util/reviewAggregates.js — see the
// note on review.js about not using Sequelize hooks for this.
User.hasMany(Review, { foreignKey: "user_id" });
Review.belongsTo(User, { foreignKey: "user_id" });

Order.hasMany(Review, { foreignKey: "order_id" });
Review.belongsTo(Order, { foreignKey: "order_id" });

registerQuerySizeHook(sequelize);

//routes=====================
app.use("/user", userRoutes);

app.use("/admin", adminRoutes);

app.use("/delivery", deliveryRoutes);

app.use("/vendor", vendorRoutes);

app.use("/api", notificationsRouts);

app.use("/api", categoryRoutes);

app.use("/api", alertRoutes);

app.use("/api", VendorCategoryRoutes);

app.use("/api", sliderRoutes);

app.use("/api", productRoutes);

app.use("/api", favoriteRoutes);

app.use("/api", areaRoutes);

app.use("/api", deliverCostRoutes);

app.use("/api", optionGroupRoutes);

app.use("/api", cartRoutes);

app.use("/api", orderRoutes);

app.use("/api", complainRoutes);

app.use("/api", messageRoutes);

app.use("/api", cityRoutes);

app.use("/api", GeneralOptionRoutes);

app.use("/api", generalOptionGroup);

app.use("/api", statementRoutes);

app.use("/api", reviewRoutes);

app.route("/").get((_req, res) => {
    // #swagger.ignore = true
    res.send("<h1>Hello, World! 🌍 [From Root]</h1>");
});

app.route("/api").get((_req, res) => {
    // #swagger.ignore = true
    res.send("<h1>Hello, World! 🌍 [From API]</h1>");
});

app.all("*", (req, _res, next) => {
    if (req.originalUrl.startsWith("/socket.io")) return; // ignore socket attempts
    next(new Error(`Can't find ${req.originalUrl} on this server!`));
});

// Global Error Handler

app.use((err, _req, res, _next) => {
    // #swagger.ignore = true
    if (!err.statusCode) {
        err.statusCode = 500;
    }
    res.status(err.statusCode).json({ message: err.message });
    Logger.error(err);
});

// cron job to delete old notifications

// cron.schedule("0 0 * * *", async () => {
//   // Call your function to delete old notifications here
//   try {
//     const cutoffDate = new Date();
//     cutoffDate.setDate(cutoffDate.getDate() - 3);
//     cutoffDate.setHours(0, 0, 0, 0); // Set to 00:00:00

//     // Perform the deletion
//     const deletedCount = await Notification.destroy({
//       where: {
//         createdAt: {
//           [Op.lt]: cutoffDate.toISOString(), // Compare with the calculated cutoff date
//         },
//       },
//     });
//     console.log(`Deleted ${deletedCount} old notifications`);
//   } catch (error) {
//     console.error("Error in cron job:", error);

//     Logger.error(error);
//   }
// });

sequelize
    .authenticate() // ✅ check DB connectivity before syncing
    .then(async () => {
        await sequelize.sync(); // or sync({ alter: true }) if you need schema sync
        const PORT = process.env.PORT || 8080;
        server.listen(PORT, () => {
            Logger.info(
                "------------------------------------------------------------------------------------------\n",
            );
            Logger.info(`✅ App running at http://localhost:${PORT}`);
        });
    })
    .catch((err) => {
        Logger.error("❌ Database connection failed:", err);
    });

process.on("uncaughtException", (err) => {
    // console.log("UNCAUGHT EXCEPTION! 💥 Shutting down...");
    // console.log(err.name, "\n", err.message);
    Logger.error("💥 UNCAUGHT EXCEPTION! 💥 Shutting down... 💥");
    Logger.error(`${err.name}\n${err.message}`);
    process.exit(1);
});

process.on("unhandledRejection", (err) => {
    // console.log("UNHANDLED REJECTION! 💥 Shutting down...");
    // console.log(err.name, err.message);
    Logger.error("💥 UNHANDLED REJECTION! 💥 Shutting down... 💥");
    Logger.error(`${err.name}\n${err.message}`);
    server.close(() => {
        process.exit(1);
    });
});
