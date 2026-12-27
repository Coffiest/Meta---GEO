"use client";

import { useState } from "react";
import { ClassificationBadge } from "@/components/review/ClassificationBadge";
import { PlayingCard } from "@/components/PlayingCard";
import { STREET_EN } from "@/lib/actionNotation";
import { adminHeaders } from "@/lib/adminApi";
import type { Classification } from "@/lib/classification";
import { REPORT_PARTS, reviewReportText, type ReviewReport } from "@/lib/reviewReport";

const SERVER_URL = process.env["NEXT_PUBLIC_SERVER_URL"] ?? "http://localhost:4000";

/** 棋譜解析の報告の中身。押したときに1件だけ読み、最初から最後までの手と台詞を並べる。指摘された手は枠で囲む。 */
export function ReviewReportView({ id, body, passcode, accessToken }: { id: string; body: string; passcode: string; accessToken: string | null }) {
  const [state, setState] = useState<"closed" | "loading" | "error" | "open">("closed");
  const [report, setReport] = useState<ReviewReport | null>(null);
  const [copied, setCopied] = useState(false);

  async function toggle() {
    if (state === "open") return setState("closed");
    if (report) return setState("open");
    setState("loading");
    try {
      const res = await fetch(`${SERVER_URL}/api/admin/feedback-context?id=${encodeURIComponent(id)}`, { headers: adminHeaders(passcode, accessToken) });
      if (!res.ok) throw new Error(String(res.status));
      setReport(((await res.json()) as { context: ReviewReport }).context);
      setState("open");
    } catch {
      setState("error");
    }
  }

  const button = "glass-btn pressable bg-white/[0.12] px-3 py-1.5 text-[11px] font-bold text-fg";
  return (
    <div className="mt-2">
      <div className="flex gap-2">
        <button type="button" onClick={() => void toggle()} disabled={state === "loading"} className={button}>
          {state === "open" ? "閉じる" : state === "loading" ? "読み込み中…" : state === "error" ? "読み込めない(もう一度)" : "ハンドと台詞を見る"}
        </button>
        {state === "open" && report && (
          <button
            type="button"
            onClick={() => void navigator.clipboard.writeText(reviewReportText(report, body)).then(() => setCopied(true), () => {})}
            className={button}
          >
            {copied ? "コピーした" : "全部コピー"}
          </button>
        )}
      </div>
      {state === "open" && report && <Transcript r={report} />}
    </div>
  );
}

function Cards({ cards }: { cards: string[] }) {
  return (
    <span className="flex gap-0.5">
      {cards.map((c, i) => (
        <PlayingCard key={`${c}${i}`} card={c} size="sm" dealDelay={0} />
      ))}
    </span>
  );
}

function Transcript({ r }: { r: ReviewReport }) {
  const bb = r.blinds.bb || 1;
  return (
    <div className="mt-3 space-y-3 text-[12px] leading-relaxed text-fg">
      <div className="flex flex-wrap items-center gap-3">
        <Cards cards={r.seats.find((s) => s.hero)?.cards ?? []} />
        {r.board.length > 0 && <Cards cards={r.board} />}
      </div>
      <p className="tabular-nums text-fg-2">
        ブラインド {r.blinds.sb}/{r.blinds.bb}(アンティ {r.blinds.ante})
        <br />
        {r.seats.map((s) => `${s.pos}${s.hero ? "(本人)" : ""} ${(s.stack / bb).toFixed(1)}bb`).join(" ・ ")}
      </p>
      {r.moves.map((m, i) => {
        const hit = m.seq === r.target.seq;
        return (
          <div key={m.seq}>
            {m.street !== r.moves[i - 1]?.street && <p className="mb-1.5 font-black text-fg-2">{STREET_EN[m.street] ?? m.street}</p>}
            <div className={`rounded-xl px-3 py-2 ${hit ? "bg-white/[0.12] ring-2 ring-fg" : "bg-white/[0.04]"}`}>
              <p className="flex items-center gap-2 font-black">
                {m.badge && <ClassificationBadge classification={m.badge as Classification} size={18} />}
                {m.notation}
                {hit && (
                  <span className="ml-auto text-[11px] text-crimson-300">
                    指摘: {REPORT_PARTS.filter((p) => r.target.parts.includes(p.key)).map((p) => p.label).join("・") || "この手"}
                  </span>
                )}
              </p>
              {m.line && (
                <p className="mt-1">
                  {m.speaker}「{m.line}」
                </p>
              )}
              {m.gto && m.gto.length > 0 && (
                <p className="mt-1 tabular-nums text-fg-2">GTO: {m.gto.map((g) => `${g.bucket} ${Math.round(g.frequency * 100)}%`).join(" / ")}</p>
              )}
              {m.detail && (
                <details className="mt-1 text-fg-2">
                  <summary className="cursor-pointer">詳しい解説{m.detail.title ? `: ${m.detail.title}` : ""}</summary>
                  {m.detail.points?.map((p) => (
                    <p key={p.label}>
                      {p.label}: {p.text}
                    </p>
                  ))}
                  {m.detail.body && <p className="mt-1 whitespace-pre-wrap">{m.detail.body}</p>}
                </details>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
