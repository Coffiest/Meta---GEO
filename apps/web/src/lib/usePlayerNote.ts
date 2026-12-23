"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchPlayerNote, savePlayerNote, type PlayerNote, type PlayerNoteColor } from "./playerNotes";

export type NoteStatus = "loading" | "loadFailed" | "idle" | "saving" | "saved" | "failed";

const TYPING_PAUSE_MS = 400;

/**
 * 相手に付けるマーキングとメモ。保存ボタンは無く、入れた瞬間に保存する(オーナー指示 2026-12-23)。
 *  - 色は押した瞬間、メモは打つ手が止まって 0.4 秒後に送る。閉じる・裏に回すときは待たずに送る。
 *  - 送信は1つずつ。送っている間に変わったら、終わってから最新の内容を1回だけ送る(古い内容で上書きしない)。
 *  - 前のメモを読めなかったときは編集させない(空で上書きして消してしまうため)。
 */
export function usePlayerNote(
  accessToken: string | undefined,
  userId: string,
  onSaved?: (userId: string, color: PlayerNoteColor | null) => void,
) {
  const [value, setValue] = useState<PlayerNote>({ color: null, note: "" });
  const [status, setStatus] = useState<NoteStatus>("loading");
  const latest = useRef(value);
  const dirty = useRef(false);
  const sending = useRef(false);
  const mounted = useRef(true);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const token = useRef(accessToken);
  token.current = accessToken;
  const saved = useRef(onSaved);
  saved.current = onSaved;

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    if (sending.current || !dirty.current || !token.current) return;
    sending.current = true;
    if (mounted.current) setStatus("saving");
    let ok = true;
    while (dirty.current && ok) {
      dirty.current = false;
      const { color, note } = latest.current;
      ok = await savePlayerNote(token.current, userId, color, note);
      if (ok) saved.current?.(userId, color);
      else dirty.current = true;
    }
    sending.current = false;
    if (mounted.current) setStatus(ok ? "saved" : "failed");
  }, [userId]);

  const load = useCallback(async () => {
    if (!token.current || !userId) return;
    setStatus("loading");
    const got = await fetchPlayerNote(token.current, userId);
    if (!mounted.current) return;
    if (!got) {
      setStatus("loadFailed");
      return;
    }
    latest.current = { color: got.color, note: got.note };
    setValue(latest.current);
    setStatus("idle");
  }, [userId]);

  // ログインの更新(トークンの差し替え)では読み直さない。打っている途中の文字が消えるため。
  const signedIn = Boolean(accessToken);
  useEffect(() => {
    mounted.current = true;
    if (signedIn) void load();
    const onHide = () => void flush();
    window.addEventListener("pagehide", onHide);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      mounted.current = false;
      window.removeEventListener("pagehide", onHide);
      document.removeEventListener("visibilitychange", onHide);
      void flush();
    };
  }, [signedIn, load, flush]);

  const change = useCallback(
    (next: Partial<PlayerNote>) => {
      latest.current = { ...latest.current, ...next };
      dirty.current = true;
      setValue(latest.current);
      clearTimeout(timer.current);
      if ("color" in next) void flush();
      else timer.current = setTimeout(() => void flush(), TYPING_PAUSE_MS);
    },
    [flush],
  );

  return {
    ...value,
    status,
    editable: signedIn && status !== "loading" && status !== "loadFailed",
    setColor: (color: PlayerNoteColor | null) => change({ color }),
    setNote: (note: string) => change({ note }),
    flush,
    retry: () => void (status === "loadFailed" ? load() : flush()),
  };
}
