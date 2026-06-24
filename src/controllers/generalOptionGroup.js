const GeneralOption = require("../models/generalOption");
const Option = require("../models/option");
const OptionGroup = require("../models/optionGroup");
const sequelize = require("../util/database");
const Logger = require("../util/logger");

exports.createGroup = async (req, res) => {
    const { name, type, options } = req.body;

    const transaction = await sequelize.transaction();

    try {
        const group = await OptionGroup.create(
            {
                name,
                type,
                isGeneral: true,
            },
            { transaction },
        );

        const preparedOptions = [];
        if (options && options.length) {
            for (const option of options) {
                if (option.generalOptionId) {
                    const generalOption = await GeneralOption.findByPk(+option.generalOptionId);
                    preparedOptions.push({
                        name: option.generalOptionName,
                        value: option.value,
                        image: generalOption.image,
                        generalOption: +option.generalOptionId,
                        optionsGroupId: group.id,
                    });
                } else {
                    preparedOptions.push({
                        name: option.name,
                        value: option.value,
                        image:
                            option.image ||
                            "https://talabatk-bucket.fra1.digitaloceanspaces.com/uploads/images/image-1753454792684-542321227.png",
                        optionsGroupId: group.id,
                    });
                }
            }

            await Option.bulkCreate(preparedOptions, { transaction });
        }

        await transaction.commit();

        res.status(201).json({
            message: "General option group created",
            groupId: group.id,
        });
    } catch (err) {
        Logger.info(err);

        await transaction.rollback();
        res.status(500).json({ error: err.message });
    }
};

exports.getAllGroups = async (req, res) => {
    try {
        const groups = await OptionGroup.findAll({
            where: { isGeneral: true },
            include: [
                {
                    model: Option,
                    as: "options",
                },
            ],
            order: [["id", "DESC"]],
        });

        res.json({ results: groups });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.getOneGroup = async (req, res) => {
    const { id } = req.params;

    try {
        const group = await OptionGroup.findOne({
            where: { id, isGeneral: true },
            include: [{ model: Option, as: "options" }],
        });

        if (!group) {
            return res.status(404).json({ message: "Group not found" });
        }

        res.json(group);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};

exports.copyGroups = async (req, res) => {
    const { id, products } = req.body;

    if (!Array.isArray(products) || products.length === 0) {
        return res.status(400).json({ message: "products required" });
    }

    const transaction = await sequelize.transaction();

    try {
        // 1️⃣ Load source general group + options
        const sourceGroup = await OptionGroup.findOne({
            where: { id, isGeneral: true },
            include: [{ model: Option, as: "options" }],
            transaction,
        });

        if (!sourceGroup) {
            return res.status(404).json({ message: "Group not found" });
        }

        // 2️⃣ Create new groups for products
        const groupsPayload = products.map((productId) => ({
            productId,
            name: sourceGroup.name,
            type: sourceGroup.type,
            isGeneral: false,
        }));

        const createdGroups = await OptionGroup.bulkCreate(groupsPayload, {
            transaction,
            returning: true,
        });

        // 3️⃣ Clone options
        const optionsPayload = [];

        for (const createdGroup of createdGroups) {
            for (const option of sourceGroup.options) {
                optionsPayload.push({
                    name: option.name,
                    value: option.value,
                    image: option.image,
                    optionsGroupId: createdGroup.id, // ✅ CORRECT FK
                });
            }
        }

        await Option.bulkCreate(optionsPayload, { transaction });

        await transaction.commit();

        return res.json({
            message: "Groups copied successfully",
            groupsCount: createdGroups.length,
            optionsCount: optionsPayload.length,
        });
    } catch (err) {
        await transaction.rollback();
        res.status(500).json({ error: err.message });
    }
};

exports.updateGroup = async (req, res) => {
    const { id } = req.params;

    const transaction = await sequelize.transaction();

    try {
        const groups = JSON.parse(req.body.groupsData || "[]");

        const existingGroup = await OptionGroup.findByPk(id);

        if (!existingGroup || !existingGroup.isGeneral) {
            return res.status(404).json({ message: "Group not found" });
        }

        if (req.files && req.files.length > 0) {
            req.files.forEach((file) => {
                const match = file.fieldname.match(/groups\[(\d+)\]\[options\]\[(\d+)\]\[image\]/);
                if (match) {
                    const groupIndex = parseInt(match[1], 10);
                    const optionIndex = parseInt(match[2], 10);
                    if (groups[groupIndex] && groups[groupIndex].options[optionIndex]) {
                        groups[groupIndex].options[optionIndex].image = file.location;
                    }
                }
            });
        }

        for (const group of groups) {
            await existingGroup.update({
                name: group.name,
                type: group.type,
            });
        }

        // Remove old options
        await Option.destroy({
            where: { optionsGroupId: id },
            transaction,
        });

        // Add new options
        const preparedOptions = [];

        if (groups[0].options && groups[0].options.length) {
            for (const option of groups[0].options) {
                if (option.generalOptionId) {
                    const generalOption = await GeneralOption.findByPk(+option.generalOptionId);
                    preparedOptions.push({
                        name: option.generalOptionName,
                        value: option.value,
                        image: generalOption.image,
                        generalOption: +option.generalOptionId,
                        optionsGroupId: existingGroup.id,
                    });
                } else {
                    preparedOptions.push({
                        name: option.name,
                        value: option.value,
                        image:
                            option.image ||
                            "https://talabatk-bucket.fra1.digitaloceanspaces.com/uploads/images/image-1753454792684-542321227.png",
                        optionsGroupId: existingGroup.id,
                    });
                }
            }

            await Option.bulkCreate(preparedOptions, { transaction });
        }

        await transaction.commit();

        res.json({ message: "Group updated successfully" });
    } catch (err) {
        await transaction.rollback();
        res.status(500).json({ error: err.message });
    }
};

exports.deleteGroup = async (req, res) => {
    const { id } = req.params;

    try {
        const deleted = await OptionGroup.destroy({
            where: { id, isGeneral: true },
        });

        if (!deleted) {
            return res.status(404).json({ message: "Group not found" });
        }

        res.json({ message: "Group deleted successfully" });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
};
