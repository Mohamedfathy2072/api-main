const { z } = require("zod");

const TARGET_TYPES = ["product", "vendor", "delivery"];

const RatingItemSchema = z.object({
    targetType: z.enum(TARGET_TYPES),
    targetId: z.coerce.number().int().positive(),
    rating: z.number().int().min(1).max(5),
    comment: z.string().max(2000).optional().nullable(),
});

const ReviewBatchSchema = z.object({
    orderId: z.coerce.number().int().positive(),
    ratings: z.array(RatingItemSchema).min(1).max(10),
});

const ReviewSingleSchema = z.object({
    orderId: z.coerce.number().int().positive(),
    targetType: z.enum(TARGET_TYPES),
    targetId: z.coerce.number().int().positive(),
    rating: z.number().int().min(1).max(5),
    comment: z.string().max(2000).optional().nullable(),
});

const ReviewStatusSchema = z.object({
    status: z.enum(["visible", "hidden"]),
});

module.exports = {
    TARGET_TYPES,
    RatingItemSchema,
    ReviewBatchSchema,
    ReviewSingleSchema,
    ReviewStatusSchema,
};
