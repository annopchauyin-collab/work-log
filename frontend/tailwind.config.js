/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Bai Jamjuree"', 'Inter', 'system-ui', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
