# Make someone's agent swarm graph

This page is for an AI coding agent whose user asked for their agent swarm graph. Follow it from top to bottom. A person can follow it too.

The tool counts the user's AI agent sessions (Claude Code, Codex, Antigravity, and everything T3 Code ran) and draws them as a network map and four charts. It reads files on this computer, keeps counts, and makes no network requests. It has no dependencies and no install step.

## Rules

- **Send nothing anywhere.** Do not upload, post or paste the output to any site or service. The user does that themselves if they want to.
- **Leave names hidden** unless the user asks for them. Without `--names`, the picture and the counts file hold no project name and no thread title.
- **Only read.** Do not change, move or delete anything in the session folders.

## Steps

1. Check Node: `node --version` must be 18 or newer. `--t3` needs 22.5 or newer.

2. Get the tool, if this folder is not already a copy of it:

   ```
   git clone --depth 1 https://github.com/BaiqnBaiqn/agent-swarm-graph
   cd agent-swarm-graph
   ```

3. Choose where to read from:
   - Always `--all`: Claude Code and Codex sessions in their usual places.
   - Add `--t3` if the folder `~/.t3` exists and Node is 22.5 or newer. It adds every account T3 Code knows about and its records of which agent started which.
   - Add `--dir FOLDER` for each further account the user tells you about (a `projects` or `sessions` folder).

4. Make the graph. Write the output to a folder of its own in the user's home folder, not into the tool's folder:

   ```
   mkdir -p ~/swarm-graph
   node cli.mjs --all --days 30 --charts --out ~/swarm-graph/graph.html --json ~/swarm-graph/counts.json
   ```

   Add `--t3` and any `--dir` from step 3. A large history can take a minute.

5. Tell the user:
   - the numbers from the last line it printed (agents, threads, messages between agents, prompts) and the models line above it;
   - where the files are: `graph.html` (the map), `graph-daily.svg`, `graph-steering.svg`, `graph-models.svg`, `graph-fanout.svg` (the charts) and `counts.json` (the counts);
   - that they can open `graph.html` in a browser, and offer to open it for them.

6. If the user wants a page for their graph or a picture to post, they do this themselves: open <https://myswarm.jwalk.dev>, tick the agreement box, choose "Open a data file" and pick `~/swarm-graph/counts.json`. Tell them the site adds the counts, without names, to a study, and that it says so before it reads the file.

## If the user asks for something else

| They ask for | Do this |
|---|---|
| Names in the picture | Add `--names`. Warn them first: `graph.html` and `counts.json` will then hold their project names and thread titles. On the site they can type codenames over any of them before publishing. |
| A longer or shorter period | `--days 7`, `--days 90`, or `--days 0` for everything. |
| Colours by model | Add `--color model`. |
| No model names at all | Add `--no-models`. |
| A headline of their own | `--title "..."`. |

`node cli.mjs --help` lists every option.

## If it does not work

- **"No session files found."** The sessions are somewhere else. Ask the user where their tools keep them, and pass each folder with `--dir`. Claude Code uses `~/.claude/projects` (or `projects` inside `CLAUDE_CONFIG_DIR`), Codex uses `~/.codex/sessions` (or `sessions` inside `CODEX_HOME`).
- **`--t3` fails.** Leave it out. The graph is then made from the session files alone, and threads that T3 Code started appear unconnected.
- **Very few agents.** Try `--days 90`. Only agents that did any work in the period are counted.

## What the tool keeps and what it does not

It keeps counts of turns and messages, which agent started which, each agent's model id, and (only with `--names`) the last part of each project folder's name, session titles and the short description of each subagent's task. It never keeps the text of a prompt or a reply, tool output, or a full path. The README's Privacy section has the details and the tests that hold it to them.
