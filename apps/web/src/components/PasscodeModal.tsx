"use client";

import { AlertDialog } from "@/components/ui/Modal";
import { useState } from "react";
import { motion } from "framer-motion";
import { Icon } from "./Icon";

/**
 * 4桁パスコード入力モーダル(GEO近日公開画面の隠しゲートと同じ意匠)。
 *
 * **答えは画面に持たない。** 照合はサーバーだけで行う(`verify`)。以前は正解を画面のコードに平文で持っていたため、
 * 配信される JS から誰でも読めた。`verify` を渡さなければ、入力をそのまま onSuccess に渡す(サーバー側で判定する手続き向け)。
 */
export function PasscodeModal({
  title,
  verify,
  onSuccess,
  onClose,
}: {
  title: string;
  /** サーバーで答え合わせする。true なら onSuccess。 */
  verify?: (code: string) => Promise<boolean>;
  onSuccess: (code: string) => void;
  onClose: () => void;
}) {
  const [code, setCode] = useState("");
  const [wrong, setWrong] = useState(false);
  const [checking, setChecking] = useState(false);

  async function submitCode(next: string) {
    if (next.length < 4) return;
    if (!verify) {
      onSuccess(next);
      return;
    }
    setChecking(true);
    const ok = await verify(next).catch(() => false);
    setChecking(false);
    if (ok) {
      onSuccess(next);
      return;
    }
    setWrong(true);
    setTimeout(() => {
      setWrong(false);
      setCode("");
    }, 500);
  }

  function pushDigit(d: string) {
    if (code.length >= 4 || checking) return;
    const next = code + d;
    setCode(next);
    if (next.length === 4) void submitCode(next);
  }

  return (
    <AlertDialog onClose={onClose} label={title}>
      <div className="px-2 pb-2 pt-3">
        <p className="text-center text-[17px] font-bold tracking-[-0.01em] text-fg">{title}</p>

        <motion.div
          animate={wrong ? { x: [0, -10, 10, -8, 8, 0] } : { x: 0 }}
          transition={{ duration: 0.5 }}
          className="mt-5 flex justify-center gap-3"
        >
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              className={`h-3.5 w-3.5 rounded-full border ${
                wrong ? "border-crimson-500 bg-crimson-500" : code.length > i ? "border-fg bg-fg" : "border-fg-3 bg-transparent"
              }`}
            />
          ))}
        </motion.div>

        <div className="mt-6 grid grid-cols-3 justify-items-center gap-x-4 gap-y-3">
          {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((d) => (
            <button
              key={d}
              onClick={() => pushDigit(d)}
              className="glass-btn h-[68px] w-[68px] cursor-pointer bg-white/[0.12] text-[26px] font-semibold text-fg"
            >
              {d}
            </button>
          ))}
          <button
            onClick={onClose}
            className="pressable h-[68px] w-[68px] cursor-pointer text-[14px] font-semibold text-fg"
          >
            閉じる
          </button>
          <button
            onClick={() => pushDigit("0")}
            className="glass-btn h-[68px] w-[68px] cursor-pointer bg-white/[0.12] text-[26px] font-semibold text-fg"
          >
            0
          </button>
          <button
            onClick={() => setCode((c) => c.slice(0, -1))}
            aria-label="1文字削除"
            className="pressable flex h-[68px] w-[68px] cursor-pointer items-center justify-center text-fg"
          >
            <Icon name="backspace" className="h-6 w-6" />
          </button>
        </div>
      </div>
    </AlertDialog>
  );
}
