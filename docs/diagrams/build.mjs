// Builds docs/diagrams/*.svg and docs/web-form-flow.pdf from the .mmd files,
// web-form-flow.md and ../web-form-plan.md.
//
//   1. Outside the project:  npm install mermaid@13 marked
//   2. node docs/diagrams/build.mjs <folder that holds that node_modules> [path to msedge / chrome]
//
// Needs the Assistant font from client/node_modules (npm ci in client/).
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const tools = path.resolve(process.argv[2] ?? '.');
const browser = process.argv[3] ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const { marked } = await import(pathToFileURL(path.join(tools, 'node_modules/marked/lib/marked.esm.js')).href);

const FONT_DIR = path.join(here, '../../client/node_modules/@fontsource/assistant/files');
const RANGES = {
  hebrew: 'U+0590-05FF,U+200C-2010,U+20AA,U+25CC,U+FB1D-FB4F',
  latin: 'U+0000-00FF,U+2000-200B,U+2011-206F,U+20AC,U+2122',
};
const FACES = [400, 700]
  .flatMap((w) =>
    Object.entries(RANGES).map(([set, range]) => {
      const b64 = fs.readFileSync(path.join(FONT_DIR, `assistant-${set}-${w}-normal.woff2`)).toString('base64');
      return `@font-face{font-family:Assistant;font-weight:${w};src:url(data:font/woff2;base64,${b64}) format("woff2");unicode-range:${range}}`;
    })
  )
  .join('');

// Colors of the legend, appended to every diagram
const CLASSES = `
  classDef ex fill:#e3e8ef,stroke:#66758c,color:#18233a
  classDef ch fill:#fff0c2,stroke:#b07a00,color:#18233a
  classDef nw fill:#d9f2e1,stroke:#23804a,color:#18233a
  classDef er fill:#fbdcdc,stroke:#c03535,color:#18233a
  classDef ext fill:#ffffff,stroke:#66758c,color:#18233a,stroke-dasharray:5 4`;

// Left-to-right isolates around code and paths, so "/api/x" keeps its slash in Hebrew text
const isolate = (src) =>
  src.replace(/"([^"]*)"/g, (_, label) =>
    `"${label
      .split('<br/>')
      .map((line) => line.replace(/(?:\d{3} )?[A-Za-z/][\w/:.*?=()-]*(?:,? [A-Za-z/][\w/:.*?=()-]*)*/g, (m) => (m === '/' ? m : `\u2066${m}\u2069`)))
      .join('<br/>')}"`
  );

const run = (args) =>
  execFileSync(
    browser,
    ['--headless=new', '--disable-gpu', '--allow-file-access-from-files', `--user-data-dir=${path.join(tools, 'browser-profile')}`, ...args],
    { encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'], timeout: 90_000 }
  );

// ---- 1. Mermaid -> SVG (in a headless browser)
const names = fs.readdirSync(here).filter((f) => f.endsWith('.mmd')).sort().map((f) => f.slice(0, -4));
const sources = names.map((n) => [n, isolate(fs.readFileSync(path.join(here, `${n}.mmd`), 'utf8')) + CLASSES]);
const config = {
  startOnLoad: false,
  theme: 'base',
  fontFamily: 'Assistant, Arial, sans-serif',
  themeVariables: {
    fontSize: '16px', lineColor: '#34425c', clusterBkg: '#f7f9fc', clusterBorder: '#b9c2d0',
    titleColor: '#1f3d7a', edgeLabelBackground: '#ffffff', primaryTextColor: '#18233a',
  },
  flowchart: { wrappingWidth: 260, useMaxWidth: false, nodeSpacing: 28, rankSpacing: 38, padding: 10 },
  swimlane: { useMaxWidth: false, wrappingWidth: 260, nodeSpacing: 22, rankSpacing: 26, padding: 8 },
};
const page = path.join(tools, 'render.html');
fs.writeFileSync(page, `<!DOCTYPE html><html dir="rtl"><meta charset="utf-8"><style>${FACES}</style><body>
<p style="font-family:Assistant">אבג abc <b>אבג abc</b></p>
<script src="${pathToFileURL(path.join(tools, 'node_modules/mermaid/dist/mermaid.min.js')).href}"></script><script>
const D=${JSON.stringify(sources)};mermaid.initialize(${JSON.stringify(config)});
(async()=>{await Promise.all([400,700].map(w=>document.fonts.load(w+' 16px Assistant','אבג abc')));
for(const [n,s] of D){const d=document.createElement('div');d.dataset.n=n;document.body.append(d);
try{d.innerHTML=(await mermaid.render('d'+n,s)).svg;d.querySelector('svg').querySelectorAll('.nodeLabel,.edgeLabel,.cluster-label').forEach(e=>e.setAttribute('dir','rtl'));
d.dataset.svg=btoa(String.fromCharCode(...new TextEncoder().encode(new XMLSerializer().serializeToString(d.querySelector('svg')))))}catch(e){d.dataset.err=String(e)}d.innerHTML=''}})()
</script></body></html>`.replace('String.fromCharCode(...new TextEncoder().encode(', 'Array.from(new TextEncoder().encode(').replace("d.querySelector('svg')))))}", "d.querySelector('svg'))),c=>String.fromCharCode(c)).join(''))}"));
const dom = run(['--virtual-time-budget=30000', '--dump-dom', pathToFileURL(page).href]);
const svgs = {};
for (const n of names) {
  const tag = dom.match(new RegExp(`<div data-n="${n}"[^>]*>`))?.[0] ?? '';
  const b64 = tag.match(/data-svg="([^"]+)"/)?.[1];
  if (!b64) throw new Error(`${n}: ${tag.match(/data-err="([^"]*)"/)?.[1] ?? 'not rendered'}`);
  svgs[n] = Buffer.from(b64, 'base64').toString('utf8');
  fs.writeFileSync(path.join(here, `${n}.svg`), svgs[n].replace(/<svg[^>]*>/, (m) => `${m}<style>${FACES}</style>`));
}

// ---- 2. Markdown + SVG -> HTML -> PDF
const LEGEND = `<div class="legend"><b>מקרא:</b><span class="ex">קיים, ללא שינוי</span><span class="ch">קיים ומשתנה</span><span class="nw">חדש</span><span class="er">שגיאה או עצירה</span><i>משושה או מעוין = החלטה</i></div>`;
const figure = (n) => {
  const [, w, h] = svgs[n].match(/viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/).map(Number);
  // Fits the page (wide diagrams get a landscape page), never enlarged beyond 0.2 mm per px
  const wide = w > 1150;
  const mm = Math.min(0.2, (wide ? 268 : 180) / w, (wide ? 158 : 205) / h);
  console.log(`${n}: ${Math.round(w)}x${Math.round(h)} px, text ${((16 * mm * 72) / 25.4).toFixed(1)}pt`);
  const svg = svgs[n].replace(/<svg([^>]*)>/, (_, a) => `<svg${a.replace(/ (width|height)="[^"]*"/g, '').replace(/ style="/, ` style="width:${w * mm}mm;height:${h * mm}mm;`)}>`);
  return `<div class="fig${wide ? ' land' : ''}">${LEGEND}${svg}</div>`;
};
let flow = fs.readFileSync(path.join(here, 'web-form-flow.md'), 'utf8');
flow = marked.parse(flow).replace(/<p>\{\{([\w-]+)\}\}<\/p>/g, (_, n) => (n === 'legend' ? LEGEND : figure(n)));
// A landscape diagram takes its heading along; the text after it returns to portrait
flow = flow.replace(/<h2>([^<]*)<\/h2>\s*<div class="fig land">/g, '<div class="fig land"><h2>$1</h2>');
// Short API paths stay on one line in tables
flow = flow.replace(/<code>((?:GET|POST) [^<]{1,24})<\/code>/g, '<code class="path">$1</code>');
const plan = marked
  .parse(fs.readFileSync(path.join(here, '../web-form-plan.md'), 'utf8'))
  .replace(/(<h2>2\. [^<]*<\/h2>)/, (h) => `${h}<h3>תרשים 11: השלבים והתלות ביניהם</h3>${figure('11-plan')}`)
  .replace(/(<h2>4\. [\s\S]*?)(?=<h2>5\. )/, '<section class="wide">$1</section>')
  .replace(/href="(?!https?:)[^"]*"/g, '');

// Long paths in tables break after a slash, not inside a word
const slashes = (h) => h.replace(/<code>([^<]*\/[^<]*)<\/code>/g, (_, c) => `<code>${c.replace(/\/(?=\w)/g, '/<wbr>')}</code>`);
const html = path.join(tools, 'doc.html');
fs.writeFileSync(html, `<!DOCTYPE html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>טופס תלונה באתר: תרשימי זרימה ותוכנית עבודה</title><style>${FACES}
@page{size:A4;margin:14mm 15mm 16mm;@bottom-center{content:counter(page) " / " counter(pages);font:9pt Assistant,Arial;color:#566276;direction:ltr}}
@page wide{size:A4 landscape;margin:13mm}
body{font:10.3pt/1.5 Assistant,Arial,sans-serif;color:#18233a;margin:0}
h1{font-size:20pt;color:#1f3d7a;margin:0 0 8pt;border-bottom:2pt solid #1f3d7a;padding-bottom:6pt}
h2{font-size:15pt;color:#1f3d7a;margin:18pt 0 6pt}h3{font-size:12pt;margin:13pt 0 4pt}
h1,h2,h3{break-after:avoid;line-height:1.3}p{margin:5pt 0;orphans:3;widows:3}
.flow h2,.plan{break-before:page}.flow h2{margin-top:0}
ul,ol{margin:4pt 0;padding-inline-start:18pt}li{margin:2pt 0;break-inside:avoid}
blockquote{margin:8pt 0;padding:4pt 10pt;border-inline-start:3pt solid #c03535;background:#fdf1f1}
table{border-collapse:collapse;width:100%;margin:8pt 0;font-size:9pt;line-height:1.4}
thead{display:table-header-group}tr{break-inside:avoid}
th,td{border:.6pt solid #d6dce5;padding:3.5pt 6pt;text-align:right;vertical-align:top}th{background:#eef1f6;color:#34425c}
code{direction:ltr;unicode-bidi:isolate;font:.88em Consolas,monospace;background:#f3f5f8;padding:0 2pt;border-radius:2pt;overflow-wrap:break-word}.legend i{font-style:normal;color:#566276}
a{color:inherit;text-decoration:none}.wide{page:wide}.wide h2{margin-top:0}
.legend{display:flex;gap:7pt;align-items:center;font-size:9pt;margin:4pt 0 7pt;break-after:avoid}
.legend span{padding:1pt 9pt;border:1pt solid;border-radius:3pt}
.legend .ex{background:#e3e8ef;border-color:#66758c}.legend .ch{background:#fff0c2;border-color:#b07a00}
.legend .nw{background:#d9f2e1;border-color:#23804a}.legend .er{background:#fbdcdc;border-color:#c03535}
.fig{text-align:center;break-inside:avoid;margin:0 0 6pt}.fig svg{display:inline-block}.flow .land{page:wide}.flow .land h2{text-align:right;break-before:auto}td code.path{white-space:nowrap}
</style></head><body><div class="flow">${slashes(flow)}</div><div class="plan">${slashes(plan)}</div></body></html>`);
const pdf = path.join(here, '../web-form-flow.pdf');
run(['--no-pdf-header-footer', `--print-to-pdf=${pdf}`, pathToFileURL(html).href]);
console.log(`${path.basename(pdf)}: ${fs.statSync(pdf).size} bytes`);
