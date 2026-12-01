/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx,ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          'Helvetica',
          'Arial',
          'sans-serif',
        ],
        mono: [
          '"JetBrains Mono"',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Monaco',
          'Consolas',
          'monospace',
        ],
      },
      colors: {
        brand: {
          sidebar: '#FDF4FB',
          sidebarBorder: '#F2E2EE',
          activeBg: '#FCE5F4',
          activeBorder: '#F3CBE7',
          accent: '#E040C0',
          accentHover: '#C932AC',
          title: '#D93AB0',
        },
      },
    },
  },
  plugins: [],
};
