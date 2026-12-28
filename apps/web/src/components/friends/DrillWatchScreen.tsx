"use client";

import { RedoScreen } from "@/components/review/RedoPlayer";
import { TrainerWatch } from "@/components/lesson/TrainerPlayer";
import type { DrillView } from "@/lib/drillView";
import { DrillDm } from "./DrillDm";
import { WatcherNote, type WatchPace } from "./DrillWatch";

const noop = () => {};

/** フレンドの特訓・解き直しを、本人と同じ画面で見る(オーナー確定 2026-12-26)。見ながら DM もできる。判定は自分のペースで進める(`lib/drillView.ts`)。 */
export function DrillWatchScreen({ view, name, accessToken, pace }: { view: DrillView; name: string; accessToken: string | undefined; pace: WatchPace }) {
  const note = <WatcherNote names={[name]} watching />;
  const dm = accessToken && <DrillDm accessToken={accessToken} onOpenChange={noop} />;
  return view.kind === "trainer" ? (
    <TrainerWatch v={view} name={name} note={note} dm={dm} pace={pace} />
  ) : (
    <RedoScreen v={view} name={name} play={null} note={note} dm={dm} pace={pace} />
  );
}
