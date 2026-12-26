"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence } from "framer-motion";
import type { PlayerAction, PublicHandState } from "@meta-geo/engine";
import { ActionBar } from "@/components/ActionBar";
import { DrillDm } from "@/components/friends/DrillDm";
import { FavoriteStar } from "@/components/FavoriteStar";
import { Icon } from "@/components/Icon";
import { PokerTable } from "@/components/PokerTable";
import { ClassificationBadge } from "@/components/review/ClassificationBadge";
import { DecisionHeadline } from "@/components/review/DecisionHeadline";
import { DecisionInfoRow } from "@/components/review/DecisionInfoRow";
import { reviewBucketLabel } from "@/components/review/GeoPopulation";
import { GtowRangeTable, SqueezeRangeTable } from "@/components/review/GtowRangeTable";
import { Loader } from "@/components/ui/Loader";
import { Sheet } from "@/components/ui/Modal";
import { actionLabel, decisionInfo } from "@/lib/actionNotation";
import { CLASSIFICATION_META, type Classification } from "@/lib/classification";
import { handLabel } from "@/lib/handCategory";
import { onHandFavorite, saveHandFavorite } from "@/lib/handFavorites";
import { answerRedo, fetchRedoHand, type RedoHand, type RedoMode, type RedoResult } from "@/lib/redo";
import { buildTournamentReplay, playersFromTimeline, type ReplayStep } from "@/lib/replay";
import type { SeatAction } from "@/lib/socket";

/**
 * 実戦の解き直し(オーナー確定 2026-12-26。仕様は docs/drill-spec.md)。
 * 本物のハンドを最初から自動で進め、出題する判断で止まる。本番と同じアクションバーで答えると判定が出て、
 * 実際に打った流れで次の判断まで進む。最後の判断が済んだら次のハンドへ。全部を1周したら終わり。
 */
type ActionStep = Extract<ReplayStep, { type: "action" }>;
interface Frame {
  state: PublicHandState;
  /** このストリートでの、席ごとの直前の行動。 */
  acts: Record<number, SeatAction>;
  /** ここで止まって出題する判断。 */
  ask: ActionStep | null;
}

const STEP_MS = 620;

/** 再生のコマ。ストリートが変わるときと出題する所では、行動の前の盤面を1コマはさむ。 */
function framesOf(got: RedoHand): Frame[] {
  const out: Frame[] = [];
  const targets = new Set(got.targets);
  let left = targets.size;
  let street = "preflop";
  let acts: Record<number, SeatAction> = {};
  for (const s of buildTournamentReplay([got.hand], got.hand.heroUserId).steps) {
    if (s.type === "handStart") {
      out.push({ state: s.snapshot, acts, ask: null });
      continue;
    }
    const newStreet = s.street !== street;
    if (newStreet) {
      street = s.street;
      acts = {};
    }
    const ask = targets.has(s.sequenceNumber) ? s : null;
    if (newStreet || ask) out.push({ state: s.before, acts, ask });
    if (ask) left--;
    if (left === 0 && ask) break; // 最後の判断より先は見せずに、次のハンドへ
    acts = { ...acts, [s.actorSeat]: s.seatAction };
    out.push({ state: s.snapshot, acts, ask: null });
  }
  return out;
}

export function RedoPlayer({
  handIds,
  mode,
  accessToken,
  onClose,
}: {
  handIds: string[];
  mode: RedoMode;
  accessToken: string;
  onClose: () => void;
}) {
  const [order] = useState(() => {
    const list = [...handIds];
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j]!, list[i]!];
    }
    return list;
  });
  const [index, setIndex] = useState(0);
  const [got, setGot] = useState<RedoHand | null>(null);
  const [at, setAt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const [judged, setJudged] = useState<RedoResult | null>(null);
  const [tally, setTally] = useState({ asked: 0, correct: 0 });
  const retrying = useRef(false);
  /** DM を開いている間は止める。 */
  const [held, setHeld] = useState(false);
  const handId = order[index];
  const finished = index >= order.length;

  const load = useCallback(async () => {
    if (!handId) return;
    setFailed(false);
    const next = await fetchRedoHand(accessToken, mode, handId);
    if (!next) return setFailed(true);
    // 評価の付く判断が無いハンドは飛ばす。
    if (next.targets.length === 0) return setIndex((i) => i + 1);
    setAt(0);
    setGot(next);
  }, [accessToken, mode, handId]);
  useEffect(() => {
    setGot(null);
    void load();
  }, [load]);

  const frames = useMemo(() => (got ? framesOf(got) : []), [got]);
  const frame = frames[at] ?? null;
  const ask = frame?.ask ?? null;

  // 出題の所まで、1手ずつ自動で進める。
  useEffect(() => {
    if (!frame || ask || held) return;
    const t = setTimeout(() => setAt((i) => i + 1), STEP_MS);
    return () => clearTimeout(t);
  }, [frame, ask, held]);

  const [starred, setStarred] = useState(false);
  useEffect(() => setStarred(got?.hand.isFavorite ?? false), [got]);
  useEffect(() => onHandFavorite((id, on) => id === handId && setStarred(on)), [handId]);
  const star = (props: { align?: "center" | "end"; size?: number }) =>
    handId && <FavoriteStar on={starred} onToggle={() => saveHandFavorite(accessToken, handId, !starred)} {...props} />;

  const answer = async (a: PlayerAction) => {
    if (!ask || !handId || sending || judged) return;
    setSending(true);
    const r = await answerRedo(accessToken, {
      handId,
      sequenceNumber: ask.sequenceNumber,
      kind: a.kind,
      toAmount: "toAmount" in a ? a.toAmount : undefined,
      retry: retrying.current,
    });
    setSending(false);
    if (!r) return setFailed(true);
    if (!retrying.current && r.correct !== null) setTally((t) => ({ asked: t.asked + 1, correct: t.correct + (r.correct ? 1 : 0) }));
    retrying.current = false;
    setJudged(r);
  };
  const next = () => {
    setJudged(null);
    if (at + 1 < frames.length) setAt(at + 1);
    else setIndex((i) => i + 1);
  };
  const retry = () => {
    retrying.current = true;
    setJudged(null);
  };

  const t = got?.hand.timeline;
  const hero = t?.seats.find((s) => s.userId === got!.hand.heroUserId);
  const state = frame?.state;
  const mine = state?.seats.find((s) => s.seatIndex === hero?.seatIndex);
  // アクションバーに渡す額は、本番の画面(app/page.tsx)と同じ決め方。
  const toCall = state && mine ? Math.min(mine.stack, Math.max(0, state.currentBetToMatch - mine.streetContribution)) : 0;
  const maxTo = mine ? mine.streetContribution + mine.stack : 0;
  const others = state?.seats.filter((s) => s.seatIndex !== mine?.seatIndex && s.status === "active" && s.stack > 0) ?? [];
  const behind = state?.seats.filter((s) => s.status === "active").map((s) => s.stack) ?? [];

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="解き直し" className="table-bg fixed inset-0 z-[80] isolate flex flex-col overflow-hidden">
      <header className="glass-header flex shrink-0 items-center gap-2.5 pb-2 pl-3 pr-[52px] pt-[calc(env(safe-area-inset-top)+8px)]">
        <button type="button" onClick={onClose} aria-label="閉じる" className="glass-btn pressable flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.12] text-fg">
          <Icon name="close" className="h-4 w-4" />
        </button>
        <p className="truncate text-[14px] font-bold text-fg">{mode === "blunder" ? "大悪手の解き直し" : "お気に入りの解き直し"}</p>
        <p className="ml-auto shrink-0 text-[12px] tabular-nums text-fg-2">
          正解 <b className="text-fg">{tally.correct}</b>/{tally.asked}
        </p>
        <p className="shrink-0 rounded-full bg-white/[0.08] px-2.5 py-1 text-[11px] font-semibold tabular-nums text-fg-2">
          {Math.min(index + 1, order.length)}/{order.length}ハンド
        </p>
      </header>

      <DrillDm accessToken={accessToken} onOpenChange={setHeld} />

      <main className="relative flex min-h-0 flex-1 flex-col justify-center overflow-hidden px-2">
        {t && hero && state ? (
          <PokerTable
            state={{ ...state, actingSeatIndex: ask ? hero.seatIndex : null }}
            yourSeatIndex={hero.seatIndex}
            yourCards={hero.holeCards}
            seatCount={6}
            revealedHoleCards={null}
            players={playersFromTimeline(t)}
            bigBlind={t.levelBigBlind}
            lastActionBySeat={frame.acts}
            lastHandDeltaBySeat={null}
            turnTimer={null}
            heroStar={star({})}
          />
        ) : (
          !finished && !failed && <div className="flex justify-center"><Loader size="md" /></div>
        )}
        {(finished || failed) && (
          <div className="absolute inset-0 z-30 flex items-center px-4">
            <div className="glass-panel w-full rounded-3xl p-5 text-center">
              <p className="text-[18px] font-black text-fg">{failed ? "通信できませんでした" : "おつかれさま"}</p>
              <p className="mt-2 text-[13px] text-fg-2">
                {failed ? "電波の良い所で、もう一度試してください。" : `${tally.asked}問のうち ${tally.correct}問 正解`}
              </p>
              <button
                type="button"
                onClick={!failed ? onClose : got ? () => setFailed(false) : () => void load()}
                className="glass-btn pressable-lg mt-4 h-12 w-full rounded-2xl bg-accent text-[15px] font-black text-on-accent shadow-glow"
              >
                {failed ? "もう一度" : "もどる"}
              </button>
            </div>
          </div>
        )}
      </main>

      {/* 下: 本番と同じアクションバー。自動で進む間は、同じ高さのまま「問題まで進む」だけを出す(卓を動かさない)。 */}
      <div className="shrink-0">
        {ask && t && state && mine && !failed ? (
          <ActionBar
            isYourTurn
            street={state.street}
            canCheck={toCall <= 0}
            toCall={toCall}
            minRaiseToAmount={Math.min(maxTo, state.currentBetToMatch + state.lastFullRaiseSize)}
            maxRaiseToAmount={maxTo}
            potTotal={state.potTotal}
            streetContribution={mine.streetContribution}
            canRaise={others.length > 0 && maxTo > state.currentBetToMatch}
            bigBlind={t.levelBigBlind}
            effectiveStackBehind={behind.length ? Math.min(...behind) : mine.stack}
            onAction={(a) => void answer(a)}
            away={false}
            onToggleAway={() => {}}
            checkFoldArmed={false}
            onToggleCheckFold={() => {}}
          />
        ) : (
          <div className="safe-area-bottom px-3 pb-2 pt-1">
            <div className="mx-auto flex h-[132px] max-w-md items-end px-3 py-2">
              {frame && !failed && (
                <button
                  type="button"
                  onClick={() => setAt(frames.findIndex((f, i) => i > at && f.ask))}
                  className="glass-btn pressable h-[50px] w-full bg-white/[0.12] text-[14px] font-bold text-fg"
                >
                  問題まで進む
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      <AnimatePresence>
        {judged && ask && got && (
          <JudgeSheet key="judge" got={got} ask={ask} result={judged} star={star({ align: "end", size: 34 })} onNext={next} onRetry={retry} />
        )}
      </AnimatePresence>
    </div>,
    document.body,
  );
}

function JudgeSheet({
  got,
  ask,
  result,
  star,
  onNext,
  onRetry,
}: {
  got: RedoHand;
  ask: ActionStep;
  result: RedoResult;
  star: ReactNode;
  onNext: () => void;
  onRetry: () => void;
}) {
  const { decision: d, correct, cleared } = result;
  const t = got.hand.timeline;
  const cards = t.seats.find((s) => s.userId === got.hand.heroUserId)?.holeCards ?? [];
  const hand = handLabel(cards) ?? undefined;
  // 答えに置き換えたハンド(その先の行動は無い)。表記も解説も、これを読んで作る。
  const actions = [
    ...t.actions.filter((a) => a.sequenceNumber < ask.sequenceNumber),
    { ...t.actions.find((a) => a.sequenceNumber === ask.sequenceNumber)!, kind: d.actionTaken.kind, toAmount: d.actionTaken.toAmount },
  ];
  const label = (list: typeof t.actions) => actionLabel(list, ask.sequenceNumber, { buttonFixedPos: t.buttonFixedPos, bigBlind: t.levelBigBlind });
  const original = got.hand.decisions.find((x) => x.sequenceNumber === ask.sequenceNumber)?.classification ?? null;
  const c = d.classification as Classification | null;
  const info = decisionInfo(d.street, d.effStackBb, d.potBb);
  const labelOf = (bucket: string) => reviewBucketLabel(d.street, bucket);
  const range = d.gtowScene ? (
    <GtowRangeTable fill scene={d.gtowScene} stack={d.gtowStack ?? 70} hand={hand} />
  ) : d.squeezeRange ? (
    <SqueezeRangeTable fill range={d.squeezeRange} hand={hand} />
  ) : null;

  return (
    <Sheet size={range ? "large" : "auto"} z="z-[85]" label="判定" onClose={onNext} className={range ? "!bg-ink" : ""}>
      <div className="relative z-10 flex shrink-0 items-center gap-2 px-4 pb-2">
        {/* 解説を出す場面では、すぐ下の解説の見出しに評価の名前が出るので、ここは正解かどうかだけ。 */}
        {c && range && <ClassificationBadge classification={c} size={30} />}
        <h2 className="text-[20px] font-black tracking-[-0.02em] text-fg">
          {c && range ? CLASSIFICATION_META[c].label : correct === null ? "評価なし" : !correct ? "不正解" : c ? "正解" : "ミスは回避"}
        </h2>
        <div className="ml-auto text-right leading-tight">
          <p className="text-[20px] font-black tracking-[-0.02em] text-fg">{hand}</p>
          <p className="text-[11px] font-semibold tabular-nums text-fg-2">Hand #{got.hand.handNumber}</p>
        </div>
        {star}
      </div>

      <dl className="mx-4 grid shrink-0 grid-cols-2 gap-2 text-[13px] font-black tabular-nums text-fg">
        <div className="min-w-0 rounded-xl bg-white/[0.08] px-3 py-1.5">
          <dt className="text-[10px] font-bold text-fg-2">今回の答え</dt>
          <dd className="truncate">{label(actions)}</dd>
        </div>
        <div className="min-w-0 rounded-xl bg-white/[0.08] px-3 py-1.5">
          <dt className="text-[10px] font-bold text-fg-2">実際に打った手</dt>
          <dd className="flex items-center gap-1.5">
            {original && <ClassificationBadge classification={original as Classification} size={16} />}
            <span className="truncate">{label(t.actions)}</span>
          </dd>
        </div>
      </dl>
      {(cleared || (correct && !c)) && (
        <p className="mx-4 mt-2 shrink-0 text-[12px] font-bold text-fg-2">
          {cleared ? "続けて2回正解。この問題は「大悪手のみを解き直す」から外れる。" : "実際のミスは避けられた。この手そのものに評価は付かない。"}
        </p>
      )}

      {range ? (
        <>
          <div className="mx-4 shrink-0 pb-1.5">
            <DecisionInfoRow info={info} gtoActions={d.gtoActions} labelOf={labelOf} />
          </div>
          <div className="mx-4 min-h-0 flex-1 overflow-y-auto overscroll-contain">{range}</div>
        </>
      ) : (
        // レンジが無い場面は、棋譜解析と同じ解説を出す。
        <div className="mx-4 mt-3 min-h-0 overflow-y-auto overscroll-contain">
          <DecisionHeadline
            decision={d}
            notation={label(actions)}
            info={info}
            context={{ board: t.board, heroHoleCards: cards, actions, buttonFixedPos: t.buttonFixedPos, seatCount: 6 }}
            gtoLabelOf={labelOf}
          />
        </div>
      )}

      <div className="grid shrink-0 grid-cols-2 gap-2 px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-3">
        <button type="button" onClick={onRetry} className="glass-btn pressable h-12 bg-white/[0.12] text-[15px] font-bold text-fg">
          もう一度
        </button>
        <button type="button" onClick={onNext} className="glass-btn pressable h-12 bg-accent text-[15px] font-bold text-on-accent">
          次へ
        </button>
      </div>
    </Sheet>
  );
}
