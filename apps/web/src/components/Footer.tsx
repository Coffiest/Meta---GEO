"use client";

import Link from "next/link";
import { Icon, type IconName } from "./Icon";
import { GlassGlider } from "./ui/SegmentedTabs";

export interface FooterNavItem {
  key: string;
  label: string;
  icon: IconName;
  href?: string;
  onClick?: () => void;
}

/**
 * アプリ全体で共有するタブバー。
 *
 * 画面幅いっぱいの不透明な帯ではなく、下端から浮いた1枚のリキッドグラスとして作る。
 * コンテンツはこのバーの下を流れ続けるので、画面の下端が帯に食われない。
 *
 * 素材は全タブ共通のガラスの切り替え(globals.css の `.glass-tabs`)。下を流れる中身が透けて見え、
 * 光る板が項目から項目へ滑るので、どこからどこへ移ったかが動きとして読める。
 */
export function Footer({
  items,
  activeKey,
}: {
  /** 表示順の全項目(Database と Lesson も他と同じ見た目。オーナー指示で中央の特別扱いは廃止)。 */
  items: FooterNavItem[];
  activeKey: string | null;
}) {
  return (
    <nav className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-[max(env(safe-area-inset-bottom),12px)]">
      <div className="glass-tabs glass-tabs-float pointer-events-auto w-full max-w-md">
        <GlassGlider index={items.findIndex((i) => i.key === activeKey)} count={items.length} />
        {items.map((item) => (
          <TabButton key={item.key} item={item} active={activeKey === item.key} />
        ))}
      </div>
    </nav>
  );
}

function TabButton({ item, active }: { item: FooterNavItem; active: boolean }) {
  const content = (
    <>
      <Icon name={item.icon} className="h-[22px] w-[22px]" />
      <span className={`text-[8.5px] font-semibold leading-none ${item.label.length > 9 ? "tracking-[-0.06em]" : ""}`}>{item.label}</span>
    </>
  );
  const className = `flex h-[58px] min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-1 transition-colors duration-300 ${
    active ? "text-fg" : "text-n-8"
  }`;
  if (item.href) {
    return (
      <Link href={item.href} className={className} aria-current={active ? "page" : undefined} data-tour={`tab-${item.key}`}>
        {content}
      </Link>
    );
  }
  return (
    <button onClick={item.onClick} className={className} aria-current={active ? "page" : undefined} data-tour={`tab-${item.key}`}>
      {content}
    </button>
  );
}
