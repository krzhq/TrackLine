import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./app/**/*.{js,ts,jsx,tsx,mdx}', './components/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: { extend: { colors: { ink: '#1b211c', ivory: '#f6f5ef', moss: '#718d70', signal: '#dc754f' } } },
  plugins: [],
};
export default config;
