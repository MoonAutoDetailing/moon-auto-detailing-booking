// One-off tool used to make site/content/<page>.styles.json (not part of the build).
// Usage: CAP=<unzipped GoDaddy capture folder> FONTS=<folder with the GoDaddy web fonts> node site/tools/styles.cjs PAGE
// Renders the saved GoDaddy page offline at 5 widths and prints, per widget and data-aid, the computed text styles.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const CAP = process.env.CAP || '/home/user/cap/GoDaddy_Site_Capture_2026-12-18';
const FONTS = process.env.FONTS || '/tmp/fonts';
const page_ = process.argv[2];
const html = fs.readFileSync(path.join(CAP, 'html', page_ + '.html'), 'utf8');
const fontMap = {};
const css = (html.match(/<style data-inline-fonts>([\s\S]*?)<\/style>/) || [])[1] || '';
for (const m of css.matchAll(/@font-face\s*{([\s\S]*?)}/g)) {
  const b = m[1];
  const fam = /font-family: '([^']+)'/.exec(b)[1], st = /font-style: (\w+)/.exec(b)[1], wt = /font-weight: (\d+)/.exec(b)[1];
  const url = /url\(([^)]+)\)/.exec(b)[1];
  const slug = fam.toLowerCase().replace(/ /g, '-');
  fontMap[url.replace(/^https?:/, '')] = path.join(FONTS, 'fontsource-' + slug + '-5.3.1/package/files', `${slug}-latin-${wt}-${st}.woff2`);
}
const collect = () => {
  const vis = e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const out = [];
  [...document.querySelectorAll('div.widget')].filter(w => !/header|footer|cookie|popup|messaging|banner/.test([...w.classList].join(' '))).forEach((w) => {
    const d = {};
    const sec = w.querySelector('[data-ux=Section]') || w;
    const ss = getComputedStyle(sec);
    d._section = { bg: ss.backgroundColor, pt: ss.paddingTop, pb: ss.paddingBottom };
    w.querySelectorAll('[data-aid]').forEach(e => {
      const a = e.dataset.aid;
      if (d[a] || !vis(e)) return;
      let t = e;
      // rich text: take the first p / li inside for text styles
      const inner = e.querySelector('p, li');
      const s = getComputedStyle(e), si = inner ? getComputedStyle(inner) : s;
      const strong = e.querySelector('strong');
      d[a] = { fs: s.fontSize, lh: s.lineHeight, c: s.color, fw: s.fontWeight, ta: s.textAlign, ff: /Titillium/.test(s.fontFamily) ? 'd' : 's',
        ifs: si.fontSize, ilh: si.lineHeight, ic: si.color, ita: si.textAlign, sfw: strong ? getComputedStyle(strong).fontWeight : null,
        tt: s.textTransform, ls: s.letterSpacing, mb: s.marginBottom, w: Math.round(e.getBoundingClientRect().width) };
    });
    out.push(d);
  });
  return out;
};
(async () => {
  const b = await chromium.launch();
  const res = {};
  for (const [bp, width] of [['xs', 390], ['sm', 800], ['md', 1100], ['lg', 1440], ['xl', 1600]]) {
    const p = await b.newPage({ viewport: { width, height: 900 } });
    await p.route('**/*', async r => {
      const u = r.request().url();
      if (u.startsWith('https://moonautodetailing.com/__page')) return r.fulfill({ body: html, contentType: 'text/html' });
      const nu = u.replace(/^https?:/, '');
      if (fontMap[nu] && fs.existsSync(fontMap[nu])) return r.fulfill({ body: fs.readFileSync(fontMap[nu]), contentType: 'font/woff2' });
      return r.abort();
    });
    await p.goto('https://moonautodetailing.com/__page', { waitUntil: 'load' });
    res[bp] = await p.evaluate(collect);
    await p.close();
  }
  await b.close();
  console.log(JSON.stringify(res));
})();
