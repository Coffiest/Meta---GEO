"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { RangePair } from "@/components/range/RangePair";
import { ActionBand } from "@/components/range/ActionBand";
import { lineRanges, lineStack, preflopLineOf } from "@/lib/lineRange";
import { HAND_NAMES, nashViews, opponentScenes, SCENE_STACK_FALLBACK, sceneRange, squeezeViews, type RangeView, type SceneFreq } from "@/lib/rangeView";
import type { ReviewedDecision } from "@/lib/reviewApi";
import type { KnowledgeContext } from "@/lib/reviewKnowledge";
import { loadTrainerData } from "@/lib/trainerData";

/**
 * GTO Wizard の解のレンジ表。自分の表と相手の表を並べて出す(オーナー指示 2026-12-23)。
 * データはサーバーの判定と同じ `packages/engine/data/gtow/<スタック>/<場面>.json`。場面ごとに分けて必要なときだけ読む。
 */
type Hands = Record<string, SceneFreq>;

function loadScene(stack: number, scene: string): Promise<Hands | null> {
  return import(`@meta-geo/engine/data/gtow/${stack}/${scene}.json`)
    .then((m: { default?: { hands: Hands }; hands?: Hands }) => (m.default ?? m).hands ?? null)
    .catch(() => null);
}

async function loadOpponents(scene: string, stack: number): Promise<RangeView[]> {
  const list = await Promise.all(
    opponentScenes(scene).map(async (o) => {
      for (const s of SCENE_STACK_FALLBACK[stack] ?? [stack]) {
        const hands = await loadScene(s, o.scene);
        if (hands) return sceneRange(o.scene, hands, { pos: o.pos, take: o.take, stack: s });
      }
      return null;
    }),
  );
  return list.filter((v): v is RangeView => v !== null);
}

export function GtowRangeTable({
  scene,
  stack = 70,
  hand,
  mineName,
  compact = false,
  fill = false,
}: {
  scene: string;
  stack?: number;
  hand?: string | undefined;
  mineName?: string;
  /** レッスンの低い枠に2つの表を収める(相手の切り替えを省き、マスを詰める)。 */
  compact?: boolean;
  /** 高さの決まった親にぴったり収める(スクロールさせない画面)。 */
  fill?: boolean;
}) {
  const [views, setViews] = useState<{ mine: RangeView; opponents: RangeView[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let alive = true;
    setFailed(false);
    void Promise.all([loadScene(stack, scene), loadOpponents(scene, stack)]).then(([hands, opponents]) => {
      if (!alive) return;
      if (hands) setViews({ mine: sceneRange(scene, hands, { stack }), opponents });
      else setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [scene, stack, attempt]);

  if (failed) return <RangeFailed onRetry={() => setAttempt((n) => n + 1)} />;
  if (!views) return <div className="h-[420px] rounded-lg bg-white/[0.04]" />;
  const h = hand ? HAND_NAMES.indexOf(hand) : -1;
  const shared = { mine: views.mine, hand: h >= 0 ? h : undefined, ...(mineName ? { mineName } : {}) };
  if (compact) return <RangePair {...shared} opponents={views.opponents.slice(0, 1)} reserve={545} minCell={10} />;
  return <RangePair {...shared} opponents={views.opponents} {...(fill ? { fill, minCell: 11 } : {})} />;
}

/** スクイーズの場面のレンジ表。自分の表と、オープナー・コーラーの表(切り替え)を並べる(オーナー指示 2026-12-23)。 */
export function SqueezeRangeTable({
  range,
  hand,
  mineName,
  fill = false,
}: {
  range: Parameters<typeof squeezeViews>[0];
  hand?: string | undefined;
  mineName?: string;
  fill?: boolean;
}) {
  const { mine, opponents } = squeezeViews(range);
  const h = hand ? HAND_NAMES.indexOf(hand) : -1;
  return <RangePair mine={mine} opponents={opponents} hand={h >= 0 ? h : undefined} reserve={400} {...(mineName ? { mineName } : {})} {...(fill ? { fill, minCell: 11 } : {})} />;
}

/** 通信に失敗してレンジを読めなかったとき。黙って空にしない。 */
function RangeFailed({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="flex h-[240px] flex-col items-center justify-center gap-3 rounded-lg bg-white/[0.04] text-[13px] font-semibold text-fg-2">
      <p>レンジを読み込めなかった。</p>
      <button type="button" onClick={onRetry} className="glass-btn pressable bg-white/[0.12] px-5 py-2 text-[13px] font-bold text-fg">
        もう一度読み込む
      </button>
    </div>
  );
}

/**
 * 判定に使う場面のデータに無い手順のレンジ(コールの入った手順など)。特訓と同じ解の木から、いちばん近い場面を出す
 * (`lib/lineRange.ts`)。上の帯も、このレンジのいまの手から作る(別の計算の数字を並べて食い違わせない)。
 */
function LineRangeTable({ decision, context, hand, mineName, fill = false }: { decision: ReviewedDecision; context: KnowledgeContext; hand?: string | undefined; mineName?: string; fill?: boolean }) {
  // 手順の中身が同じなら読み直さない(context は描画のたびに作り直されることがある)。
  const key = JSON.stringify(preflopLineOf(context, decision));
  const line = useMemo(() => JSON.parse(key) as ReturnType<typeof preflopLineOf>, [key]);
  const [got, setGot] = useState<{ key: string; views: NonNullable<ReturnType<typeof lineRanges>> } | null>(null);
  const views = got?.key === key ? got.views : null;
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!line) return;
    let alive = true;
    setFailed(false);
    void loadTrainerData(lineStack(line.stack)).then((data) => {
      if (!alive) return;
      const v = data && lineRanges(data, line);
      if (v) setGot({ key, views: v });
      else setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [line, key, attempt]);

  if (failed || !line) return <RangeFailed onRetry={() => setAttempt((n) => n + 1)} />;
  if (!views) return <div className="h-[420px] rounded-lg bg-white/[0.04]" />;
  const h = hand ? HAND_NAMES.indexOf(hand) : -1;
  const kind = decision.actionTaken.kind;
  const did = kind === "fold" ? "フォールド" : kind === "call" ? "コール" : kind === "check" ? "チェック" : kind === "allIn" ? "オールイン" : "レイズ";
  const segs = views.mine.cells[h] ?? [];
  const mineAt = segs.findIndex((s) => s.label.startsWith(did));
  const pair = <RangePair mine={views.mine} opponents={views.opponents} hand={h >= 0 ? h : undefined} {...(mineName ? { mineName } : {})} {...(fill ? { fill, minCell: 11 } : { reserve: 400 })} />;
  const band = segs.length > 0 && <ActionBand rows={segs.map((s, i) => ({ key: s.label, label: s.label, color: s.color, freq: s.w, mine: i === mineAt }))} />;
  return fill ? (
    <div className="flex h-full flex-col gap-2">
      {band && <div className="shrink-0">{band}</div>}
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{pair}</div>
    </div>
  ) : (
    <div className="space-y-2.5">
      {band}
      {pair}
    </div>
  );
}

/**
 * プリフロップの決定のレンジ。**どんな場面でも必ず出す(オーナー指示 2026-12-28)。** 棋譜解析と解き直しは、必ずこれを使う。
 * 評価と同じ解(場面・スクイーズ・短いスタック)があればそれを、無ければ近い場面の解を出す。
 * `ownBand` は、上に GTO の帯(`GtoBand`)を別に出すか(近い場面の解のときは、このレンジが帯も持つ)。
 */
export function preflopRange(props: { decision: ReviewedDecision; context?: KnowledgeContext | undefined; hand?: string | undefined; mineName?: string; fill?: boolean }): { table: ReactNode; ownBand: boolean } | null {
  const { decision: d, context, ...rest } = props;
  if (d.gtowScene) return { table: <GtowRangeTable {...rest} scene={d.gtowScene} stack={d.gtowStack ?? 70} />, ownBand: false };
  if (d.squeezeRange) return { table: <SqueezeRangeTable {...rest} range={d.squeezeRange} />, ownBand: false };
  if (d.nashRange) {
    const h = rest.hand ? HAND_NAMES.indexOf(rest.hand) : -1;
    return {
      table: <RangePair {...nashViews(d.nashRange)} hand={h >= 0 ? h : undefined} {...(rest.mineName ? { mineName: rest.mineName } : {})} {...(rest.fill ? { fill: true, minCell: 11 } : { reserve: 400 })} />,
      ownBand: false,
    };
  }
  if (d.street !== "preflop" || !context) return null;
  return { table: <LineRangeTable key={d.sequenceNumber} {...rest} decision={d} context={context} />, ownBand: true };
}
