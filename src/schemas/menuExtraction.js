const { z } = require("zod");

// `.nullable()` (not `.optional()`) keeps every field in `required`, which
// OpenAI/DO Inference structured-output strict mode requires.
const MenuExtractionItemSchema = z.object({
    title: z.string().min(1),
    description: z.string().nullable(),
    price: z.number().nullable(),
    suggested_category_name: z.string().nullable(),
    confidence: z.number().min(0).max(1),
});

const MenuExtractionSchema = z.object({
    items: z.array(MenuExtractionItemSchema),
    notes: z.string().nullable(),
});

// Derived once at module load; same object reused across all calls.
const menuJsonSchema = z.toJSONSchema(MenuExtractionSchema);

module.exports = {
    MenuExtractionItemSchema,
    MenuExtractionSchema,
    menuJsonSchema,
};
