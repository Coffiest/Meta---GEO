"use client";

import { RedoScreen } from "@/components/review/RedoPlayer";
import { TrainerWatch } from "@/components/lesson/TrainerPlayer";
import type { DrillView } from "@/lib/drillView";
import { DrillDm } from "./DrillDm";
import { WatcherNote } from "./DrillWatch";

const noop = () => {};

/** フレンドの特訓・解き直しを、本人と同じ画面で見る(オーナー確定 2026-12-26)。見ながら DM もできる。 */
export function DrillWatchScreen({ view, name, accessToken, onStop }: { view: DrillView; name: string; accessToken: string | undefined; onStop: () => void }) {
  const note = <WatcherNote names={[name]} watching />;
  const dm = accessToken && <DrillDm accessToken={accessToken} onOpenChange={noop} />;
  return view.kind === "trainer" ? (
    <TrainerWatch v={view} name={name} note={note} dm={dm} onClose={onStop} />
  ) : (
    <RedoScreen v={view} name={name} play={null} note={note} dm={dm} onClose={onStop} />
  );
}
