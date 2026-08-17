/** @type {import('tailwindcss').Config} */
module.exports = {
  // Mirrors FeltivFront's tailwind.config.js: `important: true` so Tailwind
  // utility classes reliably win over antd's own CSS when the two collide,
  // since antd is the primary component library here (see plan doc,
  // "Frontend: New standalone Next.js project").
  important: true,
  darkMode: 'class',
  content: [
    './app/**/*.{js,ts,jsx,tsx}',
    './pages/**/*.{js,ts,jsx,tsx}',
    './components/**/*.{js,ts,jsx,tsx}',

    // Or if using `src` directory:
    './src/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      colors: {
        primary: '#F0C530',
        neutral: '#191D23',
        sidebar: '#242F4C',
      },
      fontSize: {
        xSmall: '12px',
        small: '14px',
        medium: '16px',
        large: '18px',
      },
    },
  },
  plugins: [],
};
