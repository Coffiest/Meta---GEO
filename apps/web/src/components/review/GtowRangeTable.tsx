"use client";

import { useEffect, useState } from "react";
import { RangePair } from "@/components/range/RangePair";
import { HAND_NAMES, opponentScenes, SCENE_STACK_FALLBACK, sceneRange, squeezeViews, type RangeView, type SceneFreq } from "@/lib/rangeView";

/**
 * GTO Wizard の解のレンジ表。自分の表と相手の表を並べて出す(オーナー指示 2026-12-23)。
 * データはサーバーの判定と同じ `packages/engine/data/gtow/<スタック>/<場面>.json`。場面ごとに分けて必要なときだけ読む。
 */
const POS: Record<string, string> = { LJ: "UTG" };
const pos = (p: string) => POS[p] ?? p;

/** 場面名 → 見出し(例 "vs3bet_BTN_vs_SB" → "BTN のオープンに SB が 3bet")。 */
export function gtowSceneTitle(scene: string): string {
  const [kind, a, , b] = scene.split("_");
  switch (kind) {
    case "RFI":
      return `${pos(a!)} のオープン`;
    case "vsOpen":
      return `${pos(b!)} のオープンに ${pos(a!)} の対応`;
    case "vs3bet":
      return `${pos(a!)} のオープンに ${pos(b!)} が 3bet`;
    case "vs4bet":
      return `${pos(a!)} の 3bet に ${pos(b!)} が 4bet`;
    case "vs4betAI":
      return `${pos(a!)} の 3bet に ${pos(b!)} が 4bet オールイン`;
    case "vs5bet":
      return `${pos(a!)} の 4bet に ${pos(b!)} が 5bet オールイン`;
    default:
      return scene;
  }
}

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
        if (hands) return sceneRange(o.scene, hands, { pos: o.pos, take: o.take, note: s === stack ? "" : `(${s}bb のレンジ)` });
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
  /** レッスンの低い枠に2つの表を収める(見出しと相手の切り替えを省き、マスを詰める)。 */
  compact?: boolean;
  /** 高さの決まった親にぴったり収める(スクロールさせない画面)。 */
  fill?: boolean;
}) {
  const [views, setViews] = useState<{ mine: RangeView; opponents: RangeView[] } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    void Promise.all([loadScene(stack, scene), loadOpponents(scene, stack)]).then(([hands, opponents]) => {
      if (!alive) return;
      if (hands) setViews({ mine: sceneRange(scene, hands), opponents });
      else setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [scene, stack]);

  if (failed) return null;
  if (!views) return <div className="h-[420px] rounded-lg bg-white/[0.04]" />;
  const h = hand ? HAND_NAMES.indexOf(hand) : -1;
  const shared = { mine: views.mine, hand: h >= 0 ? h : undefined, ...(mineName ? { mineName } : {}) };
  if (compact) return <RangePair {...shared} opponents={views.opponents.slice(0, 1)} reserve={545} minCell={10} />;
  return (
    <div className={fill ? "flex h-full flex-col" : undefined}>
      <p className="mb-1.5 text-[11px] font-bold text-fg-2">
        {gtowSceneTitle(scene)}(GTO・{stack}bb)
      </p>
      <div className={fill ? "min-h-0 flex-1" : undefined}>
        <RangePair {...shared} opponents={views.opponents} {...(fill ? { fill, minCell: 11 } : {})} />
      </div>
    </div>
  );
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
  return (
    <div className={fill ? "flex h-full flex-col" : undefined}>
      <p className="mb-1.5 text-[11px] font-bold leading-snug text-fg-2">
        {pos(range.openerPos)} のオープンに {pos(range.callerPos)} がコール、{pos(range.heroPos)} の番
        <span className="block font-semibold text-fg-3">オープンレンジの上位半分に入る手を、スクイーズの目安にしたレンジ</span>
      </p>
      <div className={fill ? "min-h-0 flex-1" : undefined}>
        <RangePair mine={mine} opponents={opponents} hand={h >= 0 ? h : undefined} reserve={400} {...(mineName ? { mineName } : {})} {...(fill ? { fill, minCell: 11 } : {})} />
      </div>
    </div>
  );
}
