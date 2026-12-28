import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtractHand } from "./reviewExtract.js";
import type { GtoActionEV } from "./reviewClassify.js";
import type { GtoNodeResult } from "./preflopBaseline.js";

/**
 * GTO Wizard のプリフロップの解(オーナーが画面から数値化。`packages/engine/data/gtow/<スタック>/<場面>.json`。web の解説の表も同じファイルを読む)で
 * プリフロップの決定を判定する(オーナー確定 2026-10-09)。
 *
 *  - データは MTT・ChipEV・8max の解を LJ 以降の6人として使う。アプリの「UTG」はデータの「LJ」。
 *  - スタックの段階(`GTOW_TIERS`)ごとにデータを持つ。有効スタックの入る段階のうち、その場面のデータがあるものを使う。どれにも無ければ従来どおり。
 *  - データに EV は無いので、選んだアクションの GTO の頻度で格付けする(GTOW_BANDS)。
 *  - レイズはサイズを問わずレイズとして扱う。オールインは別のアクション。
 *  - DB には入れずリポジトリの JSON を読む(Supabase の転送量を使わない)。
 */

export const GTOW_MIN_STACK_BB = 10;
/**
 * データのスタックと、それを使う有効スタックの範囲 [下限, 上限)。上から順に当てはめ、その場面のデータがある最初のものを使う。
 * 100/60/40/30/20/12bb は GTO Wizard の解の数値そのもの(特訓のデータから `scripts/trainer/to-gtow.mjs` で作る)。
 * 70/50/25bb は以前に画面の色から読み取ったもの(40/30/20bb の同じ場面は解の数値で上書き済み)。
 */
export const GTOW_TIERS: readonly { stack: number; min: number; max: number }[] = [
  { stack: 100, min: 85, max: Infinity },
  { stack: 70, min: 62.5, max: Infinity },
  { stack: 100, min: 62.5, max: Infinity },
  { stack: 60, min: 52.5, max: 62.5 },
  { stack: 50, min: 45, max: 52.5 },
  { stack: 60, min: 45, max: 62.5 },
  { stack: 70, min: 50, max: 62.5 },
  { stack: 40, min: 35, max: 45 },
  { stack: 30, min: 27.5, max: 35 },
  { stack: 25, min: 22.5, max: 27.5 },
  // 25bb は BB の守りしか無い。ほかの場面は隣のスタックで代える(無いと、この幅だけレンジも評価も出ない)。
  { stack: 30, min: 25, max: 27.5 },
  { stack: 20, min: 22.5, max: 25 },
  { stack: 20, min: 16, max: 22.5 },
  { stack: 12, min: 10, max: 16 },
];
/** 頻度による格付けの境目。これ以上(またはいちばん多いアクション)は定石手、未満は悪手、NEVER 未満は大悪手。 */
export const GTOW_BANDS = { book: 0.2, never: 0.02 } as const;

type Freq = { raise: number; call: number; fold: number; allIn: number; weight: number };
const cache = new Map<string, Record<string, Freq> | null>();
const here = dirname(fileURLToPath(import.meta.url));

function loadScene(stack: number, scene: string): Record<string, Freq> | null {
  const key = `${stack}/${scene}`;
  if (cache.has(key)) return cache.get(key)!;
  const file = join(here, "..", "..", "engine", "data", "gtow", String(stack), `${scene}.json`);
  let hands: Record<string, Freq> | null = null;
  try {
    if (existsSync(file)) hands = (JSON.parse(readFileSync(file, "utf8")) as { hands: Record<string, Freq> }).hands;
  } catch {
    hands = null;
  }
  cache.set(key, hands);
  return hands;
}

const POS = (p: string) => (p === "UTG" ? "LJ" : p);

/**
 * ヒーローのプリフロップの決定の直前までの手順から、GTO Wizard の場面名を作る。当てはまらなければ null。
 *  RFI_<自分> / vsOpen_<自分>_vs_<オープナー> / vs3bet_<オープナー>_vs_<3ベッター> /
 *  vs4bet_<3ベッター>_vs_<オープナー>(4bet がレイズ)/ vs4betAI_<3ベッター>_vs_<オープナー>(4bet がオールイン)/
 *  vs5bet_<オープナー>_vs_<3ベッター>(5bet オールイン)
 */
export function gtowSceneOf(hand: ExtractHand, heroSeat: number, decisionSeq: number, positions: Map<number, string>): string | null {
  const raises: { seat: number; allIn: boolean }[] = [];
  let calls = 0;
  for (const a of hand.actions) {
    if (a.sequenceNumber >= decisionSeq) break;
    if (a.street !== "preflop" || a.kind === "postBlind" || a.kind === "postAnte") continue;
    if (a.kind === "bet" || a.kind === "raise" || a.kind === "allIn") raises.push({ seat: a.seatIndex, allIn: a.kind === "allIn" });
    else if (a.kind === "call") calls++;
  }
  if (calls > 0) return null; // リンプ・コールが入った場面(スクイーズ等)はデータに無い
  const pos = (s: number) => POS(positions.get(s) ?? "");
  const me = pos(heroSeat);
  if (!me) return null;
  if (raises.length === 0) return `RFI_${me}`;
  const [r1, r2, r3, r4] = raises;
  if (raises.length === 1 && !r1!.allIn && r1!.seat !== heroSeat) return `vsOpen_${me}_vs_${pos(r1!.seat)}`;
  if (raises.length === 2 && r1!.seat === heroSeat && !r2!.allIn) return `vs3bet_${me}_vs_${pos(r2!.seat)}`;
  if (raises.length === 3 && r2!.seat === heroSeat && r3!.seat === r1!.seat) {
    return r3!.allIn ? `vs4betAI_${me}_vs_${pos(r1!.seat)}` : `vs4bet_${me}_vs_${pos(r1!.seat)}`;
  }
  if (raises.length === 4 && r1!.seat === heroSeat && r3!.seat === heroSeat && r4!.seat === r2!.seat && r4!.allIn) {
    return `vs5bet_${me}_vs_${pos(r2!.seat)}`;
  }
  return null;
}

export interface GtowJudgement {
  scene: string;
  /** 使ったデータのスタック(bb)。画面の表も同じファイルを読む。 */
  stack: number;
  gtoActions: GtoActionEV[];
  chosenFreq: number;
  classification: "book" | "mistake" | "blunder";
}

/**
 * 場面とハンドと選んだアクションから、頻度で格付けする。データが無ければ null。
 * `gtoActions` はレイズのバケットを選んだサイズに合わせて返す(サイズを問わずレイズとして扱うため)。
 */
export function judgeGtow(params: {
  scene: string;
  handClass: string;
  effStackBb: number;
  chosenKind: string;
  chosenBucket: string;
}): GtowJudgement | null {
  if (params.effStackBb < GTOW_MIN_STACK_BB) return null;
  let stack = 0;
  let hands: Record<string, Freq> | null = null;
  for (const t of GTOW_TIERS) {
    if (params.effStackBb < t.min || params.effStackBb >= t.max) continue;
    hands = loadScene(t.stack, params.scene);
    if (hands) {
      stack = t.stack;
      break;
    }
  }
  const f = hands?.[params.handClass];
  if (!f) return null;
  const total = f.raise + f.call + f.fold + f.allIn;
  if (total <= 0) return null;
  const raiseBucket = params.chosenBucket.startsWith("raise") ? params.chosenBucket : "raise2-5";
  const gtoActions: GtoActionEV[] = [
    { bucket: "fold", frequency: f.fold, evBb: 0 },
    { bucket: "call", frequency: f.call, evBb: 0 },
    { bucket: raiseBucket, frequency: f.raise, evBb: 0 },
    { bucket: "allIn", frequency: f.allIn, evBb: 0 },
  ];
  const k = params.chosenKind;
  const chosenFreq =
    k === "fold" ? f.fold : k === "call" || k === "check" ? f.call : k === "allIn" ? f.allIn : k === "raise" || k === "bet" ? f.raise : 0;
  const max = Math.max(f.raise, f.call, f.fold, f.allIn);
  const classification =
    chosenFreq >= GTOW_BANDS.book || (chosenFreq > 0 && chosenFreq >= max - 1e-9)
      ? "book"
      : chosenFreq >= GTOW_BANDS.never
        ? "mistake"
        : "blunder";
  return { scene: params.scene, stack, gtoActions, chosenFreq, classification };
}

// ---------- Database タブの GTO 表示(GTO Wizard の解) ----------

const DB_ORDER = ["UTG", "HJ", "CO", "BTN", "SB", "BB"] as const;
const FILE_POS = (p: string) => (p === "UTG" ? "LJ" : p);
const RANKS = "AKQJT98765432";

/**
 * Database タブの GTO の手順(6人の席名と、fold/call/raise2-5/raise5+/allIn)から、GTO Wizard の場面名と手番の人を作る。
 * 当てはまらなければ null(コールが入った多人数の場面など)。
 */
export function gtowSceneOfLine(line: readonly { position: string; bucket: string }[]): { scene: string; hero: string } | null {
  if (line.some((s) => s.bucket === "call")) return null;
  const raises = line.map((s, i) => ({ ...s, i })).filter((s) => s.bucket !== "fold");
  const ai = (s: { bucket: string }) => s.bucket === "allIn";
  const actedAfter = (pos: string, idx: number) => line.slice(idx + 1).some((s) => s.position === pos);
  if (raises.length === 0) {
    const hero = DB_ORDER[line.length];
    if (!hero || hero === "BB") return null;
    return { scene: `RFI_${FILE_POS(hero)}`, hero };
  }
  const [r1, r2, r3, r4] = raises;
  if (raises.length === 1) {
    if (ai(r1!)) return null;
    const hero = DB_ORDER[line.length];
    if (!hero) return null;
    return { scene: `vsOpen_${FILE_POS(hero)}_vs_${FILE_POS(r1!.position)}`, hero };
  }
  if (raises.length === 2) {
    if (ai(r2!) || actedAfter(r1!.position, r2!.i)) return null;
    return { scene: `vs3bet_${FILE_POS(r1!.position)}_vs_${FILE_POS(r2!.position)}`, hero: r1!.position };
  }
  if (raises.length === 3) {
    if (r3!.position !== r1!.position || actedAfter(r2!.position, r3!.i)) return null;
    return { scene: `${ai(r3!) ? "vs4betAI" : "vs4bet"}_${FILE_POS(r2!.position)}_vs_${FILE_POS(r1!.position)}`, hero: r2!.position };
  }
  if (raises.length === 4) {
    if (r3!.position !== r1!.position || r4!.position !== r2!.position || !ai(r4!) || actedAfter(r1!.position, r4!.i)) return null;
    return { scene: `vs5bet_${FILE_POS(r1!.position)}_vs_${FILE_POS(r2!.position)}`, hero: r1!.position };
  }
  return null;
}

type FreqWithEv = Freq & { ev?: Partial<Record<"raise" | "call" | "fold" | "allIn", number>> };

/** EV を持つ解のスタック(70/50/25bb は画面の色から読み取ったもので、EV が無い)。 */
const EV_STACKS = [100, 60, 40, 30, 20, 12] as const;

/** 選んだ行動の EV と、解が打つ行動の最大の EV の差(bb)。その行動の EV が解に無ければ null。 */
export function gtowEvLoss(scene: string, stack: number, handClass: string, chosenKind: string): number | null {
  const act = chosenKind === "check" ? "call" : chosenKind === "bet" ? "raise" : chosenKind;
  if (act !== "fold" && act !== "call" && act !== "raise" && act !== "allIn") return null;
  const off = (s: number) => Math.abs(Math.log(s / stack));
  for (const s of [...EV_STACKS].sort((a, b) => off(a) - off(b))) {
    const f = loadScene(s, scene)?.[handClass] as FreqWithEv | undefined;
    if (!f?.ev) continue;
    const mine = f.ev[act];
    const played = (["raise", "call", "fold", "allIn"] as const).flatMap((k) => (f[k] > 0 && f.ev![k] !== undefined ? [f.ev![k]!] : []));
    return mine === undefined || played.length === 0 ? null : Math.max(0, Math.max(...played) - mine);
  }
  return null;
}

/**
 * Database タブの GTO のノードを GTO Wizard の解から作る(データが無ければ null。そのときは従来の自前の表)。
 * stack はデータのスタックそのもの(100/60/40/30/20/12 など。`packages/engine/data/gtow/<stack>/`)。
 */
export function buildGtowDbNode(stack: number, line: readonly { position: string; bucket: string }[]): GtoNodeResult | null {
  const s = gtowSceneOfLine(line);
  if (!s) return null;
  const hands = loadScene(stack, s.scene) as Record<string, FreqWithEv> | null;
  if (!hands) return null;
  const raiseBucket = s.scene.startsWith("RFI_") ? "raise2-5" : "raise5+";
  const sum: Record<string, number> = { fold: 0, call: 0, [raiseBucket]: 0, allIn: 0 };
  let total = 0;
  const cells = Array.from({ length: 13 }, (_, r) =>
    Array.from({ length: 13 }, (_, c) => {
      const label = r === c ? RANKS[r]! + RANKS[c]! : r < c ? `${RANKS[r]}${RANKS[c]}s` : `${RANKS[c]}${RANKS[r]}o`;
      const combos = r === c ? 6 : r < c ? 4 : 12;
      const f = hands[label];
      const w = f ? Math.max(0, f.weight) * combos : 0;
      const byBucket: Record<string, number> = {};
      const evByBucket: Record<string, number> = {};
      if (f && w > 0) {
        const parts: [string, number, number | undefined][] = [
          ["fold", f.fold, f.ev?.fold],
          ["call", f.call, f.ev?.call],
          [raiseBucket, f.raise, f.ev?.raise],
          ["allIn", f.allIn, f.ev?.allIn],
        ];
        const t = parts.reduce((a, p) => a + p[1], 0) || 1;
        for (const [b, v, ev] of parts) {
          if (v > 0) {
            byBucket[b] = v / t;
            sum[b] = (sum[b] ?? 0) + (v / t) * w;
          }
          if (ev !== undefined) evByBucket[b] = ev;
        }
        total += w;
      }
      return { label, count: w, byBucket, evByBucket };
    }),
  );
  const options = Object.entries(sum)
    .map(([bucket, v]) => ({ bucket, frequency: total > 0 ? v / total : 0, geometricRatio: 0, evBb: 0 }))
    .filter((o) => o.frequency > 0.001);
  return { position: s.hero, options, matrix: { cells, totalSamples: total } };
}

/**
 * 誰も参加していない局面のオープンの頻度(GTO Wizard の解)。自動の席の「シャーク」型が使う。
 * heroPos は 6 人の席名(UTG/HJ/CO/BTN/SB)。スタックは判定と同じ段階で選ぶ。データが無ければ null。
 */
export function gtowOpenFrequencies(params: { heroPos: string; handClass: string; effStackBb: number }):
  | { raise: number; call: number; fold: number; allIn: number; stack: number }
  | null {
  if (params.effStackBb < GTOW_MIN_STACK_BB || params.heroPos === "BB") return null;
  const scene = `RFI_${POS(params.heroPos)}`;
  for (const t of GTOW_TIERS) {
    if (params.effStackBb < t.min || params.effStackBb >= t.max) continue;
    const hands = loadScene(t.stack, scene);
    const f = hands?.[params.handClass];
    if (f) return { raise: f.raise, call: f.call, fold: f.fold, allIn: f.allIn, stack: t.stack };
  }
  return null;
}
