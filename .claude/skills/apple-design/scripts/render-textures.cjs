/**
 * カードの質感(public/textures/*.webp)を書き出す。
 *
 * 元は Uiverse.io の SVG フィルターの模様(下のクレジット)。そのまま画面に置くと、
 * スクロールのたびに端末がノイズと光の計算をやり直して電池を減らす(docs/BATTERY.md の 12)。
 * そこで、色をアプリの 3 色(黄 #F2A900・黒 #000000・アイボリー #FCF7DD)に合わせて
 * ここで 1 回だけ描き、軽い画像にして使う。色や濃さを変えたらこのスクリプトを実行し直す。
 *   node render-textures.cjs 出力先   (playwright と Python の Pillow が要る)
 *
 * From Uiverse.io by 3pple10 - https://uiverse.io/3pple10/stale-emu-55            → obsidian
 * MIT License, Copyright (c) chase2k25 (chandu.exe), 3pple10
 * From Uiverse.io by chase2k25 - https://uiverse.io/chase2k25/modern-goat-58       → paper / grain-ink / grain-yellow
 * From Uiverse.io by chase2k25 - https://uiverse.io/chase2k25/lovely-jellyfish-59  → pulse
 * From Uiverse.io by chase2k25 - https://uiverse.io/chase2k25/proud-husky-30       → ripple
 * MIT License, Copyright (c) chase2k25 (chandu.exe)
 */
const { chromium } = require('playwright')
const { execFileSync } = require('child_process')
const path = require('path')
// スキルに置いた写し。出力先を必ず渡す(例: node render-textures.cjs /path/to/public/textures)
const OUT = process.argv[2]
if (!OUT) { console.error('出力先のフォルダを渡してください'); process.exit(1) }

/** 継ぎ目なく並べられる細かい粒(modern-goat-58)。光は点ではなく平行にして、並べたときに明るさの段が出ないようにした */
const grain = (bg, { scale, k, mode = 'overlay', op = 1 }) => ({
  w: 256, h: 256, q: 92, bg,
  filter: `<feTurbulence type="fractalNoise" baseFrequency="0.7" numOctaves="3" stitchTiles="stitch" result="noise"/>
    <feSpecularLighting in="noise" surfaceScale="${scale}" specularConstant="${k}" specularExponent="20" lighting-color="#fff" result="specular"><feDistantLight azimuth="225" elevation="52"/></feSpecularLighting>
    <feComposite in="specular" in2="SourceGraphic" operator="in" result="lit0"/>
    <feComponentTransfer in="lit0" result="lit"><feFuncA type="linear" slope="${op}"/></feComponentTransfer>
    <feBlend in="SourceGraphic" in2="lit" mode="${mode}"/>`,
})

/** 明るい面用の凹凸。左上から光を当てた明暗を、暗い方から順に4色へ置き換える */
const relief = (freq, octaves, seed, type, height, stops, warp = 0) => {
  const ch = i => stops.map(c => (parseInt(c.slice(1 + i * 2, 3 + i * 2), 16) / 255).toFixed(3)).join(' ')
  return {
    w: 1200, h: 800, q: 76, bg: stops[2],
    filter: `<feTurbulence type="${type}" baseFrequency="${freq}" numOctaves="${octaves}" seed="${seed}" result="n"/>
      <feGaussianBlur in="n" stdDeviation="7" result="b"/>
      ${warp ? `<feDisplacementMap in="b" in2="n" scale="${warp}" xChannelSelector="R" yChannelSelector="G" result="b0"/><feGaussianBlur in="b0" stdDeviation="8" result="b"/>` : ''}
      <feDiffuseLighting in="b" surfaceScale="${height}" diffuseConstant="1.05" lighting-color="#fff" result="d"><feDistantLight azimuth="235" elevation="48"/></feDiffuseLighting>
      <feGaussianBlur in="d" stdDeviation="4" result="s"/>
      <feComponentTransfer in="s"><feFuncR type="table" tableValues="${ch(0)}"/><feFuncG type="table" tableValues="${ch(1)}"/><feFuncB type="table" tableValues="${ch(2)}"/></feComponentTransfer>`,
  }
}

const T = {
  // 黒い石。左上から光が当たり、右下へ沈む
  obsidian: {
    w: 1200, h: 800, q: 74, bg: 'linear-gradient(145deg, #000, #15140e 55%, #26231a)',
    filter: `<feTurbulence type="fractalNoise" baseFrequency="0.0016 0.0034" numOctaves="4" seed="23" result="n0"/>
      <feGaussianBlur in="n0" stdDeviation="7" result="noise"/>
      <feSpecularLighting in="noise" surfaceScale="420" specularConstant="1.05" specularExponent="9" lighting-color="#fff3c4" result="specular"><fePointLight x="980" y="-60" z="420"/></feSpecularLighting>
      <feComposite in="specular" in2="SourceGraphic" operator="in" result="l0"/>
      <feColorMatrix in="l0" type="matrix" values=".30 0 0 0 0 0 .28 0 0 0 0 0 .22 0 0 0 0 0 1 0" result="lit"/>
      <feBlend in="SourceGraphic" in2="lit" mode="screen"/>`,
  },
  // 明るい面の質感。元の色(黄色・アイボリー)は変えず、光の当たり方だけで凹凸を出す
  'ripple-yellow': relief('0.0022 0.0062', 1, 5, 'turbulence', 120, ['#C98600', '#DE9900', '#F2A900', '#FFD066'], 120),
  'pulse-ivory': relief('0.0022 0.0062', 1, 11, 'turbulence', 110, ['#E3D6A0', '#F1E8C2', '#FAF5DD', '#FFFFFF'], 120),
  'obsidian-ivory': relief('0.0014 0.0044', 2, 23, 'fractalNoise', 150, ['#E3D6A0', '#F1E8C2', '#FAF5DD', '#FFFFFF'], 90),
  // 紙(白いカード)・黒いボタン・黄色い面の粒
  paper: grain('#FBF9F0', { scale: 2.2, k: 0.8, mode: 'soft-light', op: 0.55 }),
  'grain-ink': grain('#12110c', { scale: 2, k: 0.8, mode: 'screen', op: 0.13 }),
  'grain-ivory': grain('#F8F2D6', { scale: 2, k: 0.8, mode: 'soft-light', op: 0.8 }), // 画面の地
  'grain-yellow': grain('#F2A900', { scale: 2, k: 0.8, mode: 'soft-light', op: 0.5 }),
}

;(async () => {
  const only = process.argv.slice(3)
  const b = await chromium.launch()
  for (const [name, t] of Object.entries(T)) {
    if (only.length && !only.includes(name)) continue
    const p = await b.newPage({ viewport: { width: t.w, height: t.h } })
    await p.setContent(`<style>*{margin:0}body{background:#000;overflow:hidden}#a{position:absolute;left:${t.q<80?-160:0}px;top:${t.q<80?-160:0}px;width:${t.w+(t.q<80?320:0)}px;height:${t.h+(t.q<80?320:0)}px;background:${t.bg};filter:url(#f)}</style>
      <svg width="0" height="0" style="position:absolute"><filter id="f" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">${t.filter}</filter></svg><div id="a"></div>`)
    const png = path.join(require('os').tmpdir(), `tex-${name}.png`)
    await p.screenshot({ path: png })
    execFileSync('python3', ['-c', 'import sys;from PIL import Image;Image.open(sys.argv[1]).convert("RGB").save(sys.argv[2],"WEBP",quality=int(sys.argv[3]),method=6)', png, path.join(OUT, name + '.webp'), String(t.q)])
    await p.close()
  }
  await b.close()
})()
