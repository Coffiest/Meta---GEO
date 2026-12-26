"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import type { PublicHandState } from "@meta-geo/engine/src/handEngine.js";
import { Icon } from "@/components/Icon";
import { PokerTable } from "@/components/PokerTable";
import { ACTION_EN, ActionButton } from "@/components/ActionBar";
import { DrillDm } from "@/components/friends/DrillDm";
import { JudgeButtons, WatcherNote } from "@/components/friends/DrillWatch";
import { FavoriteStar } from "@/components/FavoriteStar";
import { Sheet } from "@/components/ui/Modal";
import { ClassificationBadge } from "@/components/review/ClassificationBadge";
import { bucketTextColor } from "@/components/geo/colors";
import { RangePair } from "@/components/range/RangePair";
import { trainerColor as trainerActionColor, trainerOpponentRanges, trainerOwnRange } from "@/lib/rangeView";
import { HAIRLINE, SHEET_BG } from "@/components/review/ReviewReplayView";
import { CLASSIFICATION_META, type Classification } from "@/lib/classification";
import { FADE, SPRING_MOVE } from "@/lib/motion";
import type { SeatAction, SeatPlayerInfo } from "@/lib/socket";
import {
  TRAINER_POSITIONS,
  actionLabel,
  aggression,
  applyAction,
  dealHand,
  gradeDecision,
  handIndex,
  handName,
  isCloseHand,
  potOf,
  sampleAction,
  type DecisionResult,
  type TrainerData,
  type TrainerGrade,
  type TrainerHand,
  type TrainerNode,
  type TrainerStack,
} from "@/lib/trainer";
import { handOf, lapOrder, recordDrillResult, spotOf, toggleDrillFavorite, useDrills, type DrillSpot } from "@/lib/drills";
import { useDrillBroadcast } from "@/lib/friends";
import type { TrainerSettings } from "./TrainerTab";
import { clearTrainerSession, saveTrainerSession, type TrainerSession } from "./trainerSession";

const CHIP = 100; // 1bb = 100 点(卓の表示用)
const GRADE_TO_CLASS: Record<TrainerGrade, Classification> = {
  best: "best",
  correct: "excellent",
  inaccuracy: "inaccuracy",
  wrong: "mistake",
  blunder: "blunder",
};
const DELAY = { normal: { act: 700, end: 1400 }, fast: { act: 350, end: 800 }, turbo: { act: 120, end: 450 } };
const NAMES = ["ミナト", "ソラ", "ハル", "リク", "ユイ", "カイ", "ナギ"];
const AVATARS = ["animal:cat", "animal:shark", "animal:penguin", "animal:lion", "animal:parrot", "animal:cat", "animal:shark"];

const dataCache = new Map<number, Promise<TrainerData | null>>();
function loadData(stack: number): Promise<TrainerData | null> {
  let p = dataCache.get(stack);
  if (!p) {
    p = fetch(`/trainer/${stack}.json`)
      .then((r) => (r.ok ? (r.json() as Promise<TrainerData>) : null))
      .catch(() => null);
    dataCache.set(stack, p);
  }
  return p;
}

type Decision = DecisionResult & { hand: number; code: string; stack: number; pa: string };

/** 画面に出すもの全部。フレンドが特訓を見るときは、これをそのまま送って同じ画面を描く。 */
export interface TrainerView {
  hand: TrainerHand | null;
  /** 判定のシートを出している判断。 */
  paused: Decision | null;
  last: Decision | null;
  /** 判断した数(「直前の判断」の札を出し直す目印)。 */
  count: number;
  rng: number | null;
  score: number | null;
  evLoss: number;
  handsPlayed: number;
  total: number;
  finished: boolean;
}

/** 卓に出す状態(席番号 = UTG を 0 とした位置)。 */
function tableState(h: TrainerHand): PublicHandState {
  const top = Math.max(...h.seats.map((s) => s.bet));
  return {
    street: "preflop",
    board: [],
    potTotal: Math.round(potOf(h) * CHIP),
    currentBetToMatch: Math.round(top * CHIP),
    lastFullRaiseSize: CHIP,
    actingSeatIndex: h.toAct,
    buttonFixedPos: 5,
    smallBlindSeat: 6,
    bigBlindSeat: 7,
    collectedPot: Math.round(h.pot * CHIP),
    pots: [],
    seats: h.seats.map((s, i) => ({
      seatIndex: i,
      playerId: `t${i}`,
      stack: Math.round(s.stack * CHIP),
      status: s.folded ? ("folded" as const) : s.stack <= 0 ? ("allIn" as const) : ("active" as const),
      streetContribution: Math.round(s.bet * CHIP),
      handContribution: Math.round(s.bet * CHIP),
      hasActedThisStreet: false,
    })),
    isComplete: h.done,
    bigBlind: CHIP,
  } as PublicHandState;
}

function seatAction(code: string, bet: number, allIn: boolean): SeatAction {
  if (code === "F") return { kind: "fold", toAmount: 0 };
  if (code === "C") return { kind: allIn ? "allIn" : "call", toAmount: Math.round(bet * CHIP) };
  if (code === "X") return { kind: "check", toAmount: 0 };
  return { kind: allIn ? "allIn" : "raise", toAmount: Math.round(bet * CHIP) };
}

const topBet = (h: TrainerHand) => Math.max(...h.seats.map((s) => s.bet));
const fmtBb = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(v * 10 === Math.round(v * 10) ? 1 : 2));

function pick<T>(list: readonly T[]): T {
  return list[Math.floor(Math.random() * list.length)]!;
}

/**
 * 相手の手番を、ヒーローの番(または終局)まで画面を更新せずに進める。配り直し(際どい問題・
 * データの無い場面のスキップ)を、見えないところで何度やり直しても画面がちらつかないようにする
 * ための計算専用の関数(setHand を一切呼ばない)。ヒーローに最初の判断が回ってくるまでは
 * 元から遅延無しで進んでいた(heroDecidedRef が false の間はdelay 0)ため、見た目は変わらない。
 */
function autoAdvanceToHero(
  start: TrainerHand,
  heroIdx: number,
  data: Record<number, TrainerData | null>,
  villain: TrainerSettings["villain"],
): TrainerHand {
  let h = start;
  while (!h.done && h.toAct !== heroIdx) {
    const node = data[h.stack]?.nodes[h.pa] ?? null;
    const seat = h.seats[h.toAct!]!;
    const idx = handIndex(seat.cards[0], seat.cards[1]);
    let code = "F";
    if (node) {
      code =
        villain === "top"
          ? node.a.reduce((b, x) => ((x.s[idx] ?? 0) > (b.s[idx] ?? 0) ? x : b)).c
          : sampleAction(node, idx);
    } else if (seat.bet >= Math.max(...h.seats.map((s) => s.bet))) code = "C";
    h = applyAction(h, code);
  }
  return h;
}

/** 際どい問題ON時、際どくない手を試す上限回数(超えたら諦めてそのまま出す)。 */
const CLOSE_RETRY_LIMIT = 200;
/** 配り直し全体の上限(データの無い場面のスキップも含む。見えないところで回すので多めでよい)。 */
const MAX_DEAL_TRIES = 500;

export function TrainerPlayer({
  settings,
  accessToken,
  saved = null,
  deck,
  onClose,
}: {
  settings: TrainerSettings;
  accessToken: string | undefined;
  /** 途中で画面が作り直されたときの続き。 */
  saved?: TrainerSession | null;
  /**
   * 渡すと、この場面だけをランダムな順に出す。履歴からの復習は1周で終わり、
   * ゲームモード「過去にミスしたハンド」「お気に入りしたハンド」は設定のハンド数まで繰り返す。
   */
  deck?: DrillSpot[] | undefined;
  onClose: () => void;
}) {
  const [data, setData] = useState<Record<number, TrainerData | null> | null>(null);
  const cycle = settings.mode === "miss" || settings.mode === "favorite";
  const [order, setOrder] = useState(() => saved?.deck ?? (deck ? lapOrder(deck, cycle ? settings.hands : deck.length) : null));
  const stacks = useMemo(() => (order ? [...new Set(order.map((s) => Number(s.key.split("|")[0])))] : settings.stacks), [order, settings.stacks]);
  const [hand, setHand] = useState<TrainerHand | null>(() => (saved?.hand as TrainerHand | null) ?? null);
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [base] = useState(() => ({ n: saved?.n ?? 0, scoreSum: saved?.scoreSum ?? 0, evLoss: saved?.evLoss ?? 0 }));
  const [handsPlayed, setHandsPlayed] = useState(saved?.handsPlayed ?? 0);
  /** 自分が打つ直前のハンド(「もう一度」で戻す)。 */
  const beforeActRef = useRef<TrainerHand | null>(null);
  const [paused, setPaused] = useState<Decision | null>(null);
  const [rng, setRng] = useState<number | null>(null);
  const rngFor = useRef<TrainerHand | null>(null);
  const heroDecidedRef = useRef(false);
  /** 「もう一度」で打ち直している間。 */
  const retryingRef = useRef(false);
  const delay = DELAY[settings.speed];
  /** DM を開いている間は止める。 */
  const [held, setHeld] = useState(false);

  useEffect(() => {
    void Promise.all(stacks.map((s) => loadData(s).then((d) => [s, d] as const))).then((list) =>
      setData(Object.fromEntries(list)),
    );
  }, [stacks]);

  const usableStacks = useMemo(
    () => (data ? stacks.filter((s) => data[s] && Object.keys(data[s]!.nodes).length > 0) : []),
    [data, stacks],
  );
  /** 出す場面(データを作り直して無くなった場面は飛ばす)。 */
  const spots = useMemo(
    () => (order && data ? order.filter((s) => { const [stack, , pa] = s.key.split("|"); return !!data[Number(stack)]?.nodes[pa ?? ""]; }) : null),
    [order, data],
  );
  const total = order ? (spots ?? order).length : settings.hands;

  const nodeOf = useCallback((h: TrainerHand): TrainerNode | null => data?.[h.stack]?.nodes[h.pa] ?? null, [data]);

  const newHand = useCallback((index: number) => {
    if (!usableStacks.length || !data) return;
    if (order) {
      const next = spots?.[index];
      if (!next) return;
      heroDecidedRef.current = false;
      retryingRef.current = false;
      setPaused(null);
      setHand(handOf(next));
      return;
    }
    // ヒーローに判断が回ってくる(かつデータがあり、際どい問題ONなら際どい)ハンドになるまで、
    // 画面を一切更新せずに配り直す(配り直し自体をユーザーに見せない)。
    for (let tries = 0; tries < MAX_DEAL_TRIES; tries++) {
      const stack = pick(usableStacks) as TrainerStack;
      const heroPos = pick(settings.positions);
      const idx = TRAINER_POSITIONS.indexOf(heroPos);
      const h = autoAdvanceToHero(dealHand(stack, heroPos), idx, data, settings.villain);
      if (h.done) continue; // ヒーローの番が来ないまま終わった。数えずに配り直す
      const node = data[h.stack]?.nodes[h.pa] ?? null;
      if (!node) continue; // この場面のデータはまだ無い。数えずに配り直す
      if (settings.closeOnly && tries < CLOSE_RETRY_LIMIT) {
        const seat = h.seats[idx]!;
        if (!isCloseHand(node, handIndex(seat.cards[0], seat.cards[1]))) continue; // 際どくない。数えずに配り直す
      }
      heroDecidedRef.current = false;
      retryingRef.current = false;
      setPaused(null);
      setHand(h);
      return;
    }
  }, [usableStacks, settings, data, order, spots]);

  useEffect(() => {
    if (usableStacks.length && !hand) newHand(handsPlayed);
  }, [usableStacks, hand, newHand, handsPlayed]);

  const finished = data !== null && handsPlayed >= total;
  const heroIdx = hand ? TRAINER_POSITIONS.indexOf(hand.heroPos) : 0;

  // 相手の手番は自動で進める。終わったら次のハンド。
  useEffect(() => {
    if (!hand || paused || finished || held) return;
    if (hand.done) {
      const t = setTimeout(() => {
        if (heroDecidedRef.current) setHandsPlayed((n) => n + 1);
        newHand(handsPlayed + 1);
      }, heroDecidedRef.current ? delay.end : 0);
      return () => clearTimeout(t);
    }
    const node = nodeOf(hand);
    if (hand.toAct === heroIdx) {
      // newHand側ですでに「データがある」「際どい問題ONなら際どい」ハンドだけを選んで渡している
      // ので、ここでは配り直しは不要(配り直しの様子を見せないため、見える状態に反映する前に
      // すべて済ませてある)。
      // 同じ番の間は引き直さない(DM を開いて閉じただけで数が変わらないように)。
      if (rngFor.current !== hand) setRng(settings.rng === "off" ? null : 1 + Math.floor(Math.random() * 100));
      rngFor.current = hand;
      return;
    }
    const seat = hand.seats[hand.toAct!]!;
    const idx = handIndex(seat.cards[0], seat.cards[1]);
    let code = "F";
    if (node) {
      if (settings.villain === "top") {
        code = node.a.reduce((b, x) => ((x.s[idx] ?? 0) > (b.s[idx] ?? 0) ? x : b)).c;
      } else code = sampleAction(node, idx);
    } else if (seat.bet >= Math.max(...hand.seats.map((s) => s.bet))) code = "C";
    const t = setTimeout(() => setHand(applyAction(hand, code)), heroDecidedRef.current ? delay.act : 0);
    return () => clearTimeout(t);
  }, [hand, paused, finished, held, handsPlayed, heroIdx, nodeOf, newHand, delay, settings.villain, settings.rng]);

  const heroTurn = !!hand && !hand.done && hand.toAct === heroIdx && !paused && !finished;
  const heroNode = heroTurn ? nodeOf(hand!) : null;
  const heroSeat = hand ? hand.seats[heroIdx]! : null;
  const heroHand = heroSeat ? handIndex(heroSeat.cards[0], heroSeat.cards[1]) : 0;

  const act = (code: string) => {
    if (!hand || !heroNode) return;
    beforeActRef.current = hand;
    const r = gradeDecision(heroNode, heroHand, code);
    const d: Decision = { ...r, hand: heroHand, code, stack: hand.stack, pa: hand.pa };
    setDecisions((list) => [...list, d]);
    // 「もう一度」ですぐ正解した分は、答えを見た直後なので数えない(オーナー確定)。
    const correct = r.grade === "best" || r.grade === "correct";
    const here = spotOf(hand);
    if (!(correct && retryingRef.current) && recordDrillResult(accessToken, here, correct) && settings.mode === "miss" && order) {
      // 続けて2回正解した場面は、この先の出題からも外す。
      const left = (misses ?? []).filter((m) => m.key !== here.key);
      setOrder([...order.slice(0, handsPlayed + 1), ...lapOrder(left, settings.hands - handsPlayed - 1, here.key)]);
    }
    retryingRef.current = false;
    heroDecidedRef.current = true;
    if (settings.pause === "always" || (settings.pause === "mistake" && r.grade !== "best" && r.grade !== "correct")) setPaused(d);
    const next = applyAction(hand, code);
    // 決まった場面だけを出しているときは、その1回の判断で終わり。
    setHand(order ? { ...next, toAct: null, done: true } : next);
  };

  const n = base.n + decisions.length;
  const scoreSum = base.scoreSum + decisions.reduce((a, d) => a + d.score, 0);
  const score = n ? (scoreSum / n) * 100 : null;
  const evLoss = base.evLoss + decisions.reduce((a, d) => a + d.evLoss, 0);

  // 進み具合を端末に残す(終わったら消す)。
  useEffect(() => {
    if (finished) clearTrainerSession();
    else saveTrainerSession({ settings, hand, handsPlayed, n, scoreSum, evLoss, ...(order ? { deck: spots ?? order } : {}) });
  }, [finished, order, spots, settings, hand, handsPlayed, n, scoreSum, evLoss]);

  const close = () => {
    clearTrainerSession();
    onClose();
  };

  /** 「もう一度」: 同じ手・同じ場面で打ち直す。さっきの判断は成績から外す。 */
  const retry = () => {
    const h = beforeActRef.current;
    if (!h) return setPaused(null);
    setDecisions((list) => list.slice(0, -1));
    retryingRef.current = true;
    heroDecidedRef.current = false;
    setPaused(null);
    setHand(h);
  };
  const last = decisions[decisions.length - 1] ?? null;

  // 星は、いま判断している場面(打ったあとは、その直前の場面)に付ける。
  const { favorites, misses } = useDrills(accessToken);
  const scene = hand && !hand.done && hand.toAct === heroIdx ? hand : beforeActRef.current;
  const spot = useMemo(() => (scene ? spotOf(scene) : null), [scene]);
  const star = (props: { align?: "center" | "end"; size?: number }) =>
    spot && <FavoriteStar on={!!favorites?.some((f) => f.key === spot.key)} onToggle={() => toggleDrillFavorite(accessToken, spot)} {...props} />;

  const view = useMemo<TrainerView>(
    () => ({ hand, paused, last, count: decisions.length, rng, score, evLoss, handsPlayed, total, finished }),
    [hand, paused, last, decisions.length, rng, score, evLoss, handsPlayed, total, finished],
  );
  const watchers = useDrillBroadcast(accessToken, useMemo(() => ({ kind: "trainer", ...view }), [view]));

  return (
    <TrainerScreen
      v={view}
      data={data}
      usable={usableStacks.length > 0}
      onClose={close}
      play={{ act, next: () => setPaused(null), retry, star }}
      note={<WatcherNote names={watchers} />}
      dm={accessToken && <DrillDm accessToken={accessToken} onOpenChange={setHeld} />}
    />
  );
}

/** フレンドの特訓を見る。同じ画面を、触れない形で描く。 */
export function TrainerWatch({ v, name, note, dm, onClose }: { v: TrainerView; name: string; note: ReactNode; dm: ReactNode; onClose: () => void }) {
  const [data, setData] = useState<Record<number, TrainerData | null> | null>(null);
  const stack = v.hand?.stack;
  useEffect(() => {
    if (stack === undefined) return;
    let alive = true;
    void loadData(stack).then((d) => alive && setData((m) => ({ ...m, [stack]: d })));
    return () => {
      alive = false;
    };
  }, [stack]);
  return <TrainerScreen v={v} name={name} data={data} usable onClose={onClose} play={null} note={note} dm={dm} />;
}

/** 特訓の画面。play が null のときは見ているだけ(押せない)。 */
function TrainerScreen({
  v,
  name = "あなた",
  data,
  usable,
  onClose,
  play,
  note,
  dm,
}: {
  v: TrainerView;
  /** 打っている人の呼び名。 */
  name?: string;
  data: Record<number, TrainerData | null> | null;
  usable: boolean;
  onClose: () => void;
  play: { act: (code: string) => void; next: () => void; retry: () => void; star: (props: { align?: "center" | "end"; size?: number }) => ReactNode } | null;
  note: ReactNode;
  dm: ReactNode;
}) {
  const { hand, paused, last, rng, score, evLoss, handsPlayed, total, finished } = v;
  const heroIdx = hand ? TRAINER_POSITIONS.indexOf(hand.heroPos) : 0;
  const heroSeat = hand ? hand.seats[heroIdx]! : null;
  const heroTurn = !!hand && !hand.done && hand.toAct === heroIdx && !paused && !finished;
  const heroNode = heroTurn ? data?.[hand!.stack]?.nodes[hand!.pa] ?? null : null;
  const players: Record<number, SeatPlayerInfo> = {};
  const lastAction: Record<number, SeatAction> = {};
  if (hand) {
    let k = 0;
    hand.seats.forEach((s, i) => {
      players[i] =
        i === heroIdx
          ? { userId: "trainer-you", displayName: name, avatarKey: null, away: false, frame: null }
          : { userId: `trainer-${i}`, displayName: NAMES[k]!, avatarKey: AVATARS[k++]!, away: false, frame: null };
      if (s.lastCode) lastAction[i] = seatAction(s.lastCode, s.bet, s.stack <= 0);
    });
  }

  const sortedActions = heroNode ? [...heroNode.a].sort((a, b) => aggression(a.c) - aggression(b.c)) : [];

  return createPortal(
    <motion.div
      className="table-bg fixed inset-0 isolate z-[80] flex flex-col"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={FADE}
    >
      {/* 上: 閉じる・スタック・成績を1行にまとめる(卓を広く取るため) */}
      <header className={`glass-header flex shrink-0 items-center gap-2 pb-2 pl-3 ${dm ? "pr-[52px]" : "pr-3"} pt-[calc(env(safe-area-inset-top)+8px)]`}>
        <motion.button
          whileTap={{ scale: 0.9 }}
          type="button"
          onClick={onClose}
          aria-label="閉じる"
          className="glass-btn flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.05] text-fg"
        >
          <Icon name="close" className="h-4 w-4" />
        </motion.button>
        <p className="shrink-0 text-[14px] font-bold tracking-tight text-fg">{hand ? `${hand.stack}bb` : "特訓"}</p>
        <div className="ml-auto flex min-w-0 items-center gap-2 whitespace-nowrap text-[11px] tabular-nums text-fg-2">
          <span>
            スコア <b className="text-[13px] text-fg">{score === null ? "--" : `${score.toFixed(1)}%`}</b>
          </span>
          <span>
            EVロス <b className="text-[13px] text-fg">{evLoss.toFixed(2)}bb</b>
          </span>
          <span className="rounded-full bg-white/[0.05] px-2 py-0.5 font-semibold">
            {Math.min(handsPlayed + (finished ? 0 : 1), total)}/{total}
          </span>
        </div>
      </header>

      {dm}

      <div className="relative flex min-h-0 flex-1 flex-col">
      <main className="relative flex min-h-0 flex-1 flex-col justify-center overflow-hidden px-2">
        {note}
        {!data ? (
          <p className="text-center text-[13px] text-fg-2">読み込み中…</p>
        ) : !usable ? (
          <p className="px-6 text-center text-[13px] leading-relaxed text-fg-2">選んだスタックのデータはまだ準備中。</p>
        ) : hand ? (
          <PokerTable
            state={tableState(hand)}
            yourSeatIndex={heroIdx}
            yourCards={heroSeat ? [...heroSeat.cards] : []}
            seatCount={8}
            revealedHoleCards={null}
            players={players}
            bigBlind={CHIP}
            lastActionBySeat={lastAction}
            lastHandDeltaBySeat={null}
            turnTimer={null}
            heroStar={play?.star({})}
          />
        ) : null}
        {/* 直前の判断。卓の上に小さく重ねる(場所を取らない) */}
        {last && !paused && (
          // 中央寄せは外側の箱で行う(motion の y が transform を上書きし、-translate-x が効かず右へはみ出していた)。
          <div className="pointer-events-none absolute inset-x-2 top-1.5 z-20 flex justify-center">
          <motion.div
            key={v.count}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            transition={SPRING_MOVE}
            className="flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-surface px-2.5 py-1"
            style={{ border: `0.5px solid ${HAIRLINE}` }}
          >
            <ClassificationBadge classification={GRADE_TO_CLASS[last.grade]} size={16} />
            <span className="shrink-0 text-[12px] font-black text-fg">{CLASSIFICATION_META[GRADE_TO_CLASS[last.grade]].label}</span>
            <span className="truncate text-[11px] text-fg-2">
              {handName(last.hand)} ・ {actionLabel(last.code, last.stack)}(頻度 {(last.freq * 100).toFixed(0)}%)・ -{last.evLoss.toFixed(2)}bb
            </span>
          </motion.div>
          </div>
        )}
        {finished && (
          <div className="absolute inset-0 z-30 flex items-center px-4">
            <div className="glass-panel w-full rounded-3xl p-5 text-center">
              <p className="text-[18px] font-black text-fg">おつかれさま</p>
              <p className="mt-2 text-[13px] text-fg-2">
                {total}ハンド ・ GTOスコア {score === null ? "--" : `${score.toFixed(1)}%`} ・ EVロス {evLoss.toFixed(2)}bb
              </p>
              <button
                type="button"
                onClick={onClose}
                className="glass-btn pressable-lg mt-4 h-12 w-full rounded-2xl bg-accent text-[15px] font-black text-on-accent shadow-glow"
              >
                もどる
              </button>
            </div>
          </div>
        )}
      </main>

      {/* 下: いつものアクションバーと同じボタン。高さは一定(手番でなくても同じ)にして卓が跳ねないようにする。 */}
      <div className="shrink-0 px-3 pb-[calc(env(safe-area-inset-bottom)+8px)] pt-1">
        <div className={`relative mx-auto flex h-[104px] max-w-md flex-col justify-end gap-1.5 ${play ? "" : "pointer-events-none"}`}>
          {heroTurn && heroNode && (
            <>
              {/* 乱数: 大きく、ボタンのすぐ上の決まった場所に出す(混合戦略の頻度をこの数で決める)。 */}
              {rng !== null && (
                <div className="flex items-center justify-center">
                  <span className="flex items-baseline gap-2 rounded-full bg-surface-2 px-4 py-0.5" style={{ border: `0.5px solid ${HAIRLINE}` }}>
                    <span className="text-[11px] font-bold tracking-[0.12em] text-fg-2">乱数</span>
                    <span className="w-[2.2ch] text-center text-[24px] font-black leading-tight tabular-nums text-fg">{rng}</span>
                  </span>
                </div>
              )}
              <div className="flex gap-2">
                {sortedActions.map((x) => {
                  const tone = x.c === "F" ? "fold" : x.c === "C" || x.c === "X" ? "call" : "raise";
                  const amt = x.c === "RAI" ? hand!.stack : x.c.startsWith("R") ? Number(x.c.slice(1)) : x.c === "C" ? topBet(hand!) : 0;
                  const name =
                    x.c === "F" ? ACTION_EN.fold : x.c === "X" ? ACTION_EN.check : x.c === "C" ? ACTION_EN.call : x.c === "RAI" ? ACTION_EN.allIn : ACTION_EN.raise;
                  return (
                    <ActionButton key={x.c} tone={tone} ariaLabel={actionLabel(x.c, hand!.stack)} onClick={() => play?.act(x.c)}>
                      {amt > 0 ? (
                        <>
                          <span className="text-[9px] font-bold tracking-[0.16em] opacity-80">{name}</span>
                          <span className="mt-0.5 text-[16px] font-black tabular-nums tracking-[-0.01em]">{fmtBb(amt)}bb</span>
                        </>
                      ) : (
                        <span className="text-[15px] font-black tracking-[0.08em]">{name}</span>
                      )}
                    </ActionButton>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </div>
      <AnimatePresence>
        {paused && data?.[paused.stack] && (
          <PausePanel
            key="pause"
            d={paused}
            name={name}
            star={play?.star({ align: "end", size: 34 })}
            data={data[paused.stack]!}
            {...(play ? { play } : { onStop: onClose })}
          />
        )}
      </AnimatePresence>
      </div>
    </motion.div>,
    document.body,
  );
}

/**
 * 止めたとき: 判定・行動ごとの頻度と期待値・自分と相手のレンジを、1枚のシートにスクロールなしで全部出す(オーナー指示 2026-12-26)。
 * 面は不透明(透けると読みにくい。オーナー指示)。「もう一度」で同じ場面を打ち直す。下へ引いて閉じるのは「次へ」と同じ。
 */
function PausePanel({
  d,
  name,
  data,
  star,
  play,
  onStop,
}: {
  d: Decision;
  name: string;
  data: TrainerData;
  star: ReactNode;
  /** 無いときは、フレンドの特訓を見ているだけ。 */
  play?: { next: () => void; retry: () => void };
  onStop?: () => void;
}) {
  const node = data.nodes[d.pa]!;
  const rows = [...node.a].sort((a, b) => aggression(b.c) - aggression(a.c));
  const narrow = rows.length > 3;
  const pair = useMemo(() => {
    const mine = trainerOwnRange(data, d.pa, d.stack);
    return mine ? { mine, opponents: trainerOpponentRanges(data, d.pa, d.stack, d.code) } : null;
  }, [data, d]);
  const freq = (c: string) => node.a.find((x) => x.c === c)?.s[d.hand] ?? 0;
  return (
    <Sheet size="large" z="z-[85]" label="判定" {...(play ? { onClose: play.next } : {})} className="!bg-ink">
      <div className="relative z-10 flex shrink-0 items-center gap-2 px-4 pb-2">
        <ClassificationBadge classification={GRADE_TO_CLASS[d.grade]} size={30} />
        <h2 className="text-[20px] font-black tracking-[-0.02em] text-fg">{CLASSIFICATION_META[GRADE_TO_CLASS[d.grade]].label}</h2>
        <div className="ml-auto text-right leading-tight">
          <p className="text-[20px] font-black tracking-[-0.02em] text-fg">{handName(d.hand)}</p>
          <p className="text-[11px] font-semibold tabular-nums text-fg-2">
            {node.actor} ・ {d.stack}bb
          </p>
        </div>
        {star}
      </div>

      {/* 行動ごとの頻度と期待値。選んだ行動はアイボリーの枠。 */}
      <div className="grid shrink-0 gap-1.5 px-4" style={{ gridTemplateColumns: `repeat(${rows.length}, minmax(0, 1fr))` }}>
        {rows.map((x) => {
          const color = trainerActionColor(x.c);
          return (
            <div
              key={x.c}
              className={`min-w-0 rounded-xl px-1.5 py-1.5 tabular-nums ${x.c === d.code ? "ring-2 ring-fg ring-offset-2 ring-offset-ink" : ""}`}
              style={{ background: color, color: bucketTextColor(color) }}
            >
              <p className={`truncate font-bold leading-tight ${narrow ? "text-[10px]" : "text-[11px]"}`}>{actionLabel(x.c, d.stack)}</p>
              <p className={`flex justify-between leading-tight ${narrow ? "flex-col" : "items-baseline gap-1"}`}>
                <span className="text-[17px] font-black tracking-[-0.02em]">{Math.round(freq(x.c) * 100)}%</span>
                <span className="whitespace-nowrap text-[10px] font-semibold">EV {(x.e[d.hand] ?? 0).toFixed(2)}</span>
              </p>
            </div>
          );
        })}
      </div>
      <p className="shrink-0 px-4 pb-1.5 pt-2 text-[12px] tabular-nums text-fg-2">
        {name} <b className="text-fg">{actionLabel(d.code, d.stack)}</b> ・ 頻度 {(d.freq * 100).toFixed(1)}% ・ EVロス{" "}
        <b className="text-fg">-{d.evLoss.toFixed(2)}bb</b>
      </p>

      {/* 自分と相手のレンジ(いまの手は枠付き)。残りの高さにぴったり収める。 */}
      <div className="mx-4 min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {pair ? (
          <RangePair fill mineName={name} mine={pair.mine} opponents={pair.opponents} hand={d.hand} minCell={11} />
        ) : (
          <p className="py-10 text-center text-[13px] text-fg-2">この場面のレンジはまだ無い。</p>
        )}
      </div>

      <JudgeButtons {...(play ? { play } : {})} {...(onStop ? { onStop } : {})} />
    </Sheet>
  );
}
