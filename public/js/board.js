// acquiresouls.com: this week's challenges, the boards and the archive. Data from /api (worker/server/worker.js).
(function () {
  var API = '/api', $ = function (id) { return document.getElementById(id); };
  var DAY = 86400000, MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function get(p) { return fetch(API + p).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); }); }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function left(ms) {
    var m = Math.max(0, Math.floor(ms / 60000)), d = Math.floor(m / 1440), h = Math.floor(m / 60) % 24;
    return d ? d + (d === 1 ? ' day ' : ' days ') + h + ' h left' : h ? h + ' h left' : m + ' min left';
  }
  function dates(c) {
    var a = new Date(c.opens), b = new Date(c.closes - DAY), y = ' ' + b.getUTCFullYear(), am = MON[a.getUTCMonth()], bm = MON[b.getUTCMonth()];
    if (c.closes - c.opens <= DAY) return a.getUTCDate() + ' ' + am + y;
    return a.getUTCDate() + (am === bm ? '' : ' ' + am) + '–' + b.getUTCDate() + ' ' + bm + y;
  }
  function when(c) { return c.mode === 'skirmish' ? dates(c) : 'Week ' + parseInt(c.period.slice(-2), 10) + ', ' + dates(c); }
  function num(n) { return Math.round(n).toLocaleString('en-US'); }
  function list(a) { return a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]; }
  function rules(dl, rs) { dl.textContent = ''; rs.forEach(function (r) { var d = el('div'); d.append(el('dt', '', r.name), el('dd', '', r.text)); dl.append(d); }); }
  // Logos come as SVG text built from the game's own shapes. Shown as images, so nothing in them can run.
  function logo(svg) { var i = el('img'); i.alt = ''; i.width = i.height = 46; if (svg) i.src = 'data:image/svg+xml,' + encodeURIComponent(svg); return i; }
  function who(x, tag) { var w = el('div', 'bd-co'), t = el('div'); t.append(el(tag || 'b', '', x.company), el('span', '', x.manager)); w.append(logo(x.svg), t); return w; }

  // ---------- the home page section ----------
  function home(d) {
    var p = d.challenges.project;
    $('wk-left').textContent = 'This week’s Special Project, ' + left(p.closes - Date.now());
    $('wk-title').textContent = p.title;
    rules($('wk-rules'), p.rules);
    if (!d.open) return;
    $('wk-text').textContent = 'Every Monday Hell Co. sends all its managers on the same campaign and posts the results where everyone can see them.';
    get('/board/project/' + p.period + '?svg=1&limit=3').then(function (b) {
      if (!b.rows.length) return;
      var ol = $('wk-top');
      b.rows.forEach(function (x) { var li = el('li'); li.append(el('b', 'n', x.rank), who(x, 'strong'), el('b', 's', num(x.score))); ol.append(li); });
      $('wk-board').hidden = false;
    }).catch(function () {});
  }

  // ---------- the board page ----------
  var S = { open: false, mode: 'project', period: null, now: null, past: { project: null, audit: null, skirmish: null } }, asked = 0;
  function thisWeek(d) {
    var p = d.challenges.project, s = d.challenges.skirmish;
    $('bd-week').textContent = when(p); $('bd-title').textContent = p.title;
    $('bd-intro').textContent = 'This week’s Special Project: one Level ' + p.level + ' campaign with house rules. Your best attempt of the week stands.';
    rules($('bd-rules'), p.rules);
    $('bd-kit').textContent = 'The ' + p.kit + ': the ' + list(p.divisions).replace(/, /g, ', the ').replace(' and ', ' and the ') + ', with the same Hell HQ and research.';
    $('bd-sk').textContent = s.title;
    $('bd-sktext').textContent = 'Today’s Skirmish: one battle at ' + s.region.replace(/^The /, 'the ') + ' (' + s.terrain.toLowerCase() + '), against an army you cannot see. Three attempts; the best counts.';
    tick();
  }
  function tick() {
    var c = S.now; if (!c) return;
    $('bd-left').textContent = left(c.project.closes - Date.now()); $('bd-day').textContent = ', ' + left(c.skirmish.closes - Date.now());
    if (Date.now() > c.skirmish.closes + 90000) load();   // a new day has opened
  }
  function periods(m) { return [S.now[m]].concat(S.past[m] ? S.past[m].rows : []); }
  function more(m) {
    var P = S.past[m], q = P && P.rows.length ? '&before=' + P.rows[P.rows.length - 1].opens : '';
    return get('/archive/' + m + '?svg=1&limit=20' + q).then(function (j) { S.past[m] = { rows: (P ? P.rows : []).concat(j.rows), more: j.more }; }).catch(function () { S.past[m] = P || { rows: [], more: false }; });
  }
  function show(m, period, push) {
    S.mode = m; S.period = period || S.now[m].period;
    if (push) history.replaceState(null, '', S.period === S.now[m].period && m === 'project' ? location.pathname : '#' + m + '/' + S.period);
    document.querySelectorAll('.bd-tabs button').forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.m === m); });
    (S.past[m] ? Promise.resolve() : more(m)).then(draw);
  }
  function draw() {
    var m = S.mode, all = periods(m), i = all.findIndex(function (x) { return x.period === S.period; }), P = S.past[m], sel = $('bd-period');
    // a linked period further back than what is loaded: dig until it turns up
    if (i < 0) { if (P.more) { more(m).then(draw); return; } S.period = S.now[m].period; i = 0; }
    sel.textContent = '';
    all.forEach(function (x, k) { var o = el('option', '', (k ? '' : m === 'skirmish' ? 'Today: ' : 'This week: ') + when(x)); o.value = x.period; sel.append(o); });
    if (P.more) { var o = el('option', '', 'Further back…'); o.value = '+'; sel.append(o); }
    sel.value = S.period;
    $('bd-older').disabled = i >= all.length - 1 && !P.more; $('bd-newer').disabled = i <= 0;
    $('bd-pick').hidden = !S.open && all.length < 2;
    past(all.slice(1), P.more); sheet(all[i], i === 0);
  }
  function past(rows, m) {
    var ol = $('bd-list'); ol.textContent = ''; $('bd-past').hidden = !rows.length; $('bd-more').hidden = !m;
    rows.forEach(function (x) {
      var li = el('li'), b = el('button'), w = x.winner; b.type = 'button';
      var l = el('div', 'bd-when'); l.append(el('b', '', x.mode === 'audit' ? when(x).split(', ')[0] : x.title), el('span', '', x.mode === 'audit' ? dates(x) : when(x)));
      b.append(l, w ? who(w) : el('div', 'bd-none', S.open ? 'Nobody filed' : 'Board not open yet'), el('div', 'bd-res', w ? (x.mode === 'audit' ? w.years + ' years' : num(w.score)) : ''));
      b.addEventListener('click', function () { show(x.mode, x.period, true); $('records').scrollIntoView(); });
      li.append(b); ol.append(li);
    });
  }
  var COLS = { project: ['Filed', 'Score'], audit: ['Escalation', 'Years'], skirmish: ['Army weight', 'Score'] };
  function sheet(c, live) {
    var box = $('bd-sheet'), foot = $('bd-foot'), id = ++asked;
    function note(h, t) { box.textContent = ''; if (h) box.append(el('h3', 'bd-noteh', h)); box.append(el('p', 'bd-note', t)); foot.textContent = ''; }
    if (!S.open && live) { note('The board opens soon after the full game launches', 'Until then the challenge goes out every Monday, nobody can file, and HR calls that a perfect record.'); return; }
    get('/board/' + c.mode + '/' + c.period + '?svg=1&limit=100').then(function (b) {
      if (id !== asked) return;
      if (!b.rows.length) { note(live ? 'Nobody has filed yet' : 'Nobody filed', live ? 'First place is currently unattended.' : 'This one closed without a single result. ' + (c.mode === 'audit' ? '' : 'It was called ' + c.title + '.')); return; }
      var t = el('table', 'bd-t'), h = el('tr'), body = el('tbody'), all = false;
      ['No.', 'Company', 'Build'].concat(COLS[c.mode]).forEach(function (x, k) { var th = el('th', ['no', '', 'wide', 'wide r', 'r'][k], x); th.scope = 'col'; h.append(th); });
      function rows() {
        body.textContent = '';
        b.rows.slice(0, all ? 100 : 10).forEach(function (x) {
          var tr = el('tr'), n = el('th'); n.scope = 'row'; n.append(who(x));
          var a = c.mode === 'project' ? new Date(x.at).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' }) : c.mode === 'audit' ? (x.escalation ? '+' + Math.round((Math.pow(1.05, x.escalation) - 1) * 100) + '%' : 'None') : (x.weight == null ? '' : String(x.weight));
          tr.append(el('td', 'no' + (x.rank < 4 ? ' top' : ''), x.rank), n, el('td', 'wide b', (/^WIN/.test(x.platform) ? 'Windows' : 'Browser') + ' ' + x.version), el('td', 'wide r', a), el('td', 'r v', c.mode === 'audit' ? x.years : num(x.score)));
          body.append(tr);
        });
      }
      rows(); var th = el('thead'); th.append(h); t.append(th, body); box.textContent = ''; box.append(t);
      if (b.rows.length > 10) { var btn = el('button', 'bd-all', 'Show the top ' + b.rows.length); btn.type = 'button'; btn.addEventListener('click', function () { all = true; rows(); btn.remove(); }); box.append(btn); }
      foot.textContent = b.total + (b.total === 1 ? ' manager' : ' managers') + ' filed. ' + (!live ? (c.mode === 'audit' ? 'Runs started that week may still be filed.' : 'This board is closed.') : c.mode === 'skirmish' ? 'Resets at 00:00 UTC.' : 'Closes Monday 00:00 UTC.');
    }).catch(function () { if (id === asked) note('The ledger is not answering', 'HR is at lunch. Try again in a minute.'); });
  }
  function load() {
    get('/challenges').then(function (d) {
      if ($('wk-title')) { home(d); return; }
      S.open = d.open; S.now = d.challenges; S.past = {}; thisWeek(d);
      var h = /^#(project|audit|skirmish)\/([DW][\d-]+)$/.exec(location.hash);
      show(h ? h[1] : S.mode, h ? h[2] : null);
    }).catch(function () { if ($('bd-sheet')) $('bd-sheet').firstChild.textContent = 'The Board is not answering. HR is at lunch. Try again in a minute.'; });
  }
  if ($('bd-sheet')) {
    document.querySelector('.bd-tabs').addEventListener('click', function (e) { var b = e.target.closest('button'); if (b && S.now) show(b.dataset.m, null, true); });
    var step = function (d) { var all = periods(S.mode), i = all.findIndex(function (x) { return x.period === S.period; }) + d; if (i < all.length) show(S.mode, all[Math.max(0, i)].period, true); else more(S.mode).then(function () { var x = periods(S.mode)[i]; if (x) show(S.mode, x.period, true); }); };
    $('bd-older').addEventListener('click', function () { step(1); }); $('bd-newer').addEventListener('click', function () { step(-1); });
    $('bd-period').addEventListener('change', function () { if (this.value === '+') more(S.mode).then(draw); else show(S.mode, this.value, true); });
    $('bd-more').addEventListener('click', function () { more(S.mode).then(draw); });
    setInterval(tick, 30000);
  }
  load();
})();
