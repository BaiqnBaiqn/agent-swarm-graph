/* Turns the engine's SVG into the PNG files a published graph needs. Both are drawn on the server from
 * the stored counts, so a published picture can only ever be what swarm.js draws: nobody can upload an
 * image of their own. */
import fs from 'node:fs';
import { Resvg } from '@resvg/resvg-js';

const FONT = "Inter, 'Helvetica Neue', Helvetica, Arial, 'Liberation Sans', sans-serif";
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* The renderer is told exactly where its fonts are. On Linux it does not find them by itself, and
 * letting it scan every font on the machine costs seconds each time a picture is drawn. */
const here = (list) => list.filter((f) => fs.existsSync(f));
const dirs = here(['/usr/share/fonts', '/usr/local/share/fonts']);
const files = dirs.length ? [] : here(['/System/Library/Fonts/Helvetica.ttc', '/System/Library/Fonts/HelveticaNeue.ttc', 'C:\\Windows\\Fonts\\arial.ttf']);
const FONTS = { loadSystemFonts: !dirs.length && !files.length, fontDirs: dirs, fontFiles: files, defaultFontFamily: 'Inter' };

/* Runs to the end once started, so pictures of graphs that visitors sent are made in draw.mjs's separate process. */
export function toPng(svg, widthPx) {
  return new Resvg(svg, { fitTo: { mode: 'width', value: widthPx }, background: '#ffffff', font: FONTS }).render().asPng();
}

/* False if text would be left out of every picture because no font can be found. */
export function fontsWork() {
  const box = new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="200" height="50"><text x="5" y="30" font-family="${FONT}" font-size="20">Agents</text></svg>`, { font: FONTS }).getBBox();
  return !!box && box.width > 20;
}

/* "1 thread", "2 threads", "1,204 threads" */
export const count = (n, word) => Math.round(n).toLocaleString('en-US') + ' ' + word + (Math.round(n) === 1 ? '' : 's');

function wrap(text, size, maxWidth, maxLines) {
  const lines = [];
  let line = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const next = line ? line + ' ' + word : word;
    if (next.length * size * 0.53 <= maxWidth || !line) line = next;
    else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) { lines.length = maxLines; lines[maxLines - 1] = lines[maxLines - 1].replace(/.{0,2}$/, '') + '…'; }
  return lines;
}

/* The link preview (1200 x 630, the shape X and others show): the headline and the numbers on the left,
 * the whole picture, untouched, on the right. */
export function cardSvg(pic, site) {
  const W = 1200, H = 630, pad = 56, picH = H - 2 * 28, picW = Math.min(560, picH * pic.width / pic.height);
  const picX = W - 28 - picW, textW = picX - pad - 40;
  const s = pic.stats;
  const size = pic.title.length > 70 ? 40 : 48, title = wrap(pic.title, size, textW, 5);
  const facts = [
    count(s.threads, 'thread') + ', ' + count(s.subagents, 'subagent'),
    count(s.a2a, 'message') + ' between agents',
    count(s.human, 'prompt') + ' typed by hand',
  ];
  let y = 96 + size * 0.4;
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="${FONT}">`,
    `<rect width="${W}" height="${H}" fill="#f4f6f5"/>`,
    `<rect x="${picX - 12}" y="16" width="${picW + 24}" height="${H - 32}" rx="10" fill="#ffffff" stroke="#d9dde3"/>`];
  for (const line of title) { out.push(`<text x="${pad}" y="${y}" font-size="${size}" font-weight="500" letter-spacing="-0.8" fill="#1d2530">${esc(line)}</text>`); y += size * 1.16; }
  y += 22;
  for (const line of facts) { out.push(`<text x="${pad}" y="${y}" font-size="25" fill="#5c6672">${esc(line)}</text>`); y += 38; }
  out.push(`<rect x="${pad}" y="${H - 96}" width="46" height="8" fill="#3c7566"/>`);
  out.push(`<text x="${pad}" y="${H - 52}" font-size="23" font-weight="600" fill="#2f6253">${esc(site)}</text>`);
  // the picture as swarm.js drew it, scaled to fit
  const inner = pic.svg.replace(/^<svg /, `<svg x="${picX}" y="${(H - picH) / 2}" width="${picW}" height="${picH}" preserveAspectRatio="xMidYMid meet" `)
    .replace(/ width="[\d.]+" height="[\d.]+" font-family=/, ' font-family=');
  out.push(inner, '</svg>');
  return out.join('');
}
