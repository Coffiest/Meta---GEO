"use client";

import { useEffect, useState } from "react";
import { PresenceContext } from "framer-motion";
import { Icon } from "@/components/Icon";
import { SheetBody, SheetHeader } from "@/components/ui/Modal";
import { useDrills, type DrillSpot } from "@/lib/drills";
import { TRAINER_POSITIONS, TRAINER_STACKS, type TrainerPosition, type TrainerStack } from "@/lib/trainer";
import { TrainerPlayer } from "./TrainerPlayer";
import { loadTrainerSession, type TrainerSession } from "./trainerSession";

/**
 * 特訓(プリフロップの練習モード)。レッスンタブの中の「特訓」。
 * 8人卓・トーナメント・アンティあり。ソルバーの解と比べて採点し、得点と期待値の損を出す。
 */
export type TrainerSettings = {
  /** normal=ランダムに配る / miss=過去にミスした場面だけ / favorite=お気に入りの場面だけ。 */
  mode: "normal" | "miss" | "favorite";
  /** 際どい問題。ONだと、最良の行動と次点の行動の期待値が近い(判断の難しい)手だけを配る。 */
  closeOnly: boolean;
  /** 相手の行動の選び方。frequency=解の頻度どおり / top=いちばん多い行動。 */
  villain: "frequency" | "top";
  pause: "never" | "mistake" | "always";
  speed: "normal" | "fast" | "turbo";
  rng: "off" | "low" | "high";
  hands: number;
  stacks: TrainerStack[];
  positions: TrainerPosition[];
};

export const DEFAULT_TRAINER_SETTINGS: TrainerSettings = {
  mode: "normal",
  closeOnly: false,
  villain: "frequency",
  pause: "mistake",
  speed: "turbo",
  rng: "high",
  hands: 200,
  stacks: [...TRAINER_STACKS],
  positions: [...TRAINER_POSITIONS],
};

const MODES = [
  { v: "normal", label: "通常" },
  { v: "miss", label: "過去にミスしたハンド" },
  { v: "favorite", label: "お気に入りしたハンド" },
] as const;

const TITLE = "プリフロップ特訓";
const ABOUT = "8人卓のトーナメント(アンティあり)。ソルバーの解と比べて、1手ごとに判定し、得点と期待値の損を出す。";

const KEY = "pokerart.trainer.settings.v1";

export function loadTrainerSettings(): TrainerSettings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = { ...DEFAULT_TRAINER_SETTINGS, ...(JSON.parse(raw) as Partial<TrainerSettings>) };
      return MODES.some((m) => m.v === s.mode) ? s : { ...s, mode: "normal" }; // 以前の「ストリート」
    }
  } catch {
    // 読めなければ既定値
  }
  return DEFAULT_TRAINER_SETTINGS;
}

function Segment<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { v: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 px-3 py-2.5">
      <span className="shrink-0 text-[13px] font-bold text-fg-2">{label}</span>
      <div className="flex gap-1 rounded-xl bg-white/[0.05] p-0.5">
        {options.map((o) => (
          <button
            key={o.v}
            type="button"
            onClick={() => onChange(o.v)}
            className={`pressable rounded-[10px] px-2.5 py-1.5 text-[12px] font-bold ${
              value === o.v ? "bg-fg text-ink" : "text-fg-2"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Chips<T extends string | number>({
  label,
  all,
  value,
  onChange,
  fmt,
}: {
  label: string;
  all: readonly T[];
  value: T[];
  onChange: (v: T[]) => void;
  fmt: (v: T) => string;
}) {
  return (
    <div className="px-3 py-2.5">
      <span className="text-[13px] font-bold text-fg-2">{label}</span>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {all.map((v) => {
          const on = value.includes(v);
          return (
            <button
              key={String(v)}
              type="button"
              onClick={() => {
                const next = on ? value.filter((x) => x !== v) : [...value, v];
                if (next.length > 0) onChange(all.filter((x) => next.includes(x)));
              }}
              className={`glass-btn pressable rounded-full px-3 py-1.5 text-[12px] font-bold tabular-nums ${
                on ? "bg-fg text-ink" : "bg-white/[0.05] text-fg-3"
              }`}
            >
              {fmt(v)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * 設定してからはじめる画面。レッスンの「特訓」と、ホームのボタンから出るシート(`sheet`)で同じものを使う。
 * はじめるボタンは、どちらもスクロールせずに押せる場所に置く(タブは一番上、シートは下に固定)。
 */
export function TrainerTab({ accessToken, sheet = false }: { accessToken: string | undefined; sheet?: boolean }) {
  const [s, setS] = useState<TrainerSettings>(DEFAULT_TRAINER_SETTINGS);
  const [playing, setPlaying] = useState(false);
  const [deck, setDeck] = useState<DrillSpot[] | undefined>(undefined);
  const { favorites, misses } = useDrills(accessToken);
  const normal = s.mode === "normal";
  const listOf = (m: TrainerSettings["mode"]) => (m === "miss" ? misses : m === "favorite" ? favorites : null);
  const count = listOf(s.mode)?.length ?? 0;
  const ready = normal || count > 0;
  const [resume, setResume] = useState<TrainerSession | null>(null);
  useEffect(() => {
    // 途中の特訓が残っていれば、その設定で続きから。
    const saved = loadTrainerSession();
    if (saved) {
      setS(saved.settings);
      setResume(saved);
      setPlaying(true);
    } else setS(loadTrainerSettings());
  }, []);
  const update = (p: Partial<TrainerSettings>) => {
    const next = { ...s, ...p };
    setS(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // 保存できなくても続ける
    }
  };

  const start = (
      <button
        type="button"
        disabled={!ready}
        onClick={() => {
          setDeck(listOf(s.mode) ?? undefined);
          setPlaying(true);
        }}
        className={`glass-btn pressable-lg flex h-14 w-full items-center justify-center gap-2 rounded-2xl text-[16px] font-black ${
          ready ? "bg-accent text-on-accent shadow-glow" : "bg-white/[0.05] text-fg-3"
        }`}
      >
        <Icon name="play" className="h-5 w-5" />
        {ready ? "特訓をはじめる" : !accessToken ? "ログインすると使える" : listOf(s.mode) === null ? "読み込み中…" : "まだありません"}
      </button>
  );
  const settings = (
      <div className="overflow-hidden rounded-2xl glass-panel shadow-e1 [&>*+*]:border-t [&>*+*]:border-white/[0.07]">
        <div role="radiogroup" aria-label="ゲームモード" className="px-3 py-2.5">
          <span className="text-[13px] font-bold text-fg-2">ゲームモード</span>
          <div className="mt-2 grid gap-1 rounded-xl bg-white/[0.05] p-0.5">
            {MODES.map((m) => {
              const on = s.mode === m.v;
              const list = listOf(m.v);
              return (
                <button
                  key={m.v}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => update({ mode: m.v })}
                  className={`pressable flex h-11 items-center justify-between rounded-[10px] px-3 text-left text-[13px] font-bold ${on ? "bg-fg text-ink" : "text-fg-2"}`}
                >
                  {m.label}
                  {list && <span className="tabular-nums">{list.length}</span>}
                </button>
              );
            })}
          </div>
          {!normal && (
            <p className="mt-1.5 text-[11px] leading-relaxed text-fg-3">
              {s.mode === "miss"
                ? "緩手・悪手・大悪手になった場面だけを、ランダムに1回ずつ出し、全部解いたら終わる。続けて2回正解すると外れる。"
                : "星を付けた場面だけを、ランダムに1回ずつ出し、全部解いたら終わる。"}
            </p>
          )}
        </div>
        {normal && (
        <div className="px-3 py-2.5">
          <div className="flex items-center justify-between gap-3">
            <span className="shrink-0 text-[13px] font-bold text-fg-2">際どい問題</span>
            <div className="flex gap-1 rounded-xl bg-white/[0.05] p-0.5">
              {([
                { v: false, label: "OFF" },
                { v: true, label: "ON" },
              ] as const).map((o) => (
                <button
                  key={String(o.v)}
                  type="button"
                  onClick={() => update({ closeOnly: o.v })}
                  className={`pressable rounded-[10px] px-2.5 py-1.5 text-[12px] font-bold ${
                    s.closeOnly === o.v ? "bg-fg text-ink" : "text-fg-2"
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
          <p className="mt-1.5 text-[11px] leading-relaxed text-fg-3">
            最良と次点の行動の期待値が近い、判断の難しい手だけを配る。
          </p>
        </div>
        )}
        {normal && <Segment
          label="相手の行動"
          value={s.villain}
          options={[
            { v: "frequency", label: "頻度どおり" },
            { v: "top", label: "最多の行動" },
          ]}
          onChange={(v) => update({ villain: v })}
        />}
        <Segment
          label="一時停止"
          value={s.pause}
          options={[
            { v: "never", label: "しない" },
            { v: "mistake", label: "ミス" },
            { v: "always", label: "毎回" },
          ]}
          onChange={(v) => update({ pause: v })}
        />
        <Segment
          label="ゲーム速度"
          value={s.speed}
          options={[
            { v: "normal", label: "普通" },
            { v: "fast", label: "速い" },
            { v: "turbo", label: "ターボ" },
          ]}
          onChange={(v) => update({ speed: v })}
        />
        <Segment
          label="乱数"
          value={s.rng}
          options={[
            { v: "off", label: "なし" },
            { v: "low", label: "低" },
            { v: "high", label: "高" },
          ]}
          onChange={(v) => update({ rng: v })}
        />
        {normal && (
        <div className="flex items-center justify-between gap-3 px-3 py-2.5">
          <span className="text-[13px] font-bold text-fg-2">ハンド数</span>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={2000}
            value={s.hands}
            onChange={(e) => update({ hands: Math.max(1, Math.min(2000, Number(e.target.value) || 200)) })}
            className="w-24 rounded-xl bg-white/[0.05] px-3 py-1.5 text-right text-[14px] font-bold tabular-nums text-fg outline-none"
          />
        </div>
        )}
        {normal && <Chips label="スタック(bb)" all={TRAINER_STACKS} value={s.stacks} onChange={(v) => update({ stacks: v })} fmt={(v) => `${v}`} />}
        {normal && <Chips label="自分のポジション" all={TRAINER_POSITIONS} value={s.positions} onChange={(v) => update({ positions: v })} fmt={(v) => v} />}
      </div>
  );
  const player = playing && (
        <TrainerPlayer
          settings={s}
          accessToken={accessToken}
          saved={resume}
          deck={deck}
          onClose={() => {
            setPlaying(false);
            setResume(null);
          }}
        />
  );

  if (sheet) {
    return (
      <>
        <SheetHeader title={TITLE} subtitle={ABOUT} />
        <SheetBody className="px-5 pb-4">{settings}</SheetBody>
        <div className="shrink-0 px-5 pb-[max(env(safe-area-inset-bottom),16px)] pt-3">{start}</div>
        {/* 卓の中の動きを、シートの「消え終わった」の判定に混ぜない(すぐ閉じると、見えないシートが残った)。 */}
        <PresenceContext.Provider value={null}>{player}</PresenceContext.Provider>
      </>
    );
  }
  return (
    <div className="space-y-4">
      {start}
      <div className="glass-panel rounded-3xl px-4 py-3.5">
        <p className="text-[16px] font-black tracking-tight text-fg">{TITLE}</p>
        <p className="mt-1 text-[12px] leading-relaxed text-fg-2">{ABOUT}</p>
      </div>
      {settings}
      {player}
    </div>
  );
}
