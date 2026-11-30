/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  // Ces classes sont utilisées par le contenu des leçons stocké en base (donc invisibles au scan du code).
  // Les motifs sont ancrés (^…$) : sans cela chaque couleur était aussi générée en 21 opacités (≈ 370 ko de CSS).
  safelist: [
    // Couleurs de fond
    {
      pattern: /^bg-(blue|indigo|purple|pink|red|orange|amber|yellow|green|emerald|cyan|gray)-(50|100|200|300|400|500|600|700|800|900)$/,
    },
    // Bordures
    {
      pattern: /^border-(blue|indigo|purple|pink|red|orange|amber|yellow|green|emerald|cyan|gray|white)-(50|100|200|300|400|500|600|700|800|900)$/,
    },
    // Texte
    {
      pattern: /^text-(blue|indigo|purple|pink|red|orange|amber|yellow|green|emerald|cyan|gray|white)-(50|100|200|300|400|500|600|700|800|900)$/,
    },
    // Seule classe à opacité utilisée par le contenu des modules (stocké en base)
    'bg-amber-50/30',
    // Classes communes pour les modules
    'border-l-4',
    'rounded-r-xl',
    'rounded-xl',
    'rounded-lg',
    'shadow-sm',
    'shadow-md',
    'shadow-lg',
    'min-h-screen',
  ],
  theme: {
    extend: {
      // Couleurs du logo AfriBourse (orange #F48418 · bleu marine #0B375C).
      // Contraste sur fond clair : brand-500 = décor / boutons (texte navy dessus),
      // brand-600 = gros titres, brand-700 = petit texte.
      colors: {
        brand: {
          50: '#FEF4E8',
          100: '#FDE4C6',
          200: '#FBC98E',
          300: '#F8AA56',
          400: '#F6962F',
          500: '#F48418',
          600: '#D86C0B',
          700: '#B35609',
          800: '#8C430B',
          900: '#6E360C',
        },
        navy: {
          50: '#EEF3F8',
          100: '#D6E2EE',
          200: '#ADC4DC',
          300: '#7FA1C4',
          400: '#4F7BA6',
          500: '#2A5A87',
          600: '#184A75',
          700: '#0B375C',
          800: '#082B49',
          900: '#061F36',
        },
      },
      fontFamily: {
        sans: [
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          '"Helvetica Neue"',
          'Arial',
          'sans-serif',
        ],
      },
      keyframes: {
        fadeIn: {
          '0%': { opacity: '0', transform: 'translateY(-10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' }
        },
        fadeInUp: {
          '0%': { opacity: '0', transform: 'translateY(24px) scale(0.97)' },
          '100%': { opacity: '1', transform: 'translateY(0) scale(1)' }
        },
      },
      animation: {
        fadeIn: 'fadeIn 0.3s ease-out',
        'fade-in-up': 'fadeInUp 0.35s cubic-bezier(0.16, 1, 0.3, 1)',
      }
    },
  },
  plugins: [
    require('@tailwindcss/typography'),
  ],
};
