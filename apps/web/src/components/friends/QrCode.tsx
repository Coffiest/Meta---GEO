"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import qrcode from "qrcode-generator";
import { useI18n } from "@/lib/i18n";
import { codeFromQr, readQr } from "@/lib/friends";
import { Icon } from "../Icon";

/** QR のまわりの余白(マスの数)。規格どおり4マス。無いと読み取れない。 */
const QUIET = 4;

function matrix(text: string): { size: number; dark: (r: number, c: number) => boolean } {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return { size: qr.getModuleCount(), dark: (r, c) => qr.isDark(r, c) };
}

/** 明るい地に暗いマス。色を反転させると読めないカメラがあるので、この向きから変えない。 */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { path, box } = useMemo(() => {
    const m = matrix(text);
    let d = "";
    for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) if (m.dark(r, c)) d += `M${c + QUIET} ${r + QUIET}h1v1h-1z`;
    return { path: d, box: m.size + QUIET * 2 };
  }, [text]);
  return (
    <svg viewBox={`0 0 ${box} ${box}`} role="img" aria-label={label} shapeRendering="crispEdges" className="h-full w-full rounded-[18px] bg-fg text-ink">
      <path d={path} fill="currentColor" />
    </svg>
  );
}

/** 送ったり、写真に保存したりするための画像。 */
export async function qrImage(text: string): Promise<File | null> {
  const m = matrix(text);
  const cell = Math.floor(900 / (m.size + QUIET * 2));
  const side = cell * (m.size + QUIET * 2);
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#e8e4d3";
  ctx.fillRect(0, 0, side, side);
  ctx.fillStyle = "#031211";
  for (let r = 0; r < m.size; r++) for (let c = 0; c < m.size; c++) if (m.dark(r, c)) ctx.fillRect((c + QUIET) * cell, (r + QUIET) * cell, cell, cell);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  return blob ? new File([blob], "poker-art-friend.png", { type: "image/png" }) : null;
}

/** カメラで QR を読む。読めたら onCode を1回だけ呼ぶ。閉じるとカメラも止まる。 */
export function QrScanner({ onCode, onError }: { onCode: (code: string) => void; onError: () => void }) {
  const { t } = useI18n();
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const done = useRef({ onCode, onError });
  done.current = { onCode, onError };

  useEffect(() => {
    let alive = true;
    let stream: MediaStream | null = null;
    let timer = 0;
    const look = async () => {
      const v = video.current;
      if (!alive) return;
      if (v && v.readyState >= 2) {
        const code = codeFromQr((await readQr(v, v.videoWidth, v.videoHeight, 640).catch(() => null)) ?? "");
        if (!alive) return;
        if (code) return done.current.onCode(code);
      }
      timer = window.setTimeout(() => void look(), 250);
    };
    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (!alive || !video.current) return stream.getTracks().forEach((x) => x.stop());
        video.current.srcObject = stream;
        await video.current.play();
        setReady(true);
        void look();
      } catch {
        if (alive) done.current.onError();
      }
    };
    void start();
    return () => {
      alive = false;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((x) => x.stop());
    };
  }, []);

  return (
    <div>
      <div className="relative mx-auto aspect-square w-full max-w-[280px] overflow-hidden rounded-[24px] bg-ink">
        <video ref={video} playsInline muted className={`h-full w-full object-cover transition-opacity duration-200 ${ready ? "opacity-100" : "opacity-0"}`} />
        {!ready && <Icon name="camera" className="absolute left-1/2 top-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2 text-fg-3" />}
      </div>
      <p className="mt-3 text-center text-[13px] text-fg-2">{t("friends.scanning")}</p>
    </div>
  );
}
