const path = require("node:path");
const animate = require("tailwindcss-animate");

/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    path.join(__dirname, "*.html"),
    path.join(__dirname, "src/**/*.{ts,tsx}"),
  ],
  darkMode: ["class", '[data-theme="dark"]'],
  corePlugins: { preflight: false },
  theme: {
    extend: {
      colors: {
        background: "var(--lx-bg)",
        foreground: "var(--lx-ink)",
        card: { DEFAULT: "var(--lx-surface)", foreground: "var(--lx-ink)" },
        primary: {
          DEFAULT: "var(--lx-accent)",
          foreground: "var(--lx-accent-ink)",
          hover: "var(--lx-accent-hover)",
        },
        secondary: {
          DEFAULT: "var(--lx-surface-muted)",
          foreground: "var(--lx-ink)",
        },
        muted: { DEFAULT: "var(--lx-surface-muted)", foreground: "var(--lx-ink-muted)" },
        accent: { DEFAULT: "var(--lx-accent-soft)", foreground: "var(--lx-accent)" },
        ink: {
          DEFAULT: "var(--lx-ink)",
          secondary: "var(--lx-ink-secondary)",
          muted: "var(--lx-ink-muted)",
          disabled: "var(--lx-ink-disabled)",
        },
        danger: {
          DEFAULT: "var(--lx-danger)",
          foreground: "var(--lx-danger-ink)",
          hover: "var(--lx-danger-hover)",
        },
        border: { DEFAULT: "var(--lx-border)", strong: "var(--lx-border-strong)" },
        input: "var(--lx-border-strong)",
        ring: "var(--lx-ring)",
        brand: {
          DEFAULT: "var(--lx-accent)",
        },
        popover: {
          DEFAULT: "var(--nt-menu-bg, var(--lx-surface))",
          foreground: "var(--lx-ink)",
        },
        highlight: {
          DEFAULT: "var(--lx-accent-soft)",
        },
        destructive: {
          DEFAULT: "var(--lx-danger)",
          foreground: "var(--lx-danger-ink)",
        },
      },
      borderRadius: {
        lg: "var(--lx-radius)",
        md: "calc(var(--lx-radius) - 4px)",
        sm: "calc(var(--lx-radius) - 8px)",
        xl: "calc(var(--lx-radius) + 4px)",
      },
      fontFamily: {
        ui: "var(--lx-font-ui)",
        display: "var(--lx-font-display)",
        mono: "var(--lx-font-mono)",
      },
      boxShadow: {
        float: "var(--lx-shadow-float)",
      },
    },
  },
  plugins: [animate],
};
