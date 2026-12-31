import type { ReactNode } from "react";
import Link from "next/link";

/**
 * 公開コンテンツページ(遊び方・戦略・用語集・プライバシー)共通のレイアウト。
 * ルートグループ (content) のため URL には影響しない(/guide, /strategy ...)。
 * ログイン不要で読め、ヘッダー/フッターの内部リンクで各ページを相互に結ぶ。
 * アプリ本体(ダーク基調・ティールアクセント)に配色を合わせている。
 */

const NAV = [
  { href: "/guide", label: "遊び方" },
  { href: "/strategy", label: "GEO戦略" },
  { href: "/glossary", label: "用語集" },
];

const FOOTER_LINKS = [
  { href: "/guide", label: "遊び方・ルール" },
  { href: "/strategy", label: "GEO/GTO戦略" },
  { href: "/glossary", label: "用語集" },
  { href: "/odds", label: "ポットオッズとアウツ" },
  { href: "/tournament", label: "トーナメントの基本" },
  { href: "/pricing", label: "料金プラン" },
  { href: "/privacy", label: "プライバシーポリシー" },
  { href: "/legal/tokushoho", label: "特定商取引法に基づく表記" },
];

export default function ContentLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col text-fg">
      <header className="glass-header sticky top-0 z-30">
        <div className="mx-auto flex max-w-2xl items-center justify-between gap-2 px-4 py-2.5">
          <Link href="/" className="shrink-0 whitespace-nowrap text-[12px] font-black uppercase tracking-[0.1em] text-fg-2">
            POKER ART
          </Link>
          <nav className="flex items-center">
            {NAV.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                className="whitespace-nowrap rounded-full px-2 py-3 text-[12px] font-semibold text-n-9 transition-colors hover:bg-n-2 hover:text-fg"
              >
                {n.label}
              </Link>
            ))}
            <Link
              href="/"
              className="glass-btn ml-1 shrink-0 whitespace-nowrap rounded-full bg-accent px-4 py-3 text-[12px] font-black text-on-accent transition-transform pressable"
            >
              プレイ
            </Link>
          </nav>
        </div>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="mt-16 border-t border-line">
        <div className="mx-auto max-w-2xl px-5 py-10">
          <div className="text-[11px] font-black uppercase tracking-[0.22em] text-fg-3">Poker ART（ポーカーアート）</div>
          <p className="mt-2 max-w-lg text-[12px] leading-relaxed text-fg-2">
            ROIとインマネ率を使った純粋なトナメの実力を競う、競技ポーカーアプリ。エクスプロイト版のGTO、それが「GEO」。棋譜解析で自分のプレイを振り返ろう。
            <br />
            実際の金銭の賭けや換金は一切ありません。
          </p>
          <nav className="mt-6 flex flex-wrap gap-x-5 gap-y-2">
            {FOOTER_LINKS.map((l) => (
              <Link key={l.href} href={l.href} className="text-[12px] font-semibold text-n-9 underline-offset-2 hover:text-fg hover:underline">
                {l.label}
              </Link>
            ))}
          </nav>
          <p className="mt-8 text-[11px] text-fg-3">© 2026 Poker ART{" "}<span className="whitespace-nowrap">· Powered by Runner Runner</span></p>
        </div>
      </footer>
    </div>
  );
}
