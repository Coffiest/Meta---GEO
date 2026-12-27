"use client";

import { createContext, useContext, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence } from "framer-motion";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Modal";
import { ClassificationBadge } from "@/components/review/ClassificationBadge";
import type { Classification } from "@/lib/classification";
import { sendFeedback, type FeedbackResult } from "@/lib/feedbackApi";
import { REPORT_PARTS, type ReportPart, type ReviewReport } from "@/lib/reviewReport";

/** 棋譜解析を見ている間だけ入る「報告する」。解き直しなど、ほかの画面の解説には出さない。 */
const ReviewReportContext = createContext<((part: ReportPart) => void) | null>(null);
export const ReviewReportProvider = ReviewReportContext.Provider;
export const useReviewReport = () => useContext(ReviewReportContext);

const RESULT_TEXT: Partial<Record<FeedbackResult, string>> = {
  rate: "続けて送れる数を超えた。1時間ほど待ってから送ってほしい。",
  error: "送れなかった。通信を確かめて、もう一度押してほしい。",
};

/**
 * 解説の報告(オーナー指示 2026-12-27)。見ている手と台詞を引用し、おかしい所を選んで送る。
 * ハンドの記録は、送るときに全部の手の分をまとめて付ける(`lib/reviewReport.ts`)。
 */
export function ReviewReportSheet({
  part,
  build,
  accessToken,
  onClose,
}: {
  /** どこから開いたか(最初に選んでおく)。null なら閉じている。 */
  part: ReportPart | null;
  build: (parts: ReportPart[]) => ReviewReport | null;
  accessToken: string | undefined;
  onClose: () => void;
}) {
  if (typeof document === "undefined") return null;
  return createPortal(
    <AnimatePresence>
      {part && (
        <Sheet onClose={onClose} label="解説を報告" z="z-[95]">
          <ReportForm part={part} build={build} accessToken={accessToken} onClose={onClose} />
        </Sheet>
      )}
    </AnimatePresence>,
    document.body,
  );
}

function ReportForm({ part, build, accessToken, onClose }: { part: ReportPart; build: (parts: ReportPart[]) => ReviewReport | null; accessToken: string | undefined; onClose: () => void }) {
  const [parts, setParts] = useState<ReportPart[]>([part]);
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "sending" | FeedbackResult>("idle");
  // 開いた時の手を引用する(後ろで解析が更新されても、書いている途中で変わらないように)。
  const [report] = useState(() => build([part]));
  const move = report?.moves.find((m) => m.seq === report.target.seq);
  const canSend = !!report && !!accessToken && state !== "sending" && (parts.length > 0 || text.trim().length > 0);

  async function submit() {
    if (!canSend || !report || !accessToken) return;
    setState("sending");
    const chosen = REPORT_PARTS.filter((p) => parts.includes(p.key));
    const head = `Hand #${report.handNumber}${move ? ` ${move.notation}` : ""}${chosen.length ? `(${chosen.map((p) => p.label).join("・")})` : ""}`;
    setState(
      await sendFeedback(accessToken, {
        kind: "review",
        body: [head, text.trim()].filter(Boolean).join("\n"),
        images: [],
        context: { ...report, target: { ...report.target, parts: chosen.map((p) => p.key) } },
      }),
    );
  }

  if (state === "ok") {
    return (
      <>
        <SheetHeader title="報告を受け取った" subtitle="このハンドの記録と一緒に確認する。" />
        <SheetBody>
          <button type="button" onClick={onClose} className="glass-btn pressable-lg h-12 w-full bg-accent text-[15px] font-black text-on-accent">
            解析に戻る
          </button>
        </SheetBody>
      </>
    );
  }
  return (
    <>
      <SheetHeader title="解説を報告" subtitle="このハンドの記録は自動で付く。" />
      <SheetBody>
        <div className="rounded-2xl bg-white/[0.07] px-3.5 py-3">
          <p className="flex items-center gap-2 text-[14px] font-black text-fg">
            {move?.badge && <ClassificationBadge classification={move.badge as Classification} size={20} />}
            {move?.notation ?? `Hand #${report?.handNumber ?? ""}`}
          </p>
          {move?.line && <p className="mt-1.5 line-clamp-3 text-[12px] leading-relaxed text-fg-2">「{move.line}」</p>}
        </div>

        <p className="mb-2 mt-4 text-[13px] font-bold text-fg-2">おかしい所</p>
        <div className="flex flex-wrap gap-1.5">
          {REPORT_PARTS.map((p) => {
            const on = parts.includes(p.key);
            return (
              <button
                key={p.key}
                type="button"
                aria-pressed={on}
                onClick={() => setParts(on ? parts.filter((x) => x !== p.key) : [...parts, p.key])}
                className={`glass-btn pressable h-9 px-3.5 text-[13px] font-bold ${on ? "bg-fg text-ink" : "bg-white/[0.12] text-fg"}`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={2000}
          rows={3}
          aria-label="くわしく(書かなくても送れる)"
          placeholder="例: コールしかできないのに、オールインと言っている(書かなくても送れる)"
          className="mt-3 w-full resize-none rounded-2xl bg-ink px-3.5 py-3 text-[16px] leading-relaxed text-fg outline-none placeholder:text-[13px] placeholder:text-fg-3"
        />
        {RESULT_TEXT[state as FeedbackResult] && <p role="alert" className="mt-2 text-[12px] font-bold text-crimson-300">{RESULT_TEXT[state as FeedbackResult]}</p>}
        <button
          type="button"
          disabled={!canSend}
          onClick={() => void submit()}
          className={`glass-btn pressable-lg mt-3 h-12 w-full text-[15px] font-black ${canSend ? "bg-accent text-on-accent" : "bg-white/[0.08] text-fg-3"}`}
        >
          {state === "sending" ? "送信中…" : "送る"}
        </button>
      </SheetBody>
    </>
  );
}
