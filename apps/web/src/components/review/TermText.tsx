"use client";

import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Modal";
import { useEffect, useMemo, useState, type KeyboardEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import { FADE, SPRING_SHEET } from "@/lib/motion";
import { splitTerms, type GlossaryEntry, type TermSegment } from "@/lib/reviewGlossary";

/**
 * 棋譜解析の解説の文章。専門用語(`lib/reviewGlossary.ts` の辞書)に点線の下線を引き、タップでその用語の意味を
 * 下から出る小さなシートで見せる。同じ用語は文章ごとに最初の1回だけ下線を引く。
 *
 * 吹き出し全体が「詳しく見る」のボタンなので、用語のタップはそこへ伝えない(stopPropagation)。
 * ボタンの中にボタンは置けないため、用語は role="button" の span にしてキーボード(Enter / Space)でも開けるようにする。
 * 複数の文章(要点と本文など)で「最初の1回」を共有するときは、`splitTermsMany` で分けてから `TermSegments` で描く。
 */
export function TermText({ text }: { text: string }) {
  const segments = useMemo(() => splitTerms(text), [text]);
  return <TermSegments segments={segments} />;
}

export function TermSegments({ segments }: { segments: TermSegment[] }) {
  const [open, setOpen] = useState<GlossaryEntry | null>(null);
  return (
    <>
      {segments.map((s, i) =>
        s.entry ? (
          <span
            key={i}
            role="button"
            tabIndex={0}
            onClick={(e: MouseEvent) => {
              e.stopPropagation();
              e.preventDefault();
              setOpen(s.entry!);
            }}
            onKeyDown={(e: KeyboardEvent) => {
              if (e.key !== "Enter" && e.key !== " ") return;
              e.stopPropagation();
              e.preventDefault();
              setOpen(s.entry!);
            }}
            aria-haspopup="dialog"
            className="cursor-pointer underline decoration-fg-3 decoration-dotted decoration-[1.5px] underline-offset-[3px]"
          >
            {s.text}
          </span>
        ) : (
          <span key={i}>{s.text}</span>
        )
      )}
      <TermSheet entry={open} onClose={() => setOpen(null)} />
    </>
  );
}

/**
 * 用語の意味のシート。解析の画面(z-[70])や「詳しく見る」のシート(z-[90])の上に出すため、body 直下へポータルで出す
 * (親の transform の中の fixed は閉じ込められる)。下から SPRING_SHEET で出し、背景のタップか「閉じる」で閉じる。
 */
function TermSheet({ entry, onClose }: { entry: GlossaryEntry | null; onClose: () => void }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (!entry) return;
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [entry, onClose]);
  if (!mounted) return null;
  return createPortal(
    <AnimatePresence>
      {entry && (
        <Sheet key="term-sheet" onClose={onClose} label={entry.term} z="z-[96]">
          <SheetHeader
            eyebrow="用語"
            title={entry.term}
            subtitle={entry.aliases && entry.aliases.length > 0 ? entry.aliases.join(" / ") : undefined}
          />
          <SheetBody>
            <p className="text-[15px] leading-[1.8] text-fg-2">{entry.desc}</p>
          </SheetBody>
        </Sheet>
      )}
    </AnimatePresence>,
    document.body
  );
}
