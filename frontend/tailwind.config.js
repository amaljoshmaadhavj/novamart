/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#F5F6F8',
        brand: {
          orange: '#F97316',
          'orange-hover': '#EA580C',
          'orange-soft': '#FFF7ED',
          green: '#16A34A',
          'green-hover': '#15803D',
          'green-soft': '#F0FDF4',
          charcoal: '#111827',
          slate: '#6B7280',
          border: '#E5E7EB',
          danger: '#EF4444',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
      },
      boxShadow: {
        card: '0 1px 2px rgba(17, 24, 39, 0.04), 0 4px 12px rgba(17, 24, 39, 0.03)',
        float: '0 12px 32px rgba(17, 24, 39, 0.14)',
      },
    },
  },
  plugins: [],
}
