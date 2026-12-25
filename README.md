# agent-swarm-graph

Draw a network map of your AI agent activity: every agent that worked for you, whichever tool and model ran it, which one started which, the messages between them, and the prompts you typed yourself.

![Example made from made-up sample data](sample/example.png)

*The example uses made-up data.*

## Use it

**In the browser:** open <https://baiqnbaiqn.github.io/agent-swarm-graph/>, add your session folders, and download the picture. Add one folder per tool and per account; they add up into one picture.

**On the command line** (Node 18 or newer, no install step, no dependencies):

```
git clone https://github.com/BaiqnBaiqn/agent-swarm-graph
cd agent-swarm-graph
node cli.mjs --all --out graph.svg             # Claude Code and Codex, last 30 days
node cli.mjs --t3 --out graph.svg              # everything T3 Code ran, across every account
node cli.mjs --t3 --color model                # the same, coloured by model instead of by project
node cli.mjs --all --dir ~/.claude-work/projects --days 90 --names
node cli.mjs --sample --out sample.html        # the made-up sample
```

The web page and the command line run the same file, `swarm.js`.

### What it reads

| Tool | Folder | Notes |
|---|---|---|
| Claude Code | `~/.claude/projects` | Sessions and the subagents they started. |
| Codex | `~/.codex/sessions` | One agent per session file. |
| Antigravity (as run by T3 Code) | `~/.t3/userdata/providers` | One agent per conversation. |

Every agent in those files counts, whichever model ran it: Claude, GPT, Gemini or anything else the tool was pointed at. The picture lists the models under the legend, with the number of agents on each.

A second account is just another folder: pass `--dir` again (or add it on the page) with that account's `projects` or `sessions` folder. A session file is counted once even if its folder is added twice.

### T3 Code

T3 Code starts many agents as separate sessions, under whichever accounts you have set up. `--t3` handles that in one command:

```
node cli.mjs --t3                              # T3 home defaults to ~/.t3
node cli.mjs --t3 --json counts.json           # also save the counts, to open on the web page
```

- **Every account's folder.** It reads T3 Code's settings for each account's home path, adds the usual homes and the provider folders T3 manages itself, and reads the session files in all of them.
- **Who started whom.** It opens T3 Code's records read-only and takes from them which thread started which, which prompts a person typed, and which session files belong to each thread. Each T3 thread then stands in for its session files, so nothing is counted twice.
- **Every tool and model.** A thread counts whichever tool and model ran it. A thread from a tool whose session files this reader does not know is still drawn, from T3 Code's own records, under that tool's name and model.
- **Everything else stays in.** Sessions in those folders that T3 Code did not start are drawn too, as their own threads.
- It reads thread titles, project names and counts from those records, never message text. Needs Node 22.5 or newer; on older versions use `python3 adapters/t3code.py` (below), which reads T3's records alone.

The web page cannot read T3 Code's records, so on the page those agents appear as unconnected threads. Run `--t3 --json counts.json` and open that file with "Open a data file" for the linked picture.

## Privacy

The web page exists only to make this easier to use. It gives the author nothing: no account, no upload, no analytics.

- **Nothing is uploaded.** The page is static files. Your browser reads your sessions and draws the picture on your own computer.
- **The page does not send data.** Its Content-Security-Policy is `default-src 'none'; connect-src 'none'`, so the browser blocks background requests (fetch, XHR, WebSocket, beacons), remote images, form posts and scripts from outside the folder. A policy like this cannot stop a page from navigating to another address, so the second half of the guarantee is the code itself: it contains no network calls and no navigation, and a test fails if either is added (`test/test.mjs`, "no code path can send data anywhere").
- **Counts, plus a few names.** The reader counts turns and messages, in every folder you give it. It also keeps each agent's model id, session titles, the short description of each subagent's task, and the last part of each project folder's name (a home folder becomes "Home"). Model names are shown in the picture even with names hidden; `--no-models` leaves them out. Only the last part of a path-like model id is kept, so a cloud deployment id does not carry its account number along. It does not keep message bodies, tool output, full paths, or session and tool ids. A test feeds it a marker secret and checks the marker is gone from the result.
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
| Models line | Every model that ran an agent, with the number of agents. An agent that used several models counts under the one that took most of its turns. |
| Colour | The agent's project. With `--color model` (or "Colour by model" on the page) it is the agent's model instead: the five most used get a colour each, the rest are grey. |

Known limits:

- Tested against Claude Code 2.1, Codex and Antigravity session files as found on one machine in December 2026. Other versions may store things differently.
- Codex's own subagent links are read if the file carries them; that path has not been tested against real files.
- Antigravity files do not say which project they belong to, so without T3 Code's records they are grouped as "Antigravity sessions".
- A prompt sent by another program through the SDK looks the same as a typed one in the files, so it is counted as typed.
- A resumed or forked session can repeat earlier history, which may count some turns twice.
- Session files of other tools are not read yet. With `--t3`, threads those tools ran are still counted from T3 Code's records. See "Other sources".

## Other sources

Anything that can produce this JSON can be drawn with `node cli.mjs --data file.json`, or opened on the page with "Open a data file":

```json
{
  "window": { "label": "Nov 25 – Dec 24, 2026", "days": 30 },
  "groups": [{ "id": "g1", "name": "Storefront" }],
  "agents": [{ "id": "a1", "parent": null, "group": "g1", "label": "Checkout redesign", "weight": 420, "model": "claude-opus-5-5" },
             { "id": "a2", "parent": "a1", "group": "g1", "label": "Write tests", "weight": 35, "model": "gpt-6.2-sol" }],
  "links":  [{ "a": "a1", "b": "a2", "n": 2 }],
  "human":  [{ "to": "a1", "n": 12 }],
  "auto":   [{ "to": "a1", "n": 3 }]
}
```

`weight` sets the circle's area, `links` are messages between agents, `human` is prompts typed, `auto` and `model` are optional. `model` is the model's id as its tool records it, from any maker.

`adapters/t3code.py` exports this format from [T3 Code](https://github.com/pingdotgg/t3code)'s local records alone (read-only, titles and counts only), for Node versions too old for `--t3`:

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
