const { z } = require("zod");

const DeleteAllVendorProductsParamsSchema = z.object({
    vendorId: z.coerce.number().int().positive(),
});

module.exports = {
    DeleteAllVendorProductsParamsSchema,
};
