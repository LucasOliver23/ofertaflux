import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        fundo: "#070b14",
        painel: "#0d1526",
        cartao: "#111c33",
        borda: "#1e2c4a",
        verde: { DEFAULT: "#22e07a", escuro: "#16a34a" },
        texto: "#eef4ff",
        suave: "#9db1d1",
      },
      fontFamily: { sans: ["system-ui", "-apple-system", "Segoe UI", "Roboto", "sans-serif"] },
      boxShadow: { brilho: "0 0 32px rgba(34,224,122,.28)" },
    },
  },
  plugins: [],
};
export default config;
