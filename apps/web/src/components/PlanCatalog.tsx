"use client";

import Link from "next/link";
import { DEFAULT_PRICES, PLAN_LABEL, type PlanId } from "@/lib/subscription";

/**
 * 3つのプランを、画像・説明・価格つきで一度に見せる一覧。`/pricing` のページだけに出す(アプリの中のシートには出さない)。
 * 決済の審査(PayPay など)は、ログインしない人が「商品ごとの名前・画像・日本語の価格」「購入の流れ」「法定表記への
 * リンク」を見られることを求めるため、消さない。画像は実際の画面。
 */
const PLANS: { id: PlanId; image: string; alt: string; body: string }[] = [
  { id: "silver", image: "/plans/silver_v1.webp", alt: "棋譜解析の画面", body: "打ったハンドを1手ずつ振り返る棋譜解析が、解説付きで無制限になります。" },
  { id: "gold", image: "/plans/gold_v1.webp", alt: "GEO DATABASE の画面", body: "シルバーの内容に加えて、戦略のデータベース「GEO DATABASE」が使えます。大会で入賞した回数に応じて、10回でプリフロップ、20回でポストフロップ以降が開きます。" },
  { id: "platinum", image: "/plans/platinum_v1.webp", alt: "相手のハンドの解説の画面", body: "GEO DATABASE を回数の条件なしですべて使えます。データ研究と、相手のハンドの公開・解説も付きます。" },
];

const STEPS = [
  "ログインまたは新規登録(無料)",
  "料金の画面でプランを選ぶ",
  "Stripe の決済画面で内容を確認して支払う",
  "支払いが済むと、すぐに使える",
];

const LINKS = [
  { href: "/legal/tokushoho", label: "特定商取引法に基づく表記" },
  { href: "/privacy", label: "プライバシーポリシー" },
  { href: "/guide", label: "遊び方・ルール" },
];

export function PlanCatalog() {
  return (
    <div className="mx-auto max-w-md px-4 pb-[calc(env(safe-area-inset-bottom)+40px)]">
      <h2 className="text-[20px] font-bold tracking-[-0.02em] text-fg">プランの内容と価格</h2>
      <div className="mt-3 space-y-3">
        {PLANS.map((p) => (
          <article key={p.id} className="glass-panel flex gap-4 rounded-[24px] p-4 shadow-e1">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p.image} alt={`${PLAN_LABEL[p.id]}: ${p.alt}`} width={468} height={1013} loading="lazy" className="h-auto w-[124px] shrink-0 self-start rounded-[14px]" />
            <div className="min-w-0 flex-1">
              <h3 className="text-[17px] font-bold text-fg">{PLAN_LABEL[p.id]}</h3>
              <p className="mt-0.5 text-[20px] font-black tabular-nums tracking-[-0.02em] text-fg">
                {DEFAULT_PRICES[p.id].toLocaleString("ja-JP")}円
                <span className="ml-1 inline-block whitespace-nowrap text-[12px] font-semibold text-fg-2">1か月・税込</span>
              </p>
              <p className="mt-2 text-[13px] leading-relaxed text-fg-2">{p.body}</p>
            </div>
          </article>
        ))}
      </div>

      <h2 className="mt-9 text-[20px] font-bold tracking-[-0.02em] text-fg">購入の流れ</h2>
      <ol className="mt-3 list-decimal space-y-2 pl-6 text-[14px] leading-relaxed text-fg marker:text-fg-3">
        {STEPS.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
      <p className="mt-4 text-[13px] leading-relaxed text-fg-2">
        対戦は無料です。お金を賭けるゲームではなく、チップの購入・換金はできません。有料なのは、学習のための機能だけです。
      </p>

      <footer className="mt-9 border-t border-line pt-5">
        <nav className="flex flex-wrap gap-x-5 gap-y-3">
          {LINKS.map((l) => (
            <Link key={l.href} href={l.href} className="text-[13px] font-semibold text-fg-2 underline-offset-2 hover:text-fg hover:underline">
              {l.label}
            </Link>
          ))}
        </nav>
      </footer>
    </div>
  );
}
