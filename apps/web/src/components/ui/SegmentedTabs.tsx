"use client";

import type { CSSProperties, ReactNode } from "react";

/** 光る板の位置と幅。index が負なら(どれも選ばれていない)消す。フッターのメニューなど、自分で並べる所でも使う。 */
export function GlassGlider({ index, count, style }: { index: number; count: number; style?: CSSProperties }) {
  return (
    <span
      aria-hidden="true"
      className="glass-tabs-glider"
      style={{
        width: `${100 / Math.max(1, count)}%`,
        transform: `translateX(${Math.max(0, index) * 100}%)`,
        opacity: index < 0 ? 0 : 1,
        ...style,
      }}
    />
  );
}

/**
 * タブの切り替え。アプリの切り替えはすべてこの1つにそろえる(オーナー指示 2026-12-23)。
 * ごく薄いガラスの箱の中を、光る板が弾みながら滑る。素材と出典は globals.css の `.glass-tabs`。
 * 項目は等幅。value に無いキーを渡すと、どれも選ばれていない状態になる。
 */
export function SegmentedTabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className = "",
}: {
  items: readonly { key: T; label: string; icon?: ReactNode }[];
  value: T | null;
  /** 選択中の項目を押したときも呼ぶ(もう一度押すと閉じる、に使える)。 */
  onChange: (key: T) => void;
  ariaLabel: string;
  className?: string;
}) {
  const index = items.findIndex((i) => i.key === value);
  // 項目が多いと等幅の1つが狭くなるので、文字と余白を少し詰める。
  const tight = items.length >= 4;

  return (
    <div role="tablist" aria-label={ariaLabel} className={`glass-tabs ${className}`}>
      <GlassGlider index={index} count={items.length} />
      {items.map((item) => {
        const active = item.key === value;
        return (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(item.key)}
            className={`flex min-h-[44px] min-w-0 flex-1 basis-0 flex-col items-center justify-center gap-0.5 whitespace-nowrap py-2 font-semibold tracking-[0.3px] transition-colors duration-300 ${
              tight ? "px-1.5 text-[12px]" : "px-3 text-[14px]"
            } ${active ? "text-fg" : "text-n-8 hover:text-fg"}`}
          >
            {item.icon}
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
