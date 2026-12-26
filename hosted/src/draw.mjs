/* Draws a published graph, SVG and both PNG files, away from the thread that answers requests, and
 * gives up after a time limit. swarm.js lays a graph out by simulation, and a graph can be built to
 * make that take minutes. A visitor doing that to their own browser is their business; here it must
 * not stall the site. */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';

export class TooSlow extends Error {}
export class TooLarge extends Error {}

/* job: { data, options, svgBytes, site }. Resolves with { svg, title, stats, png, card }. */
export function draw(job, timeoutMs) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: job, resourceLimits: { maxOldGenerationSizeMb: 384 } });
    let settled = false;
    const settle = (fn, value) => { if (!settled) { settled = true; clearTimeout(timer); fn(value); } };
    // On a timeout, wait until the worker has really stopped before saying so: the caller's place in
    // the queue is only given up once the work it started is no longer using a processor.
    const timer = setTimeout(() => { worker.terminate().then(() => settle(reject, new TooSlow())); }, timeoutMs);
    worker.once('message', (m) => { worker.terminate(); settle(m.tooLarge ? reject : resolve, m.tooLarge ? new TooLarge() : m); });
    worker.once('error', (err) => settle(reject, err));
    worker.once('exit', () => settle(reject, new TooSlow()));
  });
}

if (!isMainThread) {
  const Swarm = createRequire(import.meta.url)('../../swarm.js');
  const { toPng, cardSvg } = await import('./picture.mjs');
  const { data, options, svgBytes, site } = workerData;
  const pic = Swarm.render(data, options);
  if (pic.svg.length > svgBytes) parentPort.postMessage({ tooLarge: true });
  else parentPort.postMessage({ svg: pic.svg, title: pic.title, stats: pic.stats, png: toPng(pic.svg, 2400), card: toPng(cardSvg(pic, site), 1200) });
}
