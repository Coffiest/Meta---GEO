"use client";

import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Modal";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Icon } from "@/components/Icon";
import { ClassificationBadge } from "@/components/review/ClassificationBadge";
import { DecisionInfoRow } from "@/components/review/DecisionInfoRow";
import { PowerNumberTable } from "@/components/review/PowerNumberTable";
import { GtowRangeTable, SqueezeRangeTable } from "@/components/review/GtowRangeTable";
import { GeoRange, reviewBucketLabel } from "@/components/review/GeoPopulation";
import { ActionBand } from "@/components/range/ActionBand";
import { bucketColor, bucketOrderIndex } from "@/components/geo/colors";
import { TermSegments, TermText } from "@/components/review/TermText";
import { splitTermsMany } from "@/lib/reviewGlossary";
import { RAFU_SPEAKER } from "@/data/reviewSpeaker";
import { useSpeaker } from "@/lib/speakerContext";
import { handLabel } from "@/lib/handCategory";
import { HAND_NAMES } from "@/lib/rangeView";
import { EMPTY_FACTS, factsForDecision, type KnowledgeContext } from "@/lib/reviewKnowledge";
import { selectReviewNote } from "@/lib/reviewNote";
import { Loader } from "@/components/ui/Loader";
import { CLASSIFICATION_META, type Classification } from "@/lib/classification";
import { FADE, SPRING_MOVE, SPRING_SHEET, SPRING_THROW } from "@/lib/motion";
import type { ReviewedDecision } from "@/lib/reviewApi";
import type { ReportPart } from "@/lib/reviewReport";
import { useReviewReport } from "@/components/review/ReviewReportSheet";

/** 見出しの「○○手です」(chess.com の「絶妙手です」に当たる)。 */
const GRADE_SENTENCE: Record<Classification, string> = {
  artistic: "絶妙手です",
  best: "最善手です",
  great: "素晴らしい手です",
  excellent: "良手です",
  good: "良手です",
  book: "定石手です",
  inaccuracy: "緩手です",
  mistake: "悪手です",
  blunder: "大悪手です",
};

/**
 * 1手ぶんの局後検討。chess.com の Game Review と同じ並び(オーナー確定):
 *
 *   1. 上: 評価のバッジ + その手の表記(`UTG bet 33%` / `BB x/r` …)+「○○手です」(+ GTOのEV損)
 *   2. 下: 解説役「バリィ」の台詞(吹き出し)。タップで詳しい話が開く
 *   3. その下: 情報(`Flop · ES 40BB · Pot 6.5BB`。ES = エフェクティブスタック)
 *
 * カードの高さは固定なので、長い話とレンジ表(GTO・GEO 解)はカードの中に出さない。「詳しく見る」「レンジを見る」のボタンから
 * 全画面のシートで開く(オーナー指示)。
 *
 * バッジはサーバーが決めた格付け(プリフロップはGTOのEV損、ポストフロップはNotionの評価)。
 * 台詞は、そのバッジを決めた判定の理由。理由の文章が無ければ格付けごとの一言(`lib/reviewNote.ts`)。
 * GTOのEV損は「GTO −0.40bb」と根拠を明記して、Notionの評価が付いた手にも出す。
 * ソルバー待ちの間はバッジと解説を先に出し、EV損の位置に「GTO解析中」を出す。
 * 絶妙手はバッジを小さく弾ませて目立たせる(`ArtisticPop`)。
 */
export function DecisionHeadline({
  decision,
  notation,
  info,
  context,
  gtoLabelOf,
}: {
  decision: ReviewedDecision;
  /** その手の表記(`UTG bet 33%` など。`actionNotation.ts`)。 */
  notation: string;
  /** 表記の下に小さく出す情報(ストリート・スタック・ポットなど)。 */
  info?: string;
  /** 解説の引き当てに使う文脈。渡さなければ格付けごとの一言になる。 */
  context?: KnowledgeContext;
  /** 渡すと、情報の横に GTO の正解のアクション(`Fold 100% EV+0.0`)を小さく並べる。バケットの表示名。 */
  gtoLabelOf?: (bucket: string) => string;
}) {
  const facts = useMemo(
    // ボードはその決定の時点まで切って判定する(最終ボードで見ると質感がずれる)。
    () => (context ? factsForDecision(decision.street, context) : EMPTY_FACTS),
    [decision.street, context]
  );
  const c = decision.classification;
  const solving = c === null && decision.outOfScopeReason === "solving";
  // バッジと食い違わない解説の選び方は `lib/reviewNote.ts`。
  const { line, note } = useMemo(
    () => selectReviewNote(decision, { context, facts, notation }),
    [decision, context, facts, notation]
  );
  // 相手の決定をラフくんが話しているときは、表の名前も「この人」にする。
  const mineName = useSpeaker().speaker === RAFU_SPEAKER ? "この人" : "あなた";
  const heroHand = handLabel(context?.heroHoleCards ?? []) ?? undefined;
  // GTO Wizard の解で判定したプリフロップは、そのレンジの 13×13 の表を「詳しく見る」にも「レンジを見る」にも出す(オーナー指示)。
  const gtowTable = decision.gtowScene ? (
    <GtowRangeTable scene={decision.gtowScene} stack={decision.gtowStack ?? 70} hand={heroHand} mineName={mineName} />
  ) : decision.squeezeRange ? (
    <SqueezeRangeTable range={decision.squeezeRange} hand={heroHand} mineName={mineName} />
  ) : undefined;
  const report = useReviewReport();
  const [sheet, setSheet] = useState<"detail" | "range" | null>(null);
  const points = note?.points;
  const hasDetail = !!points?.length || !!(note?.title && note.body) || !!gtowTable;
  const hasRange = !!gtowTable || !!decision.geo;
  const meta = c ? CLASSIFICATION_META[c] : null;
  // GTOのEV損は、バッジの根拠(プリフロップ=GTO / ポストフロップ=Notion)に関わらず出す。
  // 「GTO」と明記して、バッジと数字の根拠の違いが読めるようにする。
  const evLoss = c ? decision.evLossBb : null;
  // Notionの評価はすぐ出るが、GTOのEV損はソルバー待ち。バッジと解説を先に出し、EV損は後から埋まる。
  const gtoPending = c !== null && decision.outOfScopeReason === "solving";

  return (
    <div>
      {/* 1行目: 評価バッジ・その手の表記(UTG bet 33% など)・「○○手です」。chess.com の局後検討と同じ並び。 */}
      <div className="flex items-center gap-2">
        {c === "artistic" ? (
          // key で決定ごとに作り直し、絶妙手の手に来るたびに1回だけ演出する。
          <ArtisticPop key={decision.sequenceNumber} color={meta?.color ?? "#00AEBB"}>
            <ClassificationBadge classification={c} size={24} />
          </ArtisticPop>
        ) : c ? (
          <ClassificationBadge classification={c} size={24} />
        ) : solving ? (
          <Loader size="sm" />
        ) : (
          <Icon name="info" className="h-[20px] w-[20px] shrink-0 text-fg-3" />
        )}
        <p className="min-w-0 flex-1 truncate text-[15px] font-black tracking-[-0.01em] text-fg">
          {notation}
          <span className={`ml-2 font-bold ${!c && !solving && note ? "text-[12px] text-fg-3" : ""}`}>
            {c ? GRADE_SENTENCE[c] : solving ? "解析中です" : note ? "GTO評価なし" : "解析の対象外です"}
          </span>
        </p>
        {evLoss !== null && evLoss > 0.02 && (
          <span className="shrink-0 rounded-lg bg-crimson-500/15 px-1.5 py-0.5 text-[11px] font-black tabular-nums text-crimson-300">
            GTO −{evLoss.toFixed(2)}bb
          </span>
        )}
        {gtoPending && (
          <span className="shrink-0 rounded-lg bg-white/[0.05] px-1.5 py-0.5 text-[11px] font-bold text-fg-3">
            GTO解析中…
          </span>
        )}
      </div>

      {/* その下: バリィの解説 */}
      <div className="mt-2.5">
        <SpeakerBubble
          text={line}
          onDetail={hasDetail ? () => setSheet("detail") : undefined}
          onRange={hasRange ? () => setSheet("range") : undefined}
          onReport={report ? () => report("line") : undefined}
        />
      </div>
      {gtoLabelOf ? (
        <DecisionInfoRow info={info} gtoActions={decision.gtoActions} labelOf={gtoLabelOf} />
      ) : (
        info && <p className="mt-2 text-[11px] font-semibold tabular-nums text-fg-3">{info}</p>
      )}

      <ReviewSheet part="detail" open={sheet === "detail"} onClose={() => setSheet(null)} title={note?.title ?? "解説"}>
        <DetailContent
          summary={line}
          points={points}
          body={note?.body}
          sourceUrl={note?.sourceUrl}
          extra={note?.powerNumberHand ? <PowerNumberTable highlight={note.powerNumberHand} /> : gtowTable}
        />
      </ReviewSheet>
      <ReviewSheet part="range" open={sheet === "range"} onClose={() => setSheet(null)} title={`${notation} のレンジ`}>
        <div className="space-y-6">
          {gtowTable && (
            <div className="space-y-2.5">
              <GtoBand decision={decision} />
              {gtowTable}
            </div>
          )}
          {decision.geo && <GeoRange geo={decision.geo} street={decision.street} heroPos={decision.heroPos} hand={heroHand ? HAND_NAMES.indexOf(heroHand) : undefined} mineName={mineName} />}
        </div>
      </ReviewSheet>
    </div>
  );
}

/** この決定の GTO の行動を1本の帯で出す。選んだ行動は枠で囲む(GTO がまったく選ばない行動も、0% で並べる)。 */
export function GtoBand({ decision: d }: { decision: ReviewedDecision }) {
  const acts = (d.gtoActions ?? []).filter((a) => a.frequency > 0 || a.bucket === d.actionTaken.bucket);
  if (acts.length === 0) return null;
  const hasEv = acts.some((a) => a.evBb !== 0);
  const all: { bucket: string; frequency: number; evBb?: number }[] = acts.some((a) => a.bucket === d.actionTaken.bucket)
    ? acts
    : [...acts, { bucket: d.actionTaken.bucket, frequency: 0 }];
  return (
    <ActionBand
      rows={[...all]
        .sort((a, b) => bucketOrderIndex(b.bucket) - bucketOrderIndex(a.bucket))
        .map((a) => ({
          key: a.bucket,
          label: reviewBucketLabel(d.street, a.bucket),
          color: bucketColor(a.bucket),
          freq: a.frequency,
          ...(hasEv && a.evBb !== undefined ? { ev: a.evBb } : {}),
          mine: a.bucket === d.actionTaken.bucket,
        }))}
    />
  );
}

/**
 * 絶妙手のバッジの演出。ごくシンプルに、バッジが弾んで出て、同じ色の輪が1回だけ広がって消える。
 * 触って動かすものではないので、弾みはスプリング、輪の消え方は FADE(motion.ts)。
 * 視差を減らす設定のときは何もしない。
 */
function ArtisticPop({ color, children }: { color: string; children: React.ReactNode }) {
  const reduced = useReducedMotion();
  if (reduced) return <>{children}</>;
  return (
    <span className="relative inline-flex shrink-0">
      <motion.span
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-full"
        style={{ boxShadow: `0 0 0 2px ${color}` }}
        initial={{ scale: 1, opacity: 0.9 }}
        animate={{ scale: 2.4, opacity: 0 }}
        transition={{ scale: SPRING_MOVE, opacity: { ...FADE, duration: 0.6 } }}
      />
      <motion.span
        className="inline-flex"
        initial={{ scale: 0.4 }}
        animate={{ scale: 1 }}
        transition={SPRING_THROW}
      >
        {children}
      </motion.span>
    </span>
  );
}

/**
 * 解説役「バリィ」と、その吹き出し。
 *
 * バリィが左に立ち、吹き出しのしっぽがバリィの頭の横を指す。吹き出しの中は台詞と、全画面で開く
 * 「詳しく見る」「レンジを見る」のボタンだけ(要点を常時出すと吹き出しが伸び、その分だけ卓が小さくなっていた。オーナー指摘)。
 * 話し手が未設定(`REVIEW_SPEAKER` が null)なら、情報アイコンだけの吹き出しになる。
 */
function SpeakerBubble({
  text,
  onDetail,
  onRange,
  onReport,
}: {
  text: string;
  onDetail: (() => void) | undefined;
  onRange: (() => void) | undefined;
  onReport: (() => void) | undefined;
}) {
  const voice = useSpeaker();
  const speaker = voice.speaker;
  return (
    <div className="flex items-start gap-2.5">
      {speaker && (
        // 画像は 331×419(比率を保つ)。暗い地でも白い体と黒い輪郭で浮くよう透過済み。
        <img
          src={speaker.avatarSrc}
          alt={speaker.name}
          draggable={false}
          className="h-14 w-auto shrink-0 select-none"
          style={{ aspectRatio: voice.aspect }}
        />
      )}
      <div className="relative min-w-0 flex-1">
        <div className="rounded-2xl bg-surface-2 px-3 py-2">
          <div className="flex items-start gap-2">
            {!speaker && <Icon name="info" className="mt-[2px] h-3.5 w-3.5 shrink-0 text-fg-2" />}
            <div className="min-w-0 flex-1">
              {speaker && <p className="mb-0.5 text-[10px] font-black text-fg-3">{speaker.name}</p>}
              <p className="text-[12px] font-semibold leading-[1.6] text-fg"><TermText text={voice.say(text)} /></p>
            </div>
          </div>
          {(onDetail || onRange || onReport) && (
            <div className="mt-2 flex gap-1.5">
              {onDetail && <SheetButton label="詳しく見る" onClick={onDetail} />}
              {onRange && <SheetButton label="レンジを見る" onClick={onRange} />}
              {onReport && <SheetButton label="報告する" onClick={onReport} />}
            </div>
          )}
        </div>
        {speaker && (
          // しっぽ: 吹き出しと同じ面の小さな正方形を45度回し、外側の2辺にだけ罫を引く。
          // 吹き出しの上に重ねるので、内側の半分が吹き出しの罫を隠して継ぎ目が出ない。
          <span
            aria-hidden
            className="pointer-events-none absolute -left-[5px] top-[18px] h-2.5 w-2.5 rotate-45 border-b border-l border-line bg-surface-2"
          />
        )}
      </div>
    </div>
  );
}

/** シートを開くボタン。3つ並んでも幅 320px の画面で折れないよう、文字だけにする。見た目は小さくし、押せる範囲は上下に広げる。 */
function SheetButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-haspopup="dialog"
      className="glass-btn pressable relative flex h-9 flex-auto items-center justify-center whitespace-nowrap rounded-full bg-white/[0.14] px-1.5 text-[clamp(10.5px,3.2vw,13px)] font-black text-fg before:absolute before:-inset-y-1 before:inset-x-0 before:content-['']"
    >
      {label}
    </button>
  );
}

/** 「詳しく見る」の中身: 台詞 → 要点 → 図 → 本文 → 出典。 */
function DetailContent({
  summary,
  points = [],
  body = "",
  sourceUrl,
  extra,
}: {
  summary: string;
  points?: { label: string; text: string }[] | undefined;
  body?: string | undefined;
  sourceUrl?: string | undefined;
  extra?: ReactNode;
}) {
  const { say } = useSpeaker();
  // 画面の並び(台詞 → 要点 → 本文)の順に分ける。同じ用語は最初の1回だけ下線を引く。
  const segs = splitTermsMany([say(summary), ...points.map((p) => say(p.text)), body ? say(body) : ""]);
  return (
    <>
      <p className="text-[15px] font-bold leading-[1.75] text-fg"><TermSegments segments={segs[0]!} /></p>
      {points.length > 0 && (
        <div className="mt-4 space-y-2 rounded-2xl bg-surface-2 p-3.5">
          {points.map((p, i) => (
            <div key={p.label} className="flex gap-3 text-[14px] leading-[1.7]">
              <span className="w-[5em] shrink-0 font-black text-fg-2">{p.label}</span>
              <span className="min-w-0 flex-1 text-fg-2"><TermSegments segments={segs[i + 1] ?? []} /></span>
            </div>
          ))}
        </div>
      )}
      {extra && <div className="mt-4">{extra}</div>}
      {body && (
        // オーナーの文章は改行も含めてそのまま出す(整形しない)。
        <p className="mt-4 whitespace-pre-wrap text-[14px] leading-[1.85] text-fg-2"><TermSegments segments={segs[segs.length - 1]!} /></p>
      )}
      {sourceUrl && (
        <a href={sourceUrl} target="_blank" rel="noreferrer" className="mt-5 inline-flex items-center gap-1 text-[12px] font-bold text-accent">
          出典
          <Icon name="chevron-right" className="h-3 w-3 shrink-0" />
        </a>
      )}
    </>
  );
}

/**
 * 「詳しく見る」「レンジを見る」の全画面のシート。卓が隠れてよいので、画面のほぼ全体を使って読みやすい大きさで出す(オーナー指示)。
 * 解析の画面はスプリングで動くモーダルの中にあり、その中の `fixed` は親の transform に閉じ込められるため、
 * body 直下へポータルで出す。下から出るシート(SPRING_SHEET)で、背景のタップか「閉じる」で閉じる。
 */
function ReviewSheet({ part, open, onClose, title, children }: { part: ReportPart; open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const voice = useSpeaker();
  const speaker = voice.speaker;
  const report = useReviewReport();
  if (!mounted) return null;
  return createPortal(
    <AnimatePresence>
      {open && (
        <Sheet key="review-sheet" size="large" onClose={onClose} label={title} z="z-[90]">
          <SheetHeader
            eyebrow={speaker?.name}
            title={title}
            leading={
              speaker && (
                <img
                  src={speaker.avatarSrc}
                  alt=""
                  draggable={false}
                  className="h-11 w-auto shrink-0 select-none"
                  style={{ aspectRatio: voice.aspect }}
                />
              )
            }
            trailing={
              report && (
                <button
                  type="button"
                  onClick={() => report(part)}
                  aria-haspopup="dialog"
                  aria-label="報告する"
                  className="glass-btn pressable relative grid h-9 w-9 shrink-0 place-items-center bg-white/[0.12] text-fg before:absolute before:-inset-1 before:content-['']"
                >
                  <Icon name="flag" className="h-[18px] w-[18px]" />
                </button>
              )
            }
          />
          <SheetBody className="safe-area-bottom px-5 pb-8 pt-1">{children}</SheetBody>
        </Sheet>
      )}
    </AnimatePresence>,
    document.body,
  );
}
