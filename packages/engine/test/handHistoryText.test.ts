import { writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cardToString, HAND_TEXT_SEPARATOR, handToPokerStars, Tournament, type HandTextInput } from "../src/index.js";

function rng(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** でたらめに打った大会を最後まで進め、全ハンドの記録(DB に残る形)と、終わったときのスタックを返す。 */
function playTournament(seed: number, seatCount: number): { input: HandTextInput; final: Map<number, number> }[] {
  const r = rng(seed);
  const t = new Tournament({
    seatCount,
    players: Array.from({ length: seatCount }, (_, i) => ({ playerId: `p${i}`, displayName: `p${i}`, seatIndex: i })),
    startingStack: 20_000,
    random: r,
  });
  const out: { input: HandTextInput; final: Map<number, number> }[] = [];
  while (!t.isTournamentOver() && out.length < 400) {
    if (out.length % 12 === 11) t.advanceToNextLevel();
    const start = new Map(t.getSeats().filter((s) => s.bustedAtHand === null).map((s) => [s.seatIndex, s.stack]));
    const hand = t.startNextHand();
    const started = t.getEvents().filter((e) => e.type === "handStarted").at(-1) as unknown as { buttonFixedPos: number; smallBlindSeat: number | null; bigBlindSeat: number; level: { smallBlind: number; bigBlind: number } };
    while (!hand.isHandComplete()) {
      const seat = hand.getActingSeatIndex()!;
      const st = hand.getPublicState();
      const me = st.seats.find((s) => s.seatIndex === seat)!;
      const max = me.streetContribution + me.stack;
      const x = r();
      const min = hand.getMinRaiseToAmount();
      const facing = st.currentBetToMatch > me.streetContribution;
      if (x < 0.25 && facing) hand.applyAction(seat, { kind: "fold" });
      else if (!me.hasActedThisStreet && x > 0.97) hand.applyAction(seat, { kind: "allIn" });
      else if (!me.hasActedThisStreet && x > 0.7 && max > min) {
        hand.applyAction(seat, { kind: st.currentBetToMatch === 0 ? "bet" : "raise", toAmount: Math.min(max, min + Math.floor(r() * 5) * 100) });
      } else hand.applyAction(seat, { kind: facing ? "call" : "check" });
    }
    const final = hand.getStacks();
    const hole = hand.getAllHoleCards();
    const state = hand.getPublicState();
    const n = out.length;
    out.push({
      final,
      input: {
        handId: `${(seed * 1000 + n).toString(16).padStart(8, "0")}-${n.toString(16).padStart(4, "0")}-4000-8000-000000000000`,
        tournamentId: `${seed.toString(16).padStart(8, "a")}-0000-4000-8000-000000000000`,
        gameType: "sng",
        buyIn: 1000,
        seatCount,
        smallBlind: started.level.smallBlind,
        bigBlind: started.level.bigBlind,
        buttonSeat: started.buttonFixedPos,
        board: hand.getResult().board.map(cardToString),
        playedAt: new Date(Date.UTC(2026, 11, 29, 3, 4, 5) + n * 60_000),
        heroSeat: [...start.keys()][0]!,
        shownSeats: new Set(hand.getResult().wonByFold ? [] : state.seats.filter((s) => s.status !== "folded").map((s) => s.seatIndex)),
        seats: [...start].map(([seatIndex, stack]) => ({
          seatIndex,
          name: `Player${seatIndex}`,
          startingStack: stack,
          holeCards: hole.get(seatIndex)!.map(cardToString),
          isSmallBlind: seatIndex === started.smallBlindSeat,
          isBigBlind: seatIndex === started.bigBlindSeat,
          resultStackDelta: final.get(seatIndex)! - stack,
        })),
        actions: hand
          .getEvents()
          .filter((e) => typeof e["seatIndex"] === "number" && typeof e["street"] === "string")
          .map((e) => ({ seatIndex: e["seatIndex"] as number, street: e["street"] as string, kind: e.type, toAmount: ((e["toAmount"] ?? e["amount"]) as number | undefined) ?? null })),
      },
    });
    t.settleFinishedHand();
  }
  return out;
}

/** 書き出した文章だけを読んで、全員の最後のスタックを数え直す(元の記録は見ない)。 */
function replay(text: string): { stacks: Map<string, number>; pot: number; total: number; potLabels: number } {
  const stacks = new Map<string, number>();
  let street = new Map<string, number>();
  let pot = 0;
  const pay = (who: string, n: number, allIn: boolean) => {
    const left = stacks.get(who)! - n;
    expect(n).toBeGreaterThan(0);
    expect(left).toBeGreaterThanOrEqual(0);
    expect(allIn).toBe(left === 0);
    stacks.set(who, left);
    pot += n;
  };
  const [body, summary] = text.split("*** SUMMARY ***\r\n") as [string, string];
  let labels = 0;
  for (const line of body.split("\r\n")) {
    const allIn = line.endsWith(" and is all-in");
    let m: RegExpExecArray | null;
    if ((m = /^Seat \d+: (.+) \((\d+) in chips\)$/.exec(line))) stacks.set(m[1]!, Number(m[2]));
    else if (/^\*\*\* (FLOP|TURN|RIVER)/.test(line)) street = new Map();
    else if ((m = /^(.+): posts the ante (\d+)/.exec(line))) pay(m[1]!, Number(m[2]), allIn);
    else if ((m = /^(.+): posts (?:small|big) blind (\d+)/.exec(line))) {
      pay(m[1]!, Number(m[2]), allIn);
      street.set(m[1]!, Number(m[2]));
    } else if ((m = /^(.+): (?:calls|bets) (\d+)/.exec(line))) {
      pay(m[1]!, Number(m[2]), allIn);
      street.set(m[1]!, (street.get(m[1]!) ?? 0) + Number(m[2]));
    } else if ((m = /^(.+): raises (\d+) to (\d+)/.exec(line))) {
      expect(Math.max(...street.values()) + Number(m[2])).toBe(Number(m[3]));
      pay(m[1]!, Number(m[3]) - (street.get(m[1]!) ?? 0), allIn);
      street.set(m[1]!, Number(m[3]));
    } else if ((m = /^Uncalled bet \((\d+)\) returned to (.+)$/.exec(line))) {
      stacks.set(m[2]!, stacks.get(m[2]!)! + Number(m[1]));
      pot -= Number(m[1]);
    } else if ((m = /^(.+) collected (\d+) from (.+)$/.exec(line))) {
      stacks.set(m[1]!, stacks.get(m[1]!)! + Number(m[2]));
      if (m[3] !== "pot") labels++;
    }
  }
  const total = Number(/^Total pot (\d+)/.exec(summary)![1]);
  return { stacks, pot, total, potLabels: labels };
}

const hands = Array.from({ length: 30 }, (_, i) => [2, 6, 6, 8, 6, 3][i % 6]!).flatMap((n, i) => playTournament(100 + i, n));

describe("PokerStars 形式の書き出し", () => {
  it("書き出した文章だけから数え直したチップが、全ハンド・全員で一致する", () => {
    if (process.env["DUMP_HANDS"]) writeFileSync(process.env["DUMP_HANDS"], hands.map((h) => handToPokerStars(h.input)).join(HAND_TEXT_SEPARATOR));
    expect(hands.length).toBeGreaterThan(200);
    let sidePots = 0;
    for (const { input, final } of hands) {
      const text = handToPokerStars(input);
      const r = replay(text);
      expect(r.pot, text).toBe(r.total);
      for (const s of input.seats) expect(r.stacks.get(s.name), text).toBe(final.get(s.seatIndex));
      expect(text).not.toMatch(/NaN|undefined|null|\[\]|10[shdc]/);
      if (r.potLabels > 0) sidePots++;
    }
    expect(sidePots).toBeGreaterThan(10);
  });

  it("どの行も、決まった書き方のどれかに当てはまる", () => {
    const N = "Player\\d";
    const C = "[2-9TJQKA][shdc]";
    const grammar = [
      "PokerStars Hand #\\d+: Tournament #\\d+, \\d+\\+\\d+ Hold'em No Limit - Level [IVXL]+ \\(\\d+/\\d+\\) - \\d{4}/\\d\\d/\\d\\d \\d{1,2}:\\d\\d:\\d\\d ET",
      "Table '\\d+ 1' \\d-max Seat #\\d is the button",
      `Seat \\d: ${N} \\(\\d+ in chips\\)`,
      `${N}: posts (the ante|small blind|big blind) \\d+( and is all-in)?`,
      `Dealt to ${N} \\[${C} ${C}\\]`,
      `${N}: (folds|checks|(calls|bets) \\d+( and is all-in)?|raises \\d+ to \\d+( and is all-in)?|mucks hand|doesn't show hand)`,
      `${N}: shows \\[${C} ${C}\\] \\([A-Za-z, ]+\\)`,
      `\\*\\*\\* (HOLE CARDS|SHOW DOWN|SUMMARY) \\*\\*\\*`,
      `\\*\\*\\* FLOP \\*\\*\\* \\[${C} ${C} ${C}\\]`,
      `\\*\\*\\* TURN \\*\\*\\* \\[${C} ${C} ${C}\\] \\[${C}\\]`,
      `\\*\\*\\* RIVER \\*\\*\\* \\[${C} ${C} ${C} ${C}\\] \\[${C}\\]`,
      `Uncalled bet \\(\\d+\\) returned to ${N}`,
      `${N} collected \\d+ from (pot|main pot|side pot(-\\d)?)`,
      `${N} (finished the tournament in \\d(st|nd|rd|th) place|wins the tournament)`,
      "Total pot \\d+( Main pot \\d+\\.( Side pot(-\\d)? \\d+\\.)+)? \\| Rake 0",
      `Board \\[${C}( ${C}){2,4}\\]`,
      `Seat \\d: ${N}( \\(button\\))?( \\((small|big) blind\\))? (folded (before Flop|on the (Flop|Turn|River))( \\(didn't bet\\))?|collected \\(\\d+\\)|mucked( \\[${C} ${C}\\])?|showed \\[${C} ${C}\\] and (won \\(\\d+\\)|lost) with [A-Za-z, ]+)`,
    ].map((g) => new RegExp(`^${g}$`));
    for (const { input } of hands) {
      for (const line of handToPokerStars(input).split("\r\n")) expect(grammar.some((g) => g.test(line)), line).toBe(true);
    }
  });

  it("見えていない相手の手札は、どこにも書かない", () => {
    for (const { input } of hands) {
      const text = handToPokerStars({ ...input, shownSeats: new Set() });
      for (const s of input.seats) {
        if (s.seatIndex === input.heroSeat) continue;
        expect(text).not.toContain(s.holeCards.map((c) => c.replace("10", "T")).join(" "));
      }
      expect(text).not.toMatch(/: shows |showed/);
    }
  });

  it("書式とぶつかる名前・同じ名前でも、1人ずつ区別できる", () => {
    const { input } = hands[0]!;
    const text = handToPokerStars({ ...input, seats: input.seats.map((s) => ({ ...s, name: "a: [x]\n(button)" })) });
    expect(text).toContain("Seat 1: a xbutton (");
    expect(text).toContain("Seat 2: a xbutton 2 (");
  });

  it("精算が今の規則と合わない古いハンドは、記録の増減どおりに書く", () => {
    const h = hands.find((x) => !x.input.actions.some((a) => a.kind === "fold") && x.input.seats.length === 2)!;
    const [a, b] = h.input.seats as [HandTextInput["seats"][number], HandTextInput["seats"][number]];
    const input = { ...h.input, seats: [{ ...a, resultStackDelta: 100 }, { ...b, resultStackDelta: -100 }] };
    expect(replay(handToPokerStars(input)).stacks.get(a.name)).toBe(a.startingStack + 100);
  });
});
