import type { Config } from 'tailwindcss';

const config: Config = {
  darkMode: 'class',
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    // Strictly disable box-shadow across both 1968 and 2026 eras (DESIGN.md)
    boxShadow: {
      none: 'none',
      DEFAULT: 'none',
    },
    borderRadius: {
      none: '0px',
      xs: '2px',
      DEFAULT: '0px',
      full: '999px',
    },
    extend: {
      colors: {
        // Brand & 1968 · Báo In
        primary: '#b3261e',
        'on-primary': '#f7f1e3',
        'primary-deep': '#8a1c16',
        secondary: '#0e0e0e',
        'on-secondary': '#ffffff',
        roast: '#1b1712',
        'on-roast': '#f7f1e3',
        crema: '#756b5b',
        cream: '#efe7d4',
        'on-cream': '#1b1712',
        foam: '#f7f1e3',
        'on-foam': '#1b1712',
        red: '#b3261e',
        'on-red': '#f7f1e3',
        'red-deep': '#8a1c16',
        // 2026 · Flagship
        bg: '#ffffff',
        surface: '#f6f5f2',
        'on-surface': '#0e0e0e',
        'media-bg': '#f1efea',
        ink: '#0e0e0e',
        'on-ink': '#ffffff',
        muted: '#55534e',
        subtle: '#6e6c68',
        line: 'rgba(14, 14, 14, 0.10)',
        // Semantic aliases (docs/design/tailwind.config.js)
        'light-background': '#ffffff',
        'light-on-background': '#0e0e0e',
        'light-surface': '#f6f5f2',
        'light-on-surface': '#0e0e0e',
        'light-surface-variant': '#efe7d4',
        'light-on-surface-variant': '#1b1712',
        'light-outline': '#1b1712',
      },
      spacing: {
        'gutter-xs': '4px',
        'gutter-sm': '8px',
        'gutter-md': '16px',
        'gutter-lg': '24px',
        'gutter-xl': '36px',
        section: '56px',
        'page-margin': '28px',
      },
      fontFamily: {
        // 1968 · Báo In
        display: ['var(--font-playfair)', '"Playfair Display"', 'serif'],
        body: ['var(--font-lora)', '"Lora"', 'serif'],
        label: ['var(--font-oswald)', '"Oswald"', 'sans-serif'],
        mono: ['var(--font-ibm-plex-mono)', '"IBM Plex Mono"', 'monospace'],
        // 2026 · Flagship
        headline: ['var(--font-space-grotesk)', '"Space Grotesk"', 'sans-serif'],
        title: ['var(--font-space-grotesk)', '"Space Grotesk"', 'sans-serif'],
        sans: ['var(--font-plus-jakarta-sans)', '"Plus Jakarta Sans"', 'sans-serif'],
      },
      fontSize: {
        'display-lg': ['52px', { lineHeight: '1.1', letterSpacing: '-0.02em', fontWeight: '900' }],
        'display-lg-mobile': [
          '32px',
          { lineHeight: '1.1', letterSpacing: '-0.01em', fontWeight: '900' },
        ],
        'headline-lg': ['44px', { lineHeight: '1.1', letterSpacing: '-0.035em', fontWeight: '400' }],
        'headline-lg-mobile': [
          '28px',
          { lineHeight: '1.12', letterSpacing: '-0.025em', fontWeight: '400' },
        ],
        'headline-md': ['28px', { lineHeight: '1.15', letterSpacing: '-0.01em', fontWeight: '700' }],
        'title-md': ['20px', { lineHeight: '1.25', letterSpacing: '-0.015em', fontWeight: '500' }],
        'body-lg': ['15px', { lineHeight: '1.68', fontWeight: '400' }],
        'body-md': ['14px', { lineHeight: '1.78', fontWeight: '400' }],
        'label-lg': ['12px', { lineHeight: '1.2', letterSpacing: '0.1em', fontWeight: '700' }],
        'label-md': ['12px', { lineHeight: '1.2', letterSpacing: '0.16em', fontWeight: '500' }],
        'mono-md': ['13px', { lineHeight: '1.4', fontWeight: '600' }],
      },
      transitionDuration: {
        editorial: '450ms',
        spring: '380ms',
        curtain: '520ms',
      },
      transitionTimingFunction: {
        editorial: 'cubic-bezier(0.22, 1, 0.36, 1)',
        spring: 'cubic-bezier(0.22, 1.28, 0.36, 1)',
        curtain: 'cubic-bezier(0.76, 0, 0.24, 1)',
      },
    },
  },
  plugins: [],
};

export default config;
