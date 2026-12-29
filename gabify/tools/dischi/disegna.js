// node disegna.js CARTELLA: disegna i dischi a mano e la custodia (serve playwright)
const { chromium } = require('playwright'), fs = require('fs'), path = require('path');
(async () => {
  const out = process.argv[2], b = await chromium.launch(), p = await b.newPage();
  p.on('pageerror', e => { console.error(e.message); process.exit(1); });
  await p.goto('file://' + path.join(__dirname, 'disegni.html'));
  const gloss = 'data:image/png;base64,' + fs.readFileSync(path.join(out, 'riflessi.png')).toString('base64');
  for (const n of [...await p.evaluate(() => names), 'custodia'])
    fs.writeFileSync(path.join(out, n + '.png'), Buffer.from((await p.evaluate(([n, g]) => draw(n, g), [n, gloss])).split(',')[1], 'base64'));
  await b.close();
})();
