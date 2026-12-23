import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { onTick } from "./ticker";

/**
 * トランプの札の動きは、すべてここで作る(オーナー指示 2026-12-23「札が表示されないことを絶対に無くす」)。
 *
 * 以前は framer-motion で「透明 → 不透明」に動かしていて、iPhone でその動きが途中で止まる(または、動きのために
 * 端末が分けて持つ描画面が落ちる)と、配られた札が見えないまま残った。そこで次を守る。
 *  - 札を透明にしない・隠さない。動かすのは位置と大きさだけで、止まっても札は見えている。
 *  - 端末に描画面を分けさせる書き方(CSS のアニメーション・WAAPI・will-change・3D の回転・backface-visibility)を札に使わない。
 *  - 動き終わったら、付けたスタイルを必ず外す。画面の描き直しが止まっていても、時間が来たら外す。
 */
const easeOut = (t: number) => 1 - (1 - t) ** 3;

/** p(0→1)に合わせて el を動かす。終わり・中断で transform を外す。返り値は中断の関数。 */
export function runCardMotion(el: HTMLElement, opts: { delay: number; duration: number; frame: (p: number) => string }): () => void {
  const start = performance.now() + opts.delay * 1000;
  const ms = opts.duration * 1000;
  let raf = 0;
  const finish = () => {
    cancelAnimationFrame(raf);
    clearTimeout(guard);
    el.style.transform = "";
  };
  const step = () => {
    const p = Math.max(0, (performance.now() - start) / ms);
    if (p >= 1) return finish();
    el.style.transform = opts.frame(p);
    raf = requestAnimationFrame(step);
  };
  const guard = setTimeout(finish, opts.delay * 1000 + ms + 80);
  step();
  return finish;
}

const useIsoLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 配られた札が、少し上から収まる動き。 */
export function useDealIn(delay: number): RefObject<HTMLDivElement> {
  const ref = useRef<HTMLDivElement>(null);
  useIsoLayoutEffect(() => {
    if (!ref.current || reducedMotion()) return;
    return runCardMotion(ref.current, {
      delay,
      duration: 0.22,
      frame: (p) => {
        const rest = 1 - easeOut(p);
        return `translateY(${(-8 * rest).toFixed(2)}px) scale(${(1 - 0.15 * rest).toFixed(3)})`;
      },
    });
    // 置かれたときに1回だけ。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return ref;
}

/** オールイン中の手札の小刻みな震え。共通の時計(毎秒8回)で 1px ずつ動かす。 */
const TREMBLE = ["translate(0,0)", "translate(-1px,1px)", "translate(1px,-1px)", "translate(-1px,-1px)"];
export function useTremble(active: boolean): RefObject<HTMLDivElement> {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!active || !el || reducedMotion()) return;
    const stop = onTick((_, tick) => {
      el.style.transform = TREMBLE[tick % TREMBLE.length]!;
    });
    return () => {
      stop();
      el.style.transform = "";
    };
  }, [active]);
  return ref;
}
