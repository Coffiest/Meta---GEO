"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence } from "framer-motion";
import { AlertDialog } from "@/components/ui/Modal";
import { useAuth } from "@/lib/useAuth";
import { forgetGuestPass, pendingGuestPasses, rememberGuestPass } from "@/lib/guestPass";
import { claimGuestPass, type GuestClaimResult } from "@/lib/subscription";

const CONTACT = "特定商取引法に基づく表記のメールアドレスか電話番号へご連絡ください。";

const MESSAGE: Record<Exclude<GuestClaimResult, "unpaid">, { title: string; message: string }> = {
  ok: { title: "購入したプランが使えます", message: "今日から1か月使えます。自動では更新されません。" },
  subscribed: { title: "まだ受け取っていません", message: `いまのアカウントは月額で加入中です。購入した1か月分は、解約して期間が終わった後に受け取れます。返金をご希望のときは、${CONTACT}` },
  claimed: { title: "受け取り済みの購入です", message: `この1か月分は、別のアカウントで受け取られています。心当たりがないときは、${CONTACT}` },
  refunded: { title: "返金済みの購入です", message: "この購入は返金されているため、使えません。" },
  invalid: { title: "購入を確認できませんでした", message: `お支払いが済んでいるときは、${CONTACT}` },
};

/** 端末の保存。使えない端末では、開いている間だけ覚える。 */
const memory = new Map<string, string>();
const store = {
  getItem: (k: string) => {
    try {
      return localStorage.getItem(k) ?? memory.get(k) ?? null;
    } catch {
      return memory.get(k) ?? null;
    }
  },
  setItem: (k: string, v: string) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      memory.set(k, v);
    }
  },
  removeItem: (k: string) => {
    memory.delete(k);
    try {
      localStorage.removeItem(k);
    } catch {
      /* 保存できない端末 */
    }
  },
};

/**
 * ログインせずに買った1か月分の受け取り。決済から戻った画面の `?guest_session=cs_...` を端末に控え、
 * 登録・ログインしたらサーバーに確かめて、その人に付ける。どの画面で登録してもよいように、ルートの layout に置く。
 */
export function GuestPassClaim() {
  const { accessToken, loading } = useAuth();
  const router = useRouter();
  const [dialog, setDialog] = useState<"login" | Exclude<GuestClaimResult, "unpaid"> | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    if (loading || busy.current) return;
    const url = new URL(window.location.href);
    const fromUrl = url.searchParams.get("guest_session");
    if (fromUrl) {
      rememberGuestPass(store, fromUrl);
      url.searchParams.delete("guest_session");
      window.history.replaceState(window.history.state, "", url.toString());
    }
    const ids = pendingGuestPasses(store);
    if (ids.length === 0) return;
    if (!accessToken) {
      if (fromUrl) setDialog("login");
      return;
    }
    busy.current = true;
    void (async () => {
      let shown: Exclude<GuestClaimResult, "unpaid"> | null = null;
      for (const id of ids) {
        // Stripe 側の確定がわずかに遅れることがあるので、数回だけ試す。だめなら控えを残し、次に開いたときにまた試す。
        for (let attempt = 0; attempt < 3; attempt++) {
          const result = await claimGuestPass(accessToken, id).catch(() => null);
          if (result && result !== "unpaid") {
            if (result !== "subscribed") forgetGuestPass(store, id);
            // 1つでも受け取れたら、それを知らせる。加入中で受け取れない知らせは、買った直後だけ出す。
            if (shown !== "ok" && (result !== "subscribed" || fromUrl)) shown = result;
            break;
          }
          await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        }
      }
      if (shown) setDialog(shown);
      busy.current = false;
    })();
  }, [accessToken, loading]);

  return (
    <AnimatePresence>
      {dialog === "login" ? (
        <AlertDialog
          key="login"
          label="お支払いありがとうございます"
          title="お支払いありがとうございます"
          message="登録またはログインをすると、その時点から1か月使えます。登録は無料です。この端末の同じブラウザで行ってください。"
          actions={[
            {
              label: "登録・ログインへ",
              tone: "accent",
              onClick: () => {
                setDialog(null);
                router.push("/");
              },
            },
          ]}
        />
      ) : (
        dialog && (
          <AlertDialog
            key={dialog}
            label={MESSAGE[dialog].title}
            title={MESSAGE[dialog].title}
            message={MESSAGE[dialog].message}
            onClose={() => setDialog(null)}
            actions={[{ label: "OK", tone: "accent", onClick: () => setDialog(null) }]}
          />
        )
      )}
    </AnimatePresence>
  );
}
