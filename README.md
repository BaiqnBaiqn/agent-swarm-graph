# agent-swarm-graph

Draw a network map of your AI agent activity: every agent that worked for you, which one started which, the messages between them, and the prompts you typed yourself.

![Example made from made-up sample data](sample/example.png)

*The example uses made-up data.*

## Use it

**In the browser:** open <https://baiqnbaiqn.github.io/agent-swarm-graph/>, choose your Claude Code folder, and download the picture.

**On the command line** (Node 18 or newer, no install step, no dependencies):

```
git clone https://github.com/BaiqnBaiqn/agent-swarm-graph
cd agent-swarm-graph
node cli.mjs --claude --out graph.svg          # reads ~/.claude/projects, last 30 days
node cli.mjs --claude --days 90 --names        # longer period, with names shown
node cli.mjs --sample --out sample.html        # the made-up sample
```

The web page and the command line run the same file, `swarm.js`.

## Privacy

The web page exists only to make this easier to use. It gives the author nothing: no account, no upload, no analytics.

- **Nothing is uploaded.** The page is static files. Your browser reads your sessions and draws the picture on your own computer.
- **The page does not send data.** Its Content-Security-Policy is `default-src 'none'; connect-src 'none'`, so the browser blocks background requests (fetch, XHR, WebSocket, beacons), remote images, form posts and scripts from outside the folder. A policy like this cannot stop a page from navigating to another address, so the second half of the guarantee is the code itself: it contains no network calls and no navigation, and a test fails if either is added (`test/test.mjs`, "no code path can send data anywhere").
- **Counts, plus a few names.** The reader counts turns and messages. It also keeps session titles, the short description of each subagent's task, and the last part of each project folder's name (a home folder becomes "Home"). It does not keep message bodies, tool output, full paths, or session and tool ids. A test feeds it a marker secret and checks the marker is gone from the result.
- **Names are hidden by default, everywhere.** On the page and on the command line, for every source, projects are drawn as "Project 1", "Project 2" and threads get no labels until you turn names on (`--names`). The saved counts file follows the same setting and has its ids renumbered. A session title can repeat the first words of a prompt, so with names on, read every label before you post the picture.
- **You can check all of this.** Turn off your network after the page loads and it still works, or skip the page and use the command line.

## How it counts

| In the picture | What it is |
|---|---|
| Circle | One agent: a session, or a subagent a session started, that did any work in the period. Area grows with the number of turns it took. |
| Grey line | Messages between two agents. A subagent's task and its result count as two. Thicker means more. |
| Green line | Prompts typed into a session, fanning down from that project's block. |
| Tan line | Notifications from background tasks and scheduled runs. |
| Block at the top | A project. Width follows the prompts typed into it. The four largest are shown; the rest are grouped as "Other". |

Known limits:

- Tested against Claude Code 2.1 session files. Other versions may store things differently.
- A prompt sent by another program through the SDK looks the same as a typed one in the files, so it is counted as typed.
- A resumed or forked session can repeat earlier history, which may count some turns twice.
- Other tools are not read yet. See "Other sources".

## Other sources

Anything that can produce this JSON can be drawn with `node cli.mjs --data file.json`, or opened on the page with "Open a data file":

```json
{
  "window": { "label": "Nov 25 – Dec 24, 2026", "days": 30 },
  "groups": [{ "id": "g1", "name": "Storefront" }],
  "agents": [{ "id": "a1", "parent": null, "group": "g1", "label": "Checkout redesign", "weight": 420 },
             { "id": "a2", "parent": "a1", "group": "g1", "label": "Write tests", "weight": 35 }],
  "links":  [{ "a": "a1", "b": "a2", "n": 2 }],
  "human":  [{ "to": "a1", "n": 12 }],
  "auto":   [{ "to": "a1", "n": 3 }]
}
```

`weight` sets the circle's area, `links` are messages between agents, `human` is prompts typed, `auto` is optional.

`adapters/t3code.py` exports this format from [T3 Code](https://github.com/pingdotgg/t3code)'s local records (read-only, titles and counts only):

```
python3 adapters/t3code.py --days 30 > mine.local.json
node cli.mjs --data mine.local.json --out graph.svg --names
```

## Develop

```
npm test                      # node --test, no dependencies
node sample/make-sample.mjs   # rebuild the made-up sample
```

Files: `swarm.js` (reader, layout and drawing), `app.js` and `index.html` (the page), `cli.mjs` (command line).

## Credit

The look follows the agent ensemble network map in METR's report ["Independent Assessment of Plausible Worst-Case Misalignment in Anthropic Models"](https://metr.org/blog/2026-12-22-anthropic-alignment-assessment/) (December 2026, CC BY). This project is independent and is not affiliated with or endorsed by METR.

## Licence

MIT
