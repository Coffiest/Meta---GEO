"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { motion, useDragControls, useIsPresent, useReducedMotion, type PanInfo } from "framer-motion";
import { FADE, SPRING_MOVE, SPRING_SNAPPY, project } from "@/lib/motion";
import { Icon } from "../Icon";

/**
 * アプリのポップアップはすべてこのファイルの部品で作る(オーナー指示 2026-12-23。iOS のシート・アラートと同じ作り)。
 *   Sheet       … 下から出るシート。つまみか見出しをつかんで下へ引く・外を押す・×・Esc で閉じる。
 *   AlertDialog … 画面中央の小さい確認。はい/いいえを選ばせるときだけ使う。
 *   Popover     … 押したボタンから出る吹き出し。外を押す・Esc で閉じる。
 * どれも AnimatePresence の中に置く(閉じる動きのため)。画面の一番外側に描くので、
 * 動いている画面の中から開いても位置がずれない。素材は globals.css の `.glass-sheet`。
 */

const SheetContext = createContext<{ onClose?: () => void; startDrag: (e: PointerEvent) => void }>({ startDrag: () => {} });

/** 開いたら中へフォーカスを移し、閉じたら元のボタンへ戻す。Esc でも閉じる(いちばん手前の1枚だけ)。 */
const stack: symbol[] = [];
function useDialogBehavior(onClose?: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const id = Symbol();
    stack.push(id);
    const before = document.activeElement as HTMLElement | null;
    if (!ref.current?.contains(before)) ref.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && stack[stack.length - 1] === id) closeRef.current?.();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      stack.splice(stack.indexOf(id), 1);
      before?.focus?.({ preventScroll: true });
    };
  }, []);
  return ref;
}

function Scrim({ onClose, z, className, children }: { onClose?: () => void; z: string; className: string; children: ReactNode }) {
  // 閉じる動きの間は、下の画面をすぐ触れるようにする。
  const present = useIsPresent();
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className={`fixed inset-0 flex justify-center ${z} ${className} ${present ? "" : "pointer-events-none"}`} onClick={(e) => e.stopPropagation()}>
      <motion.div
        aria-hidden
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={FADE}
        onClick={onClose}
        className="absolute inset-0 touch-none bg-black/50"
      />
      {children}
    </div>,
    document.body,
  );
}

export function Sheet({
  onClose,
  label,
  children,
  size = "auto",
  z = "z-50",
  className = "",
}: {
  /** 渡さないと、外を押しても引いても閉じない(必ず選ばせるとき)。 */
  onClose?: () => void;
  label: string;
  children: ReactNode;
  /** auto = 中身の高さで、画面の端から浮く。large = ほぼ全画面で、下端に付く。 */
  size?: "auto" | "large";
  z?: string;
  className?: string;
}) {
  const reduce = useReducedMotion();
  const controls = useDragControls();
  const ref = useDialogBehavior(onClose);
  const large = size === "large";

  const onDragEnd = (_: unknown, info: PanInfo) => {
    const h = ref.current?.offsetHeight ?? 400;
    // 離した位置ではなく、勢いが向かう先で決める。上へ払ったときは閉じない。
    if (info.velocity.y >= 0 && info.offset.y + project(info.velocity.y, 0.99) > h * 0.4) onClose?.();
  };
  const hidden = reduce ? { opacity: 0 } : { y: "110%" };

  return (
    <Scrim
      onClose={onClose}
      z={z}
      className={large ? "items-end" : "items-end px-2 pb-[max(env(safe-area-inset-bottom),8px)] sm:items-center"}
    >
      <motion.div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        initial={hidden}
        animate={reduce ? { opacity: 1 } : { y: 0 }}
        exit={hidden}
        transition={reduce ? FADE : SPRING_MOVE}
        drag={onClose ? "y" : false}
        dragListener={false}
        dragControls={controls}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0.04, bottom: 1 }}
        onDragEnd={onDragEnd}
        className={`glass-sheet relative flex w-full flex-col overflow-hidden outline-none ${
          large ? "h-[94dvh] max-w-xl rounded-t-[36px]" : "max-h-[88dvh] max-w-md rounded-[36px]"
        } ${className}`}
      >
        <SheetContext.Provider value={{ onClose, startDrag: (e) => onClose && controls.start(e) }}>
          <div
            onPointerDown={(e) => onClose && controls.start(e)}
            className={`flex h-5 shrink-0 touch-none items-center justify-center ${onClose ? "cursor-grab active:cursor-grabbing" : ""}`}
          >
            {onClose && <span aria-hidden className="h-[5px] w-9 rounded-full bg-white/30" />}
          </div>
          {children}
        </SheetContext.Provider>
      </motion.div>
    </Scrim>
  );
}

/** シートの見出し。ここをつかんでも引き下げられる。右端に丸い×。 */
export function SheetHeader({
  title,
  eyebrow,
  subtitle,
  leading,
  onBack,
  trailing,
}: {
  title?: ReactNode;
  eyebrow?: ReactNode;
  subtitle?: ReactNode;
  leading?: ReactNode;
  onBack?: () => void;
  trailing?: ReactNode;
}) {
  const { onClose, startDrag } = useContext(SheetContext);
  return (
    <div onPointerDown={startDrag} className="relative z-10 flex shrink-0 touch-none items-center gap-3 px-5 pb-3 pt-1">
      {onBack && (
        <CircleButton icon="chevron-left" label="戻る" onClick={onBack} />
      )}
      {leading}
      <div className="min-w-0 flex-1">
        {eyebrow && <p className="truncate text-[12px] font-semibold text-fg-2">{eyebrow}</p>}
        {title && <h2 className="text-[20px] font-bold leading-tight tracking-[-0.02em] text-fg">{title}</h2>}
        {subtitle && <p className="mt-0.5 text-[12px] leading-snug text-fg-2">{subtitle}</p>}
      </div>
      {trailing}
      {onClose && <CircleButton icon="close" label="閉じる" onClick={onClose} />}
    </div>
  );
}

function CircleButton({ icon, label, onClick }: { icon: "close" | "chevron-left"; label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      onPointerDown={(e) => e.stopPropagation()}
      aria-label={label}
      className="glass-btn flex h-9 w-9 shrink-0 items-center justify-center bg-white/[0.12] text-fg before:absolute before:-inset-1 before:content-['']"
    >
      <Icon name={icon} className="h-[18px] w-[18px]" />
    </button>
  );
}

/** シートの中身。長ければここだけがスクロールする。 */
export function SheetBody({ children, className = "px-5 pb-5" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`min-h-0 flex-1 overflow-y-auto overscroll-contain ${className}`}>
      {children}
    </div>
  );
}

/** 画面中央の小さい確認。大きさは iOS のアラートと同じ 300px。 */
export function AlertDialog({
  onClose,
  label,
  title,
  message,
  children,
  actions,
  z = "z-[60]",
}: {
  onClose?: () => void;
  label: string;
  title?: ReactNode;
  message?: ReactNode;
  children?: ReactNode;
  actions?: { label: ReactNode; onClick: () => void; tone?: "plain" | "accent" | "danger" }[];
  z?: string;
}) {
  const reduce = useReducedMotion();
  const ref = useDialogBehavior(onClose);
  const TONE = {
    plain: "bg-white/[0.12] text-fg",
    accent: "bg-accent text-on-accent",
    danger: "bg-crimson-500/20 text-crimson-300",
  };
  return (
    <Scrim onClose={onClose} z={z} className="items-center px-6">
      <motion.div
        ref={ref}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-label={label}
        initial={{ opacity: 0, scale: reduce ? 1 : 1.12 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0 }}
        transition={reduce ? FADE : SPRING_SNAPPY}
        className="glass-sheet relative w-full max-w-[300px] rounded-[34px] p-3.5 outline-none"
      >
        {(title || message) && (
          <div className="px-2.5 pb-4 pt-2">
            {title && <p className="text-[17px] font-bold leading-snug tracking-[-0.01em] text-fg">{title}</p>}
            {message && <p className={`text-[14px] leading-relaxed ${title ? "mt-1.5 text-fg-2" : "text-fg"}`}>{message}</p>}
          </div>
        )}
        {children}
        {actions && (
          <div className={`grid gap-2 ${actions.length === 2 ? "grid-cols-2" : "grid-cols-1"}`}>
            {actions.map((a, i) => (
              <button
                key={i}
                type="button"
                onClick={a.onClick}
                className={`glass-btn flex h-12 items-center justify-center px-3 text-[15px] font-bold ${TONE[a.tone ?? "plain"]}`}
              >
                {a.label}
              </button>
            ))}
          </div>
        )}
      </motion.div>
    </Scrim>
  );
}

/** 押したボタンの下に出る吹き出し(iOS のポップオーバー)。しっぽがボタンを指し、そこから広がる。 */
export function Popover({ anchor, onClose, label, children }: { anchor: RefObject<HTMLElement>; onClose: () => void; label: string; children: ReactNode }) {
  const reduce = useReducedMotion();
  const ref = useDialogBehavior(onClose);
  const [box, setBox] = useState<{ top: number; left: number; width: number; height: number; tail: number } | null>(null);
  useLayoutEffect(() => {
    const vv = window.visualViewport;
    const place = () => {
      const r = anchor.current?.getBoundingClientRect();
      if (!r) return;
      const screen = document.documentElement.clientWidth;
      const width = Math.min(372, screen - 16);
      const center = r.left + r.width / 2;
      const left = Math.max(8, Math.min(screen - width - 8, center - width * 0.72));
      const top = r.bottom + 12;
      // キーボードが出ている間は、その上に収まる高さにする。
      const visible = vv ? vv.height + vv.offsetTop : window.innerHeight;
      setBox({ top, left, width, height: Math.min(600, visible - top - 10), tail: center - left });
    };
    place();
    window.addEventListener("resize", place);
    vv?.addEventListener("resize", place);
    return () => {
      window.removeEventListener("resize", place);
      vv?.removeEventListener("resize", place);
    };
  }, [anchor]);
  const small = { opacity: 0, scale: reduce ? 1 : 0.4 };
  return (
    <Scrim onClose={onClose} z="z-40" className="">
      <motion.div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        initial={small}
        animate={box ? { opacity: 1, scale: 1 } : small}
        exit={small}
        transition={reduce ? FADE : SPRING_SNAPPY}
        style={box ? { top: box.top, left: box.left, width: box.width, transformOrigin: `${box.tail}px -8px` } : { top: 0, left: 0 }}
        className="absolute focus-visible:!outline-none"
      >
        <svg aria-hidden viewBox="0 0 24 10" className="absolute -top-[9.5px] h-[10px] w-[24px] -translate-x-1/2" style={{ left: box?.tail }}>
          <path d="M0 10C7 10 9 1 12 1s5 9 12 9z" className="fill-ink/[0.84]" />
          <path d="M0 10C7 10 9 1 12 1s5 9 12 9" fill="none" className="stroke-fg/40" strokeWidth="0.8" />
        </svg>
        <div className="glass-sheet flex flex-col overflow-hidden rounded-[28px]" style={{ maxHeight: box?.height }}>
          {children}
        </div>
      </motion.div>
    </Scrim>
  );
}
