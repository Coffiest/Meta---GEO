"use client";

import { useKeptState } from "@/lib/keptState";
import { Sheet, SheetBody, SheetHeader } from "@/components/ui/Modal";
import { SegmentedTabs } from "@/components/ui/SegmentedTabs";
import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CURRICULUM, type Lesson } from "@/data/lessons";
import { REVIEW_SPEAKER } from "@/data/reviewSpeaker";
import { fetchLessonOverview, startLesson, type LessonOverview } from "@/lib/lessonApi";
import { SPRING_MOVE } from "@/lib/motion";
import { usePricingSheet } from "@/components/PricingSheet";
import { Icon } from "@/components/Icon";
import { LessonPlayer } from "./LessonPlayer";
import { TrainerTab } from "./TrainerTab";
import { loadTrainerSession } from "./trainerSession";

/**
 * Lesson タブ(バリィ先生のレッスン。chess.com の Lessons を参考。オーナー確定)。
 * - 好きなレッスンを選べる。終えたレッスンにはチェックと星(一発で正解した数)。上に全体の進み具合の帯。
 * - 無料・シルバーは1日3レッスン(開始した時に数える。同じ日のやり直しは数えない)。ゴールド以上は無制限。
 * - 中身がまだ無いレッスンは「準備中」で押せない。ログインが必要。
 */
/** レッスンタブ: 上のタブで「学ぶ」(レッスン)と「特訓」(プリフロップの練習モード)を切り替える。 */
export function LessonTab({ accessToken }: { accessToken: string | undefined }) {
  const [sub, setSub] = useKeptState<"learn" | "train">("lesson.sub", "learn");
  // 途中の特訓が残っていれば「特訓」を開いて続きから(アプリを裏に回して戻ったとき)。
  useEffect(() => {
    if (loadTrainerSession()) setSub("train");
  }, []);
  return (
    <div>
      <SegmentedTabs
        className="mb-4"
        ariaLabel="学ぶ・特訓"
        items={[
          { key: "learn", label: "学ぶ" },
          { key: "train", label: "特訓" },
        ]}
        value={sub}
        onChange={setSub}
      />
      {sub === "learn" ? <LessonLearn accessToken={accessToken} /> : <TrainerTab accessToken={accessToken} />}
    </div>
  );
}

/** 一覧のまとまり。1つしか無い章は見出しがレッスン名の繰り返しになるので、見出しを付けず、続いていれば1枚にまとめる。 */
const groups = CURRICULUM.reduce<{ title: string | null; lessons: Lesson[] }[]>((out, s) => {
  const last = out[out.length - 1];
  if (s.lessons.length > 1) out.push({ title: s.title.replace(/^\d+\.\s*/, ""), lessons: s.lessons });
  else if (last && last.title === null) last.lessons = [...last.lessons, ...s.lessons];
  else out.push({ title: null, lessons: s.lessons });
  return out;
}, []);

function LessonLearn({ accessToken }: { accessToken: string | undefined }) {
  const [overview, setOverview] = useState<LessonOverview | null>(null);
  const [playingId, setPlayingId] = useKeptState<string | null>("lesson.playing", null);
  const playing = playingId ? CURRICULUM.flatMap((s) => s.lessons).find((l) => l.id === playingId) : undefined;
  const [limitOpen, setLimitOpen] = useState(false);
  const { openPricing } = usePricingSheet();

  const reload = useCallback(() => {
    if (!accessToken) return;
    void fetchLessonOverview(accessToken).then((o) => o && setOverview(o));
  }, [accessToken]);
  useEffect(reload, [reload]);

  if (!accessToken) {
    return <p className="py-10 text-center text-[13px] text-fg-2">レッスンを受けるにはログインしてね。</p>;
  }

  const progress = new Map((overview?.progress ?? []).map((p) => [p.lessonId, p]));
  const available = CURRICULUM.flatMap((s) => s.lessons).filter((l) => l.steps.length > 0);
  const done = available.filter((l) => progress.get(l.id)?.completed).length;

  const next = available.find((l) => !progress.get(l.id)?.completed);

  const open = async (lesson: Lesson) => {
    const r = await startLesson(accessToken, lesson.id);
    if (r === "limit") setLimitOpen(true);
    else if (r === "ok") setPlayingId(lesson.id);
  };

  return (
    <div>
      {/* つぎにやるレッスンと、全体の進み具合 */}
      {overview && (
        <div className="glass-panel card-stone relative mb-8 overflow-hidden rounded-[24px] p-5 shadow-e2">
          {REVIEW_SPEAKER && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={REVIEW_SPEAKER.avatarSrc} alt="" className="pointer-events-none absolute right-4 top-4 h-28 w-auto" />
          )}
          <div className="min-h-[112px] pr-28">
            <p className="text-[13px] font-semibold text-fg-2">{next ? "つぎのレッスン" : "おつかれさま"}</p>
            <h2 className="mt-1 text-[22px] font-black leading-[1.25] tracking-[-0.03em] text-fg">{next ? next.title : "全部のレッスンを終えたね"}</h2>
          </div>
          {next && (
            <button
              type="button"
              onClick={() => void open(next)}
              className="glass-btn pressable-lg mt-3 h-12 w-full bg-accent text-[16px] font-black text-on-accent shadow-glow"
            >
              はじめる
            </button>
          )}
          <div className="mt-5 h-1 overflow-hidden rounded-full bg-white/[0.12]">
            <motion.div
              className="h-full rounded-full bg-accent"
              initial={{ width: 0 }}
              animate={{ width: `${(done / available.length) * 100}%` }}
              transition={SPRING_MOVE}
            />
          </div>
          <div className="mt-2 flex justify-between text-[12px] tabular-nums text-fg-2">
            <span>
              {available.length}のうち{done}を完了
            </span>
            {!overview.unlimited && overview.remainingToday !== null && <span>今日はあと{overview.remainingToday}つ</span>}
          </div>
        </div>
      )}

      {groups.map((g) => (
        <section key={g.lessons[0]!.id} className="mb-7">
          {g.title && (
            <div className="mb-2.5 flex items-baseline justify-between gap-3 px-1">
              <h3 className="text-[20px] font-bold leading-tight tracking-[-0.02em] text-fg">{g.title}</h3>
              <span className="shrink-0 text-[13px] tabular-nums text-fg-3">
                {g.lessons.filter((l) => progress.get(l.id)?.completed).length}/{g.lessons.length}
              </span>
            </div>
          )}
          <div className="glass-panel overflow-hidden rounded-[20px] shadow-e1" style={{ ["--row-inset" as string]: "16px" }}>
            {g.lessons.map((lesson) => {
              const ready = lesson.steps.length > 0;
              const p = progress.get(lesson.id);
              return (
                <button key={lesson.id} type="button" disabled={!ready} onClick={() => void open(lesson)} className="list-row flex min-h-[56px] w-full items-center gap-3 px-4 py-3 text-left">
                  <span className={`min-w-0 flex-1 text-[16px] font-semibold leading-snug ${ready ? "text-fg" : "text-fg-3"}`}>{lesson.title}</span>
                  {!ready && <span className="shrink-0 text-[13px] text-fg-3">準備中</span>}
                  {/* 終えたレッスンだけに印。星があれば星(一発で正解した数)、無ければチェック。 */}
                  {p?.completed &&
                    (p.bestStars > 0 ? (
                      <span className="flex shrink-0 gap-0.5" role="img" aria-label={`完了・星${p.bestStars}`}>
                        {[0, 1, 2].map((k) => (
                          <Icon key={k} name="star" filled className={`h-3.5 w-3.5 ${k < p.bestStars ? "text-fg" : "text-white/[0.18]"}`} />
                        ))}
                      </span>
                    ) : (
                      <span role="img" aria-label="完了" className="shrink-0">
                        <Icon name="check" className="h-4 w-4 text-fg-2" />
                      </span>
                    ))}
                  {ready && <Icon name="chevron-right" className="h-3.5 w-3.5 shrink-0 text-fg-faint" />}
                </button>
              );
            })}
          </div>
        </section>
      ))}

      {/* 今日の回数を使い切ったとき */}
      <AnimatePresence>
        {limitOpen && (
          <Sheet onClose={() => setLimitOpen(false)} label="今日のレッスンはここまで" z="z-[90]">
            <SheetHeader title="今日はここまで" />
            <SheetBody>
              <div className="flex items-start gap-3">
                {REVIEW_SPEAKER && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={REVIEW_SPEAKER.avatarSrc} alt="" className="h-14 w-auto shrink-0" />
                )}
                <p className="text-[14px] leading-relaxed text-fg">
                  今日のレッスンはここまでだよ。明日また一緒にやろうね。ゴールド以上なら、いつでも何回でも受けられるよ。
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setLimitOpen(false);
                  openPricing("gold");
                }}
                className="glass-btn pressable mt-4 h-12 w-full rounded-2xl bg-accent text-[15px] font-black text-on-accent shadow-glow"
              >
                プランを見る
              </button>
            </SheetBody>
          </Sheet>
        )}
      </AnimatePresence>

      {playing && (
        <LessonPlayer
          lesson={playing}
          accessToken={accessToken}
          onClose={() => {
            setPlayingId(null);
            reload();
          }}
        />
      )}
    </div>
  );
}
