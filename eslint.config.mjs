import js from "@eslint/js";
import nextPlugin from "@next/eslint-plugin-next";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/.next/**",
      "**/dist/**",
      "**/out/**",
      "**/coverage/**",
      "**/next-env.d.ts",
      "packages/db/drizzle/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      globals: {
        ...globals.node,
      },
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
        },
      ],
      "no-console": ["error", { allow: ["warn", "error"] }],
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "next/cache",
              importNames: ["unstable_cache"],
              message:
                "unstable_cache is banned. Use Next.js 'use cache' with explicit tenantId and tenant:<id>:* tags.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["apps/web/**/*.{ts,tsx}", "packages/ui/**/*.{ts,tsx}"],
    languageOptions: {
      globals: {
        ...globals.browser,
        ...globals.node,
      },
    },
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    plugins: {
      "@next/next": nextPlugin,
    },
    rules: {
      ...nextPlugin.configs.recommended.rules,
      ...nextPlugin.configs["core-web-vitals"].rules,
      "@next/next/no-html-link-for-pages": ["error", "apps/web/src/app"],
    },
  },
  {
    files: [
      "apps/**/*.{ts,tsx}",
      "packages/shared/**/*.{ts,tsx}",
      "packages/ui/**/*.{ts,tsx}",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "next/cache",
              importNames: ["unstable_cache"],
              message:
                "unstable_cache is banned. Use Next.js 'use cache' with explicit tenantId and tenant:<id>:* tags.",
            },
            {
              name: "@haatghor/db/schema",
              message:
                "Direct @haatghor/db/schema imports are banned outside @haatghor/db service.ts and tests.",
            },
          ],
          patterns: [
            {
              group: ["@haatghor/db/schema/*"],
              message:
                "Direct @haatghor/db/schema/* imports are banned outside @haatghor/db service.ts and tests.",
            },
            {
              group: ["@aws-sdk/*"],
              message:
                "Direct @aws-sdk/* imports in apps/web are banned. Use @haatghor/storage.",
            },
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "Identifier[name='DATABASE_MIGRATOR_URL']",
          message:
            "DATABASE_MIGRATOR_URL must never be referenced inside apps/web (DEC-ARCH-02).",
        },
        {
          selector: "Literal[value=/DATABASE_MIGRATOR_URL/]",
          message:
            "DATABASE_MIGRATOR_URL must never be referenced inside apps/web (DEC-ARCH-02).",
        },
        {
          selector: "TemplateElement[value.raw=/DATABASE_MIGRATOR_URL/]",
          message:
            "DATABASE_MIGRATOR_URL must never be referenced inside apps/web (DEC-ARCH-02).",
        },
      ],
    },
  },
  {
    files: ["apps/web/**/*.{ts,tsx}"],
    ignores: ["apps/web/src/lib/valkey.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "next/cache",
              importNames: ["unstable_cache"],
              message:
                "unstable_cache is banned. Use Next.js 'use cache' with explicit tenantId and tenant:<id>:* tags.",
            },
            {
              name: "@haatghor/db/schema",
              message:
                "Direct @haatghor/db/schema imports are banned outside @haatghor/db service.ts and tests.",
            },
            {
              name: "ioredis",
              message:
                "Raw ioredis imports in apps/web are restricted to apps/web/src/lib/valkey.ts.",
            },
          ],
          patterns: [
            {
              group: ["@haatghor/db/schema/*"],
              message:
                "Direct @haatghor/db/schema/* imports are banned outside @haatghor/db service.ts and tests.",
            },
            {
              group: ["@aws-sdk/*"],
              message:
                "Direct @aws-sdk/* imports in apps/web are banned. Use @haatghor/storage.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["packages/courier/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@haatghor/db",
              message:
                "@haatghor/courier must remain decoupled from @haatghor/db.",
            },
          ],
          patterns: [
            {
              group: ["@haatghor/db/*"],
              message:
                "@haatghor/courier must remain decoupled from @haatghor/db/*.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["packages/payments/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "next/cache",
              importNames: ["unstable_cache"],
              message:
                "unstable_cache is banned. Use Next.js 'use cache' with explicit tenantId and tenant:<id>:* tags.",
            },
            {
              name: "@haatghor/db",
              message:
                "@haatghor/payments must remain decoupled from @haatghor/db.",
            },
          ],
          patterns: [
            {
              group: ["@haatghor/db/*"],
              message:
                "@haatghor/payments must remain decoupled from @haatghor/db/*.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["packages/notifications/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "next/cache",
              importNames: ["unstable_cache"],
              message:
                "unstable_cache is banned. Use Next.js 'use cache' with explicit tenantId and tenant:<id>:* tags.",
            },
            {
              name: "@haatghor/db",
              message:
                "@haatghor/notifications must remain decoupled from @haatghor/db.",
            },
          ],
          patterns: [
            {
              group: ["@haatghor/db/*"],
              message:
                "@haatghor/notifications must remain decoupled from @haatghor/db/*.",
            },
            {
              group: ["@aws-sdk/*"],
              message:
                "@haatghor/notifications must not import @aws-sdk/*.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["tests/**/*.ts", "vitest.config.ts", "playwright.config.ts"],
    languageOptions: {
      globals: {
        ...globals.node,
      },
      parserOptions: {
        projectService: false,
        project: ["./tsconfig.test.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    files: ["tests/e2e/**/*.ts"],
    languageOptions: {
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
  },
  {
    files: ["**/*.test.ts", "**/*.spec.ts", "tests/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.object.name=/^(describe|it|test)$/][callee.property.name=/^(skip|only)$/]",
          message:
            ".skip and .only are prohibited in committed tests (AGENTS.md).",
        },
        {
          selector:
            "MemberExpression[object.name=/^(describe|it|test)$/][property.name=/^(skip|only)$/]",
          message:
            ".skip and .only are prohibited in committed tests (AGENTS.md).",
        },
      ],
    },
  },
  {
    files: ["**/*.mjs"],
    ...tseslint.configs.disableTypeChecked,
  },
);
