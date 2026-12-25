#!/usr/bin/env python3
"""Export agent activity from T3 Code's local records to the agent-swarm-graph data format.

Reads the database read-only. Stores thread titles, project names and counts; never message text.

    python3 adapters/t3code.py --days 30 > data.json
    node cli.mjs --data data.json --out graph.svg
"""
import argparse, collections, datetime, json, os, sqlite3, sys

p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
p.add_argument("--db", default=os.path.join("~", ".t3", "userdata", "statev2.sqlite"), help="path to T3 Code's state database")
p.add_argument("--days", type=int, default=30)
a = p.parse_args()

now = datetime.datetime.now().astimezone()
start = (now - datetime.timedelta(days=a.days - 1)).replace(hour=0, minute=0, second=0, microsecond=0)
START = start.astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
label = f"{start.strftime('%b')} {start.day} – {now.strftime('%b')} {now.day}, {now.year}"

db = sqlite3.connect("file:" + os.path.expanduser(a.db) + "?mode=ro", uri=True)
q = lambda s, *args: db.execute(s, args).fetchall()

projects = dict(q("select project_id, title from projection_projects"))
items = dict(q("select thread_id, item_count from orchestration_v2_projection_thread_item_counts"))
threads = {}
for tid, pid, title, created, parent, model in q("""select thread_id, project_id, title, created_at,
        json_extract(payload_json,'$.lineage.parentThreadId'), json_extract(payload_json,'$.modelSelection.model')
        from orchestration_v2_projection_threads"""):
    threads[tid] = dict(id=tid, project=pid, title=title or "", created=created or "", parent=parent, runs=0, model=model or "", top=0)
for tid, n in q("select thread_id, count(*) from orchestration_v2_projection_runs where requested_at>=? group by 1", START):
    if tid in threads:
        threads[tid]["runs"] = n
# the model each thread ran on: the one most of its runs in the period used, whatever its maker
for tid, model, n in q("""select thread_id, json_extract(payload_json,'$.modelSelection.model'), count(*)
        from orchestration_v2_projection_runs where requested_at>=? group by 1, 2""", START):
    t = threads.get(tid)
    if t and model and n > t["top"]:
        t["model"], t["top"] = model, n
active = {tid: t for tid, t in threads.items() if t["runs"] or t["created"] >= START}

links = collections.Counter(); human = collections.Counter(); auto = collections.Counter()
for to, by, sender, notif, sched in q("""select thread_id, json_extract(payload_json,'$.createdBy'),
        json_extract(payload_json,'$.senderThreadId'), json_extract(payload_json,'$.notification') is not null,
        json_extract(payload_json,'$.scheduledTaskId') is not null
        from orchestration_v2_projection_messages where role='user' and created_at>=?""", START):
    if to not in active:
        continue
    if by == "user":
        human[to] += 1
    elif notif or sched:
        auto[to] += 1
    elif sender in active and sender != to:
        links[tuple(sorted((sender, to)))] += 1
# a finished subagent's result going back to the thread that started it counts as one message
for parent, child, status in q("select thread_id, child_thread_id, status from orchestration_v2_projection_subagents where started_at>=?", START):
    if status == "completed" and parent in active and child in active:
        links[tuple(sorted((parent, child)))] += 1

# short ids: the database's own ids are not needed outside it
tid = {t: "t%d" % i for i, t in enumerate(sorted(active))}
used = sorted({t["project"] for t in active.values()})
gid = {g: "p%d" % i for i, g in enumerate(used)}
out = dict(
    window=dict(label=label, days=a.days),
    groups=[dict(id=gid[g], name=projects.get(g, "No project")) for g in used],
    agents=[dict(id=tid[t["id"]], parent=tid[t["parent"]] if t["parent"] in active else None, group=gid[t["project"]],
                 label=t["title"], weight=max(1, items.get(t["id"], t["runs"])), model=t["model"]) for t in active.values()],
    links=[dict(a=tid[k[0]], b=tid[k[1]], n=n) for k, n in links.items()],
    human=[dict(to=tid[k], n=n) for k, n in human.items()],
    auto=[dict(to=tid[k], n=n) for k, n in auto.items()],
)
json.dump(out, sys.stdout)
