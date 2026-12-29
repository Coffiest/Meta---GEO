"use client";

const SERVER_URL = process.env["NEXT_PUBLIC_SERVER_URL"] ?? "http://localhost:4000";

/** マーキング5色。サーバー(packages/db/playerNotes)の定義と対応。 */
export const PLAYER_NOTE_COLORS = ["red", "orange", "yellow", "blue", "purple"] as const;
export type PlayerNoteColor = (typeof PLAYER_NOTE_COLORS)[number];

/** 各マーキング色の表示用HEX(アイコンの輪と名前の色)。 */
export const PLAYER_NOTE_COLOR_HEX: Record<PlayerNoteColor, string> = {
  red: "#f0595e",
  orange: "#f2760b",
  yellow: "#e0b400",
  blue: "#3987e5",
  purple: "#a96be0",
};

export const PLAYER_NOTE_COLOR_LABEL: Record<PlayerNoteColor, string> = {
  red: "レッド",
  orange: "オレンジ",
  yellow: "イエロー",
  blue: "ブルー",
  purple: "パープル",
};

export interface PlayerNote {
  color: PlayerNoteColor | null;
  note: string;
}

export interface PlayerStatsSummary {
  tournamentsPlayed: number;
  itmRate: number;
  /** 値を出さない相手ではnull。UIは枠を残して「--」を表示する。 */
  profit: number | null;
  roi: number;
  nationalRank: number | null;
  totalRankedPlayers: number;
  vpipRate: number;
  pfrRate: number;
  threeBetRate: number;
  hands: number;
  foldTo3BetRate: number;
  cbetRate: number;
  foldToCbetRate: number;
  stealRate: number;
  checkRaiseRate: number;
  wtsdRate: number;
  wsdRate: number;
  titles: number;
}

export interface RRRatingSummary {
  /** 値を出さない相手ではnull。UIは枠を残して「--」を表示する。 */
  rrRating: number | null;
  nationalRank: number | null;
  totalRankedPlayers: number;
  tournamentsPlayed: number;
}

export interface PublicPlayerProfile {
  id: string;
  displayName: string;
  avatarKey: string | null;
  /** High Roller / Super High Roller の資格者のアイコン枠(誰に対しても同じ形で返る)。 */
  frame?: "silver" | "gold" | null;
  stats: PlayerStatsSummary;
  rrRating: RRRatingSummary;
  /** レート(chess.com と同じ単位)。古いサーバーの応答には無い。 */
  rating?: number;
  /** いまアプリを開いているか、卓に着いているか。古いサーバーの応答には無い(「--」で出す)。 */
  online?: boolean;
  /** 最終ログイン(ISO)。 */
  lastLoginAt?: string | null;
}

/** 対戦相手の公開プロフィール(スタッツ+偏差値)を取得。読めなければ null(仮の数字で埋めない)。 */
export async function fetchPlayerProfile(accessToken: string, userId: string): Promise<PublicPlayerProfile | null> {
  const res = await fetch(`${SERVER_URL}/api/lobby/player?userId=${encodeURIComponent(userId)}`, {
    headers: { authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return null;
  return (await res.json()) as PublicPlayerProfile;
}

/** 自分が相手につけたメモ&マーキングを取得。読めなければ null(空と区別する。空だと思って上書きすると、前のメモが消える)。 */
export async function fetchPlayerNote(accessToken: string, userId: string): Promise<PlayerNote | null> {
  try {
    const res = await fetch(`${SERVER_URL}/api/lobby/player-note?userId=${encodeURIComponent(userId)}`, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    return res.ok ? ((await res.json()) as PlayerNote) : null;
  } catch {
    return null;
  }
}

/** 自分が付けた印(マーキング)の色をすべて読む(userId → 色)。読めなければ null。 */
export async function fetchPlayerMarkings(accessToken: string): Promise<Record<string, PlayerNoteColor> | null> {
  const res = await fetch(`${SERVER_URL}/api/lobby/player-markings`, { headers: { authorization: `Bearer ${accessToken}` } });
  return res.ok ? ((await res.json()) as Record<string, PlayerNoteColor>) : null;
}

/** メモ&マーキングを保存。保存できたら true。画面を閉じる途中でも届くよう keepalive で送る。 */
export async function savePlayerNote(
  accessToken: string,
  targetUserId: string,
  color: PlayerNoteColor | null,
  note: string,
): Promise<boolean> {
  try {
    const res = await fetch(`${SERVER_URL}/api/lobby/player-note`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({ targetUserId, color, note }),
      keepalive: true,
    });
    return res.ok;
  } catch {
    return false;
  }
}
