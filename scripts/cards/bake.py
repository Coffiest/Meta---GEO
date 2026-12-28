"""カードの模様(石目・革)を焼く。元は SVG フィルタで、端末で毎回計算すると重く熱くなるため、
光った所だけをアイボリー(#E8E4D3)の透過画像にして敷く(背景の等高線 scripts/contour と同じ考え方)。

    python3 scripts/cards/bake.py     # playwright の Chromium と Pillow が要る

石目: From Uiverse.io by 3pple10 - https://uiverse.io/3pple10/stale-emu-55
      MIT License, Copyright (c) chase2k25 (chandu.exe), 3pple10
革  : From Uiverse.io by chase2k25 - https://uiverse.io/chase2k25/modern-goat-58
      MIT License, Copyright (c) chase2k25 (chandu.exe)
革だけは継ぎ目なく並べられるよう、雑音を敷き詰めてから、斜め上の平行な光を当てる(元は左上の点の光。その明るみは CSS 側で足す)。
"""
import pathlib, subprocess, tempfile
from PIL import Image, ImageFilter

OUT = pathlib.Path(__file__).resolve().parents[2] / "apps/web/public/bg"
STONE = """<feTurbulence type="fractalNoise" baseFrequency="0.009" numOctaves="8" result="noise"/>
<feSpecularLighting in="noise" surfaceScale="300" specularConstant="2000" specularExponent="20" lighting-color="#fff"><fePointLight x="50" y="50" z="600"/></feSpecularLighting>"""
LEATHER = """<feTurbulence x="0" y="0" width="256" height="256" type="fractalNoise" baseFrequency="0.7" numOctaves="3" stitchTiles="stitch" result="one"/>
<feTile in="one" result="noise"/>
<feSpecularLighting in="noise" surfaceScale="2" specularConstant="0.8" specularExponent="20" lighting-color="#fff"><feDistantLight azimuth="225" elevation="62"/></feSpecularLighting>"""


def shot(filt: str, name: str, box: tuple[int, int, int, int], blur: float, quality: int) -> None:
    with tempfile.TemporaryDirectory() as d:
        page, png = pathlib.Path(d, "p.html"), pathlib.Path(d, "p.png")
        page.write_text(f'<body style="margin:0;background:#000"><svg width="800" height="800"><filter id="t" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">{filt}</filter><rect width="800" height="800" filter="url(#t)"/></svg>')
        subprocess.run(["node", "-e", f"""const{{chromium}}=require('playwright');(async()=>{{const b=await chromium.launch();
          const p=await b.newPage({{viewport:{{width:800,height:800}}}});await p.goto('file://{page}');await p.screenshot({{path:'{png}'}});await b.close()}})()"""], check=True)
        light = Image.open(png).convert("L").crop(box).filter(ImageFilter.GaussianBlur(blur))
    out = Image.new("RGBA", light.size, (232, 228, 211, 0))
    out.putalpha(light)
    out.save(OUT / name, quality=quality, alpha_quality=quality, method=6)
    print(name, light.getextrema(), (OUT / name).stat().st_size)


shot(STONE, "card_stone_v1.webp", (0, 0, 800, 800), 0.7, 35)
shot(LEATHER, "card_leather_v1.webp", (256, 256, 512, 512), 0, 60)
