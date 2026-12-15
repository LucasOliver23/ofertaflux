import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "OfertaFlux — ofertas de afiliado no automático",
  description: "Painel de ofertas de afiliado com filtro por nicho, fila de aprovação e envio para grupos e canais.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
