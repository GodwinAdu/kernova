/**
 * The page `kernova free` serves for itself: one HTML document, with nothing loaded from anywhere
 * else. It holds no data and no secrets: the script asks the server (free-ui.ts) for them, with
 * the code from the address the terminal gave.
 *
 * Everything shown is set as text, never as HTML: model names and errors come from outside.
 */

export function freePage(nonce: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>Kernova free</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M8 1l7 7-7 7-7-7z' fill='%23818cf8'/%3E%3C/svg%3E">
<style nonce="${nonce}">${CSS}</style>
</head>
<body>
<header>
  <div class="bar">
    <a class="mark" href="#home"><span class="gem" aria-hidden="true"></span>Kernova <b>free</b></a>
    <nav aria-label="Sections">
      <a href="#home">Home</a><a href="#tools">Tools</a><a href="#keys">Keys</a><a href="#models">Models</a><a href="#try">Try it</a>
    </nav>
    <button id="address" class="address" type="button" title="Copy the address"></button>
  </div>
</header>
<main>
  <section id="view-home"></section>
  <section id="view-tools" hidden></section>
  <section id="view-keys" hidden></section>
  <section id="view-models" hidden></section>
  <section id="view-try" hidden></section>
  <section id="view-shut" hidden></section>
</main>
<div id="notice" role="status" aria-live="polite"></div>
<noscript><p class="lead">This page needs JavaScript. Everything here also works in the terminal: kernova free --help</p></noscript>
<script nonce="${nonce}">${SCRIPT}</script>
</body>
</html>`;
}

const CSS = `
:root{--bg:#0b0d14;--panel:#121522;--raise:#1a1e2e;--line:#262b3f;--ink:#eceef6;--soft:#a2a9c0;--ok:#4ade80;--warn:#fbbf24;--bad:#fb7185;--accent:#a5b4fc;--fill:#6366f1;--c1:#22d3ee;--c2:#818cf8;--c3:#c084fc;--mono:ui-monospace,"Cascadia Code","SF Mono",Menlo,Consolas,monospace}
@media (prefers-color-scheme:light){:root{--bg:#f5f6fb;--panel:#fff;--raise:#eceef7;--line:#d9dcea;--ink:#161a2b;--soft:#565e78;--ok:#15803d;--warn:#a16207;--bad:#be123c;--accent:#4338ca;--fill:#4f46e5;--c1:#0891b2;--c2:#4f46e5;--c3:#9333ea}}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
a{color:var(--accent)}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:6px}
header{position:sticky;top:0;z-index:2;background:var(--bg);border-bottom:1px solid var(--line)}
.bar{max-width:1000px;margin:auto;padding:0 24px;height:60px;display:flex;align-items:center;gap:28px}
.mark{color:var(--ink);text-decoration:none;font-weight:600;display:flex;align-items:center;gap:9px;white-space:nowrap}
.mark b{font-weight:600;color:var(--soft)}
.gem{width:11px;height:11px;transform:rotate(45deg);border-radius:2px;background:linear-gradient(135deg,var(--c1),var(--c2),var(--c3))}
nav{display:flex;gap:4px;flex:1;height:100%}
nav a{color:var(--soft);text-decoration:none;padding:0 11px;display:flex;align-items:center;border-bottom:2px solid transparent;margin-bottom:-1px}
nav a:hover{color:var(--ink)}
nav a[aria-current]{color:var(--ink);border-color:var(--c2)}
.address{font:13px var(--mono);background:none;border:0;color:var(--soft);cursor:pointer;display:flex;align-items:center;gap:8px;padding:6px 0}
.address:hover{color:var(--ink)}
.dot{width:8px;height:8px;border-radius:50%;background:var(--ok);flex:none}
.dot.off{background:var(--bad)}.dot.wait{background:var(--warn)}.dot.none{background:var(--line)}
main{max-width:1000px;margin:auto;padding:44px 24px 110px}
h1{font-size:30px;line-height:1.2;letter-spacing:-.02em;font-weight:600;margin:0 0 8px;text-wrap:balance}
h2{font-size:17px;font-weight:600;margin:44px 0 14px}
p{margin:0 0 12px}
.lead{color:var(--soft);max-width:62ch;margin-bottom:28px}
.soft{color:var(--soft)}
.mono{font-family:var(--mono);font-size:13px}
.saved{font-size:clamp(56px,11vw,96px);line-height:1;letter-spacing:-.045em;font-weight:600;font-variant-numeric:tabular-nums;width:fit-content;padding-bottom:.08em;background:linear-gradient(95deg,var(--c1),var(--c2) 55%,var(--c3));-webkit-background-clip:text;background-clip:text;color:transparent;margin:0 0 10px}
.relay{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(172px,1fr));gap:10px}
.relay+p{margin-top:14px}
.relay li{border:1px solid var(--line);background:var(--panel);border-radius:10px;padding:11px 13px;min-width:0}
.relay li.last{border-color:var(--c2);background:var(--raise)}
.relay li.paused{opacity:.62}
.relay .n{display:flex;justify-content:space-between;color:var(--soft);font-size:12.5px;font-variant-numeric:tabular-nums}
.relay .name{font-weight:550;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.relay .by{color:var(--soft);font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.scroll{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th{text-align:left;font-weight:500;color:var(--soft);font-size:13px;padding:0 14px 8px 0;white-space:nowrap}
td{border-top:1px solid var(--line);padding:11px 14px 11px 0;vertical-align:top}
td.num,th.num{text-align:right}
td .sub{color:var(--soft);font-size:13px}
.list{border-top:1px solid var(--line)}
.row{display:grid;grid-template-columns:1fr auto;gap:6px 20px;padding:18px 0;border-bottom:1px solid var(--line);align-items:center}
.row h3{margin:0;font-size:15.5px;font-weight:600;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.row .state{font-weight:400;font-size:13.5px;color:var(--soft)}
.row .about{grid-column:1/-1;color:var(--soft);font-size:14px;max-width:74ch;overflow-wrap:anywhere}
.acts{display:flex;gap:8px;flex-wrap:wrap}
button.b,a.b{font:inherit;font-size:14px;font-weight:500;border-radius:8px;padding:7px 14px;border:1px solid var(--line);background:var(--panel);color:var(--ink);cursor:pointer;text-decoration:none;white-space:nowrap}
button.b:hover,a.b:hover{background:var(--raise)}
button.main{background:var(--fill);border-color:var(--fill);color:#fff}
form.key:has(input:not(:placeholder-shown)) button.b{background:var(--fill);border-color:var(--fill);color:#fff}
button.main:hover{background:var(--fill);filter:brightness(1.12)}
button:disabled{opacity:.55;cursor:progress}
form.key{grid-column:1/-1;display:flex;gap:10px;flex-wrap:wrap;align-items:end;margin-top:6px}
label{display:grid;gap:5px;font-size:13px;color:var(--soft);flex:1 1 240px;min-width:0}
input,textarea,select{font:inherit;color:var(--ink);background:var(--panel);border:1px solid var(--line);border-radius:8px;padding:8px 11px;width:100%;min-width:0}
input{font-family:var(--mono);font-size:13px;height:37px}
input::placeholder,textarea::placeholder{color:var(--soft);opacity:1}
.meter{height:5px;border-radius:3px;background:var(--line);overflow:hidden;width:120px;margin-top:7px}
.meter i{display:block;height:100%;background:var(--c2)}
.meter i.high{background:var(--warn)}
.talk{display:grid;gap:22px;margin-bottom:24px}
.talk .said{white-space:pre-wrap;overflow-wrap:anywhere;max-width:72ch}
.talk .you{justify-self:end;background:var(--raise);border-radius:12px;padding:9px 14px}
.talk .by{color:var(--soft);font-size:13px;margin-top:5px}
.ask{display:grid;gap:10px}
.ask textarea{resize:vertical;min-height:84px}
.ask .acts{justify-content:space-between;align-items:center}
.ask select{width:auto;max-width:100%;padding:7px 10px;font-size:14px}
.empty{border:1px dashed var(--line);border-radius:12px;padding:26px;color:var(--soft)}
.empty p:last-child{margin:0}
.bad{color:var(--bad)}
#notice{position:fixed;left:50%;bottom:26px;transform:translateX(-50%);width:max-content;max-width:min(600px,calc(100vw - 32px));z-index:3}
#notice div{background:var(--raise);border:1px solid var(--line);border-left:3px solid var(--ok);border-radius:10px;padding:12px 16px;box-shadow:0 12px 34px rgb(0 0 0/.32);overflow-wrap:anywhere}
#notice .warn{border-left-color:var(--warn)}#notice .bad{border-left-color:var(--bad);color:var(--ink)}
@media (max-width:760px){
 .bar{flex-wrap:wrap;height:auto;padding:12px 16px 0;gap:4px 16px;justify-content:space-between}
 nav{order:3;flex:1 0 100%;height:44px;overflow-x:auto;margin:0 -16px;padding:0 6px}
 nav a{padding:0 10px;white-space:nowrap;margin-bottom:0}
 main{padding:30px 16px 100px}h1{font-size:25px}
 .row{grid-template-columns:1fr}
}
@media (prefers-reduced-motion:no-preference){.relay li{transition:border-color .3s,background .3s}}
`;

// Plain JavaScript for the browser. No backticks, no \${}, no backslashes: it sits in a template string
const SCRIPT = `
(function () {
  'use strict';
  var CODE = 'kernova-free-code';
  var here = location.pathname.split('/');
  if (here[1] === 'open' && here[2]) {
    sessionStorage.setItem(CODE, here[2]);
    // Out of the address bar, so it isn't copied or bookmarked by accident
    history.replaceState(null, '', '/' + location.hash);
  }
  var code = sessionStorage.getItem(CODE) || '';
  var state = null;
  var shown = {};
  var talk = [];
  var asking = null;
  var TABS = ['home', 'tools', 'keys', 'models', 'try'];

  function $(id) { return document.getElementById(id); }
  function h(tag, props) {
    var el = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      if (k === 'on') Object.keys(props.on).forEach(function (e) { el.addEventListener(e, props.on[e]); });
      else if (k === 'class') el.className = props[k];
      else if (props[k] === true) el.setAttribute(k, '');
      else if (props[k] !== false && props[k] != null) el.setAttribute(k, props[k]);
    });
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, child) {
    if (Array.isArray(child)) child.forEach(function (c) { add(el, c); });
    else if (child != null && child !== false) el.append(child);
  }
  function put(id, children) { var el = $(id); el.replaceChildren(); add(el, children); }

  var number = new Intl.NumberFormat('en-US');
  function short(n) { return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n || 0); }
  function many(n, word) { return number.format(n) + ' ' + word + (n === 1 ? '' : 's'); }
  function dollars(n) { return '$' + (n || 0).toFixed(2); }
  // 'GLM-5.3 (OpenRouter free)' where the provider is shown already
  function plain(name) { var at = name.lastIndexOf(' ('); return at > 0 ? name.slice(0, at) : name; }
  function clock(ms) { return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
  function until(ms) {
    var left = ms - Date.now();
    if (left < 60000) return 'under a minute';
    if (left < 3600000) return many(Math.round(left / 60000), 'minute');
    return left < 86400000 ? 'until ' + clock(ms) : 'until ' + new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' });
  }

  var hide;
  function notice(text, kind) {
    clearTimeout(hide);
    put('notice', h('div', { class: kind || '' }, text));
    hide = setTimeout(function () { put('notice', []); }, kind ? 12000 : 7000);
  }

  function call(path, body) {
    return fetch(path, {
      method: body ? 'POST' : 'GET',
      headers: Object.assign({ 'x-kernova-ui': code }, body ? { 'content-type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined
    }).then(function (res) {
      return res.json().then(function (data) {
        if (res.status === 403) { shut('code'); throw new Error(data.error); }
        if (!res.ok) throw new Error(data.error || 'Something went wrong');
        return data;
      });
    });
  }

  function act(button, busy, path, body, after) {
    var label = button.textContent;
    button.disabled = true;
    button.textContent = busy;
    call(path, body).then(function (r) {
      notice(r.message, r.ok ? (r.warn ? 'warn' : '') : 'bad');
      if (r.ok && after) after();
    }, function (e) {
      notice(e instanceof TypeError ? 'kernova free is not answering. Is it still running?' : e.message, 'bad');
    }).then(function () {
      button.disabled = false;
      button.textContent = label;
      return refresh();
    });
  }

  // ── State ──
  function refresh() {
    return call('/ui/state').then(function (s) { state = s; $('view-shut').hidden = true; draw(); }, function (e) {
      if (e instanceof TypeError) shut('stopped');
    });
  }
  function shut(why) {
    state = null;
    shown = {};
    TABS.forEach(function (t) { $('view-' + t).hidden = true; });
    $('view-shut').hidden = false;
    $('address').hidden = true;
    put('view-shut', why === 'code'
      ? [h('h1', {}, 'Open this page from your terminal'),
        h('p', { class: 'lead' }, 'It can change your keys and tools, so it only opens with the code kernova free makes each time it starts.'),
        h('p', {}, 'In the terminal running ', h('span', { class: 'mono' }, 'kernova free'), ', press ', h('b', {}, 'o'), ', or open the page address it shows.')]
      : [h('h1', {}, 'kernova free has stopped'),
        h('p', { class: 'lead' }, 'Your connected tools get no answers until it runs again.'),
        h('p', {}, 'Start it in a terminal with ', h('span', { class: 'mono' }, 'kernova free'), ', then press ', h('b', {}, 'o'), ' there. Each start has a new page address.')]);
  }

  // Draws a section only when what it shows has changed, so nothing moves under the pointer
  function section(id, data, make) {
    var key = JSON.stringify(data);
    if (shown[id] === key) return;
    shown[id] = key;
    put(id, make());
  }
  function tab() { var t = location.hash.slice(1); return TABS.indexOf(t) < 0 ? 'home' : t; }

  function draw() {
    if (!state) return;
    var now = tab();
    TABS.forEach(function (t) { $('view-' + t).hidden = t !== now; });
    document.querySelectorAll('nav a').forEach(function (a) {
      if (a.getAttribute('href') === '#' + now) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    $('address').hidden = false;
    put('address', [h('span', { class: 'dot' }), state.base]);
    if (now === 'home') section('view-home', [state.savedUsd, state.requests, state.tokens, state.models, state.activity, state.providers, state.tools, Math.floor(Date.now() / 60000)], home);
    if (now === 'tools') section('view-tools', [state.tools, state.base], tools);
    if (now === 'keys') {
      // A key being typed isn't wiped by a refresh
      var typing = Array.prototype.some.call(document.querySelectorAll('#view-keys input'), function (i) { return i.value; });
      if (!typing || !shown['view-keys']) section('view-keys', state.providers, keys);
    }
    if (now === 'models') section('view-models', [state.models, Math.floor(Date.now() / 60000)], models);
    // The order changes with each answer; only a new list of models redraws, and never mid-answer
    if (now === 'try' && !asking) section('view-try', state.models.map(function (m) { return m.provider + m.model; }).sort(), tryIt);
  }

  // ── Home ──
  function home() {
    var ready = state.providers.filter(function (p) { return p.ready; });
    var connected = state.tools.filter(function (t) { return t.connected; });
    var last = state.activity.find(function (a) { return a.model; });
    var next = [];
    if (!ready.length) next.push(h('div', { class: 'empty' },
      h('p', {}, h('b', {}, 'Add a free key for much better answers. '), 'Without one, only small shared models answer, and others may see what you send.'),
      h('p', {}, h('a', { href: '#keys' }, 'Add a key'))));
    else if (!connected.length) next.push(h('div', { class: 'empty' },
      h('p', {}, h('b', {}, 'Your models are ready. '), 'Point a coding tool at them.'),
      h('p', {}, h('a', { href: '#tools' }, 'Connect a tool'))));
    return [
      h('p', { class: 'saved' }, dollars(state.savedUsd)),
      h('p', { class: 'lead' }, 'saved this month: ' + many(state.requests, 'request') + ' and ' + short(state.tokens) + ' tokens, at about ' + dollars(state.costPerMillionTokens) + ' per million tokens on a paid model.'),
      next,
      h('h2', {}, 'Who answers'),
      h('p', { class: 'soft' }, 'Kernova asks the first model. If it is busy or used up, the next one takes over.'),
      h('ol', { class: 'relay' }, state.models.slice(0, 8).map(function (m, i) {
        var isLast = last && last.provider === m.provider && last.model === m.model;
        return h('li', { class: (isLast ? 'last' : '') + (m.paused ? ' paused' : ''), title: m.paused ? m.paused.reason : m.model },
          h('div', { class: 'n' }, String(i + 1), h('span', {}, m.paused ? 'paused, ' + until(m.paused.until) : isLast ? 'answered last' : '')),
          h('div', { class: 'name' }, plain(m.name)), h('div', { class: 'by' }, m.providerName));
      })),
      state.models.length > 8 && h('p', { class: 'soft' }, h('a', { href: '#models' }, 'All ' + state.models.length + ' models')),
      h('h2', {}, 'Requests since it started'),
      state.activity.length
        ? h('div', { class: 'scroll' }, h('table', {},
          h('thead', {}, h('tr', {}, ['Time', 'From', 'Answered by', 'Tokens', 'Took'].map(function (t, i) { return h('th', { class: i > 2 ? 'num' : '', scope: 'col' }, t); }))),
          h('tbody', {}, state.activity.slice(0, 20).map(function (a) {
            return h('tr', {}, h('td', { class: 'soft' }, clock(a.at)), h('td', {}, a.who),
              h('td', {}, a.model || h('span', { class: 'bad' }, 'No answer'), h('div', { class: 'sub' }, a.model ? (a.provider || '') : (a.error || 'Error ' + a.status))),
              h('td', { class: 'num' }, a.tokens ? number.format(a.tokens) : ''), h('td', { class: 'num' }, (a.ms / 1000).toFixed(1) + 's'));
          }))))
        : h('div', { class: 'empty' }, h('p', {}, 'Nothing yet. Requests from your tools show up here as they are answered. What you ask is never kept.'), h('p', {}, h('a', { href: '#try' }, 'Ask something now')))
    ];
  }

  // ── Tools ──
  function tools() {
    return [h('h1', {}, 'Use the free models in your tools'),
      h('p', { class: 'lead' }, 'Connecting changes only the settings a tool needs, and keeps the old ones. Disconnect puts them back. A connected tool answers only while kernova free is running.'),
      h('div', { class: 'list' }, state.tools.map(function (t) {
        var button = h('button', {
          class: 'b' + (t.connected ? '' : t.installed ? ' main' : ''), type: 'button', 'aria-label': (t.connected ? 'Disconnect ' : 'Connect ') + t.name,
          on: { click: function () { act(button, t.connected ? 'Disconnecting' : 'Connecting', '/ui/tools', { id: t.id, action: t.connected ? 'disconnect' : 'connect' }); } }
        }, t.connected ? 'Disconnect' : 'Connect');
        var again = t.elsewhere && h('button', { class: 'b main', type: 'button', on: { click: function () { act(again, 'Connecting', '/ui/tools', { id: t.id, action: 'connect' }); } } }, 'Connect to this address');
        return h('div', { class: 'row' },
          h('h3', {}, h('span', { class: 'dot ' + (t.elsewhere ? 'wait' : t.connected ? '' : 'none') }), t.name,
            h('span', { class: 'state' }, t.elsewhere ? 'connected to ' + t.elsewhere : t.connected ? 'connected' : t.installed ? 'found on this computer' : 'not found on this computer')),
          h('div', { class: 'acts' }, again, button),
          h('div', { class: 'about' }, t.connected ? t.next + ' ' : '', 'Settings: ', h('span', { class: 'mono' }, t.files.join(', '))));
      })),
      h('h2', {}, 'Anything else'),
      h('p', { class: 'soft' }, 'Any tool that takes an OpenAI address works too:'),
      h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, [['OpenAI', state.base + '/v1'], ['Anthropic', state.base], ['Ollama', state.base], ['Gemini', state.base]].map(function (r) {
        return h('tr', {}, h('td', {}, r[0]), h('td', { class: 'mono' }, r[1]));
      }))))];
  }

  // ── Keys ──
  function keys() {
    var order = state.providers.slice().sort(function (a, b) { return Number(b.ready) - Number(a.ready); });
    return [h('h1', {}, 'Your free keys'),
      h('p', { class: 'lead' }, 'Each provider gives its own free allowance, so two or three keys go a long way. Keys are saved on this computer, in ~/.kernova/.env, and sent only to their provider.'),
      h('div', { class: 'list' }, order.map(provider))];
  }
  function provider(p) {
    var saved = p.env.some(function (e) { return e.from === 'here'; });
    var outside = p.env.find(function (e) { return e.from && e.from !== 'here'; });
    var ends = p.env.filter(function (e) { return e.secret && e.ends; }).map(function (e) { return e.ends; })[0];
    var test = p.ready && h('button', { class: 'b', type: 'button', 'aria-label': 'Test ' + p.name, on: { click: function () { act(test, 'Testing', '/ui/keys/test', { provider: p.id }); } } }, 'Test');
    var remove = saved && h('button', { class: 'b', type: 'button', 'aria-label': 'Remove the ' + p.name + ' key', on: { click: function () {
      if (confirm('Remove the ' + p.name + ' key from this computer?')) act(remove, 'Removing', '/ui/keys/remove', { provider: p.id });
    } } }, 'Remove');
    var locked = p.env.some(function (e) { return e.from === 'environment'; });
    var form = null;
    if (!locked) {
      var save = h('button', { class: 'b', type: 'submit' }, 'Save and test');
      form = h('form', { class: 'key', autocomplete: 'off', on: { submit: function (event) {
        event.preventDefault();
        var values = {};
        form.querySelectorAll('input').forEach(function (i) { values[i.name] = i.value; });
        act(save, 'Testing the key', '/ui/keys', { provider: p.id, values: values }, function () { form.querySelectorAll('input').forEach(function (i) { i.value = ''; }); delete shown['view-keys']; });
      } } }, p.env.map(function (e) {
        return h('label', {}, e.name, h('input', { name: e.name, type: e.secret ? 'password' : 'text', autocomplete: 'off', spellcheck: 'false', placeholder: e.from ? 'Paste a new one to replace it' : 'Paste it here' }));
      }), save);
    }
    return h('div', { class: 'row' },
      h('h3', {}, h('span', { class: 'dot ' + (p.ready ? '' : 'none') }), p.name,
        h('span', { class: 'state' }, p.ready ? (ends ? 'key ending in ' + ends : 'set up') : many(p.models, 'free model'))),
      h('div', { class: 'acts' }, h('a', { class: 'b', href: p.signupUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Get a key'), test, remove),
      p.terms && h('div', { class: 'about' }, p.terms),
      outside && h('div', { class: 'about' }, outside.from === 'environment' ? 'Set in your environment variables: change it there.' : 'From the .env file in the folder where kernova free was started.'),
      form);
  }

  // ── Models ──
  function limit(m) {
    var l = m.limits;
    if (!l) return 'See the provider';
    var parts = [];
    if (l.requestsPerMinute) parts.push(number.format(l.requestsPerMinute) + ' a minute');
    if (l.requestsPerDay) parts.push(number.format(l.requestsPerDay) + ' a day');
    if (l.requestsPerMonth) parts.push(number.format(l.requestsPerMonth) + ' a month');
    if (l.tokensPerDay) parts.push(short(l.tokensPerDay) + ' tokens a day');
    if (l.unitsPerDay) parts.push(short(l.unitsPerDay.amount) + ' ' + l.unitsPerDay.unit + ' a day');
    return parts.join(', ') || 'None known';
  }
  function models() {
    return [h('h1', {}, 'Models, in the order they are tried'),
      h('p', { class: 'lead' }, 'The order follows strength, speed and how each has done lately. Paused models are skipped until they are free again.'),
      state.models.length ? h('div', { class: 'scroll' }, h('table', {},
        h('thead', {}, h('tr', {}, ['', 'Model', 'Good for', 'Free limit', 'Used'].map(function (t) { return h('th', { scope: 'col' }, t); }))),
        h('tbody', {}, state.models.map(function (m, i) {
          var used = m.usedFraction == null ? null : Math.min(100, Math.round(m.usedFraction * 100));
          var bar = null;
          if (used != null) { bar = h('i', { class: used >= 80 ? 'high' : '' }); bar.style.width = used + '%'; }
          return h('tr', {}, h('td', { class: 'soft' }, String(i + 1)),
            h('td', {}, m.name, h('div', { class: 'sub mono' }, m.provider + ':' + m.model), m.paused && h('div', { class: 'sub' }, 'Paused, ' + until(m.paused.until) + ': ' + m.paused.reason)),
            h('td', { class: 'soft' }, [m.tools && 'coding tools', m.vision && 'images', m.contextTokens && new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 0 }).format(m.contextTokens) + ' context'].filter(Boolean).join(', ')),
            h('td', { class: 'soft' }, limit(m), m.sharedLimits && h('div', { class: 'sub' }, 'shared by its models')),
            h('td', {}, used == null ? many(m.today.requests, 'request') + ' today' : used + '%', bar && h('div', { class: 'meter' }, bar)));
        }))))
        : h('div', { class: 'empty' }, h('p', {}, 'No free model can answer yet.'), h('p', {}, h('a', { href: '#keys' }, 'Add a key')))];
  }

  // ── Try it ──
  function tryIt() {
    var list = h('div', { class: 'talk', 'aria-live': 'polite' });
    var pick = h('select', { 'aria-label': 'Model' },
      [['free', 'Best free model'], ['free:fast', 'Fastest'], ['free:tools', 'Best with tools']].map(function (o) { return h('option', { value: o[0] }, o[1]); }),
      h('optgroup', { label: 'One model' }, state.models.map(function (m) { return h('option', { value: m.provider + ':' + m.model }, plain(m.name) + ' (' + m.providerName + ')'); })));
    var box = h('textarea', { 'aria-label': 'Your message', placeholder: 'Ask anything. Free models may keep what you send, so leave out anything private.' });
    var send = h('button', { class: 'b main', type: 'submit' }, 'Send');
    var clear = h('button', { class: 'b', type: 'button', on: { click: function () { if (asking) asking.abort(); talk = []; list.replaceChildren(); box.focus(); } } }, 'Clear');
    talk.forEach(function (m) { bubble(list, m); });
    box.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } });
    var form = h('form', { class: 'ask', on: { submit: function (e) {
      e.preventDefault();
      if (asking) { asking.abort(); return; }
      var text = box.value.trim();
      if (!text) return;
      box.value = '';
      var mine = { role: 'user', content: text };
      talk.push(mine);
      bubble(list, mine);
      ask(list, pick.value, send);
    } } }, box, h('div', { class: 'acts' }, pick, h('div', { class: 'acts' }, clear, send)));
    return [h('h1', {}, 'Try the free models'), h('p', { class: 'lead' }, 'Ask something and see which model answers, and how fast.'), list, form];
  }
  function bubble(list, m) {
    var said = h('div', { class: 'said' + (m.role === 'user' ? ' you' : '') }, m.content);
    var by = h('div', { class: 'by' }, m.by || '');
    list.append(m.role === 'user' ? said : h('div', {}, said, by));
    return { said: said, by: by };
  }
  function ask(list, model, send) {
    var started = Date.now();
    var mine = { role: 'assistant', content: '', by: '' };
    var view = bubble(list, mine);
    view.by.textContent = 'Asking';
    asking = new AbortController();
    send.textContent = 'Stop';
    function end(text, bad) {
      asking = null;
      send.textContent = 'Send';
      mine.by = text;
      view.by.textContent = text;
      if (bad) view.by.classList.add('bad');
      if (mine.content) talk.push(mine); else talk.pop();
      refresh();
    }
    fetch('/v1/chat/completions', {
      method: 'POST', signal: asking.signal, headers: { 'content-type': 'application/json', 'x-kernova-ui': code },
      body: JSON.stringify({ model: model, stream: true, messages: talk.map(function (m) { return { role: m.role, content: m.content }; }) })
    }).then(function (res) {
      if (!res.ok) return res.json().then(function (d) { throw new Error((d.error && d.error.message) || d.error || 'No answer'); });
      var reader = res.body.getReader();
      var decoder = new TextDecoder();
      var rest = '';
      var who = '';
      function line(text) {
        if (text.indexOf('data: ') !== 0 || text === 'data: [DONE]') return;
        var d = JSON.parse(text.slice(6));
        if (d.error) throw new Error(d.error.message);
        if (d.model && d.model !== 'kernova') who = d.model;
        var piece = d.choices && d.choices[0] && d.choices[0].delta && d.choices[0].delta.content;
        if (piece) { mine.content += piece; view.said.textContent = mine.content; }
      }
      function read() {
        return reader.read().then(function (r) {
          rest += r.done ? '' : decoder.decode(r.value, { stream: true });
          var lines = rest.split(String.fromCharCode(10));
          rest = lines.pop();
          lines.forEach(line);
          if (!r.done) return read();
          end(mine.content ? who + ' in ' + ((Date.now() - started) / 1000).toFixed(1) + 's' : 'The model sent an empty answer. Try again.', !mine.content);
        });
      }
      return read();
    }).catch(function (e) {
      end(e.name === 'AbortError' ? 'Stopped' : e instanceof TypeError ? 'kernova free is not answering. Is it still running?' : e.message, e.name !== 'AbortError');
    });
  }

  $('address').addEventListener('click', function () {
    navigator.clipboard.writeText(state.base).then(function () { notice('Copied ' + state.base); }, function () { notice('Could not copy. The address is ' + state.base, 'warn'); });
  });
  addEventListener('hashchange', function () { put('notice', []); draw(); scrollTo(0, 0); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
  setInterval(function () { if (!document.hidden && state) refresh(); }, 2500);
  if (code) refresh(); else shut('code');
})();
`;
