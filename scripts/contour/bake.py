"""アプリの背景(等高線)を書き出す。

支給のコードは feTurbulence を18回重ねるフィルタで、画面を描くたびに端末で計算すると重く発熱する。
しかも動かない絵なので、1回だけ描いて線だけの透過画像にし、地の色は CSS(--n-1)に任せる。
地の黒さや線の濃さを変えるときは globals.css だけを直せばよく、書き出し直しは要らない。

使い方: node scripts/contour/shot.js /tmp/contour.png && python3 scripts/contour/bake.py /tmp/contour.png
"""
import sys
from PIL import Image, ImageChops

src = Image.open(sys.argv[1]).convert("RGB")
ground = src.getpixel((2800, 700))  # 線の無い所 = 地の色
diff = ImageChops.subtract(src, Image.new("RGB", src.size, ground))
r, g, b = diff.split()
alpha = ImageChops.lighter(ImageChops.lighter(r, g), b)
top = alpha.getextrema()[1]
alpha = alpha.point(lambda v: 0 if v < 10 else min(255, round(v * 255 / top)))
out = src.copy()
# 線の無い所の色は見えないので地の1色にそろえ、ファイルを小さくする
out.paste(ground, mask=alpha.point(lambda v: 255 if v == 0 else 0))
out.putalpha(alpha)
out.save("apps/web/public/bg/contour_v1.webp", lossless=True, method=6)
print(out.size, ground, top)
