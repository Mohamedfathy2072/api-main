import { defineConfig } from "eslint/config";
import js from "@eslint/js";
import globals from "globals";
import eslintConfigPrettier from "eslint-config-prettier";

export default defineConfig([
    {
        ignores: ["node_modules/**", "build/**", "logs/**", "uploads/**", "src/database/migrations/**"],
    },
    {
        files: ["**/*.js"],
        plugins: {
            js,
        },
        extends: ["js/recommended"],
        languageOptions: {
            ecmaVersion: "latest",
            sourceType: "commonjs",
            globals: {
                ...globals.node,
            },
        },
        rules: {
            // Best practices
            "no-unused-vars": [
                "warn",
                {
                    argsIgnorePattern: "^_",
                    varsIgnorePattern: "^_",
                },
            ],
            "no-console": "warn",
            eqeqeq: ["error", "always"],
            curly: ["error", "all"],
            "no-var": "error",
            "prefer-const": "error",
            "no-duplicate-imports": "error",
            "no-useless-return": "error",
            "no-else-return": "warn",
            "no-throw-literal": "error",
            "prefer-template": "warn",
        },
    },
    eslintConfigPrettier,
]);
