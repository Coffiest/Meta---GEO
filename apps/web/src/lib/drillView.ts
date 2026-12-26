import type { TrainerView } from "@/components/lesson/TrainerPlayer";
import type { RedoView } from "@/components/review/RedoPlayer";

/** フレンドの特訓を見るときに届く、本人の画面の状態。同じ部品でそのまま描く。 */
export type DrillView = ({ kind: "trainer" } & TrainerView) | ({ kind: "redo" } & RedoView);
