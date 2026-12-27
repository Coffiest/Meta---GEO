"use client";

import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

/**
 * アプリを裏に回している間に、iPhone がページを捨てることがある。戻るとページは読み込み直されるので、
 * いま開いている画面を `sessionStorage` に写しておき、読み込み直した最初の表示でだけ元に戻す(オーナー指示 2026-12-27)。
 *  - アプリを完全に終了すると `sessionStorage` は消えるので、次はホームから始まる。
 *  - 画面を閉じた・別の画面へ移ったときは、その部品が外れるときに写しも消す(次に開いたときは最初から)。
 */
const KEY = "pokerart.screen.v1";
const here = () => window.location.pathname + window.location.search;

function readSaved(): Map<string, unknown> {
  if (typeof window === "undefined") return new Map();
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null") as { url: string; values: Record<string, unknown> } | null;
    // リンクなどで別の画面を開いたときは、元に戻さない。
    return saved?.url === here() ? new Map(Object.entries(saved.values)) : new Map();
  } catch {
    return new Map();
  }
}

const restored = readSaved();
const current = new Map<string, unknown>();

/** まだ元に戻していない値も一緒に残す(読み込みの途中でもう一度読み込み直されても失わない)。 */
function write(): void {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ url: here(), values: Object.fromEntries([...restored, ...current]) }));
  } catch {
    // 残せなくても、画面は続けて使える
  }
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && current.size > 0) write();
  });
}

/** 読み込み直しで元に戻す値があるか(まだ使っていないものだけ)。 */
export const hasKept = (key: string): boolean => restored.has(key);

/**
 * `useState` と同じ。読み込み直しても値が残る。値は JSON にできるものだけ。
 * サーバーでも描かれる場所では使わない(最初の表示が食い違う)。対象ごとに違う値は、キーに id を入れる。
 */
export function useKeptState<T>(key: string, initial: T | (() => T)): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => (restored.has(key) ? (restored.get(key) as T) : initial instanceof Function ? initial() : initial));
  useEffect(() => {
    restored.delete(key);
    current.set(key, value);
    write();
  }, [key, value]);
  useEffect(
    () => () => {
      current.delete(key);
      write();
    },
    [key],
  );
  return [value, setValue];
}
