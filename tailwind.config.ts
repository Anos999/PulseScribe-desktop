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
        surface: '#F7F4EC',
        panel: '#FFFDF7',
        elevated: '#F1EEE5',
        border: '#26231E',
        accent: {
          DEFAULT: '#4438CA',
          hover: '#30269E',
          muted: 'rgba(68,56,202,0.12)',
        },
        success: '#187345',
        warning: '#9A5B00',
        danger: '#C62828',
        indigo: {
          300: '#5145C5',
          400: '#4438CA',
          500: '#3B30B1',
          600: '#30269E',
        },
        emerald: {
          300: '#11653F',
          400: '#187345',
          500: '#208F58',
        },
        amber: {
          300: '#8C4A00',
          400: '#9A5B00',
          500: '#B76A00',
        },
        rose: {
          300: '#AA243F',
          400: '#B72D48',
          500: '#C63854',
        },
        sky: {
          300: '#006792',
          400: '#0078A6',
          500: '#008BB8',
        },
        violet: {
          300: '#5D36A9',
          400: '#6941C6',
          500: '#744CD1',
        },
        'text-primary': '#211F1A',
        'text-secondary': '#514C43',
        'text-muted': '#777267',
      },
      boxShadow: {
        glow: '3px 3px 0 #26231E',
      },
      borderWidth: {
        DEFAULT: '2px',
      },
      borderRadius: {
        sm: '2px',
        DEFAULT: '3px',
        md: '4px',
        lg: '5px',
        xl: '6px',
        '2xl': '7px',
        '3xl': '8px',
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
