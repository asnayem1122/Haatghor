import { getContrastingTextHex, type ThemePreset } from "@haatghor/shared";

/**
 * Zero-network Bangla + Latin font stacks so Next.js offline/Docker builds
 * never fetch remote Google Fonts while keeping Bengali script readable.
 */
export const STOREFRONT_FONT_STACK = {
  sans: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans Bengali", "Hind Siliguri", "SolaimanLipi", "Vrinda", Roboto, sans-serif',
  serif:
    'ui-serif, Georgia, Cambria, "Times New Roman", "Noto Serif Bengali", "Noto Sans Bengali", "SolaimanLipi", serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace',
} as const;

export interface StorefrontThemeTokens {
  preset: ThemePreset;
  surface: string;
  surfaceMuted: string;
  ink: string;
  inkMuted: string;
  border: string;
  radius: string;
  cardRadius: string;
  buttonRadius: string;
  headingClass: string;
  bodyLineHeight: "1.6";
  fontSans: string;
  fontDisplay: string;
}

export const STOREFRONT_THEME_TOKENS = {
  "editorial-minimal": {
    preset: "editorial-minimal",
    surface: "#FFFFFF",
    surfaceMuted: "#F8FAFC",
    ink: "#0F172A",
    inkMuted: "#475569",
    border: "#E2E8F0",
    radius: "0.25rem",
    cardRadius: "0.375rem",
    buttonRadius: "0.25rem",
    headingClass: "tracking-tight font-medium",
    bodyLineHeight: "1.6",
    fontSans: STOREFRONT_FONT_STACK.sans,
    fontDisplay: STOREFRONT_FONT_STACK.serif,
  },
  "warm-craft": {
    preset: "warm-craft",
    surface: "#FAF7F2",
    surfaceMuted: "#F3ECE1",
    ink: "#1C1917",
    inkMuted: "#57534E",
    border: "#E7DEC8",
    radius: "0.75rem",
    cardRadius: "1rem",
    buttonRadius: "0.5rem",
    headingClass: "tracking-tight font-semibold",
    bodyLineHeight: "1.6",
    fontSans: STOREFRONT_FONT_STACK.sans,
    fontDisplay: STOREFRONT_FONT_STACK.serif,
  },
  "bold-street": {
    preset: "bold-street",
    surface: "#FAFAFA",
    surfaceMuted: "#F4F4F5",
    ink: "#09090B",
    inkMuted: "#52525B",
    border: "#D4D4D8",
    radius: "0rem",
    cardRadius: "0.125rem",
    buttonRadius: "0rem",
    headingClass: "tracking-tighter font-extrabold uppercase",
    bodyLineHeight: "1.6",
    fontSans: STOREFRONT_FONT_STACK.sans,
    fontDisplay: STOREFRONT_FONT_STACK.sans,
  },
  "beauty-soft": {
    preset: "beauty-soft",
    surface: "#FFFDFD",
    surfaceMuted: "#FDF2F8",
    ink: "#1F1625",
    inkMuted: "#6B5A70",
    border: "#F5D0FE",
    radius: "1rem",
    cardRadius: "1.25rem",
    buttonRadius: "9999px",
    headingClass: "tracking-normal font-medium",
    bodyLineHeight: "1.6",
    fontSans: STOREFRONT_FONT_STACK.sans,
    fontDisplay: STOREFRONT_FONT_STACK.serif,
  },
} satisfies Record<ThemePreset, StorefrontThemeTokens>;

export type StorefrontThemeCssVars = Record<`--hg-${string}`, string>;

export function getStorefrontThemeCssVars(
  preset: ThemePreset,
  accentHex: string,
): StorefrontThemeCssVars {
  const tokens = STOREFRONT_THEME_TOKENS[preset];
  const accentFg = getContrastingTextHex(accentHex);

  return {
    "--hg-accent": accentHex,
    "--hg-accent-fg": accentFg,
    "--hg-surface": tokens.surface,
    "--hg-surface-muted": tokens.surfaceMuted,
    "--hg-ink": tokens.ink,
    "--hg-ink-muted": tokens.inkMuted,
    "--hg-border": tokens.border,
    "--hg-radius": tokens.radius,
    "--hg-card-radius": tokens.cardRadius,
    "--hg-button-radius": tokens.buttonRadius,
    "--hg-font-sans": tokens.fontSans,
    "--hg-font-display": tokens.fontDisplay,
    "--hg-body-line-height": tokens.bodyLineHeight,
  };
}
