#!/usr/bin/env python3
"""トランプの表52枚と裏1枚を、アプリの JS に埋め込む形で書き出す。

原画は `apps/web/public/cards/*.png`(オーナー支給。**加工して残さない**)。
出力は `apps/web/src/data/cardImages.ts`(幅 248px の WebP を data URI にしたもの)。絵柄・色・比率は変えない。

## なぜ埋め込むのか

以前は札を配るたびに画像ファイルを1枚ずつ取りに行っていた。電波が一瞬切れて1枚でも取れないと、
その札だけ黒い地に「T♥」という代わりの表示になっていた(オーナー指摘 2026-12-23。「絶対にないように」)。
アプリ本体と一緒に届けば、画面が動いている時点で全部の札が手元にあるので、欠けることがない。
札が一番大きく出る自席でも幅 60px ほど(画素密度3倍で約180px)なので、248px で足りる。

使い方: python3 scripts/card-bundle.py(カードの画像を差し替えたら必ず再実行する)
"""

import base64
import io
import pathlib

from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / "apps/web/public/cards"
OUT = ROOT / "apps/web/src/data/cardImages.ts"
WIDTH = 248


def encode(path: pathlib.Path) -> str:
    im = Image.open(path)
    im = im.convert("RGBA" if path.stem.startswith("back") else "RGB")
    im = im.resize((WIDTH, round(im.height * WIDTH / im.width)), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "WEBP", quality=84, method=6)
    return base64.b64encode(buf.getvalue()).decode()


names = [f"{n}{s}" for s in "shdc" for n in range(1, 14)]
lines = [f'  "{n}": "{encode(SRC / f"{n}.png")}",' for n in names]
OUT.write_text(
    "// scripts/card-bundle.py が書き出す。手で直さない。\n"
    'const P = "data:image/webp;base64,";\n'
    "const FACES: Record<string, string> = {\n" + "\n".join(lines) + "\n};\n\n"
    '/** 札の表。name は public/cards のファイル名("1s" 〜 "13c")。 */\n'
    'export const cardFaceSrc = (name: string): string => P + (FACES[name] ?? "");\n'
    "export const CARD_FACE_NAMES = Object.keys(FACES);\n"
    f'export const CARD_BACK_SRC = P + "{encode(SRC / "back_v3.png")}";\n',
    encoding="utf-8",
)
print(OUT, OUT.stat().st_size)
