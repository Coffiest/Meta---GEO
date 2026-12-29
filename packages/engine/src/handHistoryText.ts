import { evaluateBest, HAND_CATEGORY, type HandRank } from "./handEvaluator.js";
import { buildPots, settlePots } from "./pots.js";
import { BLIND_STRUCTURE } from "./blindStructure.js";
import { parseCard } from "./types/card.js";
import { normalizeCallLikeAggression } from "./review/normalizeActions.js";

/**
 * ハンドの記録を PokerStars 形式の文章にする(オーナー指示 2026-12-29)。解析ソフトに読み込むため。
 *
 * - 出すのは、本人が卓で見えていた情報だけ。伏せたままの相手の手札は `shownSeats` に入れない(`mucks hand` になる)。
 * - 席の持ち主の種別は受け取らない。全員を同じ形で書く。
 * - 金額はチップ。お金ではないので `$` を付けない。
 */
export interface HandTextSeat {
  readonly seatIndex: number;
  readonly name: string;
  readonly startingStack: number;
  readonly holeCards: readonly string[];
  readonly isSmallBlind: boolean;
  readonly isBigBlind: boolean;
  readonly resultStackDelta: number;
}
export interface HandTextInput {
  readonly handId: string;
  readonly tournamentId: string;
  readonly gameType: string;
  readonly buyIn: number;
  readonly seatCount: number;
  readonly smallBlind: number;
  readonly bigBlind: number;
  readonly buttonSeat: number;
  readonly board: readonly string[];
  readonly playedAt: Date;
  readonly heroSeat: number;
  /** ショーダウンで見えた席。 */
  readonly shownSeats: ReadonlySet<number>;
  readonly seats: readonly HandTextSeat[];
  /** 行われた順。ブラインド・アンティは `toAmount` に額が入る(記録と同じ)。 */
  readonly actions: readonly { readonly seatIndex: number; readonly street: string; readonly kind: string; readonly toAmount: number | null }[];
}

/** UUID の先頭から、毎回同じ番号を作る(読み込む側は、番号で二重の取り込みを防ぐ)。 */
const numberOf = (uuid: string, hexDigits: number) => String(parseInt(uuid.replace(/[^0-9a-f]/gi, "").slice(0, hexDigits) || "0", 16) || 1);

const pad = (n: number | string) => String(n).padStart(2, "0");
const EASTERN = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hourCycle: "h23",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
/** PokerStars の時刻は米国東部時間。 */
function easternTime(at: Date): string {
  const p = Object.fromEntries(EASTERN.formatToParts(at).map((x) => [x.type, x.value]));
  return `${p["year"]}/${p["month"]}/${p["day"]} ${Number(p["hour"])}:${pad(p["minute"]!)}:${pad(p["second"]!)} ET`;
}

function roman(n: number): string {
  const table: [number, string][] = [[40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
  let out = "";
  for (const [v, s] of table) while (n >= v) ((out += s), (n -= v));
  return out;
}
function levelOf(sb: number, bb: number): string {
  const exact = BLIND_STRUCTURE.findIndex((l) => l.smallBlind === sb && l.bigBlind === bb);
  return roman(exact >= 0 ? exact + 1 : Math.max(1, BLIND_STRUCTURE.filter((l) => l.bigBlind <= bb).length));
}

/** 名前の中の記号が書式とぶつかると読み込めない。同じ名前が2人いれば番号を付ける。 */
function safeNames(seats: readonly HandTextSeat[]): Map<number, string> {
  const used = new Set<string>();
  const out = new Map<number, string>();
  for (const s of seats) {
    const base = s.name.replace(/[\p{C}:()[\]#$€£'"*]/gu, "").replace(/\s+/gu, " ").trim() || `Player ${s.seatIndex + 1}`;
    let name = base;
    for (let i = 2; used.has(name); i++) name = `${base} ${i}`;
    used.add(name);
    out.set(s.seatIndex, name);
  }
  return out;
}

const RANK_NAMES = ["", "", "Deuce", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Jack", "Queen", "King", "Ace"];
const one = (r: number | undefined) => RANK_NAMES[r ?? 0] ?? "";
const many = (r: number | undefined) => (r === 6 ? "Sixes" : `${one(r)}s`);
export function describeHandRank(h: HandRank): string {
  const [a, b] = h.ranks;
  const run = `${a === 5 ? "Ace" : one((a ?? 0) - 4)} to ${one(a)}`;
  switch (h.category) {
    case HAND_CATEGORY.straightFlush:
      return a === 14 ? "a Royal Flush" : `a straight flush, ${run}`;
    case HAND_CATEGORY.fourOfAKind:
      return `four of a kind, ${many(a)}`;
    case HAND_CATEGORY.fullHouse:
      return `a full house, ${many(a)} full of ${many(b)}`;
    case HAND_CATEGORY.flush:
      return `a flush, ${one(a)} high`;
    case HAND_CATEGORY.straight:
      return `a straight, ${run}`;
    case HAND_CATEGORY.threeOfAKind:
      return `three of a kind, ${many(a)}`;
    case HAND_CATEGORY.twoPair:
      return `two pair, ${many(a)} and ${many(b)}`;
    case HAND_CATEGORY.onePair:
      return `a pair of ${many(a)}`;
    default:
      return `high card ${one(a)}`;
  }
}

const STREETS = ["preflop", "flop", "turn", "river"] as const;
const FOLDED_AT: Record<string, string> = { preflop: "folded before Flop", flop: "folded on the Flop", turn: "folded on the Turn", river: "folded on the River" };

/** 記録の 10 は「10h」、PokerStars は「Th」。 */
const starsCards = (cards: readonly string[]) => cards.map((c) => c.replace(/^10/, "T"));

export function handToPokerStars(raw: HandTextInput): string {
  const input = { ...raw, board: starsCards(raw.board) };
  const seats = raw.seats.map((s) => ({ ...s, holeCards: starsCards(s.holeCards) })).sort((a, b) => a.seatIndex - b.seatIndex);
  const names = safeNames(seats);
  const nameOf = (seat: number) => names.get(seat)!;
  const maxSeat = Math.max(input.seatCount, ...seats.map((s) => s.seatIndex + 1), input.buttonSeat + 1);
  const stack = new Map(seats.map((s) => [s.seatIndex, s.startingStack]));
  /** ハンド全体で出した額。アンティは相手と揃える額に数えないので分ける。 */
  const bets = new Map(seats.map((s) => [s.seatIndex, 0]));
  const antes = new Map(seats.map((s) => [s.seatIndex, 0]));
  const folded = new Map<number, { street: string; bet: boolean }>();
  const actions = normalizeCallLikeAggression([...input.actions]).filter((a) => stack.has(a.seatIndex));

  const lines: string[] = [];
  const entry = input.gameType === "private" || input.buyIn <= 0 ? "Freeroll " : `${input.buyIn}+0`;
  lines.push(
    `PokerStars Hand #${numberOf(input.handId, 12)}: Tournament #${numberOf(input.tournamentId, 10)}, ${entry} Hold'em No Limit - Level ${levelOf(input.smallBlind, input.bigBlind)} (${input.smallBlind}/${input.bigBlind}) - ${easternTime(input.playedAt)}`,
    `Table '${numberOf(input.tournamentId, 10)} 1' ${maxSeat}-max Seat #${input.buttonSeat + 1} is the button`,
  );
  for (const s of seats) lines.push(`Seat ${s.seatIndex + 1}: ${nameOf(s.seatIndex)} (${s.startingStack} in chips)`);

  /** 手持ちから出す。残りが 0 になったら「オールイン」と書く。 */
  const pay = (seat: number, amount: number): string => {
    const left = stack.get(seat)! - amount;
    stack.set(seat, left);
    return left <= 0 ? " and is all-in" : "";
  };
  // PokerStars はアンティを先に書く(記録はブラインドが先)。
  const posts = actions.filter((a) => a.kind.startsWith("post") && (a.toAmount ?? 0) > 0).sort((a, b) => Number(a.kind !== "postAnte") - Number(b.kind !== "postAnte"));
  let toMatch = 0;
  const street = new Map<number, number>();
  for (const a of posts) {
    const amount = a.toAmount!;
    const allIn = pay(a.seatIndex, amount);
    if (a.kind === "postAnte") {
      antes.set(a.seatIndex, antes.get(a.seatIndex)! + amount);
      lines.push(`${nameOf(a.seatIndex)}: posts the ante ${amount}${allIn}`);
    } else {
      bets.set(a.seatIndex, bets.get(a.seatIndex)! + amount);
      street.set(a.seatIndex, amount);
      toMatch = Math.max(toMatch, amount);
      const small = seats.find((s) => s.seatIndex === a.seatIndex)!.isSmallBlind;
      lines.push(`${nameOf(a.seatIndex)}: posts ${small ? "small" : "big"} blind ${amount}${allIn}`);
    }
  }
  lines.push("*** HOLE CARDS ***");
  const hero = seats.find((s) => s.seatIndex === input.heroSeat);
  if (hero && hero.holeCards.length === 2) lines.push(`Dealt to ${nameOf(hero.seatIndex)} [${hero.holeCards.join(" ")}]`);

  const heading = (st: string): string => {
    const b = input.board;
    if (st === "flop") return `*** FLOP *** [${b.slice(0, 3).join(" ")}]`;
    if (st === "turn") return `*** TURN *** [${b.slice(0, 3).join(" ")}] [${b[3]}]`;
    return `*** RIVER *** [${b.slice(0, 4).join(" ")}] [${b[4]}]`;
  };
  const cardsNeeded: Record<string, number> = { preflop: 0, flop: 3, turn: 4, river: 5 };
  const last = actions.reduce((at, a, i) => (a.kind.startsWith("post") ? at : i), -1);
  const uncalled = () => {
    const [top, second] = [...bets.entries()].sort((a, b) => b[1] - a[1]);
    const back = top && second ? top[1] - second[1] : 0;
    if (!top || back <= 0) return;
    bets.set(top[0], top[1] - back);
    stack.set(top[0], stack.get(top[0])! + back);
    lines.push(`Uncalled bet (${back}) returned to ${nameOf(top[0])}`);
  };
  if (last < 0) uncalled();
  for (const st of STREETS) {
    if (st !== "preflop") {
      if (input.board.length < cardsNeeded[st]!) break;
      lines.push(heading(st));
      toMatch = 0;
      street.clear();
    }
    actions.forEach((a, i) => {
      if (a.street !== st || a.kind.startsWith("post")) return;
      const who = nameOf(a.seatIndex);
      const before = street.get(a.seatIndex) ?? 0;
      const to = a.toAmount ?? before;
      const put = Math.max(0, to - before);
      const commit = () => {
        bets.set(a.seatIndex, bets.get(a.seatIndex)! + put);
        street.set(a.seatIndex, to);
        return pay(a.seatIndex, put);
      };
      if (a.kind === "fold") {
        folded.set(a.seatIndex, { street: st, bet: bets.get(a.seatIndex)! > 0 });
        lines.push(`${who}: folds`);
      } else if (a.kind === "check") lines.push(`${who}: checks`);
      else if (a.kind === "call") lines.push(`${who}: calls ${put}${commit()}`);
      else {
        const text = toMatch === 0 ? `bets ${to}` : `raises ${to - toMatch} to ${to}`;
        lines.push(`${who}: ${text}${commit()}`);
        toMatch = Math.max(toMatch, to);
      }
      if (i === last) uncalled();
    });
  }

  // ポットを分ける。アンティは最初のポットに足す(エンジンの精算と同じ)。
  const anteTotal = [...antes.values()].reduce((a, b) => a + b, 0);
  const contenders = seats.filter((s) => !folded.has(s.seatIndex));
  const showdown = contenders.length > 1;
  const keyed = new Map([...bets].map(([seat, v]) => [String(seat), v]));
  let pots = buildPots(keyed, new Set([...folded.keys()].map(String)));
  // 降りた人の額で段が分かれても、争う顔ぶれが同じなら1つのポット。
  pots = pots.reduce<typeof pots>((out, p) => {
    const prev = out[out.length - 1];
    if (prev && (p.eligiblePlayerIds.length === 0 || prev.eligiblePlayerIds.join() === p.eligiblePlayerIds.join())) out[out.length - 1] = { ...prev, amount: prev.amount + p.amount };
    else out.push(p);
    return out;
  }, []);
  if (pots.length === 0) pots = [{ amount: 0, eligiblePlayerIds: contenders.map((s) => String(s.seatIndex)) }];
  pots[0] = { ...pots[0]!, amount: pots[0]!.amount + anteTotal };
  const total = pots.reduce((a, p) => a + p.amount, 0);

  const clockwise = [...seats].sort((a, b) => ((a.seatIndex - input.buttonSeat - 1 + maxSeat) % maxSeat) - ((b.seatIndex - input.buttonSeat - 1 + maxSeat) % maxSeat));
  const ranks = new Map<number, HandRank>();
  if (showdown && input.board.length === 5) {
    for (const s of contenders) if (s.holeCards.length === 2) ranks.set(s.seatIndex, evaluateBest([...s.holeCards, ...input.board].map((c) => parseCard(c)!)));
  }
  const rankKeys = new Map([...ranks].map(([seat, r]) => [String(seat), r]));
  const order = clockwise.map((s) => String(s.seatIndex));
  let won = pots.map((p) => (showdown ? settlePots({ pots: [p], handRanks: rankKeys, seatOrderFromButton: order }) : new Map([[String(contenders[0]?.seatIndex ?? 0), p.amount]])));
  const totals = new Map(seats.map((s) => [s.seatIndex, won.reduce((a, w) => a + (w.get(String(s.seatIndex)) ?? 0), 0)]));
  // 記録の増減と合わないとき(精算の規則が今と違った頃のハンド)は、記録のほうを正とする。
  const recorded = (s: HandTextSeat) => s.startingStack + s.resultStackDelta - stack.get(s.seatIndex)!;
  if (seats.some((s) => totals.get(s.seatIndex) !== recorded(s))) {
    for (const s of seats) totals.set(s.seatIndex, Math.max(0, recorded(s)));
    won = [new Map(seats.map((s) => [String(s.seatIndex), totals.get(s.seatIndex)!]))];
    pots = [{ amount: total, eligiblePlayerIds: [] }];
  }
  const collected = (label: string, w: ReadonlyMap<string, number>) => {
    for (const s of clockwise) {
      const amount = w.get(String(s.seatIndex)) ?? 0;
      if (amount > 0) lines.push(`${nameOf(s.seatIndex)} collected ${amount} from ${label}`);
    }
  };

  if (showdown) {
    lines.push("*** SHOW DOWN ***");
    const river = actions.filter((a) => a.street === "river" && ["bet", "raise", "allIn"].includes(a.kind));
    const first = river[river.length - 1]?.seatIndex ?? clockwise.find((s) => !folded.has(s.seatIndex))!.seatIndex;
    const from = clockwise.findIndex((s) => s.seatIndex === first);
    for (const s of [...clockwise.slice(from), ...clockwise.slice(0, from)]) {
      if (folded.has(s.seatIndex)) continue;
      const rank = ranks.get(s.seatIndex);
      lines.push(input.shownSeats.has(s.seatIndex) && rank ? `${nameOf(s.seatIndex)}: shows [${s.holeCards.join(" ")}] (${describeHandRank(rank)})` : `${nameOf(s.seatIndex)}: mucks hand`);
    }
  }
  const sideLabel = (i: number) => (i === 0 ? "main pot" : pots.length > 2 ? `side pot-${i}` : "side pot");
  if (won.length === 1) collected("pot", won[0]!);
  else for (let i = won.length - 1; i >= 0; i--) collected(sideLabel(i), won[i]!);
  if (!showdown && contenders[0]) lines.push(`${nameOf(contenders[0].seatIndex)}: doesn't show hand`);

  // 飛んだ人の順位。1卓だけの大会は、残っている席の数がそのまま順位になる。
  if (input.gameType !== "mtt" && input.gameType !== "private") {
    const out = seats.filter((s) => s.startingStack + s.resultStackDelta <= 0).sort((a, b) => a.startingStack - b.startingStack);
    out.forEach((s, i) => lines.push(`${nameOf(s.seatIndex)} finished the tournament in ${ordinal(seats.length - i)} place`));
    const left = seats.filter((s) => s.startingStack + s.resultStackDelta > 0);
    if (left.length === 1) lines.push(`${nameOf(left[0]!.seatIndex)} wins the tournament`);
  }

  lines.push("*** SUMMARY ***");
  const split = pots.length > 1 ? ` Main pot ${pots[0]!.amount}.${pots.slice(1).map((p, i) => ` Side pot${pots.length > 2 ? `-${i + 1}` : ""} ${p.amount}.`).join("")}` : "";
  lines.push(`Total pot ${total}${split} | Rake 0`);
  if (input.board.length > 0) lines.push(`Board [${input.board.join(" ")}]`);
  for (const s of seats) {
    const tags = [s.seatIndex === input.buttonSeat && "(button)", s.isSmallBlind && "(small blind)", s.isBigBlind && "(big blind)"].filter(Boolean).join(" ");
    const f = folded.get(s.seatIndex);
    const got = totals.get(s.seatIndex) ?? 0;
    const rank = ranks.get(s.seatIndex);
    let text: string;
    if (f) text = `${FOLDED_AT[f.street]}${f.bet ? "" : " (didn't bet)"}`;
    else if (!showdown) text = `collected (${got})`;
    else if (rank && input.shownSeats.has(s.seatIndex)) {
      text = `showed [${s.holeCards.join(" ")}] and ${got > 0 ? `won (${got})` : "lost"} with ${describeHandRank(rank)}`;
    } else text = s.seatIndex === input.heroSeat && s.holeCards.length === 2 ? `mucked [${s.holeCards.join(" ")}]` : "mucked";
    lines.push(`Seat ${s.seatIndex + 1}: ${nameOf(s.seatIndex)}${tags ? ` ${tags}` : ""} ${text}`);
  }
  return lines.join("\r\n");
}

function ordinal(n: number): string {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${tail}`;
}

/** ハンドどうしは空行3つで区切る(PokerStars のファイルと同じ)。 */
export const HAND_TEXT_SEPARATOR = "\r\n\r\n\r\n\r\n";
