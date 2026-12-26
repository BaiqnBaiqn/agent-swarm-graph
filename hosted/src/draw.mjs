/* Draws a published graph, SVG and both PNG files, in a separate process that is killed if it runs
 * past a time limit. swarm.js lays a graph out by simulation, and a graph can be built to make that
 * take minutes; the PNG renderer is native code that nothing inside this process can interrupt.
 * A visitor doing that to their own browser is their business; here it must not stall the site,
 * so the work is done where it can be stopped for certain. */
import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export class TooSlow extends Error {}
export class TooLarge extends Error {}
const CHILD = 'draw-one-graph';

/* job: { data, options, svgBytes, site }. Resolves with { svg, title, stats, png, card }, and only
 * settles once the process has gone, so the caller's place is given up when the work has really stopped. */
export function draw(job, timeoutMs, execPath = process.execPath) {
  return new Promise((resolve, reject) => {
    const child = fork(fileURLToPath(import.meta.url), [CHILD], { execPath, serialization: 'advanced', execArgv: ['--max-old-space-size=384'], env: {} });
    let answer = null, settled = false;
    const settle = (fn, value) => { if (!settled) { settled = true; clearTimeout(timer); fn(value); } };
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.on('message', (m) => { answer = m; });
    // 'error' with no process id means it never started, and then no 'exit' will follow
    child.on('error', (err) => { if (child.pid === undefined) settle(reject, err); else child.kill('SIGKILL'); });
    child.on('exit', () => {
      if (!answer) settle(reject, new TooSlow());
      else if (answer.tooLarge) settle(reject, new TooLarge());
      else settle(resolve, Object.assign(answer, { png: Buffer.from(answer.png), card: Buffer.from(answer.card) }));
    });
    child.send(job, (err) => { if (err && child.pid !== undefined) child.kill('SIGKILL'); });
  });
}

if (process.argv[2] === CHILD) {
  const Swarm = createRequire(import.meta.url)('../../swarm.js');
  const { toPng, cardSvg } = await import('./picture.mjs');
  process.once('message', ({ data, options, svgBytes, site }) => {
    const pic = Swarm.render(data, options);
    const answer = pic.svg.length > svgBytes ? { tooLarge: true }
      : { svg: pic.svg, title: pic.title, stats: pic.stats, png: toPng(pic.svg, 2000), card: toPng(cardSvg(pic, site), 1200) };
    process.send(answer, () => process.exit(0));
  });
}
