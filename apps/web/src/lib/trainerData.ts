import type { TrainerData } from "./trainer";

/** 特訓と棋譜解析のレンジが使う解の木(`public/trainer/<スタック>.json`)。読めなかったときは覚えず、次に読み直す。 */
const cache = new Map<number, Promise<TrainerData | null>>();

export function loadTrainerData(stack: number): Promise<TrainerData | null> {
  let p = cache.get(stack);
  if (!p) {
    p = fetch(`/trainer/${stack}.json`)
      .then((r) => (r.ok ? (r.json() as Promise<TrainerData>) : null))
      .catch(() => null)
      .then((d) => {
        if (!d) cache.delete(stack);
        return d;
      });
    cache.set(stack, p);
  }
  return p;
}
