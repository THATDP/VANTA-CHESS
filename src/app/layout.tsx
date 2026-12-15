import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { AppProviders } from "@/components/providers/AppProviders";
import { AppShell } from "@/components/layout/AppShell";
import { THEME_BOOT_SCRIPT } from "@/customization/applyAppearance";
import { publicAssetPath } from "@/utils/publicPath";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "VANTA CHESS — Chess, your way.", template: "%s · VANTA CHESS" },
  description:
    "Plataforma de xadrez com Stockfish, análise de posições, histórico local e personalização profunda do tabuleiro, das peças e da interface.",
  applicationName: "VANTA CHESS",
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0e0f11",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-BR" data-theme="dark" data-density="comfortable" data-motion="on" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        <link rel="icon" href={publicAssetPath("/icon.svg")} type="image/svg+xml" />
      </head>
      <body>
        <AppProviders>
          <AppShell>{children}</AppShell>
        </AppProviders>
      </body>
    </html>
  );
}
