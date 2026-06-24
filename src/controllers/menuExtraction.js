const { callAi } = require("../util/aiClient");
const Product = require("../models/product");
const Category = require("../models/category");
const User = require("../models/user");
const Admin = require("../models/admin");
const AdminRole = require("../models/adminRole");
const sequelize = require("../util/database");
const Logger = require("../util/logger");
const { getUserByToken } = require("../util/auth");

const MAX_IMAGES = Number(process.env.AI_EXTRACTION_MAX_IMAGES_PER_REQUEST || 20);
// Default: OpenAI GPT-5.4 — frontier vision model with NATIVE strict JSON
// schema enforcement (Anthropic's shim on DO honors `strict: true` only
// loosely and was caught leaking sibling-field values into string fields
// on dense Arabic menus). 5.4 also reads Arabic well at the new uncompressed
// resolution. Swap with `AI_MODEL` env var.
const DEFAULT_MODEL = process.env.AI_MODEL || "openai-gpt-5.4";

/**
 * Require an authenticated admin with `manage_vendors` (or super_admin).
 * Returns the user on success, or null if the response was already sent.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 */
async function requireManageVendorsAdmin(req, res) {
    const token = req.headers.authorization ? req.headers.authorization.split(" ")[1] : undefined;
    if (!token) {
        res.status(401).json({ message: "Unauthorized" });
        return null;
    }

    const user = await getUserByToken(token, [{ model: Admin }, AdminRole]);
    if (!user) {
        res.status(401).json({ message: "Unauthorized" });
        return null;
    }

    const isSuper = user.admin?.super_admin === true;
    const canManageVendors = user.adminRole?.manage_vendors === true;
    if (!isSuper && !canManageVendors) {
        res.status(403).json({ message: "Forbidden: manage_vendors required" });
        return null;
    }

    return user;
}

// POST /api/menu-extraction/extract
exports.extract = async (req, res) => {
    try {
        const admin = await requireManageVendorsAdmin(req, res);
        if (!admin) return;

        const vendorId = Number(req.body.vendorId);
        if (!vendorId) return res.status(400).json({ message: "vendorId required" });

        const files = req.files ?? [];
        if (files.length === 0) {
            return res.status(400).json({ message: "حد أدنى صورة واحدة" });
        }
        if (files.length > MAX_IMAGES) {
            return res.status(400).json({ message: `حد أقصى ${MAX_IMAGES} صورة في كل عملية` });
        }

        const vendor = await User.findOne({ where: { id: vendorId, role: "vendor" } });
        if (!vendor) return res.status(400).json({ message: "vendor not found" });

        const model = DEFAULT_MODEL;

        // Process all images in parallel. DO_MODEL_ACCESS_KEY → DO Inference.
        const images = await Promise.all(
            files.map(async (file) => {
                try {
                    const result = await callAi(file.buffer, file.mimetype, model);
                    return {
                        filename: file.originalname,
                        items: result.items,
                        notes: result.notes,
                        error: null,
                    };
                } catch (err) {
                    Logger.error(`extract failed for ${file.originalname}: ${err.message}`);
                    return {
                        filename: file.originalname,
                        items: [],
                        notes: null,
                        error: err?.message ?? String(err),
                    };
                }
            }),
        );

        return res.json({ vendorId, model, images });
    } catch (err) {
        Logger.error(err);
        return res.status(500).json({ message: "internal server error" });
    }
};

// POST /api/menu-extraction/commit
// Body: { vendorId, items: [{ title, description, price, categoryName, mappedCategoryId }, ...] }
exports.commit = async (req, res) => {
    try {
        const admin = await requireManageVendorsAdmin(req, res);
        if (!admin) return;

        const vendorId = Number(req.body.vendorId);
        const items = req.body.items;

        if (!vendorId || !Array.isArray(items) || items.length === 0) {
            return res.status(400).json({ message: "vendorId and items required" });
        }

        const vendor = await User.findOne({ where: { id: vendorId, role: "vendor" } });
        if (!vendor) return res.status(400).json({ message: "vendor not found" });

        const created = await sequelize.transaction(async (t) => {
            const products = [];
            // Cache category lookups so we don't hit the DB once per item with the
            // same suggested name.
            const categoryCache = new Map();

            for (const item of items) {
                if (!item || typeof item.title !== "string" || item.title.trim() === "") continue;

                let categoryId = item.mappedCategoryId ? Number(item.mappedCategoryId) : null;

                if (!categoryId && item.categoryName) {
                    const key = String(item.categoryName).trim();
                    if (key) {
                        if (categoryCache.has(key)) {
                            categoryId = categoryCache.get(key);
                        } else {
                            // `image` is `allowNull: false` on the model — supply an empty
                            // string so the validator passes. Admin can attach an image later.
                            const [category] = await Category.findOrCreate({
                                where: { name: key },
                                defaults: { name: key, image: "", type: "restaurant" },
                                transaction: t,
                            });
                            categoryId = category.id;
                            categoryCache.set(key, categoryId);
                        }
                    }
                }

                const product = await Product.create(
                    {
                        title: item.title,
                        description: typeof item.description === "string" ? item.description : "",
                        price: typeof item.price === "number" && Number.isFinite(item.price) ? item.price : 0,
                        vendorId,
                        categoryId: categoryId || null,
                        available: true,
                        show_price: true,
                    },
                    { transaction: t },
                );

                products.push(product);
            }
            return products;
        });

        return res.json({ committedCount: created.length });
    } catch (err) {
        Logger.error(err);
        return res.status(500).json({ message: "commit failed" });
    }
};
