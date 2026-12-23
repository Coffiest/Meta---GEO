// 原文を Chromium でそのまま描き、1枚の画像にする(引数: 出力先)。
const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1440, height: 1440 }, deviceScaleFactor: 2 });
  await p.goto("file://" + __dirname + "/source.html");
  await p.screenshot({ path: process.argv[2] });
  await b.close();
})();
