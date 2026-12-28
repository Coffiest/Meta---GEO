/**
 * 自動の席の個性(オーナー指示 2026-12-28)。
 *
 * 以前の「打ち方の型と癖」(わざと弱くする上書き)は廃止した。全員が同じ基準でいちばん良い手を打ち、
 * 個性は「良い手が2つ以上あるときに、どちらへ寄るか」と「考える速さ」だけで出す。
 * 大会ごとに引き直し、大会の間は変えない。通信内容・画面には一切出さない。
 */
export interface BotPersona {
  /** 1〜100。大きいほど、どれでもよい場面で攻める手を選ぶ。 */
  dial: number;
  /** 考える速さ(標準正規分布。プラスほどゆっくり)。 */
  pace: number;
}

/** 標準正規分布の乱数(ボックス=ミュラー法)。 */
export const gaussian = (rand: () => number): number => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());

export function randomPersona(rand: () => number = Math.random): BotPersona {
  return { dial: 1 + Math.floor(rand() * 100), pace: gaussian(rand) };
}

/** 弱気 → 強気の順。 */
const BOLDNESS = (bucket: string) => (bucket === "fold" ? 0 : bucket === "check" || bucket === "call" ? 1 : bucket === "allIn" ? 3 : 2);

/**
 * 混合戦略(どれを選んでもよい場面)から、乱数の値で1つ選ぶ。弱気な手から順に頻度を積み、`dial` が入った所の手にする。
 * 頻度が同じ3択なら 1〜33 = コール、34〜66 = レイズ、67〜100 = オールイン。
 * 人によって乱数が違うので、全員を合わせると元の頻度どおりになる。
 */
export function pickByDial<T extends { bucket: string; frequency: number }>(options: readonly T[], dial: number): T | null {
  const list = options.filter((o) => o.frequency > 0).sort((a, b) => BOLDNESS(a.bucket) - BOLDNESS(b.bucket));
  const total = list.reduce((s, o) => s + o.frequency, 0);
  let left = ((dial - 0.5) / 100) * total;
  for (const o of list) if ((left -= o.frequency) <= 0) return o;
  return list[list.length - 1] ?? null;
}
