"use client";

import { useState } from "react";
import { motion } from "framer-motion";
import { Icon } from "@/components/Icon";
import { PlayingCard } from "@/components/PlayingCard";
import { ReviewDot, TapToReview } from "@/components/ReviewBadgeButton";
import { SwipeFavoriteRow } from "@/components/SwipeFavoriteRow";
import { spotStory, toggleDrillFavorite, useDrills, type DrillSpot } from "@/lib/drills";
import { TrainerPlayer } from "./TrainerPlayer";
import { loadTrainerSettings } from "./TrainerTab";

const RANKS = "AKQJT98765432";

/** 履歴の「特訓」。お気に入りに入れた場面の一覧と、まとめて復習(オーナー指示 2026-12-26。仕様は docs/drill-spec.md)。 */
export function DrillFavorites({ accessToken }: { accessToken: string | undefined }) {
  const { favorites, failed } = useDrills(accessToken);
  const [deck, setDeck] = useState<DrillSpot[] | null>(null);
  const count = favorites?.length ?? 0;
  return (
    <div>
      <button
        type="button"
        disabled={count === 0}
        onClick={() => favorites && setDeck(favorites)}
        className={`glass-btn pressable-lg mb-3 flex h-14 w-full items-center justify-center gap-2 text-[16px] font-black ${
          count > 0 ? "bg-accent text-on-accent" : "bg-white/[0.05] text-fg-3"
        }`}
      >
        <Icon name="star" filled={count > 0} className="h-5 w-5" />
        お気に入りをまとめて復習{count > 0 ? `(${count})` : ""}
      </button>

      {!accessToken ? (
        <Note text="ログインすると、特訓のお気に入りがここに並ぶ。" />
      ) : failed ? (
        <Note text="読み込めませんでした。時間をおいて、もう一度開いてください。" />
      ) : favorites === null ? (
        <div className="h-[220px] rounded-2xl bg-white/[0.04]" />
      ) : count === 0 ? (
        <Note text="まだありません。特訓中に、自分の名札の横の星を押すと、ここに入ります。" />
      ) : (
        <div className="overflow-hidden rounded-2xl glass-panel shadow-e1">
          {favorites.map((s) => {
            const [stack, pos] = s.key.split("|");
            const cards = s.key.split("|")[3]!.match(/../g)!.sort((a, b) => RANKS.indexOf(a[0]!) - RANKS.indexOf(b[0]!));
            return (
              <SwipeFavoriteRow key={s.key} favorite label="解除" onToggle={() => void toggleDrillFavorite(accessToken, s)} style={{ ["--row-inset" as string]: "16px" }}>
                {/* onTap は、横に引いたときには反応しない(引いて解除するときに問題が開かないように)。 */}
                <motion.button type="button" onTap={() => setDeck([s])} className="flex w-full items-center gap-3 px-4 py-3 text-left">
                  <span className="flex shrink-0 gap-1">
                    {cards.map((c) => (
                      <PlayingCard key={c} card={c} size="sm" dealDelay={0} />
                    ))}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-bold tabular-nums text-fg">
                      {pos} ・ {stack}bb
                    </span>
                    <span className="mt-0.5 block truncate text-[12px] text-fg-2">{spotStory(s)}</span>
                  </span>
                  <TapToReview>
                    <ReviewDot play />
                  </TapToReview>
                </motion.button>
              </SwipeFavoriteRow>
            );
          })}
        </div>
      )}

      {deck && <TrainerPlayer settings={{ ...loadTrainerSettings(), mode: "normal" }} accessToken={accessToken} deck={deck} onClose={() => setDeck(null)} />}
    </div>
  );
}

function Note({ text }: { text: string }) {
  return <p className="rounded-2xl bg-surface px-5 py-10 text-center text-[13px] leading-relaxed text-fg-2">{text}</p>;
}
