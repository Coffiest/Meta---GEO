import Link from "next/link";

/** 存在しないページ。Next の既定の画面は地が白で、クリーム色の文字が読めないため、自前で出す。 */
export default function NotFound() {
  return (
    <main className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-[56px] font-black leading-none tracking-[-0.04em] text-fg">404</p>
        <h1 className="text-[17px] font-bold text-fg">ページが見つかりません</h1>
        <p className="text-[13px] text-fg-2">移動したか、URL が間違っている可能性があります。</p>
        <Link href="/" className="glass-btn pressable mt-3 flex h-12 items-center bg-accent px-6 text-[15px] font-bold text-on-accent">
          ホームへ戻る
        </Link>
    </main>
  );
}
