const axios = require("axios");
const { menuJsonSchema, MenuExtractionSchema } = require("../schemas/menuExtraction");
const { EXTRACTION_PROMPT } = require("./menuExtractionPrompt");
const Logger = require("./logger");

const DO_INFERENCE_URL = "https://inference.do-ai.run/v1/chat/completions";

// Anthropic models on DO Inference reject numeric/string constraint keywords
// inside JSON Schema (e.g. `minimum`, `maximum`, `minLength`). OpenAI models
// accept them but don't need them — the prompt already constrains values.
// Strip them once at module load so every request sends a portable schema.
const STRIPPED_KEYS = new Set([
    "minimum",
    "maximum",
    "exclusiveMinimum",
    "exclusiveMaximum",
    "minLength",
    "maxLength",
    "pattern",
    "multipleOf",
    "format",
]);

function stripUnsupportedConstraints(node) {
    if (Array.isArray(node)) return node.map(stripUnsupportedConstraints);
    if (node && typeof node === "object") {
        const out = {};
        for (const [k, v] of Object.entries(node)) {
            if (STRIPPED_KEYS.has(k)) continue;
            out[k] = stripUnsupportedConstraints(v);
        }
        return out;
    }
    return node;
}

const PORTABLE_MENU_SCHEMA = stripUnsupportedConstraints(menuJsonSchema);

/**
 * Send a menu image to DO Serverless Inference and return the parsed items.
 *
 * @param {Buffer} imageBuffer
 * @param {string} contentType
 * @param {string} model
 * @returns {Promise<import("../schemas/menuExtraction").MenuExtractionResult>}
 */
async function callAi(imageBuffer, contentType, model) {
    const imgBase64 = imageBuffer.toString("base64");

    const { data } = await axios.post(
        DO_INFERENCE_URL,
        {
            model,
            messages: [
                { role: "system", content: EXTRACTION_PROMPT },
                {
                    role: "user",
                    content: [
                        {
                            type: "image_url",
                            image_url: { url: `data:${contentType};base64,${imgBase64}` },
                        },
                        { type: "text", text: "Extract the menu items from this image." },
                    ],
                },
            ],
            response_format: {
                type: "json_schema",
                json_schema: {
                    name: "menu_extraction",
                    schema: PORTABLE_MENU_SCHEMA,
                    strict: true,
                },
            },
            // 8192 is the hard ceiling on Anthropic models on DO; OpenAI
            // models will silently cap at their own limit, that's fine.
            max_tokens: 8192,
            temperature: 0,
        },
        {
            headers: { Authorization: `Bearer ${process.env.DO_MODEL_ACCESS_KEY}` },
            // Opus on dense menus can take 30-60s per image; allow 2 minutes
            // before giving up.
            timeout: 120_000,
        },
    );

    const choice = data?.choices?.[0];
    const raw = choice?.message?.content;
    if (!raw) throw new Error("do-inference: missing choices[0].message.content");

    // If the model hit the output-token cap mid-response the JSON will be
    // truncated and JSON.parse will throw "Unterminated string". Surface a
    // clear Arabic error so the admin knows to split the menu into pieces.
    if (choice.finish_reason === "length") {
        throw new Error("القائمة كبيرة جداً وتم قطع الاستخراج. اقسم الصورة لأقسام أصغر وحاول مرة أخرى.");
    }

    let parsed;
    try {
        parsed = JSON.parse(raw);
    } catch (err) {
        Logger.error(
            `aiClient JSON.parse failed (model=${model}, finish=${choice.finish_reason}, len=${raw.length}): ${raw.slice(0, 500)}`,
        );
        throw new Error(
            `do-inference: invalid JSON in response (${err.message}). ` +
                `finish_reason=${choice.finish_reason ?? "?"}, length=${raw.length}`,
        );
    }

    // Validate the shape with Zod. Catches the failure mode where the model
    // honors strict mode loosely and leaks sibling-field text into string
    // values (we saw this with anthropic-claude-opus-4.7 on dense menus).
    const result = MenuExtractionSchema.safeParse(parsed);
    if (!result.success) {
        Logger.error(
            `aiClient Zod validation failed (model=${model}): ${result.error.message}\nraw: ${raw.slice(0, 800)}`,
        );
        throw new Error(
            `النموذج ${model} أرجع استجابة بشكل غير صحيح. حاول مرة أخرى أو غيّر النموذج من AI_MODEL.`,
        );
    }
    return result.data;
}

module.exports = { callAi };
