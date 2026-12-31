/**
 * ログインせずに買った1か月分の、まだ受け取っていない決済の控え(この端末)。
 * 1件だけだと、受け取る前にもう1回買う・でたらめな番号の付いたリンクを開くだけで、払った分の控えが消えるので、並べて持つ。
 */
const KEY = "pokerart.guestPass.v1";
const MAX = 20;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function pendingGuestPasses(store: Store): string[] {
  try {
    const list: unknown = JSON.parse(store.getItem(KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function save(store: Store, ids: string[]): void {
  try {
    if (ids.length > 0) store.setItem(KEY, JSON.stringify(ids));
    else store.removeItem(KEY);
  } catch {
    /* 保存できない端末では、この画面のまま登録・ログインした場合だけ受け取れる */
  }
}

/** 控えを足す。いっぱいなら足さない(先に控えた分を押し出さない)。 */
export function rememberGuestPass(store: Store, id: string): void {
  const ids = pendingGuestPasses(store);
  if (/^cs_[A-Za-z0-9_]{1,200}$/.test(id) && !ids.includes(id) && ids.length < MAX) save(store, [...ids, id]);
}

export function forgetGuestPass(store: Store, id: string): void {
  save(store, pendingGuestPasses(store).filter((v) => v !== id));
}
