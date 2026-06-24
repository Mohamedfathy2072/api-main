const { col, fn } = require("sequelize");
const sequelize = require("./database");
const Logger = require("./logger");
const Category = require("../models/category");

/**
 * Map of canonical product-import fields → accepted spreadsheet column headers
 * (Arabic + English variants seen from vendor exports).
 */
const EXCEL_COLUMN_ALIASES = {
    title: ["الاسم", "Item Name", "Item  Name", "Product Name", "Name", "name", "اسم المنتج", "اسم"],
    description: ["الوصف", "Description", "description", "وصف"],
    category: ["القسم", "Category", "category", "Stock Group", "Group", "القسم رقم"],
    price: ["السعر", "Price", "price", "Basic Price", "Selling Price", "سعر"],
    offerPrice: ["السعر بعد الخصم", "Offer Price", "Discount Price", "Sale Price"],
    order: ["الترتيب", "Order", "Sort", "Sort Order"],
    isOffer: ["تفعيل", "Is Offer", "Offer"],
    available: ["متاح", "Available", "available"],
    show_price: ["يظهر سعر المنتج", "Show Price"],
    isNewCart: ["هل يستخدم السلة الجديدة", "New Cart"],
    optionGroups: ["الإضافات", "Option Groups", "Additions"],
    barcode: ["Barcode", "barcode", "باركود"],
};

/**
 * Look up the value of `field` in a spreadsheet row by checking every known
 * alias. Returns `undefined` if no alias produced a non-empty value.
 */
function resolveExcelColumn(row, field) {
    const aliases = EXCEL_COLUMN_ALIASES[field] || [];
    for (const alias of aliases) {
        if (row[alias] !== undefined && row[alias] !== "") {
            return row[alias];
        }
    }
    return undefined;
}

/** Loose truthy check matching the shapes seen in vendor-supplied sheets. */
function excelToBoolean(val) {
    return val === true || val === 1 || val === "1" || val === "نعم" || val === "yes" || val === "true";
}

/**
 * Fallback image used for auto-created categories and products imported from
 * spreadsheets that don't provide one.
 */
const DEFAULT_IMPORT_IMAGE =
    "https://talabatk-bucket.fra1.digitaloceanspaces.com/uploads/images/image-1753454792684-542321227.png";

/**
 * Resolve a raw spreadsheet "category" cell to a Category id, creating the
 * category if no existing row matches by name or numeric id. Uses the caller-
 * supplied `categoryCache` Map to dedupe lookups within a single import run.
 *
 * Returns `null` for blank input.
 *
 * @param {unknown} rawValue
 * @param {import("sequelize").Transaction} transaction
 * @param {Map<string, number>} categoryCache
 * @returns {Promise<number|null>}
 */
async function resolveOrCreateCategoryId(rawValue, transaction, categoryCache) {
    if (rawValue === undefined || rawValue === null || rawValue === "") {
        return null;
    }

    const strValue = String(rawValue).trim();
    if (!strValue) {
        return null;
    }

    if (categoryCache.has(strValue)) {
        return categoryCache.get(strValue);
    }

    const byName = await Category.findOne({
        where: sequelize.where(fn("TRIM", col("name")), strValue),
        attributes: ["id"],
        order: [["id", "ASC"]],
        transaction,
    });

    if (byName) {
        categoryCache.set(strValue, byName.id);
        return byName.id;
    }

    const numValue = Number(strValue);
    if (!Number.isNaN(numValue) && numValue > 0 && Number.isInteger(numValue)) {
        const byId = await Category.findByPk(numValue, {
            attributes: ["id"],
            transaction,
        });

        if (byId) {
            categoryCache.set(strValue, byId.id);
            return byId.id;
        }
    }

    const maxOrder = (await Category.max("order", { transaction })) || 0;
    const newCategory = await Category.create(
        {
            name: strValue,
            image: DEFAULT_IMPORT_IMAGE,
            order: maxOrder + 1,
            type: "restaurant",
        },
        { transaction },
    );

    Logger.info(`Auto-created category: "${strValue}" → id=${newCategory.id}`);
    categoryCache.set(strValue, newCategory.id);
    return newCategory.id;
}

module.exports = {
    EXCEL_COLUMN_ALIASES,
    resolveExcelColumn,
    excelToBoolean,
    DEFAULT_IMPORT_IMAGE,
    resolveOrCreateCategoryId,
};
