"use client";

import { useKeptState } from "@/lib/keptState";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icon";
import { fetchRedoList, type RedoMode } from "@/lib/redo";
import { RedoPlayer } from "./RedoPlayer";

/** 履歴の「ハンド」の一番上に置く、解き直しのボタン(オーナー指示 2026-12-26)。出すものが無ければ薄くする。 */
export function RedoButton({ mode, accessToken, version }: { mode: RedoMode; accessToken: string; /** 変わったら数え直す(お気に入りの数など)。 */ version: number }) {
  const [list, setList] = useState<{ handIds: string[]; limited: boolean } | null | "failed">(null);
  const [deck, setDeck] = useKeptState<string[] | null>(`redo.deck:${mode}`, null);
  const playing = deck !== null;
  useEffect(() => {
    if (playing) return;
    let alive = true;
    setList(null);
    void fetchRedoList(accessToken, mode).then((l) => alive && setList(l ?? "failed"));
    return () => {
      alive = false;
    };
  }, [accessToken, mode, version, playing]);
  const got = list === "failed" ? null : list;
  const count = got?.handIds.length ?? 0;
  const name = mode === "blunder" ? "大悪手のみを解き直す" : "お気に入りを解き直す";
  return (
    <div className="mb-3">
      <button
        type="button"
        disabled={count === 0}
        onClick={() => got && setDeck(got.handIds)}
        className={`glass-btn pressable-lg flex h-14 w-full items-center justify-center gap-2 text-[16px] font-black ${
          count > 0 ? "bg-accent text-on-accent" : "bg-white/[0.05] text-fg-3"
        }`}
      >
        <Icon name="play" className="h-5 w-5" />
        {count > 0 ? `${name}(${count})` : got ? `${name}: まだありません` : list === "failed" ? "読み込めませんでした" : name}
      </button>
      {got?.limited && (
        <p className="mt-1.5 px-1 text-[11px] leading-relaxed text-fg-3">無料プランでは、棋譜解析を開いたトーナメントのハンドだけを解き直せる。</p>
      )}
      {deck && <RedoPlayer handIds={deck} mode={mode} accessToken={accessToken} onClose={() => setDeck(null)} />}
    </div>
  );
}
