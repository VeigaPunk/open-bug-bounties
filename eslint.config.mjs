import js from "@eslint/js";
import { defineConfig, globalIgnores } from "eslint/config";
import globals from "globals";
import ts from "typescript-eslint";

export default defineConfig([
  globalIgnores(["out/**"]),
  js.configs.recommended,
  ts.configs.recommended,
  { languageOptions: { globals: globals.node } },
  { files: ["site/client.js"], languageOptions: { globals: globals.browser, sourceType: "script" } },
]);
