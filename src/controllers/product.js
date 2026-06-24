const Product = require("../models/product.js");
const ProductImage = require("../models/productImage.js");
const User = require("../models/user.js");
const Category = require("../models/category.js");
const { Op } = require("sequelize");
const OptionGroup = require("../models/optionGroup.js");
const Option = require("../models/option.js");
const Order = require("../models/order.js");
const Vendor = require("../models/vendor.js");
const Logger = require("../util/logger.js");
const Alert = require("../models/alert.js");
const CartProduct = require("../models/cartProduct.js");
const XLSX = require("xlsx");
const fs = require("fs");
const path = require("path");
const axios = require("axios");
const os = require("os");
const City = require("../models/city.js");
const Area = require("../models/area.js");
const Admin = require("../models/admin.js");
const sequelize = require("../util/database.js");
const { DeleteAllVendorProductsParamsSchema } = require("../schemas/product.js");

const { getPaginationParams } = require("../util/pagination");
const { getUserByToken } = require("../util/auth");
const { getMonthlySales } = require("../util/orderStats");
const { copyGeneralOptionGroupToProduct } = require("../util/optionGroups");
const {
    resolveExcelColumn,
    excelToBoolean,
    DEFAULT_IMPORT_IMAGE,
    resolveOrCreateCategoryId,
} = require("../util/excelImport");

exports.createProduct = async (req, res) => {
    const {
        title,
        description,
        price,
        featured,
        available,
        vendorId,
        categoryId,
        show_price,
        offerPrice,
        isOffer,
        order,
        isNewCart,
    } = req.body;

    try {
        // Create the product with the provided data
        const user = await User.findOne({
            where: {
                id: vendorId,
            },
        });

        if (!user) {
            return res.status(400).json({ message: "user not found" });
        }
        const product = await Product.create({
            title,
            description,
            price,
            available,
            featured,
            vendorId,
            categoryId,
            show_price,
            offerPrice: offerPrice || 0,
            isOffer,
            order,
            isNewCart,
        });

        let image = null;
        if (req.files[0]) {
            image = await ProductImage.create({
                productId: product.id,
                image: req.files[0].location,
            });
        }

        return res.status(201).json({
            message: "success",
            product: { ...product.toJSON(), images: image },
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.getAll = async (req, res) => {
    const { featured, recent, bestSeller, vendorId, categoryId, search, isOffer } = req.query;

    try {
        const token = req.headers.authorization.split(" ")[1]; // get token from Authorization header

        const user = await getUserByToken(token, [{ model: Admin }]);

        let cityId = null;
        if (user && user?.admin && !user.admin?.super_admin) {
            cityId = user.cityId;
        }

        // page absent = old mobile app → return up to COMPAT_MAX results.
        const { limit, offset } = getPaginationParams(req.query);

        const filters = {};

        if (user && user.role === "vendor") {
            filters.vendorId = user.id;
        }
        const order = [];

        if (featured) {
            filters.featured = true;
        }

        if (search) {
            filters.title = { [Op.like]: `%${search}%` };
        }

        if (vendorId) {
            filters.vendorId = vendorId;
        }

        if (categoryId) {
            filters.categoryId = categoryId;
        }

        if (isOffer && isOffer === "true") {
            filters.isOffer = isOffer === "true" ? true : false;
        }

        if (bestSeller && bestSeller === "true") {
            order.push(["orders", "DESC"]);
        } else if (recent) {
            order.push(["createdAt", "DESC"]);
        } else {
            order.push(["order", "ASC"]);
        }
        // Stable tiebreaker so products with the same `order` value
        // paginate deterministically — without this, MySQL is free to
        // return rows in any order for the same sort key, which causes
        // some products to appear on multiple pages and others to be
        // skipped entirely.
        order.push(["id", "ASC"]);

        // User include is the vendor filter (must be active, must match
        // the admin's city for non-super-admins). INNER JOIN via
        // required:true so products owned by inactive/wrong-city vendors
        // are properly excluded from both list AND count.
        const userInclude = {
            model: User,
            attributes: ["id", "name", "email", "phone", "image"],
            include: Vendor,
            required: true,
            where: cityId ? { active: true, cityId } : { active: true },
        };

        const products = await Product.findAll({
            limit: limit,
            offset: offset,
            where: { ...filters },
            include: [
                // hasMany — `separate: true` runs each as its own query so
                // they don't bloat the JOIN cardinality. Without this,
                // a product with 3 images × 4 option groups = 12 JOIN
                // rows, which eats the LIMIT budget and causes products
                // to disappear from the list (and sometimes appear twice
                // if Sequelize's de-dupe trips). Existing code in
                // productVideoFeed.js uses the same pattern.
                {
                    model: ProductImage,
                    attributes: ["id", "image"],
                    separate: true,
                },
                {
                    model: OptionGroup,
                    attributes: ["id", "name", "type"],
                    separate: true,
                    include: {
                        model: Option,
                        attributes: ["id", "name", "value", "image", "available"],
                    },
                },
                userInclude,
                {
                    model: Category,
                    attributes: ["id", "name", "image"],
                },
            ],
            order: order,
            // Belt-and-suspenders: distinct + col:'id' so even if some
            // edge case sneaks a duplicate through, the parent Product
            // rows are de-duped by PK before LIMIT applies.
            distinct: true,
            col: "id",
        });

        // Count uses the same User filter so the dashboard's "X products"
        // total matches the actual list length — previously it counted
        // every product including those whose vendor was inactive.
        const count = await Product.count({
            where: { ...filters },
            include: [userInclude],
            distinct: true,
            col: "id",
        });
        const numOfPages = Math.ceil(count / limit);

        return res.status(200).json({ count: count, pages: numOfPages, results: products });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

/**
 * Minimal product list for dropdowns. Mirrors vendor.getVendorsForDropdown:
 * no pagination, only the fields a <select> needs (id, title, vendorId).
 *
 * The paginated getAll endpoint was being abused for this with
 * `limit: 200`, which silently cut off vendors with bigger menus.
 *
 * Vendor scoping is enforced server-side when the caller has
 * role='vendor' — vendor users see only their own products, regardless
 * of any vendorId query param.
 */
exports.getProductsForDropdown = async (req, res) => {
    try {
        const token = req.headers.authorization?.split(" ")[1];
        const user = await getUserByToken(token);

        const filters = {};
        if (user && user.role === "vendor") {
            filters.vendorId = user.id;
        } else if (req.query.vendorId) {
            filters.vendorId = req.query.vendorId;
        }
        if (req.query.categoryId) {
            filters.categoryId = req.query.categoryId;
        }

        const products = await Product.findAll({
            where: filters,
            attributes: ["id", "title", "vendorId", "categoryId", "available"],
            order: [
                ["order", "ASC"],
                ["id", "ASC"],
            ],
        });

        return res.status(200).json({ results: products });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.copyProducts = async (req, res) => {
    const { vendorId, targetVendor, productIds } = req.body;

    try {
        if (!vendorId) {
            return res.status(400).json({ message: "vendor not found" });
        }

        const filters = { vendorId: targetVendor };

        // If productIds provided, copy only those products; otherwise copy all from targetVendor
        if (Array.isArray(productIds) && productIds.length > 0) {
            filters.id = { [Op.in]: productIds };
        }

        let products = [];

        products = await Product.findAll({
            where: { ...filters },
            include: [
                {
                    model: ProductImage,
                    attributes: ["id", "image"],
                },
                {
                    model: OptionGroup,
                    attributes: ["id", "name", "type"],
                    include: {
                        model: Option,
                        attributes: ["id", "name", "value", "image"],
                    },
                },
                {
                    model: User,
                    attributes: ["id", "name", "email", "phone", "image"],
                    include: Vendor,
                    where: {
                        active: true,
                    },
                },
                {
                    model: Category,
                    attributes: ["id", "name", "image"],
                },
            ],
        });

        for (const product of products) {
            const {
                title,
                description,
                price,
                featured,
                available,
                categoryId,
                show_price,
                offerPrice,
                isOffer,
                order,
                isNewCart,
            } = product;
            const newProduct = await Product.create({
                title,
                description,
                price,
                available,
                featured,
                vendorId: +vendorId,
                categoryId,
                show_price,
                offerPrice: offerPrice || 0,
                isOffer,
                order,
                isNewCart,
            });

            await ProductImage.create({
                productId: newProduct.id,
                image: product.productImages[0].image,
            });

            for (const group of product.options_groups) {
                const newgroup = await OptionGroup.create({
                    productId: newProduct.id,
                    name: group.name,
                    type: group.type,
                });

                for (const option of group.options) {
                    await Option.create({
                        name: option.name,
                        value: option.value,
                        optionsGroupId: newgroup.id,
                        image: option.image,
                    });
                }
            }
        }

        return res.status(200).json({ message: "success" });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.bulkCreate = async (req, res) => {
    const { vendorId } = req.body;

    if (!vendorId) {
        return res.status(400).json({ message: "vendorId required" });
    }

    const categoryCache = new Map();

    const transaction = await sequelize.transaction();

    try {
        const fileUrl = req.files?.[0]?.location;
        if (!fileUrl) {
            return res.status(400).json({ message: "Excel file required" });
        }

        const tempFilePath = path.join(os.tmpdir(), `products-${Date.now()}.xlsx`);

        // تحميل الملف
        const response = await axios.get(fileUrl, { responseType: "arraybuffer" });
        fs.writeFileSync(tempFilePath, response.data);

        const workbook = XLSX.readFile(tempFilePath);
        const sheet = workbook.Sheets[workbook.SheetNames[0]];
        const data = XLSX.utils.sheet_to_json(sheet, { defval: "" });

        if (!data.length) {
            return res.status(400).json({ message: "Excel file is empty" });
        }

        // ─── Resolve categories for all rows first ───
        const categoryIds = [];
        for (let i = 0; i < data.length; i++) {
            const row = data[i];
            const rawCategory = resolveExcelColumn(row, "category");

            if (!resolveExcelColumn(row, "title")) {
                throw new Error(`بيانات ناقصة في الصف رقم ${i + 2}: الاسم مطلوب`);
            }

            if (!rawCategory) {
                throw new Error(`بيانات ناقصة في الصف رقم ${i + 2}: القسم مطلوب`);
            }

            const categoryId = await resolveOrCreateCategoryId(rawCategory, transaction, categoryCache);
            categoryIds.push(categoryId);
        }

        // ─── Build products payload ───
        const productsPayload = data.map((row, index) => {
            const payload = {
                title: resolveExcelColumn(row, "title"),
                description: resolveExcelColumn(row, "description") || resolveExcelColumn(row, "title"),
                categoryId: categoryIds[index],
                price: Number(resolveExcelColumn(row, "price")) || 0,
                offerPrice: Number(resolveExcelColumn(row, "offerPrice")) || null,
                isOffer: excelToBoolean(resolveExcelColumn(row, "isOffer")),
                available:
                    resolveExcelColumn(row, "available") !== undefined
                        ? excelToBoolean(resolveExcelColumn(row, "available"))
                        : true,
                show_price:
                    resolveExcelColumn(row, "show_price") !== undefined
                        ? excelToBoolean(resolveExcelColumn(row, "show_price"))
                        : true,
                isNewCart:
                    resolveExcelColumn(row, "isNewCart") !== undefined
                        ? excelToBoolean(resolveExcelColumn(row, "isNewCart"))
                        : true,
                vendorId: Number(vendorId),
                barcode: resolveExcelColumn(row, "barcode") || null,
            };

            // Only include order if provided in the sheet; otherwise Sequelize default (1) applies
            const orderVal = resolveExcelColumn(row, "order");
            if (orderVal !== undefined) {
                payload.order = Number(orderVal) || 0;
            }

            return payload;
        });

        // ─── Create products ───
        const createdProducts = await Product.bulkCreate(productsPayload, {
            transaction,
            returning: true,
        });

        // ─── Copy option groups (الإضافات) ───
        for (let i = 0; i < createdProducts.length; i++) {
            const row = data[i];
            const product = createdProducts[i];
            const optionGroupsRaw = resolveExcelColumn(row, "optionGroups");

            if (!optionGroupsRaw) {
                continue;
            }

            const groupIds = optionGroupsRaw
                .toString()
                .split(",")
                .map((id) => Number(id.trim()))
                .filter(Boolean);

            for (const groupId of groupIds) {
                await copyGeneralOptionGroupToProduct({
                    productId: product.id,
                    groupId,
                    transaction,
                });
            }
        }

        // ─── Default image for each product ───
        const imagesPayload = createdProducts.map((product) => ({
            productId: product.id,
            image: DEFAULT_IMPORT_IMAGE,
        }));

        await ProductImage.bulkCreate(imagesPayload, { transaction });

        await transaction.commit();

        fs.unlinkSync(tempFilePath);

        res.status(200).json({
            message: "تم إنشاء المنتجات بنجاح",
            count: createdProducts.length,
        });
    } catch (error) {
        await transaction.rollback();
        Logger.error("Bulk create error:", error);

        res.status(500).json({
            message: "فشل رفع المنتجات",
            error: error.message,
        });
    }
};

exports.getOne = async (req, res) => {
    const { id } = req.params;

    try {
        const product = await Product.findByPk(id, {
            include: [
                {
                    model: ProductImage,
                    attributes: ["id", "image"],
                },
                {
                    model: OptionGroup,
                    attributes: ["id", "name", "type"],
                    include: { model: Option },
                },
                {
                    model: User,
                    attributes: ["id", "name", "email", "phone", "image"],
                    include: Vendor,
                },
                {
                    model: Category,
                    attributes: ["id", "name", "image"],
                },
            ],
        });
        if (!product) {
            return res.status(404).json({ message: "لا يوجد منتج بهذا الرقم" });
        }

        return res.status(200).json({ message: "success", product });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.getOneProduct = async (req, res) => {
    const { id } = req.params;

    try {
        const product = await Product.findByPk(id, {
            include: [
                {
                    model: ProductImage,
                    attributes: ["id", "image"],
                },
                {
                    model: OptionGroup,
                    attributes: ["id", "name", "type"],
                    include: { model: Option },
                },
                {
                    model: User,
                    attributes: ["id", "name", "email", "phone", "image"],
                    include: Vendor,
                },
                {
                    model: Category,
                    attributes: ["id", "name", "image"],
                },
            ],
        });
        if (!product) {
            return res.status(404).json({ message: "لا يوجد منتج بهذا الرقم" });
        }

        return res.status(200).json({ message: "success", results: product });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.editOne = async (req, res) => {
    const { id } = req.params;
    try {
        const product = await Product.findByPk(id, {
            include: [
                {
                    model: ProductImage,
                    attributes: ["id", "image"],
                },
                {
                    model: User,
                    attributes: ["id", "name", "image"],
                },
                {
                    model: Category,
                    attributes: ["id", "name", "image"],
                },
            ],
        });

        if (req.body.isOffer === false && product.isOffer === true) {
            const cartProducts = await CartProduct.findAll({
                include: [
                    {
                        model: Product,
                    },
                    Option,
                ],
                where: {
                    productId: product.id,
                    ordered: false,
                },
            });

            for (const e of cartProducts) {
                let newSubtotal = 0,
                    newTotal = 0;
                newSubtotal = +e.price;

                for (const option of e.options) {
                    newSubtotal = newSubtotal + +option.value;
                }

                newTotal = newSubtotal * +e.quantity;

                await CartProduct.update(
                    {
                        subtotal: newSubtotal,
                        total: newTotal,
                    },
                    {
                        where: {
                            id: e.id,
                        },
                    },
                );
            }
        }

        await product.update(req.body);

        if (req.files[0]) {
            await ProductImage.destroy({ where: { productId: product.id } });

            await ProductImage.create({
                productId: product.id,
                image: req.files[0].location,
            });
        }

        return res.status(200).json({
            message: "success",
            product,
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.deleteOne = async (req, res) => {
    const { id } = req.params;
    try {
        Product.destroy({ where: { id } }).then(() => res.json({ message: "deleted" }));
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.deleteAllVendorProducts = async (req, res) => {
    const paramsValidationResult = DeleteAllVendorProductsParamsSchema.safeParse(req.params);

    if (!paramsValidationResult.success) {
        return res.status(400).json({ message: paramsValidationResult.error.issues[0].message });
    }

    const { vendorId } = paramsValidationResult.data;

    try {
        const token = req.headers.authorization?.split(" ")[1];

        if (!token) {
            return res.status(401).json({ message: "Unauthorized: No token provided." });
        }

        const user = await getUserByToken(token, [{ model: Admin }]);

        if (!user || (!user.admin?.super_admin && !user.admin?.roles?.manage_products)) {
            return res.status(403).json({ message: "Forbidden: Insufficient permissions." });
        }

        const count = await Product.destroy({ where: { vendorId } });

        return res.status(200).json({ message: "deleted", count });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};

exports.deleteProductImage = async (req, res) => {
    const { id } = req.params;

    ProductImage.destroy({ where: { id } })
        .then(() => res.json({ message: "deleted" }))
        .catch((error) => res.status(400).json({ error }));
};

exports.dataAnalysis = async (req, res) => {
    let { cityId } = req.query;
    try {
        const token = req.headers.authorization ? req.headers.authorization.split(" ")[1] : undefined; // get token from Authorization header

        if (cityId) {
            cityId = +cityId;
        }

        if (token) {
            const user = await getUserByToken(token, [{ model: Admin }, { model: Vendor }]);

            if (user && user?.admin && !user.admin?.super_admin) {
                cityId = +user.cityId;
            }
            if (user && user.role === "vendor") {
                const mothly = await getMonthlySales(cityId, user.vendor.id);

                const products = await Product.count({
                    where: {
                        vendorId: user.id,
                    },
                });

                const orders = await Order.count({
                    where: {
                        vendorId: user.vendor.id,
                    },
                });

                const deletedOrders = await Order.count({
                    where: {
                        vendorId: user.vendor.id,
                        deleted: true,
                    },
                });

                return res.status(200).json({
                    products,
                    orders,
                    mothly,
                    activeOrders: orders - deletedOrders,
                    deletedOrders,
                });
            }
        }

        const products = await Product.count({
            include: [
                {
                    model: User,
                    where: cityId ? { cityId: +cityId } : {},
                },
            ],
        }); // Get total number of products

        const areas = await Area.count({
            where: cityId ? { cityId: +cityId } : {},
        }); // Get total number of products

        const customers = await User.count({
            where: cityId ? { role: "customer", cityId: +cityId } : { role: "customer" },
        }); // Get total number of customers

        const vendors = await User.count({
            where: cityId
                ? { role: "vendor", active: true, cityId: +cityId }
                : { role: "vendor", active: true },
        }); // Get total number of vendors

        const onlineDeliveries = await User.count({
            where: cityId
                ? { role: "delivery", online: true, cityId: +cityId }
                : { role: "delivery", online: true },
        });

        const orders = await Order.count({
            where: cityId ? { cityId: +cityId, deleted: true } : { deleted: true },
        });

        const deletedOrders = await Order.count({
            where: cityId ? { cityId: +cityId, deleted: true } : { deleted: true },
        });
        const app_status = await Alert.findOne({
            attributes: ["content", "active"],
            where: {
                name: "app_status",
            },
            include: [City],
        });

        const alert = await Alert.findOne({
            attributes: ["content", "active"],
            where: {
                name: "alert",
            },
            include: [City],
        });

        const banner = await Alert.findOne({
            attributes: ["content", "status", "image", "discription"],
            where: {
                name: "banner",
            },
            include: [City],
        });

        const points = await Alert.findOne({
            attributes: ["content", "active"],
            where: {
                name: "points",
            },
        });
        const mothly = await getMonthlySales(cityId);

        return res.status(200).json({
            products,
            customers,
            orders,
            vendors,
            areas,
            mothly,
            activeOrders: orders - deletedOrders,
            deletedOrders,
            onlineDeliveries,
            app_status,
            points,
            banner,
            alert,
        });
    } catch (error) {
        Logger.error(error);
        return res.status(500).json({ message: "internal server error" });
    }
};
