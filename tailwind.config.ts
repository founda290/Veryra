import type { Config } from 'tailwindcss';
const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        veyra: {
          bg: '#101310',
          bg2: '#171B18',
          surface: '#202621',
          text: '#F3F4EF',
          text2: '#A2AAA1',
          muted: '#737D74',
          accent: '#8FAE96',
          accentHover: '#A9C4AF',
          border: '#303832',
          success: '#78B58C',
          warning: '#D5AD67',
          error: '#D77F79',
        },
      },
      fontFamily: {
        sans: ['Inter Variable', 'Inter', 'system-ui', 'sans-serif'],
        display: ['Manrope Variable', 'Manrope', 'Inter Variable', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono Variable', 'JetBrains Mono', 'ui-monospace', 'monospace'],
      },
      fontSize: {
        xs: '0.6875rem',
        sm: '0.75rem',
        base: '0.8125rem',
        md: '0.875rem',
        lg: '1rem',
        xl: '1.25rem',
        '2xl': '1.625rem',
      },
    },
  },
  plugins: [],
};
export default config;
