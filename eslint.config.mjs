import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // React Hook Form وTanStack Table يعيدان دوالًا ديناميكية؛ يتجاوز React
    // Compiler تحسين هذه المكونات تلقائيًا ولا تمثل النتيجة خطأً وظيفيًا.
    rules: { "react-hooks/incompatible-library": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
