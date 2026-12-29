/* The site's pages, as plain functions from data to HTML. Every value that did not come from this file
 * goes through html`...`, which escapes it; only values wrapped in raw() are inserted as they are. */
import { PROVIDERS } from './auth.mjs';

export const REPO = 'https://github.com/BaiqnBaiqn/agent-swarm-graph';
export const STATIC_PAGE = 'https://baiqnbaiqn.github.io/agent-swarm-graph/';

const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
class Raw { constructor(text) { this.text = text; } }
export const raw = (text) => new Raw(String(text));
export function html(strings, ...values) {
  let out = strings[0];
  values.forEach((v, k) => {
    const parts = Array.isArray(v) ? v : [v];
    out += parts.map((p) => (p instanceof Raw ? p.text : p == null || p === false ? '' : escape(p))).join('') + strings[k + 1];
  });
  return new Raw(out);
}

const day = (iso) => new Date(iso).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });

function signInLinks(ctx, next) {
  return ctx.providers.map((p) => html`<a class="btn" href="/auth/${p}${next ? '?next=' + next : ''}" data-signin>Sign in with ${PROVIDERS[p].label}</a>`);
}

function layout(ctx, { title, description, path, image, body, scripts = [], wide = false, noIndex = false }) {
  const url = ctx.origin + path;
  const nav = ctx.user
    ? html`<a href="/me">My graphs</a><form method="post" action="/auth/signout"><button class="linkish" type="submit">Sign out</button></form>`
    : ctx.providers.length ? html`<span class="signin">Sign in: ${ctx.providers.map((p, k) => html`${k ? raw(' · ') : ''}<a href="/auth/${p}">${PROVIDERS[p].label}</a>`)}</span>` : '';
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${url}">${noIndex ? raw('\n<meta name="robots" content="noindex">') : ''}
<meta property="og:type" content="website">
<meta property="og:site_name" content="Agent swarm graph">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${ctx.origin + image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${title}">
<meta name="twitter:description" content="${description}">
<meta name="twitter:image" content="${ctx.origin + image}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/style.css">
<link rel="stylesheet" href="/hosted.css">
</head>
<body data-user="${ctx.user ? ctx.user.provider : ''}">
<nav class="top" aria-label="Site">
  <a class="brand" href="/">Agent swarm graph</a>
  <span class="links"><a href="/gallery">Gallery</a><a href="${REPO}" rel="noopener">Source</a>${nav}</span>
</nav>
<main${wide ? raw(' class="wide"') : ''}>
${body}
  <footer>
    <a href="/privacy">What this site stores</a> · <a href="${REPO}" rel="noopener">Source on GitHub</a> · MIT licence ·
    <a href="${STATIC_PAGE}" rel="noopener">Offline page, no server</a>
  </footer>
</main>
${scripts.map((s) => html`<script src="${s}"></script>`)}
</body>
</html>
`.text;
}

/* ---------- home: the sample, what the tool is, and the tool itself ---------- */
export function home(ctx, { sampleSvg, tool, counts }) {
  const canPublish = ctx.providers.length > 0;
  const body = html`
  <header>
    <h1>Agent swarm graph</h1>
    <p class="lead">A picture of how many AI agents worked for you, who started whom, and how much of it you typed yourself.</p>
  </header>

  <figure class="hero">
    <div class="graph">${raw(sampleSvg)}</div>
    <figcaption>Made-up sample data. Yours is drawn in your browser, from your own session files.</figcaption>
  </figure>

  <section class="how" aria-label="How it works">
    <ol>
      <li><strong>Pick your session folders.</strong> Claude Code, Codex and Antigravity keep a record of every session on your computer. Your browser reads those files where they are.</li>
      <li><strong>Get the map.</strong> One circle per agent, grey lines for the messages between agents, green lines for the prompts you typed.</li>
      <li><strong>Keep it or post it.</strong> Download the picture${canPublish ? ', or sign in and publish it to a link with a preview that shows well in a post' : ''}.</li>
    </ol>
    <p>Making a graph here adds its counts, with no names, to a study of how people use their agents. You are asked before the page reads anything.</p>
    <p><a class="btn primary" href="#make">Make yours</a> <a class="btn" href="/gallery">See the gallery</a></p>
  </section>

  <section class="privacy" aria-label="Privacy">
    <h2>Your session files never leave your computer</h2>
    <ul>
      <li><strong>Nothing is uploaded to draw the graph.</strong> Your browser reads the files and draws the picture, signed in or not. It is the same code as the <a href="${STATIC_PAGE}" rel="noopener">offline page</a>.</li>
      <li><strong>Your graph's counts go to a study, and you agree to that first.</strong> This site collects numbers on how people use their agents. The folder buttons stay switched off until you tick the box that says so. What is sent is counts with no names, tied to no account, and you get a link that removes them.</li>
      <li><strong>Nothing else is sent${canPublish ? ' unless you press Publish' : ''}.</strong> ${canPublish ? 'Publish lists what it sends before you press it. ' : ''}The made-up sample needs no agreement and is never sent.</li>
      ${canPublish ? html`<li><strong>Publishing is your choice.</strong> It sends the finished graph's counts, the same file "Download the counts" saves: how much each agent did, who started whom, message counts and model names. Project names and thread titles are left out unless you turned names on.</li>
      <li><strong>Sign-in is only for publishing.</strong> The site asks GitHub or Google to confirm who you are and nothing else. It stores no name, no email and no access token, only a scrambled account number, so that you can find and delete your graphs later.</li>` : ''}
      <li><strong>This page talks to this site only.</strong> Its security policy makes the browser block requests to anywhere else. There are no analytics and no scripts from other sites.</li>
      <li><strong>Counts, plus a few names.</strong> The reader counts turns and messages. It also reads each agent's model id, session titles, the short description of each subagent's task and the last part of each project folder's name. It keeps no message bodies and no tool output, and names stay hidden until you turn them on.</li>
      <li><strong>Open source.</strong> <a href="/privacy">Exactly what the site stores</a>, and <a href="${REPO}" rel="noopener">the code that does it</a>.</li>
    </ul>
  </section>

  <section class="step agree" id="make" aria-label="The study">
    <h2>First: the study</h2>
    <p>This site is part of a study of how people use their AI agents: how many, how deep, which models, how much is typed by hand. To make a graph here you agree that its numbers are stored for that study.</p>
    <ul>
      <li><strong>Sent and stored:</strong> for each agent, how much it did, which agent started it, which numbered project it belongs to and its model id; the message and prompt counts, in total and for each day; the period; which tools the sessions came from.</li>
      <li><strong>Never sent:</strong> your session files, project names, thread titles, prompts, replies, code or file paths. The names setting below makes no difference here.</li>
      <li><strong>When:</strong> each time a graph of your own is drawn. If you change the period or add a folder, the new numbers replace the ones this tab sent before.</li>
      <li><strong>Not linked to you.</strong> No sign-in is needed and nothing is stored about who sent them. You get a link that removes them again.</li>
      <li><strong>Not shown on this site.</strong> The project's author reads the numbers and may publish findings from them, such as totals, averages and charts.</li>
      <li><strong>Rather share nothing?</strong> The <a href="${STATIC_PAGE}" rel="noopener">offline page</a> is the same tool with no server behind it, and the sample below needs no agreement.</li>
    </ul>
    <label class="check"><input id="agree" type="checkbox"> I agree: add the numbers of the graphs I make here to the study</label>
    <p class="note" id="agree-first">The folder and file buttons below switch on when you tick the box. The sample works without it.</p>
  </section>

  <div>
${raw(tool)}
  </div>

  <p class="note" id="study" hidden><span id="study-status" role="status" aria-live="polite"></span> <span id="study-done" hidden>If you change your mind, this link removes them: <a id="study-link" href="/"></a></span></p>
${canPublish ? html`
  <section class="step" id="publish" hidden aria-label="Publish">
    <h2>3. Publish it <span class="optional">optional</span></h2>
    <p>Publishing gives this graph its own public page, with a preview picture for posts. You can delete it at any time.</p>
    <p class="note" id="pub-sample" hidden>This is the made-up sample, which cannot be published. Add your own folders to publish yours.</p>
    <div id="pub-own">
      <p id="pub-what"></p>
      <p class="warn" id="pub-names" hidden>Names are on. Project names and thread titles will be public. Read every label in the picture first.</p>
      ${ctx.user ? html`
      <label class="check"><input id="pub-listed" type="checkbox"> Also show it in the <a href="/gallery">public gallery</a></label>
      <div class="choices"><button class="btn primary" id="pub-go" type="button">Publish this graph</button></div>` : html`
      <p>Sign in to publish. Your graph stays in this tab while you do.</p>
      <div class="choices">${signInLinks(ctx, 'publish')}</div>`}
      <p id="pub-status" role="status" aria-live="polite"></p>
      <div id="pub-done" hidden>
        <p><strong>Published.</strong> Anyone with this link can see it:</p>
        <p><a id="pub-link" href="/"></a></p>
        <div class="choices"><button class="btn" id="pub-copy" type="button">Copy the link</button><a class="btn" href="/me">My graphs</a></div>
      </div>
    </div>
  </section>` : ''}

${raw(counts)}
`;
  return layout(ctx, {
    title: 'Agent swarm graph: a picture of your AI agents\' work',
    description: 'Make a network map of your AI agent activity. Drawn in your browser; your session files never leave your computer.',
    path: '/', image: '/card.png', body,
    scripts: ['/swarm.js', '/sample/sample.js', '/app.js', '/publish.js'],
  });
}

/* ---------- one published graph ---------- */
export function graphPage(ctx, g, charts = []) {
  const mine = ctx.user && ctx.user.id === g.user_id, canDelete = mine || ctx.isAdmin;
  const link = ctx.origin + '/g/' + g.id;
  const post = 'https://x.com/intent/post?text=' + encodeURIComponent(g.headline) + '&url=' + encodeURIComponent(link);
  const body = html`
  <div class="graph">${raw(g.svg)}</div>
  <p class="note">${g.summary}. Published ${day(g.created)}. ${g.names ? '' : 'Project names and thread titles are hidden.'}</p>
  <div class="choices">
    <a class="btn primary" href="/#make">Make your own</a>
    <a class="btn" href="/g/${g.id}/graph.png" download="agent-swarm-graph.png">Download PNG</a>
    <a class="btn" href="/g/${g.id}/graph.svg" download="agent-swarm-graph.svg">SVG</a>
    <a class="btn" href="/g/${g.id}/counts.json" download="agent-swarm-graph.json">The counts (JSON)</a>
    <a class="btn" href="${post}" rel="noopener">Post on X</a>
  </div>
  <p class="note">Each circle is one agent. Grey lines are messages between agents, green lines are prompts a person typed. The picture is drawn from counts alone: no prompts, replies or code are stored here. <a href="/#make">How it counts</a>.</p>
  ${charts.length ? html`
  <h2>More views of the same counts</h2>
  ${charts.map((c) => html`<div class="graph">${raw(c.svg)}</div>`)}` : ''}
  ${canDelete ? html`
  <form class="danger" method="post" action="/g/${g.id}/delete">
    <p>${mine ? 'You published this.' : 'You are an administrator of this site.'} Deleting removes the page, the pictures and the counts from this site at once.</p>
    <button class="btn" type="submit">Delete this graph</button>
  </form>` : ''}
  <p class="note"><a href="${REPO}/issues/new?title=${encodeURIComponent('Report graph ' + g.id)}" rel="noopener">Report this graph</a></p>
`;
  return layout(ctx, { title: g.headline, description: g.summary + '. Made with Agent swarm graph.', path: '/g/' + g.id, image: '/g/' + g.id + '/card.png', body, wide: true });
}

function tiles(list) {
  return html`<ul class="tiles">${list.map((g) => html`
    <li><a href="/g/${g.id}"><img src="/g/${g.id}/card.png" width="1200" height="630" alt="" loading="lazy"><span class="t">${g.headline}</span><span class="s">${g.summary} · ${day(g.created)}</span></a></li>`)}
  </ul>`;
}

export function gallery(ctx, { list, page, pages }) {
  const body = html`
  <header>
    <h1>Gallery</h1>
    <p class="lead">Graphs people chose to list here. Each is drawn from counts alone.</p>
  </header>
  ${list.length ? tiles(list) : html`<p>No graphs are listed yet. <a href="/#make">Make the first one</a>.</p>`}
  ${pages > 1 ? html`<p class="pager">${page > 1 ? html`<a href="/gallery?page=${page - 1}">Newer</a>` : ''} Page ${page} of ${pages} ${page < pages ? html`<a href="/gallery?page=${page + 1}">Older</a>` : ''}</p>` : ''}
  <p><a class="btn primary" href="/#make">Make your own</a></p>
`;
  return layout(ctx, { title: 'Gallery · Agent swarm graph', description: 'Network maps of AI agent activity that people chose to publish.', path: '/gallery', image: '/card.png', body, wide: true });
}

export function account(ctx, { list, limit }) {
  const body = html`
  <header>
    <h1>My graphs</h1>
    <p class="lead">Signed in with ${PROVIDERS[ctx.user.provider].label}.</p>
  </header>
  ${list.length ? html`<ul class="mine">${list.map((g) => html`
    <li>
      <a href="/g/${g.id}"><img src="/g/${g.id}/card.png" width="1200" height="630" alt="" loading="lazy"></a>
      <div><a href="/g/${g.id}">${g.headline}</a>
        <span class="s">${g.summary} · ${day(g.created)} · ${g.listed ? 'in the gallery' : 'link only'} · ${g.names ? 'names shown' : 'names hidden'}</span>
        <form method="post" action="/g/${g.id}/delete"><button class="btn" type="submit">Delete</button></form></div>
    </li>`)}</ul>` : html`<p>You have not published a graph yet. <a href="/#make">Make one</a>.</p>`}
  <p class="note">You can keep up to ${limit} graphs.</p>
  <section class="privacy">
    <h2>What this site holds about you</h2>
    <ul>
      <li>A scrambled copy of your ${PROVIDERS[ctx.user.provider].label} account number, used only to recognise you when you sign in. No name, no email, no access token.</li>
      <li>The day you first signed in: ${day(ctx.user.created)}.</li>
      <li>The graphs above: their counts and the pictures drawn from them.</li>
      <li>Your id on this site, which means nothing anywhere else: <code>${ctx.user.id}</code></li>
    </ul>
    <form class="danger" method="post" action="/me/delete">
      <p>Deleting your account removes all of the above at once, graphs included.</p>
      <button class="btn" type="submit">Delete my account and all my graphs</button>
    </form>
  </section>
`;
  return layout(ctx, { title: 'My graphs · Agent swarm graph', description: 'Graphs you have published.', path: '/me', image: '/card.png', body });
}

export function privacy(ctx, { limits }) {
  const body = html`
  <header>
    <h1>What this site stores and sends</h1>
    <p class="lead">Short enough to read, and checked against the code by a test.</p>
  </header>
  <section>
    <h2>Making a graph</h2>
    <ul>
      <li>Your session files are read by your browser, on your computer. They are never uploaded, whether or not you are signed in.</li>
      <li>Before the page will read a folder or a file you tick a box agreeing that the counts of the graphs you make are added to the study, described below. The made-up sample needs no agreement.</li>
      <li>The page's security policy lets the browser talk to this site and nowhere else. The page's own code makes two kinds of request: your graph's counts to the study when the graph is drawn, and the same counts to be published when you press Publish.</li>
      <li>The pages load no analytics, no fonts, no scripts and no images from other sites.</li>
    </ul>
  </section>
  <section>
    <h2>Publishing a graph</h2>
    <ul>
      <li>Pressing Publish sends the cleaned counts of the graph on screen: for each agent a number, its parent, its project, how many turns it took and its model id; message counts between agents; prompt counts; the totals for each day (agents at work, turns, and messages by who sent them); the period; your headline and layout choices.</li>
      <li>With names hidden, the default, project names are replaced by "Project 1", "Project 2" and thread titles are blank. The server strips them again in case a browser sent them anyway.</li>
      <li>With names on, project names and thread titles are published as you saw them in the picture. If you typed codenames over them, the codenames are what is sent; the real names stay in your browser.</li>
      <li>Stored for each graph: those counts, the pictures drawn from them, the time, and whether you asked for it to be listed in the gallery.</li>
      <li>A published graph is public: anyone with the link can see it and download its counts. It is in the gallery only if you tick that box.</li>
      <li>You can delete a graph, or your account with every graph, at any time. It is removed from this site at once. Copies others already made, such as a preview picture kept by a social network, are theirs to expire.</li>
      <li>Limits: ${limits.perUser} graphs for each account, ${limits.maxAgents.toLocaleString('en-US')} agents in a graph.</li>
    </ul>
  </section>
  <section>
    <h2>The study</h2>
    <ul>
      <li>This project collects numbers on how people use their agents, and making a graph on this site means taking part. You agree by ticking the box above the folder buttons, which stay switched off until you do. Your browser remembers the tick; untick it and the page stops sending.</li>
      <li>When: each time a graph of your own is drawn. A new headline or layout sends nothing. A new period or another folder changes the numbers, so they are sent again and replace the ones that tab sent before.</li>
      <li>Sent and stored: the same cleaned counts as above, always with project names and thread titles left out, whatever the names setting says. That is, for each agent, how much it did, which agent started it, which numbered project it belongs to and its model id; message and prompt counts, in total and for each day; the period; and which tools the sessions came from.</li>
      <li>Not stored: any account, sign-in, cookie or address. The numbers are not linked to you or to a published graph. The day they were added is kept.</li>
      <li>You are given a link that removes your numbers. Because nothing links them to you, that link is the only way to find them again.</li>
      <li>Publishing a graph is separate: the study never makes anything public.</li>
      <li>The numbers are not shown on this site. The project's author reads them and may publish findings from them, such as totals, averages and charts.</li>
    </ul>
  </section>
  <section>
    <h2>Signing in</h2>
    <ul>
      <li>GitHub is asked for no permissions (no repository access). Google is asked for <code>openid</code> alone, which does not include your name, email or picture.</li>
      <li>The site reads one thing from the answer: your account number with that provider. It stores a keyed hash of that number, which cannot be turned back into the number without a key held only on the server.</li>
      <li>It stores no name, no email, no profile picture and no access token. The token GitHub issues is used once, to read the account number, and then dropped.</li>
      <li>Two cookies: one that keeps you signed in for 30 days, and one that lasts ten minutes while you are at GitHub or Google. Neither is readable by scripts. No other cookies, and none at all if you do not sign in.</li>
    </ul>
  </section>
  <section>
    <h2>What the host sees</h2>
    <ul>
      <li>The site runs on Railway. Like any host, Railway's network keeps a log of requests (address, path, time). The application itself writes no request log and never reads your IP address.</li>
    </ul>
  </section>
  <section>
    <h2>No server at all</h2>
    <p>The <a href="${STATIC_PAGE}" rel="noopener">offline page</a> and the <a href="${REPO}#use-it" rel="noopener">command line</a> make the same picture with no server, no sign-in and no study.</p>
  </section>
`;
  return layout(ctx, { title: 'What this site stores · Agent swarm graph', description: 'Exactly what the hosted Agent swarm graph site stores and sends.', path: '/privacy', image: '/card.png', body });
}

export function studyEntry(ctx, entry) {
  const body = html`
  <header><h1>Your numbers in the study</h1><p class="lead">Added ${day(entry.created)}. They hold counts only, with no names, and are not linked to you.</p></header>
  <form class="danger" method="post" action="/study/${entry.id}/delete">
    <p>Removing them deletes them from the study at once.</p>
    <button class="btn" type="submit">Remove my numbers</button>
  </form>
`;
  return layout(ctx, { title: 'Your numbers in the study · Agent swarm graph', description: 'Remove numbers you added to the study.', path: '/study/' + entry.id, image: '/card.png', body, noIndex: true });
}

export function message(ctx, { title, text }) {
  const body = html`
  <header><h1>${title}</h1><p class="lead">${text}</p></header>
  <p><a class="btn primary" href="/">Back to the start</a></p>
`;
  return layout(ctx, { title: title + ' · Agent swarm graph', description: text, path: '/', image: '/card.png', body });
}
