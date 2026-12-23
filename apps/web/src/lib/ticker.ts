/**
 * 画面に出しっぱなしの動き(残り時間の輪・手番の明滅・点滅カーソル)のための、ただ1つの時計。
 *
 * 発熱対策: CSS の無限アニメーションや requestAnimationFrame は、見た目がほとんど変わらなくても毎秒60〜120回の
 * 描き直しを起こし、そのたびに画面上のガラス(backdrop-filter)も計算し直される。ここに集めると、全部が同じ
 * 瞬間に動くので、描き直しは毎秒 1000 / TICK_MS 回で頭打ちになる。画面が隠れている間は動かさない。
 */
export const TICK_MS = 125;

type Fn = (now: number, tick: number) => void;
const subs = new Set<Fn>();
let timer: ReturnType<typeof setInterval> | null = null;
let count = 0;

export function onTick(fn: Fn): () => void {
  subs.add(fn);
  fn(Date.now(), 0);
  timer ??= setInterval(() => {
    if (document.hidden) return;
    count += 1;
    const now = Date.now();
    subs.forEach((f) => f(now, count));
  }, TICK_MS);
  return () => {
    subs.delete(fn);
    if (subs.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}
