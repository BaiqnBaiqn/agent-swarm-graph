# agent-swarm-graph

Draw a network map of your AI agent activity: every agent that worked for you, whichever tool and model ran it, which one started which, the messages between them, and the prompts you typed yourself.

![Example made from made-up sample data](sample/example.png)

*The example uses made-up data.*

## Use it

**In the browser:** open <https://myswarm.jwalk.dev>, add your session folders, and download the picture. Add one folder per tool and per account; they add up into one picture. Making a graph there adds its counts, with no names, to a study of how people use their agents; the page asks you first. Signing in is optional and is only for publishing a finished graph to a public link. See [The hosted site](#the-hosted-site).

**With no server at all:** <https://baiqnbaiqn.github.io/agent-swarm-graph/> is the same tool as static files. It has no sign-in and no study, and cannot send anything anywhere.

**By asking your agent:** paste this into Claude Code, Codex or any coding agent on your computer. It clones this repository, follows [MAKE-MY-GRAPH.md](MAKE-MY-GRAPH.md), and writes the map, the charts and a counts file to `~/swarm-graph`. Nothing is sent anywhere.

```
Make my agent swarm graph with https://github.com/BaiqnBaiqn/agent-swarm-graph
Clone it and follow MAKE-MY-GRAPH.md in it. It counts my AI agent sessions on this computer and draws them; it needs Node and nothing else.
Send nothing anywhere and leave names hidden unless I ask for them. When you finish, tell me the numbers and where the files are.
```

To see the result on the hosted site, choose "Open a data file" there and pick `~/swarm-graph/counts.json`.

**On the command line** (Node 18 or newer, no install step, no dependencies):

```
git clone https://github.com/BaiqnBaiqn/agent-swarm-graph
cd agent-swarm-graph
node cli.mjs --all --out graph.svg             # Claude Code and Codex, last 30 days
node cli.mjs --t3 --out graph.svg              # everything T3 Code ran, across every account
node cli.mjs --t3 --color model                # the same, coloured by model instead of by project
node cli.mjs --all --dir ~/.claude-work/projects --days 90 --names
node cli.mjs --all --charts                    # also write the four charts beside the picture
node cli.mjs --sample --out sample.html        # the made-up sample
```

The web page and the command line run the same file, `swarm.js`.

### More than the map

The same counts are also drawn as four charts, on the page under the map and with `--charts` on the command line. They show counts and model names only, never a project name or a thread title.

| Chart | What it shows |
|---|---|
| Agents each day | How many agents took at least one turn on each day. |
| Who steers | The share of the messages agents received that a person typed, that other agents sent, and that came from scheduled tasks, over a rolling 7 days. |
| By model | The share of all turns each model took. |
| Fan-out | How many threads started no subagents, 1 to 4, 5 to 9, and so on up to 100 or more. |

The idea for the first, second and fourth comes from the charts of agent activity in METR's report (see [Credit](#credit)).

### Codenames

On the page, with names switched on, "Rename or hide names" lists every project and thread title with a box to type over. The picture, the saved files and anything published from the hosted site show what you typed. The real names stay in the page.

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

Your session files are read on your own computer, by the command line or by your browser, and are never uploaded. That holds for both pages. This section is about the static page and the command line, which send nothing at all. The hosted site is different: making a graph there adds its counts, with no names, to a study, which you agree to first, and it can publish a graph when you press Publish. Exactly what it sends and stores is under [The hosted site](#the-hosted-site).

- **Nothing is uploaded.** The static page is files and nothing else. Your browser reads your sessions and draws the picture on your own computer. It gives the author nothing: no account, no upload, no analytics.
- **The static page does not send data.** Its Content-Security-Policy is `default-src 'none'; connect-src 'none'`, so the browser blocks background requests (fetch, XHR, WebSocket, beacons), remote images, form posts and scripts from outside the folder. A policy like this cannot stop a page from navigating to another address, so the second half of the guarantee is the code itself: it contains no network calls and no navigation, and a test fails if either is added (`test/test.mjs`, "no code path can send data anywhere").
- **Counts, plus a few names.** The reader counts turns and messages, in every folder you give it. It also keeps each agent's model id, session titles, the short description of each subagent's task, and the last part of each project folder's name (a home folder becomes "Home"). Model names are shown in the picture even with names hidden; `--no-models` leaves them out. Only the last part of a path-like model id is kept, so a cloud deployment id does not carry its account number along. It does not keep message bodies, tool output, full paths, or session and tool ids. A test feeds it a marker secret and checks the marker is gone from the result.
- **Names are hidden by default, everywhere.** On the page and on the command line, for every source, projects are drawn as "Project 1", "Project 2" and threads get no labels until you turn names on (`--names`). The saved counts file follows the same setting and has its ids renumbered. A session title can repeat the first words of a prompt, so with names on, read every label before you post the picture.
- **You can check all of this.** Turn off your network after the page loads and it still works, or skip the page and use the command line.

## The hosted site

<https://myswarm.jwalk.dev> is the same tool with a small server behind it (`hosted/`). The graph is still made in your browser by the same `swarm.js`, and session files are still never uploaded. The server adds three things a static page cannot do.

| | What it is for | When anything is sent |
|---|---|---|
| **Publish** | Gives a finished graph its own public page, with a preview picture for posts, and optionally a place in the gallery. | Only when you press "Publish this graph". Needs sign-in. |
| **The study** | The project collects numbers on how people use their agents. Making a graph on the hosted site means taking part. | Each time a graph of your own is drawn, after you have ticked "I agree". The folder and file buttons are switched off until you do. No sign-in. |
| **Sign-in** | So that you, and only you, can list and delete what you published. | When you choose to sign in. |

### What is sent

Both send the output of `Swarm.clean`: the same file "Download the counts" saves. For each agent that is a number, the agent that started it, a numbered project, how many turns it took and its model id; then the message counts between agents, the prompt counts, the totals for each day (agents at work, turns, and messages by who sent them), the period, and which tools the sessions came from. It never contains prompts, replies, code or paths, because the reader never kept them.

- **Publish** sends those counts plus your headline and layout choices. Project names and thread titles are included only if you turned names on, and as codenames where you typed codenames over them. The server runs `Swarm.clean` again on what it receives, so names sent with names off are dropped before anything is stored.
- **The study** sends those counts with names always left out, whatever the names setting says. A new headline or layout sends nothing. A new period or another folder changes the numbers, so they are sent again and replace the entry that tab sent before. The made-up sample is never sent.

The page's Content-Security-Policy is `default-src 'none'; connect-src 'self'`, so the browser can talk to the site itself and to nothing else. One script, `hosted/public/publish.js`, makes requests, from one function, to two addresses. A test fails if another network call appears anywhere on the page.

### What is stored

One SQLite file with three tables. This list is the whole of it, and a test fails if the database gains a column that is not named here.

| Field | What it holds |
|---|---|
| `users.id` | A random id made by the site. |
| `users.provider` | `github` or `google`. |
| `users.account_hash` | A keyed hash (HMAC-SHA256) of your account number at that provider. Without the key, which is held only in the server's settings, it cannot be turned back into the number. |
| `users.created` | The day you first signed in. |
| `graphs.id` | A random id. It is the public link. |
| `graphs.user_id` | Which user published it. Never shown. |
| `graphs.created` | When it was published. |
| `graphs.listed` | Whether you asked for it to be in the gallery. |
| `graphs.names` | Whether you published it with names on. |
| `graphs.options` | Your headline, the layout seed and the colouring. |
| `graphs.data` | The cleaned counts. Public: anyone with the link can download them. |
| `graphs.headline`, `graphs.summary`, `graphs.svg`, `graphs.png`, `graphs.card` | The pictures and captions, drawn on the server from `graphs.data` and `graphs.options`. Nobody can upload a picture. |
| `study.id` | A random id. It is the link that removes the entry. |
| `study.created` | The day it was added. |
| `study.digest` | A hash of the entry, so the same numbers added twice are kept once. |
| `study.data` | The cleaned counts with names left out. |

Not stored anywhere: your name, email, picture or username; any access token; your IP address; anything linking a study entry to an account or to a published graph. The application writes no request log. The site runs on Railway, whose network, like any host's, logs requests (address, path, time).

### Sign-in

- GitHub is asked for no scope, which gives no access to repositories. Google is asked for `openid` alone, which does not include name, email or picture.
- The server reads one value from the answer, the account number, and stores only its keyed hash. GitHub's access token is used once for that and then dropped.
- Two cookies, both unreadable by scripts: one keeps you signed in for 30 days, one lasts ten minutes while you are at the provider. A visitor who does not sign in gets no cookie.

### Deleting

- A published graph: "Delete" on its page or under "My graphs". The page, the pictures and the counts are removed at once.
- An account: "Delete my account and all my graphs" removes the user row and every graph.
- A study entry: the link shown under your graph. Nothing else can find it, because nothing links it to you.
- Copies others already made, such as a preview picture a social network keeps, are theirs to expire.

### Why it is built this way

- **Sign-in does only what a static page cannot.** Making a graph needs no account, so it asks for none. Publishing needs an owner, so that a graph can be deleted by the person who made it and by nobody else.
- **The server draws the pictures.** A published picture is always what `swarm.js` draws from the stored counts. The site never hosts an uploaded image.
- **The study is asked first, and there is a way round it.** The hosted page reads nothing of yours until you tick a box that says what will be stored, and what is stored is counts with no names and no account. Anyone who would rather share nothing has the static page and the command line, which send nothing at all.
- **A graph cannot stall the site.** Layout is a simulation, and a graph can be built to make it run for minutes. The server draws each published graph in a separate process that is killed at a time limit, takes on only a couple at once, and counts attempts per account, so one crafted request costs its sender a refusal and nobody else anything.
- **No framework and one dependency.** The server is Node's own `http`, `crypto` and `sqlite` modules. OAuth is written out in `hosted/src/auth.mjs` (about 120 lines) so that every request made on a visitor's behalf can be read in one place. The one dependency, `@resvg/resvg-js`, turns SVG into PNG.
- **The static page is untouched.** The hosted page cuts the tool's markup out of `index.html` and serves `swarm.js` and `app.js` as they are, so the two cannot drift apart, and the static page keeps its `connect-src 'none'`.

### Run it yourself

```
cd hosted
npm install
PUBLIC_URL=http://localhost:8080 SESSION_SECRET=$(openssl rand -hex 32) ID_HASH_KEY=$(openssl rand -hex 32) node server.mjs
```

With no OAuth settings it serves the tool and the study and makes no mention of publishing. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`, or the `GOOGLE_` pair, to turn sign-in on; the callback addresses are `/auth/github/callback` and `/auth/google/callback`. `hosted/server.mjs` lists every setting. `hosted/Dockerfile` is what the live site is built from.

## How it counts

| In the picture | What it is |
|---|---|
| Circle | One agent: a session, or a subagent a session started, that did any work in the period. Area grows with the number of turns it took. |
| Grey line | Messages between two agents. A subagent's task and its result count as two. Thicker means more. |
| Green line | Prompts typed into a session, fanning down from that project's block. |
| Tan line | Notifications from background tasks and scheduled runs. |
| Block at the top | A project. Width follows the prompts typed into it. The four largest are shown; the rest are grouped as "Other". |
| Models line | Every model that ran an agent, with the number of agents. An agent that used several models counts under the one that took most of its turns. |
| Charts over time | Days are counted in UTC. A message is "from other agents" when an agent sent it: a subagent's task and its result, or a prompt an orchestrator delivered. Prompts and messages that only an orchestrator's records know about carry no date, so the map can count more of them than these charts do. |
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
  "auto":   [{ "to": "a1", "n": 3 }],
  "daily":  [{ "day": "2026-12-24", "agents": 2, "turns": 61, "human": 4, "agent": 2, "auto": 1 }]
}
```

`weight` sets the circle's area, `links` are messages between agents, `human` is prompts typed, `auto`, `model` and `daily` are optional. `daily` holds the totals for each day (agents at work, turns, and the messages agents received from a person, from other agents and from scheduled tasks) and is what the two charts over time are drawn from. `model` is the model's id as its tool records it, from any maker.

`adapters/t3code.py` exports this format from [T3 Code](https://github.com/pingdotgg/t3code)'s local records alone (read-only, titles and counts only), for Node versions too old for `--t3`:

```
python3 adapters/t3code.py --days 30 > mine.local.json
node cli.mjs --data mine.local.json --out graph.svg --names
```

## Develop

```
npm test                      # the engine, the static page and the command line: node --test, no dependencies
node sample/make-sample.mjs   # rebuild the made-up sample
cd hosted && npm install && npm test   # the hosted site, against a stand-in for GitHub and Google
```

Files: `MAKE-MY-GRAPH.md` (the steps an agent follows when asked for a graph), `swarm.js` (reader, layout and drawing), `app.js` and `index.html` (the page), `cli.mjs` (command line), `hosted/` (the hosted site: `src/app.mjs` routes, `src/auth.mjs` sign-in, `src/store.mjs` storage, `src/pages.mjs` pages, `src/draw.mjs` and `src/picture.mjs` the pictures, `public/publish.js` the two buttons).

## Credit

The look follows the agent ensemble network map in METR's report ["Independent Assessment of Plausible Worst-Case Misalignment in Anthropic Models"](https://metr.org/blog/2026-12-22-anthropic-alignment-assessment/) (December 2026, CC BY). This project is independent and is not affiliated with or endorsed by METR.

## Licence

MIT
