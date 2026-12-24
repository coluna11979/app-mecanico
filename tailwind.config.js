/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        // Brand: laranja-ferramenta — força, energia, ação, Brasil
        brand: {
          50:  '#FFF4ED',
          100: '#FFE6D5',
          200: '#FFC9A8',
          300: '#FFA170',
          400: '#FF7A38',
          500: '#FF5C0A', // primária — calor da forja
          600: '#E64500',
          700: '#BF3700',
          800: '#992D00',
          900: '#7A2400',
        },
        // Steel: aço — confiança, profissionalismo, neutralidade técnica
        // Valores em globals.css (--steel-*): o painel do mecânico no modo claro inverte a escala
        steel: {
          50:  'rgb(var(--steel-50) / <alpha-value>)',
          100: 'rgb(var(--steel-100) / <alpha-value>)',
          200: 'rgb(var(--steel-200) / <alpha-value>)',
          300: 'rgb(var(--steel-300) / <alpha-value>)',
          400: 'rgb(var(--steel-400) / <alpha-value>)',
          500: 'rgb(var(--steel-500) / <alpha-value>)',
          600: 'rgb(var(--steel-600) / <alpha-value>)',
          700: 'rgb(var(--steel-700) / <alpha-value>)',
          800: 'rgb(var(--steel-800) / <alpha-value>)',
          900: 'rgb(var(--steel-900) / <alpha-value>)', // base do dark mode
        },
        white: 'rgb(var(--white) / <alpha-value>)',
        // Verde-sinal: ações positivas, disponível, confirmar
        // (escalas completas: o código usa 50–900; antes só 500/600 existiam e o resto saía sem cor)
        signal: {
          50:  '#E8FBF3',
          100: '#C6F4DF',
          200: '#8FE8C1',
          300: '#52D9A0',
          400: '#2ACF8F',
          500: '#16C784',
          600: '#0FA56A',
          700: '#0C8455',
          800: '#0A6644',
          900: '#084D34',
        },
        // Vermelho-alerta: disputa, offline, perigo
        alert: {
          50:  '#FDEDEE',
          100: '#FBD5D6',
          200: '#F6AAAD',
          300: '#F07D81',
          400: '#EA5F63',
          500: '#E5484D',
          600: '#C13A3F',
          700: '#9C2F33',
          800: '#772427',
          900: '#561A1D',
        },
        // Amarelo-luz: pendente, aguardando
        pending: {
          50:  '#FEF6E7',
          100: '#FDE9C2',
          200: '#FBD38A',
          300: '#F9C059',
          400: '#F7B23A',
          500: '#F5A524',
          600: '#D88B0F',
          700: '#A86C0B',
          800: '#7C5008',
          900: '#573806',
        },
        // Tema do CRM da oficina. Só existe dentro de .ofc (valores em src/styles/oficina.css)
        ofc: Object.fromEntries([
          'primary', 'primary-hover', 'primary-soft', 'on-primary',
          'navy', 'navy-soft', 'bg', 'surface', 'muted', 'line', 'line-strong',
          'text', 'text-2', 'text-3',
          'success', 'success-soft', 'warning', 'warning-soft', 'danger', 'danger-soft', 'info', 'info-soft',
        ].map(k => [k, `rgb(var(--ofc-${k}) / <alpha-value>)`])),
      },
      fontSize: {
        'ofc-label':   ['11px', { lineHeight: '16px', letterSpacing: '0.04em' }],
        'ofc-caption': ['12px', { lineHeight: '16px' }],
        'ofc-body':    ['14px', { lineHeight: '20px' }],
        'ofc-section': ['16px', { lineHeight: '24px' }],
        'ofc-title':   ['22px', { lineHeight: '28px', letterSpacing: '-0.01em' }],
        'ofc-number':  ['26px', { lineHeight: '32px', letterSpacing: '-0.01em' }],
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'Segoe UI', 'Roboto', 'sans-serif'],
        display: ['"Space Grotesk"', 'Inter', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      boxShadow: {
        'ofc': 'var(--ofc-shadow)',
        'ofc-pop': 'var(--ofc-shadow-pop)',
        'brand': '0 8px 24px -8px rgba(255, 92, 10, 0.45)',
        'card': '0 1px 3px rgba(15,23,32,0.06), 0 8px 24px -12px rgba(15,23,32,0.10)',
        'card-dark': '0 1px 3px rgba(0,0,0,0.4), 0 8px 24px -12px rgba(0,0,0,0.6)',
      },
      borderRadius: {
        'ofc': '8px',       // botões, campos, chips
        'ofc-card': '12px', // cards, tabelas, painéis
        'xl': '14px',
        '2xl': '20px',
      },
      animation: {
        'pulse-soft': 'pulseSoft 2s ease-in-out infinite',
        'slide-up':   'slideUp 250ms cubic-bezier(0.16, 1, 0.3, 1)',
        'slide-down': 'slideDown 350ms cubic-bezier(0.16, 1, 0.3, 1)',
        'fade-in':    'fadeIn 200ms ease-out',
        'sheet-up':   'sheetUp 320ms cubic-bezier(0.16, 1, 0.3, 1)',
        'rise':       'slideUp 420ms cubic-bezier(0.16, 1, 0.3, 1) both',
      },
      // Safe-area padding for iPhone notch/home indicator
      padding: {
        'safe-bottom': 'env(safe-area-inset-bottom)',
      },
      keyframes: {
        pulseSoft: {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.6' },
        },
        slideUp: {
          '0%': { transform: 'translateY(12px)', opacity: '0' },
          '100%': { transform: 'translateY(0)', opacity: '1' },
        },
        slideDown: {
          '0%': { transform: 'translateY(-16px) scale(0.96)', opacity: '0' },
          '100%': { transform: 'translateY(0) scale(1)', opacity: '1' },
        },
        sheetUp: {
          '0%':   { transform: 'translateY(100%)' },
          '100%': { transform: 'translateY(0)' },
        },
        fadeIn: {
          '0%':   { opacity: '0' },
          '100%': { opacity: '1' },
        },
      },
    },
  },
  plugins: [],
};
