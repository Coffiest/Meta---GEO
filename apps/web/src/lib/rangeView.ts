/**
 * 「自分のレンジ」と「相手のレンジ」を並べて見比べるための、表の中身(オーナー指示 2026-12-23)。
 * 特訓・棋譜解析・レッスン・GEO データベースのどのデータも、いったんこの形にそろえて `components/range/RangePair.tsx` で描く。
 */
import { bucketColor, bucketOrderIndex } from "@/components/geo/colors";
import { mergeOpenRaiseByBucket, OPEN_RAISE_BUCKET, type HandClassMatrixResult, type LineStep } from "./geoApi";
import { actionLabel, aggression, handName, TRAINER_POSITIONS, type TrainerData, type TrainerNode } from "./trainer";

export type RangeSeg = { label: string; color: string; /** 0〜1。マスの中の幅。 */ w: number };
export type RangeView = {
  /** 席の名前(BTN など)。 */
  pos: string;
  /** 何のレンジか(「2bb にレイズ」「オープンへの対応」など)。 */
  what: string;
  /** 手ごと(169。行=1枚目)の塗り分け。合計が 1 に満たない分は、レンジに無い手として暗いまま。 */
  cells: RangeSeg[][];
  /** この局面まで来ていない手(薄く描く)。 */
  dim?: boolean[];
  /** 行動ごとの割合。実際の集計は手ごとの件数が違うので、件数から出したものを渡す。無ければ 1326 通りで数える。 */
  shares?: RangeShare[];
};
export type RangeShare = { label: string; color: string; share: number };

export const combosOfHand = (h: number) => (Math.floor(h / 13) === h % 13 ? 6 : Math.floor(h / 13) < h % 13 ? 4 : 12);
const HANDS = Array.from({ length: 169 }, (_, h) => h);
export const HAND_NAMES = HANDS.map(handName);

/** 行動ごとの、全 1326 通りに対する割合(多い順ではなく強い順)。 */
export function rangeShares(v: RangeView): RangeShare[] {
  if (v.shares) return v.shares;
  const m = new Map<string, { label: string; color: string; share: number }>();
  v.cells.forEach((segs, h) =>
    segs.forEach((s) => {
      const cur = m.get(s.label) ?? { label: s.label, color: s.color, share: 0 };
      cur.share += (s.w * combosOfHand(h)) / 1326;
      m.set(s.label, cur);
    }),
  );
  return [...m.values()];
}

// ---------- 特訓・GTO データベース(ソルバーの解) ----------

export function trainerColor(code: string): string {
  if (code === "F") return bucketColor("fold");
  if (code === "C" || code === "X") return bucketColor("call");
  if (code === "RAI") return bucketColor("bet100+");
  return bucketColor("raise2-5");
}

/** 手順(pa)の各行動をした席。降りた人とオールインの人には手番が回らない。 */
export function actorsOf(pa: string): { code: string; seat: number; before: string }[] {
  const codes = pa ? pa.split("-") : [];
  const out: { code: string; seat: number; before: string }[] = [];
  const gone = Array(8).fill(false) as boolean[];
  let seat = 0;
  let jam = false;
  codes.forEach((code, k) => {
    while (gone[seat]) seat = (seat + 1) % 8;
    out.push({ code, seat, before: codes.slice(0, k).join("-") });
    if (code === "RAI") jam = true;
    if (code === "F" || code === "RAI" || (code === "C" && jam)) gone[seat] = true;
    seat = (seat + 1) % 8;
  });
  return out;
}

/** その席が、この局面まで残っている重み(それまでの行動の頻度を掛けたもの)。データが欠けていれば null。 */
function reach(data: TrainerData, steps: ReturnType<typeof actorsOf>, seat: number): number[] | null {
  const w = Array(169).fill(1) as number[];
  for (const s of steps) {
    if (s.seat !== seat) continue;
    const a = data.nodes[s.before]?.a.find((x) => x.c === s.code);
    if (!a) return null;
    for (const h of HANDS) w[h]! *= a.s[h] ?? 0;
  }
  return w;
}

function strategyCells(node: TrainerNode, stack: number): RangeSeg[][] {
  const acts = [...node.a].sort((a, b) => aggression(b.c) - aggression(a.c));
  return HANDS.map((h) => acts.map((a) => ({ label: actionLabel(a.c, stack), color: trainerColor(a.c), w: a.s[h] ?? 0 })).filter((s) => s.w > 0));
}

export function trainerOwnRange(data: TrainerData, pa: string, stack: number): RangeView | null {
  const node = data.nodes[pa];
  if (!node) return null;
  const w = reach(data, actorsOf(pa), TRAINER_POSITIONS.indexOf(node.actor));
  return {
    pos: node.actor,
    what: "行動の頻度",
    cells: strategyCells(node, stack),
    ...(w ? { dim: w.map((x) => x < 0.005) } : {}),
  };
}

/**
 * 相手のレンジ。先頭が、最初に見せる相手。
 *  - すでに参加した人がいる: その人が今持っている手(最後にレイズした人が先頭)。
 *  - まだ誰も参加していない(オープンの場面): 自分がレイズしたときの、後ろの人の対応(BB が先頭)。
 */
export function trainerOpponentRanges(data: TrainerData, pa: string, stack: number, myCode?: string): RangeView[] {
  const node = data.nodes[pa];
  if (!node) return [];
  const me = TRAINER_POSITIONS.indexOf(node.actor);
  const steps = actorsOf(pa);
  const last = new Map<number, string>();
  for (const s of steps) if (s.seat !== me) last.set(s.seat, s.code);
  const live = [...last].filter(([, c]) => c !== "F").map(([seat]) => seat);
  if (live.length > 0) {
    let raiser = -1;
    for (const s of steps) if (s.seat !== me && s.code.startsWith("R") && live.includes(s.seat)) raiser = s.seat;
    live.sort((a, b) => Number(b === raiser) - Number(a === raiser) || a - b);
    return live.flatMap((seat) => {
      const w = reach(data, steps, seat);
      if (!w) return [];
      const code = last.get(seat)!;
      const label = actionLabel(code, stack);
      return [{ pos: TRAINER_POSITIONS[seat]!, what: `${label} した手`, cells: w.map((x) => (x > 0 ? [{ label, color: trainerColor(code), w: x }] : [])) }];
    });
  }
  const raises = node.a.filter((a) => a.c.startsWith("R"));
  if (raises.length === 0) return [];
  const total = (a: { s: number[] }) => HANDS.reduce((n, h) => n + (a.s[h] ?? 0) * combosOfHand(h), 0);
  // 自分が選んだレイズへの対応。そのサイズのデータが無ければ、よく使われるサイズへの対応で代える。
  const sizes = raises.sort((a, b) => Number(b.c === myCode) - Number(a.c === myCode) || total(b) - total(a));
  for (const mine of sizes) {
    const out: RangeView[] = [];
    let line = pa ? `${pa}-${mine.c}` : mine.c;
    for (let seat = me + 1; seat < 8; seat++) {
      const n = data.nodes[line];
      if (n && n.actor === TRAINER_POSITIONS[seat]) {
        out.unshift({ pos: n.actor, what: `${actionLabel(mine.c, stack)} への対応`, cells: strategyCells(n, stack) });
      }
      line += "-F";
    }
    if (out.length > 0) return out;
  }
  return [];
}

// ---------- 棋譜解析・レッスンのプリフロップの表(packages/engine/data/gtow) ----------

export type SceneFreq = { raise: number; call: number; fold: number; allIn: number; weight: number };
const SCENE_ORDER = ["LJ", "HJ", "CO", "BTN", "SB", "BB"];
const scenePos = (p: string) => (p === "LJ" ? "UTG" : p);

/** 場面名の中の、レイズの呼び名。 */
export function sceneRaiseName(scene: string): string {
  const kind = scene.split("_")[0];
  return kind === "RFI" ? "オープン" : kind === "vsOpen" ? "3bet" : kind === "vs3bet" ? "4bet" : kind === "vs4bet" ? "5bet" : "レイズ";
}

/** 相手の表がある場面名。`take` があれば、相手がその行動をした手だけを見せる(無ければ、これからの対応)。 */
export function opponentScenes(scene: string): { scene: string; pos: string; take?: "raise" | "allIn" }[] {
  const [kind, me, , opp] = scene.split("_") as [string, string, string?, string?];
  if (kind === "RFI") {
    return SCENE_ORDER.slice(SCENE_ORDER.indexOf(me) + 1)
      .reverse()
      .map((p) => ({ scene: `vsOpen_${p}_vs_${me}`, pos: scenePos(p) }));
  }
  if (!opp) return [];
  const pos = scenePos(opp);
  if (kind === "vsOpen") return [{ scene: `RFI_${opp}`, pos, take: "raise" }];
  if (kind === "vs3bet") return [{ scene: `vsOpen_${opp}_vs_${me}`, pos, take: "raise" }];
  if (kind === "vs4bet") return [{ scene: `vs3bet_${opp}_vs_${me}`, pos, take: "raise" }];
  if (kind === "vs4betAI") return [{ scene: `vs3bet_${opp}_vs_${me}`, pos, take: "allIn" }];
  if (kind === "vs5bet") return [{ scene: `vs4bet_${opp}_vs_${me}`, pos, take: "allIn" }];
  return [];
}

/** 相手の表がそのスタックに無いときに代わりに見る、近いスタックの順。 */
export const SCENE_STACK_FALLBACK: Record<number, number[]> = { 25: [25, 30, 20], 50: [50, 60, 40], 70: [70, 60, 100] };

export function sceneRange(
  scene: string,
  hands: Record<string, SceneFreq>,
  opts: { pos?: string; take?: "raise" | "allIn" | undefined; note?: string } = {},
): RangeView {
  const raise = sceneRaiseName(scene);
  const labels = { allIn: "オールイン", raise, call: scene === "RFI_SB" ? "リンプ" : "コール", fold: "フォールド" };
  const colors = { allIn: trainerColor("RAI"), raise: trainerColor("R"), call: trainerColor("C"), fold: trainerColor("F") };
  const pos = opts.pos ?? scenePos(scene.split("_")[1] ?? "");
  const at = (h: number) => hands[HAND_NAMES[h]!];
  let take = opts.take;
  // オールインの頻度が表に無いスタックでは、同じ場面のレイズ全体で代える。
  if (take === "allIn" && !HANDS.some((h) => (at(h)?.allIn ?? 0) > 0)) take = "raise";
  const cells = HANDS.map((h): RangeSeg[] => {
    const f = at(h);
    if (!f || f.weight <= 0) return [];
    if (take) return f[take] > 0 ? [{ label: labels[take], color: colors[take], w: f[take] * f.weight }] : [];
    return (["allIn", "raise", "call", "fold"] as const).filter((k) => f[k] > 0).map((k) => ({ label: labels[k], color: colors[k], w: f[k] }));
  });
  const what = (take ? `${labels[take]} した手` : opts.pos ? "オープンへの対応" : "行動の頻度") + (opts.note ?? "");
  return { pos, what, cells, ...(take ? {} : { dim: HANDS.map((h) => (at(h)?.weight ?? 0) <= 0) }) };
}

// ---------- GEO(実際のプレイの集計) ----------

/** 集計の表。`take` を渡すと、その行動をした手だけを、手の多さ(1コンボあたりの件数)で塗る。 */
export function matrixRange(
  matrix: HandClassMatrixResult,
  labels: Record<string, string>,
  opts: { pos: string; what: string; mergeOpenRaise: boolean; take?: string | undefined },
): RangeView {
  const flat = matrix.cells.flat();
  const all = flat.reduce((n, c) => n + c.count, 0) || 1;
  if (opts.take !== undefined) {
    const take = opts.take;
    const dens = flat.map((c, h) => (c.byBucket[take] ?? 0) / combosOfHand(h));
    // いちばん多い手だけが突出しても全体が薄くならないよう、上から5%の手を基準の満杯にする。
    const top = [...dens].filter((d) => d > 0).sort((a, b) => b - a);
    const full = top[Math.floor(top.length * 0.05)] ?? 1;
    const label = labels[take] ?? take;
    const share = flat.reduce((n, c) => n + (c.byBucket[take] ?? 0), 0) / all;
    return { pos: opts.pos, what: opts.what, shares: [{ label, color: bucketColor(take), share }], cells: dens.map((d) => (d > 0 ? [{ label, color: bucketColor(take), w: Math.min(1, d / full) }] : [])) };
  }
  const sum = new Map<string, RangeShare>();
  const cells = flat.map((c): RangeSeg[] => {
    const m = opts.mergeOpenRaise ? mergeOpenRaiseByBucket(c.byBucket) : { byBucket: c.byBucket };
    const rep = "openRaiseRepresentative" in m ? m.openRaiseRepresentative : undefined;
    const total = Object.values(m.byBucket).reduce((a, b) => a + b, 0);
    return Object.entries(m.byBucket)
      .filter(([, v]) => v > 0)
      .sort((a, b) => bucketOrderIndex(b[0]) - bucketOrderIndex(a[0]))
      .map(([b, v]) => {
        const seg = { label: labels[b] ?? b, color: bucketColor(b === OPEN_RAISE_BUCKET && rep ? rep : b), w: v / total };
        sum.set(b, { label: seg.label, color: seg.color, share: (sum.get(b)?.share ?? 0) + v / all });
        return seg;
      });
  });
  return { pos: opts.pos, what: opts.what, cells, dim: flat.map((c) => c.count <= 0), shares: [...sum].sort((a, b) => bucketOrderIndex(b[0]) - bucketOrderIndex(a[0])).map(([, s]) => s) };
}

const PASSIVE = new Set(["call", "checkOrCall"]);

export type GeoOpponentSpot = {
  street: "preflop" | "flop" | "turn" | "river";
  /** その相手の決定の直前までの、この街の手順。 */
  line: LineStep[];
  pos: string;
  /** 相手が選んだ行動。無ければ「これからの対応」。 */
  take?: string;
};

/**
 * GEO の手順から、見比べる相手の決定を選ぶ。今の街で最後にベット・レイズした相手 → 今の街で最後に行動した相手 →
 * 前の街、の順に探す。誰も参加していなければ、自分がオープンしたときの BB の対応。
 */
export function geoOpponentSpot(
  me: string,
  streets: { street: GeoOpponentSpot["street"]; line: LineStep[] }[],
  preflopOrder: string[],
  openBucket: string,
): GeoOpponentSpot | null {
  const folded = new Set(streets.flatMap((s) => s.line.filter((x) => x.bucket === "fold").map((x) => x.position)));
  for (const { street, line } of [...streets].reverse()) {
    const mine = line.map((s, i) => ({ ...s, i })).filter((s) => s.position !== me && !folded.has(s.position));
    const hit = mine.filter((s) => !PASSIVE.has(s.bucket)).pop() ?? mine.pop();
    if (hit) return { street, line: line.slice(0, hit.i), pos: hit.position, take: hit.bucket };
  }
  const now = streets[streets.length - 1];
  const at = preflopOrder.indexOf(me);
  const lastPos = preflopOrder[preflopOrder.length - 1];
  if (!now || now.street !== "preflop" || at < 0 || !lastPos || lastPos === me) return null;
  const between = preflopOrder.slice(at + 1, -1).map((position) => ({ position, bucket: "fold" }));
  return { street: "preflop", line: [...now.line, { position: me, bucket: openBucket }, ...between], pos: lastPos };
}
