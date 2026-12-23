"use client";

import Link from "next/link";
import { Icon, type IconName } from "./Icon";
import { GlassGlider } from "./ui/SegmentedTabs";

export interface SideNavItem {
  key: string;
  label: string;
  icon: IconName;
  href?: string;
  onClick?: () => void;
}

/**
 * デスクトップ(lg以上)専用の左ナビレール。モバイルの下部フッターナビ(Footer)と同じ導線を、
 * PC幅では縦のサイドバーとして提供する。判定はCSSのブレークポイントのみで行うため、
 * ウィンドウ幅を変えたその場で自動的にモバイル/PCのレイアウトが切り替わる
 * (JSのUA判定はしない = SSRとクライアントで表示がズレない)。
 */
/* 現在地は明るい面で示す。ティールは主役のボタンのために取っておく。 */
const ACTIVE_CLASS = "bg-surface-2 text-fg";
const INACTIVE_CLASS = "text-fg-2 hover:bg-white/[0.06] hover:text-fg";

export function SideNav({
  items,
  activeKey,
  className = "lg:pt-6",
}: {
  items: SideNavItem[];
  activeKey: string | null;
  /** 画面ごとのヘッダー有無に合わせた上余白の調整用。 */
  className?: string;
}) {
  return (
    <nav
      className={`hidden lg:sticky lg:top-[76px] lg:flex lg:w-56 lg:shrink-0 lg:flex-col lg:gap-1 lg:self-start ${className}`}
    >
      {items.map((item) => {
        const active = activeKey === item.key;
        const cls = `pressable flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-[14px] font-semibold transition-colors ${
          active ? ACTIVE_CLASS : INACTIVE_CLASS
        }`;
        const inner = (
          <>
            <Icon name={item.icon} className="h-5 w-5 shrink-0" />
            <span>{item.label}</span>
          </>
        );
        return item.href ? (
          <Link key={item.key} href={item.href} className={cls}>
            {inner}
          </Link>
        ) : (
          <button key={item.key} onClick={item.onClick} className={cls}>
            {inner}
          </button>
        );
      })}
    </nav>
  );
}

/** ロビー/GEOで共通のナビ項目(モバイルのフッターナビと同じ5導線)。 */
export const SIDE_NAV_ITEMS: SideNavItem[] = [
  { key: "home", label: "Home", icon: "home", href: "/" },
  { key: "stats", label: "Stats", icon: "stats", href: "/?tab=stats" },
  { key: "history", label: "History", icon: "history", href: "/?tab=history" },
  { key: "database", label: "Database", icon: "db", href: "/geo" },
  { key: "lesson", label: "Lesson", icon: "lesson", href: "/?tab=lesson" },
  { key: "leaderboard", label: "Leaderboard", icon: "trophy", href: "/?tab=leaderboard" },
];

/**
 * PC(lg以上)のヘッダー中央に置く横並びナビ(GTO Wizard の Play / Study / Practice と同じ位置・形)。
 * 素材は全タブ共通のガラスの切り替え(`.glass-tabs`)。
 */
export function TopNav({ items, activeKey }: { items: SideNavItem[]; activeKey: string | null }) {
  return (
    <nav className="glass-tabs" aria-label="メインメニュー">
      <GlassGlider index={items.findIndex((i) => i.key === activeKey)} count={items.length} />
      {items.map((item) => {
        const active = activeKey === item.key;
        const cls = `flex h-10 w-[124px] items-center justify-center gap-2 text-[13px] font-semibold transition-colors duration-300 ${
          active ? "text-fg" : "text-n-8 hover:text-fg"
        }`;
        const inner = (
          <>
            <Icon name={item.icon} className="h-4 w-4 shrink-0" />
            <span>{item.label}</span>
          </>
        );
        return item.href ? (
          <Link key={item.key} href={item.href} className={cls} aria-current={active ? "page" : undefined}>
            {inner}
          </Link>
        ) : (
          <button key={item.key} type="button" onClick={item.onClick} className={cls}>
            {inner}
          </button>
        );
      })}
    </nav>
  );
}
