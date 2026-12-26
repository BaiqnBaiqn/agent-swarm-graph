/* Draws a graph away from the thread that answers requests, and gives up after a time limit.
 * swarm.js lays a graph out by simulation, and a graph can be built to make that take minutes.
 * A visitor doing that to their own browser is their business; here it must not stall the site. */
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { createRequire } from 'node:module';

export class TooSlow extends Error {}

export function draw(data, options, timeoutMs) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { data, options }, resourceLimits: { maxOldGenerationSizeMb: 384 } });
    const timer = setTimeout(() => { worker.terminate(); reject(new TooSlow()); }, timeoutMs);
    worker.once('message', (pic) => { clearTimeout(timer); resolve(pic); });
    worker.once('error', (err) => { clearTimeout(timer); reject(err); });
    worker.once('exit', () => { clearTimeout(timer); reject(new TooSlow()); });   // a no-op once a picture has arrived
  });
}

if (!isMainThread) {
  const Swarm = createRequire(import.meta.url)('../../swarm.js');
  const pic = Swarm.render(workerData.data, workerData.options);
  parentPort.postMessage({ svg: pic.svg, width: pic.width, height: pic.height, title: pic.title, stats: pic.stats });
}
