"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { Icon, Logo, LogoMark, type IconName } from "@/components/ui/Icon";
import { setSection, useSettings } from "@/settings/store";

interface NavItem {
  href: string;
  label: string;
  short?: string;
  icon: IconName;
}

const NAV: NavItem[] = [
  { href: "/", label: "Início", icon: "home" },
  { href: "/play", label: "Jogar", icon: "play" },
  { href: "/online", label: "Online", short: "Online", icon: "users" },
  { href: "/analysis", label: "Análise", icon: "analysis" },
  { href: "/history", label: "Histórico", icon: "history" },
  { href: "/customize", label: "Personalização", short: "Estilo", icon: "palette" },
  { href: "/settings", label: "Configurações", short: "Ajustes", icon: "settings" },
];

const MOBILE_NAV = NAV.slice(1);

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { interface: ui } = useSettings();
  const expanded = !ui.navCollapsed;
  const isActive = (href: string) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href);

  return (
    <div className="app-shell">
      <header className="topbar">
        <Link href="/" aria-label="VANTA CHESS — Início">
          <Logo />
        </Link>
      </header>

      <nav className="rail" data-expanded={expanded} aria-label="Navegação principal">
        <Link href="/" className="mb-6 mt-1 flex h-10 items-center gap-2.5 px-2 text-ink" aria-label="VANTA CHESS — Início">
          <LogoMark />
          {expanded && (
            <span className="display text-[1.3rem] leading-none tracking-[0.02em]">
              VANTA<span className="text-faint"> CHESS</span>
            </span>
          )}
        </Link>
        <div className="flex flex-col gap-1">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              title={expanded ? undefined : n.label}
              aria-current={isActive(n.href) ? "page" : undefined}
            >
              <Icon name={n.icon} />
              {expanded && <span>{n.label}</span>}
            </Link>
          ))}
        </div>
        <div className="mt-auto flex flex-col gap-1">
          {expanded && (
            <p className="px-3 pb-3 text-[0.6875rem] leading-relaxed text-faint">
              Chess, your way.
            </p>
          )}
          <button
            type="button"
            className="rail-item"
            onClick={() => setSection("interface", { navCollapsed: expanded })}
            aria-label={expanded ? "Recolher navegação" : "Expandir navegação"}
            title={expanded ? "Recolher navegação" : "Expandir navegação"}
          >
            <Icon name="sidebar" />
            {expanded && <span>Recolher</span>}
          </button>
        </div>
      </nav>

      <main className="app-main">{children}</main>

      <nav className="bottom-nav" aria-label="Navegação principal">
        {MOBILE_NAV.map((n) => (
          <Link key={n.href} href={n.href} aria-current={isActive(n.href) ? "page" : undefined}>
            <Icon name={n.icon} size={22} />
            <span>{n.short ?? n.label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
