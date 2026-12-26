/* The hosted site's two buttons that send something. This is the only script on the site that makes a
 * request, and each request is the cleaned counts of the graph on screen, sent to this site, when its
 * button is pressed: "Publish this graph" and "Add my numbers to the study".
 * Session files are read by app.js and swarm.js, which contain no network calls; this file never sees
 * them. It learns which graph is on screen from an event app.js raises inside the page. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var publishBox = $('publish'), studyBox = $('study');
  var signedIn = !!document.body.dataset.user;
  var shown = null;            // what app.js last drew: { data, names, sample, title, seed, byModel, stats }
  var KEEP = 'swarm-graph-in-progress';
  function num(n) { return Math.round(n).toLocaleString('en-US'); }

  /* The one way anything leaves the page. */
  function send(where, body, onDone, onFail) {
    fetch(where, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (res) { return res.json().then(function (answer) { return { ok: res.ok, answer: answer }; }); })
      .then(function (r) { if (r.ok) onDone(r.answer); else onFail(r.answer && r.answer.error); })
      .catch(function () { onFail(''); });
  }
  /* Swarm.clean keeps known fields only, renumbers ids, and drops project names and thread titles
   * unless names are asked for. */
  function forPublishing() {
    return {
      data: Swarm.clean(shown.data, { names: shown.names }),
      names: shown.names,
      title: shown.title || '',
      seed: shown.seed,
      colorBy: shown.byModel ? 'model' : null,
      listed: !!($('pub-listed') && $('pub-listed').checked)
    };
  }
  function forTheStudy() {
    return { data: Swarm.clean(shown.data, { names: false }) };
  }

  document.addEventListener('swarm:drawn', function (e) {
    shown = e.detail;
    var own = !!shown && !shown.sample;
    studyBox.hidden = !own;
    $('study-done').hidden = true; $('study-status').textContent = ''; $('study-go').disabled = false;
    if (!publishBox) return;
    publishBox.hidden = !shown;
    if (!shown) return;
    $('pub-sample').hidden = own;
    $('pub-own').hidden = !own;
    $('pub-names').hidden = !shown.names;
    $('pub-done').hidden = true; $('pub-status').textContent = '';
    var s = shown.stats;
    $('pub-what').textContent = 'What will be sent: the counts for ' + num(s.agents) + ' agents (how much each did, who started whom, and model names), ' +
      num(s.a2a) + ' messages and ' + num(s.human) + ' prompts as numbers, ' +
      (shown.names ? 'with project names and thread titles.' : 'with project names and thread titles left out.') +
      ' No prompts, replies, code or file paths: the page never kept them.';
  });

  $('study-go').addEventListener('click', function () {
    if (!shown || shown.sample) return;
    var button = $('study-go'), status = $('study-status');
    button.disabled = true; status.textContent = 'Adding…';
    send('/api/study', forTheStudy(), function (answer) {
      status.textContent = answer.added ? '' : 'These numbers were already in the study. Thank you.';
      if (!answer.added) return;
      var link = $('study-link');
      link.textContent = answer.remove; link.setAttribute('href', new URL(answer.remove).pathname);
      $('study-done').hidden = false;
    }, function (why) { button.disabled = false; status.textContent = why || 'That did not work. Nothing was stored.'; });
  });

  if (!publishBox) return;

  /* Signing in means leaving this page. The graph is parked in this tab's own storage (it stays on this
   * computer) so it is still here on the way back. */
  Array.prototype.forEach.call(publishBox.querySelectorAll('[data-signin]'), function (link) {
    link.addEventListener('click', function () {
      if (!shown || shown.sample) return;
      try {
        sessionStorage.setItem(KEEP, JSON.stringify({ data: Swarm.clean(shown.data, { names: true }), names: shown.names, title: shown.title, seed: shown.seed, byModel: shown.byModel }));
      } catch (err) { /* too large to park: the folders will have to be added again after sign-in */ }
    });
  });
  var parked = null;
  try { parked = JSON.parse(sessionStorage.getItem(KEEP)); sessionStorage.removeItem(KEEP); } catch (err) { parked = null; }
  if (parked && parked.data) {
    document.dispatchEvent(new CustomEvent('swarm:load', { detail: parked }));
    if (signedIn) publishBox.scrollIntoView();
  }

  if (!signedIn) return;
  $('pub-go').addEventListener('click', function () {
    if (!shown || shown.sample) return;
    var button = $('pub-go'), status = $('pub-status');
    button.disabled = true; status.textContent = 'Publishing…';
    send('/api/graphs', forPublishing(), function (answer) {
      button.disabled = false; status.textContent = '';
      var link = $('pub-link');
      link.textContent = answer.url; link.setAttribute('href', '/g/' + encodeURIComponent(answer.id));
      $('pub-done').hidden = false;
    }, function (why) { button.disabled = false; status.textContent = why || 'Publishing did not work. Nothing was stored.'; });
  });
  $('pub-copy').addEventListener('click', function () {
    var text = $('pub-link').textContent, status = $('pub-status');
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { status.textContent = 'Link copied.'; }, function () { status.textContent = 'Select the link and copy it.'; });
    else status.textContent = 'Select the link and copy it.';
  });
})();
