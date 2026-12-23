"use client";

import { useMarking } from "@/lib/markings";

/** 名前の文字。印(マーキング)を付けた相手は、その色で出す。色が無ければ周りの文字の色のまま。 */
export function PlayerName({ userId, name }: { userId: string | null | undefined; name: string }) {
  const color = useMarking(userId);
  return color ? <span style={{ color }}>{name}</span> : <>{name}</>;
}
