const OptionGroup = require("../models/optionGroup");
const Option = require("../models/option");

/**
 * Clone a general OptionGroup (and its options) onto a specific product.
 * No-op if the source group doesn't exist or isn't marked general.
 *
 * @param {{ productId: number|string, groupId: number|string, transaction?: import("sequelize").Transaction }} params
 */
async function copyGeneralOptionGroupToProduct({ productId, groupId, transaction }) {
    const sourceGroup = await OptionGroup.findOne({
        where: { id: +groupId, isGeneral: true },
        include: [{ model: Option, as: "options" }],
        transaction,
    });

    if (!sourceGroup) return;

    const createdGroup = await OptionGroup.create(
        {
            productId: +productId,
            name: sourceGroup.name,
            type: sourceGroup.type,
            isGeneral: false,
        },
        { transaction },
    );

    const optionsPayload = sourceGroup.options.map((option) => ({
        name: option.name,
        value: option.value,
        image: option.image,
        optionsGroupId: createdGroup.id,
    }));

    await Option.bulkCreate(optionsPayload, { transaction });
}

module.exports = { copyGeneralOptionGroupToProduct };
