/* The hosted site's part of the page, and the only script on the site that makes a request. It sends
 * two things, both to this site and both the cleaned counts of the graph on screen:
 *   - to the study, when a visitor who ticked "I agree" draws a graph of their own;
 *   - to be published, when "Publish this graph" is pressed.
 * Until the box is ticked the folder and file buttons are switched off, so nothing of a visitor's is read
 * before they have agreed. The made-up sample needs no agreement and is never sent.
 * Session files are read by app.js and swarm.js, which contain no network calls; this file never sees
 * them. It learns which graph is on screen from an event app.js raises inside the page. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var publishBox = $('publish'), studyBox = $('study'), agree = $('agree');
  var signedIn = !!document.body.dataset.user;
  var shown = null;            // what app.js last drew: { data, names, sample, title, seed, byModel, stats }
  var KEEP = 'swarm-graph-in-progress', AGREED = 'swarm-study-agreed', ENTRY = 'swarm-study-entry';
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

  /* ---------- the study ---------- */
  /* The agreement is remembered in this browser. Without it the page reads nothing of the visitor's. */
  function gate() {
    ['folder', 'file'].forEach(function (id) {
      $(id).disabled = !agree.checked;
      document.querySelector('label[for="' + id + '"]').classList.toggle('off', !agree.checked);
    });
    $('agree-first').hidden = agree.checked;
  }
  try { agree.checked = localStorage.getItem(AGREED) === '1'; } catch (err) { /* storage is off: the box starts empty */ }
  agree.addEventListener('change', function () {
    try { if (agree.checked) localStorage.setItem(AGREED, '1'); else localStorage.removeItem(AGREED); } catch (err) { /* asked again next visit */ }
    gate();
  });
  gate();

  /* This tab's entry in the study, so that newer numbers replace it and its removal link survives sign-in. */
  var entry = null, lastText = '', busy = false;
  try { entry = JSON.parse(sessionStorage.getItem(ENTRY)); } catch (err) { entry = null; }
  function studySays(text, withLink) {
    $('study-status').textContent = text;
    var link = $('study-link');
    if (withLink && entry) { link.textContent = entry.remove; link.setAttribute('href', '/study/' + encodeURIComponent(entry.id)); }
    $('study-done').hidden = !(withLink && entry);
  }
  function toTheStudy() {
    if (busy || !shown || shown.sample || !agree.checked) return;
    var data = Swarm.clean(shown.data, { names: false }), text = JSON.stringify(data);
    if (text === lastText) return;            // a new headline or layout changes no numbers
    var body = { data: data };
    if (entry) body.replaces = entry.id;
    busy = true;
    send('/api/study', body, function (answer) {
      busy = false; lastText = text;
      if (answer.added) {
        entry = { id: answer.id, remove: answer.remove };
        try { sessionStorage.setItem(ENTRY, JSON.stringify(entry)); } catch (err) { /* the link is on screen */ }
      }
      studySays(answer.added || entry ? 'This graph\'s numbers are in the study. Thank you.' : 'These numbers were already in the study. Thank you.', true);
      toTheStudy();                            // the graph may have changed while that was on its way
    }, function (why) {
      busy = false; lastText = text;
      studySays(why || 'The numbers could not be sent, so nothing was stored.', false);
    });
  }

  document.addEventListener('swarm:drawn', function (e) {
    shown = e.detail;
    var own = !!shown && !shown.sample;
    studyBox.hidden = !own;
    if (own) toTheStudy();
    if (!publishBox) return;
    publishBox.hidden = !shown;
    if (!shown) return;
    $('pub-sample').hidden = own;
    $('pub-own').hidden = !own;
    $('pub-names').hidden = !shown.names;
    $('pub-done').hidden = true; $('pub-status').textContent = '';
    var s = shown.stats;
    $('pub-what').textContent = 'What will be sent: the counts for ' + num(s.agents) + ' agents (how much each did, who started whom, and model names), ' +
      num(s.a2a) + ' messages and ' + num(s.human) + ' prompts as numbers, in total and for each day, ' +
      (shown.names ? 'with project names and thread titles as the picture shows them.' : 'with project names and thread titles left out.') +
      ' No prompts, replies, code or file paths: the page never kept them.';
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
