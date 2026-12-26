import type { FavoriteResult } from "./drills";

const SERVER_URL = process.env["NEXT_PUBLIC_SERVER_URL"] ?? "http://localhost:4000";
const EVENT = "pokerart:hand-favorite";

/** 終わったハンドの星を付ける・外す(入る先は履歴の「ハンド」のお気に入り)。開いている履歴にもすぐ伝わる。 */
export async function saveHandFavorite(accessToken: string | undefined, handId: string, on: boolean): Promise<FavoriteResult> {
  if (!accessToken) return "login";
  const tell = (value: boolean) => window.dispatchEvent(new CustomEvent(EVENT, { detail: { handId, on: value } }));
  tell(on);
  const res = await fetch(`${SERVER_URL}/api/lobby/history/favorite`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ handId, isFavorite: on }),
  }).catch(() => null);
  if (res?.ok) {
    tell(on); // 保存が済んでから取り直させる(先に取り直すと、まだ入っていない一覧が届く)。
    return on ? "saved" : "removed";
  }
  tell(!on);
  return "error";
}

export function onHandFavorite(f: (handId: string, on: boolean) => void): () => void {
  const h = (e: Event) => {
    const d = (e as CustomEvent<{ handId: string; on: boolean }>).detail;
    f(d.handId, d.on);
  };
  window.addEventListener(EVENT, h);
  return () => window.removeEventListener(EVENT, h);
}
