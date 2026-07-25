import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/renderer/**/*.{ts,tsx,html}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'monospace'],
      },
      colors: {
        surface: '#191919',
        panel: '#212121',
        elevated: '#2a2a2a',
        border: 'rgba(255,255,255,0.08)',
        accent: {
          DEFAULT: '#6366f1',
          hover: '#818cf8',
          muted: 'rgba(99,102,241,0.15)',
        },
        success: '#22c55e',
        warning: '#f59e0b',
        danger: '#ef4444',
        'text-primary': 'rgba(255,255,255,0.92)',
        'text-secondary': 'rgba(255,255,255,0.55)',
        'text-muted': 'rgba(255,255,255,0.30)',
      },
      boxShadow: {
        glow: '0 0 20px rgba(99,102,241,0.25)',
      },
      animation: {
        'pulse-dot': 'pulse 1.5s cubic-bezier(0.4, 0, 0.6, 1) infinite',
        'fade-in': 'fadeIn 0.15s ease-out',
        'slide-up': 'slideUp 0.2s ease-out',
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        slideUp: {
          '0%': { opacity: '0', transform: 'translateY(6px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
      },
    },
  },
  plugins: [],
};

export default config;
