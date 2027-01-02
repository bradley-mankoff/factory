// The address answers and data are asked for at: this page's own address,
// slash-ended. The same rule load() in main.js builds its data address by, so
// an answer posts through the /hub/ mount on the phone and to the Mac's root alike.
function pagePrefix() {
  return location.pathname.endsWith('/') ? location.pathname : location.pathname + '/';
}

// The key this page was served with. An action posts it back, and the server
// refuses an action without it, so another website in the browser cannot
// act for the person.
const ACTION_KEY = "__HUB_ACTION_KEY__";

function makeElement(tag, className, text) {
  const element = document.createElement(tag);

  if (className) {element.className = className;}

  if (text !== undefined) {element.textContent = text;}

  return element;
}

// Words appended to an element with a break offered after each slash: a browser does not
// break a path after a slash by itself, so a long path in a warning would split a word
// instead. The words stand as they were, in chunks ending at each slash with a <wbr> after
// each, so the path can go to the next line after a slash; a chunk longer than the line
// still breaks, by the style of the words around it.
function appendWithSlashBreaks(element, words) {
  const parts = words.split('/');

  parts.forEach((part, place) => {
    const chunk = place < parts.length - 1 ? part + '/' : part;

    if (chunk) {element.append(makeElement('span', '', chunk));}

    if (place < parts.length - 1) {element.append(makeElement('wbr', ''));}
  });
}

// One small message marked as its own kind: 'error' for a refusal or a
// failure, 'saved' for a change the server did, and 'help' for words that
// only say what is happening, as Sending… does. The one style in style.css
// (.small-message and its kinds) makes every such message smaller than the
// text around it and colours it by this mark, whatever screen or control
// speaks through it; the base classes that place a message are left
// standing, and a message with no kind carries none. Saying words and
// marking them are one step here, so no caller can write a small message
// unmarked.
function markMessage(element, kind) {
  const kept = element.className.split(' ').filter((name) => name && !name.startsWith('small-message'));
  element.className = kind ? [...kept, 'small-message', 'small-message-' + kind].join(' ') : kept.join(' ');
}

function sayMessage(element, words, kind) {
  markMessage(element, kind);
  element.textContent = words;
}

// One element put in its wanted place among its parent's children, and left
// exactly where it is when already there: moving a node removes and
// re-inserts it, and a browser drops keyboard focus from anything inside a
// moved node, which closed the phone's keyboard every five seconds
// mid-answer. parent.children is an HTMLCollection, not an Array, so
// Array's indexOf is borrowed rather than called on it — calling one it
// does not have throws in a browser the moment an Ask is on the page.
function placeAt(parent, child, wanted) {
  const siblings = parent.children;

  if (Array.prototype.indexOf.call(siblings, child) !== wanted) {
    parent.insertBefore(child, siblings[wanted] || null);
  }
}

// One action sent to the server with the page's key, then the page reloads
// its data so the action's effect shows. An action that cannot be sent says
// so through `say`; a refusal says the server's own message there, and so
// does a success: the server's own words — which projects a global go set
// going, say. `say` also hears how it went: true when the server did it, false
// when it refused, and null when no reply came. A refusal reloads too, because
// the page may have shown what no longer stands. The senders differ only
// in the path they post to, the body they send, where the words go and those
// two wordings, so the mechanics live here once. Each screen defines
// reloadAfterAction, its own keepFresh load, before any tap can reach here.
async function postAction(say, path, body, unsent, refused) {
  let reply;

  try {
    reply = await fetch(pagePrefix() + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hub-Key': ACTION_KEY },
      body: JSON.stringify(body),
    });
  } catch {
    say(unsent, null);

    return;
  }

  const ok = reply.ok !== undefined ? reply.ok : reply.status >= 200 && reply.status < 300;
  let message = '';

  try { message = (await reply.json()).message || ''; } catch { /* an answer with no body says nothing more */ }

  say(ok ? (typeof message === 'string' ? message : '') : message || refused, ok);
  await reloadAfterAction();
}

// Words said in an entry's own message span, where the person is looking,
// marked by sayMessage as saved or an error. The spans are kept across
// refreshes, like the blocks holding them, so the words stand through the
// polls after them. How it went comes with the words from postAction —
// true when the server did it, false or null when it refused or no reply
// came — and marks the message as saved or as an error.
function sayBeside(entry) {
  return (words, ok) => { sayMessage(entry.message, words, ok ? 'saved' : 'error'); };
}

// A button a thumb can tap: the tap, and where one is needed the words a screen reader
// hears for it, beside the visible short words.
function makeButton(text, onclick, label) {
  const button = makeElement('button', '', text);
  button.setAttribute('type', 'button');

  if (label) {button.setAttribute('aria-label', label);}

  button.onclick = onclick;

  return button;
}

// One button named "Original", beside a reworded question or one card of a round, that
// opens what was written and closes it again on the next tap: the one way every page
// shows the original behind his version. `content` is the original, already drawn by the
// caller in the shape that screen draws a question in; it starts hidden, so only his
// version stands until he taps.
function originalToggle(content) {
  const wrap = makeElement('div', 'original-toggle');
  const panel = makeElement('div', 'original-text');
  panel.hidden = true;
  panel.append(content);

  const button = makeButton('Original', () => {
    panel.hidden = !panel.hidden;
    button.setAttribute('aria-expanded', panel.hidden ? 'false' : 'true');
  }, 'Show the original wording');

  button.setAttribute('aria-expanded', 'false');
  wrap.append(button);
  wrap.append(panel);

  return wrap;
}

// The Original button behind a reworded name, `written` being the name as it is written. A screen
// draws its names again as its facts change, so which ones stand open is kept by `key`. A tap on the
// button or on the opened original stops there, so it never folds a section or lifts a row it stands in.
const openNames = new Set();

function nameOriginal(key, written) {
  const wrap = originalToggle(makeElement('div', '', written));
  const [button, panel] = wrap.children;

  const show = (open) => {
    panel.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  };

  show(openNames.has(key));

  button.onclick = () => {
    if (openNames.has(key)) {openNames.delete(key);} else {openNames.add(key);}

    show(openNames.has(key));
  };

  wrap.onclick = (event) => {
    if (event && event.stopPropagation) {event.stopPropagation();}

    if (event && event.preventDefault) {event.preventDefault();}
  };

  wrap.onmousedown = wrap.ontouchstart = (event) => { if (event && event.stopPropagation) {event.stopPropagation();} };

  return wrap;
}

// What an agent runs on, as the words a screen already puts them in carry them: a link to
// that agent's role on the Chains page (`chainsHref` is that page's address from the screen
// drawing it, with its `#` — `chains/#` from the main page, `../chains/#` from the Runs
// page) where the facts name a Factory role for it, and the same words as plain text where
// they name none. A tap on the link stops there, as a tap on a heading control does, so it
// never folds or opens the section or Run the words stand in; the link itself still opens
// the Chains page. Callers wrap these words in the span their line already carries, so the
// link takes that span's colour and place and is drawn as a small button (style.css
// .on-link).
function onElement(text, role, chainsHref) {
  const element = makeElement(role ? 'a' : 'span', role ? 'on-link' : '', text);

  if (role) {
    element.href = chainsHref + encodeURIComponent(role);
    element.onclick = (event) => { if (event && event.stopPropagation) {event.stopPropagation();} };
  }

  return element;
}

// The steps of one Run, as lines, from the same facts (`_facts` in runs_facts.py) on both
// screens that show them: the Runs page, and a build folded open where it stands on the main
// page. Each line is the step's name and what it runs on — a link to that step's role on the
// Chains page (`chainsHref`, with its `#`) where the facts name one, plain words where they
// name none — but the step going now is not shown twice: what it runs on already stands on
// the Run's own line above its steps, so only its name stands here, marked as going now by
// its `step-now` class. `timeSpan(since)` makes the ticking time a step going now carries,
// and `seenLink(link, step)` hears of each model link made, for the screen that keeps
// reachable elements by name. Both screens draw the steps nowhere else.
function runStepLines(run, chainsHref, timeSpan, seenLink) {
  return (run.steps || []).map((step) => {
    const line = makeElement('div', 'step step-' + step.state);
    line.append(makeElement('span', 'step-name', step.name));

    if (step.on && step.state !== 'now') {
      const on = makeElement('span', 'run-on');
      const link = onElement(step.on, step.role, chainsHref);
      on.append(link);

      if (step.role) {seenLink(link, step);}

      line.append(on);
    }

    if (step.since) {line.append(timeSpan(step.since));}

    return line;
  });
}

// The sidebar's pages, drawn fresh with each data arrival so a page this
// Mac gains or loses appears and goes without a reload: Main itself, and
// each other page it can serve, each address relative to this page (the
// server names them so), with the open page marked. The menu button at
// the top opens and closes it on a narrow screen; a wide screen shows it
// always, by CSS, and the button hidden.
function renderSidebar(pages) {
  const sidebar = document.getElementById('sidebar');

  if (!sidebar) {return;}

  sidebar.textContent = '';

  for (const page of pages || [{title: 'Main', href: './', current: true}]) {
    const link = document.createElement('a');
    link.textContent = page.title;
    link.href = page.href;

    if (page.current) {link.setAttribute('aria-current', 'page');}

    sidebar.append(link);
  }
}

function wireMenuButton() {
  const button = document.getElementById('menu-button');
  const sidebar = document.getElementById('sidebar');

  if (!button || !sidebar) {return;}

  button.onclick = () => {
    sidebar.className = sidebar.className.split(' ').includes('open') ? '' : 'open';
  };
}

wireMenuButton();

// bar-kit's shared wording for a ticking time: under a minute in seconds,
// then minutes, then hours and minutes, then days and hours; a countdown
// to an instant reads with an "in" before it, and a time already past
// reads as zero. The bar formats every other number itself; the main page
// draws a Manager window's reset in the same wording.
function tickingText(seconds, countingDown) {
  const total = Math.max(0, Math.floor(seconds));
  let wording;

  if (total >= 86_400) {wording = Math.floor(total / 86_400) + 'd' + Math.floor((total % 86_400) / 3600) + 'h';}
  else if (total >= 3600) {wording = Math.floor(total / 3600) + 'h' + Math.floor((total % 3600) / 60) + 'm';}
  else if (total >= 60) {wording = Math.floor(total / 60) + 'm';}
  else {wording = total + 's';}

  return countingDown ? 'in ' + wording : wording;
}

// One ticking time, as a span, kept in the screen's own list of them (`[span, since]` pairs)
// so the screen can refresh every one it drew at once: the Runs page's card and step times,
// and the going step's time on the main page, are made and refreshed here once, by
// tickingSpan and showTicking, rather than in each screen. The first minute reads 0m, because
// a screen says a length of time in minutes and hours, never in seconds.
function tickingSpan(since, list) {
  const span = makeElement('span', 'run-time');
  list.push([span, Date.parse(since)]);

  return span;
}

function showTicking(list) {
  for (const [span, at] of list) {
    const seconds = (Date.now() - at) / 1000;
    span.textContent = Number.isNaN(at) ? '' : seconds < 60 ? '0m' : tickingText(seconds, false);
  }
}

// One reset instant as both pages draw it: 'resets in 3h12m', or '' when
// the instant is missing or names no time the page can parse, so a window
// with no readable reset carries no reset words at all.
function resetText(resetsAt) {
  const at = resetsAt ? Date.parse(resetsAt) : Number.NaN;

  return Number.isNaN(at) ? '' : 'resets ' + tickingText((at - Date.now()) / 1000, true);
}

// Loads the page's data now, every five seconds unless the screen names its own pace (the
// Settings page, whose answers stand still for minutes at a time, asks every fifteen), and at
// the moment a hidden page is shown again; `load` asks once, draws the answer and never throws.
// A page in a hidden tab or behind a locked screen asks nothing. One load at
// a time: a tick that finds one still unanswered stands down, so slow answers
// never overlap and an older one never replaces a newer one.
//
// What it hands back loads once more, for whoever cannot make do with the
// answer under way: that one may be from before the person's act, or from
// before the page was hidden. The load is queued behind the one unanswered,
// several share it, and each waits until it is drawn, on a hidden page until it
// is shown again: an answered question's buttons stay off until then.
function keepFresh(load, everySeconds = 5) {
  let loading = false;
  let queued = [];

  async function loadNow() {
    loading = true;

    do {
      if (document.hidden) {break;}

      const waiting = queued;
      queued = [];
      await load();

      for (const resolve of waiting) {resolve();}
    } while (queued.length);

    loading = false;
  }

  async function loadAgain() {
    const drawn = new Promise((resolve) => {queued.push(resolve);});

    if (!loading) {void loadNow();}

    await drawn;
  }

  const tick = () => {if (!loading) {void loadNow();}};

  document.addEventListener('visibilitychange', () => {if (!document.hidden) {void loadAgain();}});
  setInterval(tick, everySeconds * 1000);
  tick();

  return loadAgain;
}

function displayedText(value) {
  if (!value || typeof value !== 'object') {return 'Unavailable';}

  const now = Date.now();

  if (value.until) {
    const at = Date.parse(value.until);

    if (!Number.isNaN(at)) {return tickingText((at - now) / 1000, true);}
  }

  if (value.since) {
    const at = Date.parse(value.since);

    if (!Number.isNaN(at)) {return tickingText((now - at) / 1000, false);}
  }

  return typeof value.text === 'string' ? value.text : 'Unavailable';
}

const SNAPSHOT_COLORS = new Set(['green', 'yellow', 'orange', 'red', 'gray']);

function colorWordClass(word) {
  return SNAPSHOT_COLORS.has(word) ? ' snapshot-color-' + word : '';
}

function valueClass(value) {
  const word = colorWordClass(value && value.color);

  if (word) {return word;}

  return value && (value.value === null || value.value === undefined) ? ' snapshot-unavailable' : '';
}

function valueSpan(value, baseClass) {
  return makeElement('span', baseClass + valueClass(value), displayedText(value));
}

function openableLink(url, className) {
  // Only a full web address opens: any other one an app writes stays plain text.
  const safe = typeof url === 'string' && /^https?:\/\//i.test(url);
  const element = document.createElement(safe ? 'a' : 'span');
  element.className = className;

  if (safe) {element.href = url;}

  return element;
}

function sectionHeader(section, container) {
  if (section.title) {container.append(makeElement('div', 'snapshot-section-title', section.title));}

  if (section.subtitle) {container.append(makeElement('div', 'snapshot-section-subtitle', section.subtitle));}
}

function meterFill(item) {
  const fill = makeElement('div', 'snapshot-meter-fill' + colorWordClass(item.value && item.value.color));
  const percent = Math.round(Math.min(1, Math.max(0, item.fraction)) * 10_000) / 100;
  fill.setAttribute('style', 'width:' + percent + '%');

  return fill;
}

function renderMeters(section, container) {
  for (const item of section.items || []) {
    const row = makeElement('div', 'snapshot-meter');
    const head = makeElement('div', 'snapshot-meter-row');
    head.append(makeElement('span', 'snapshot-meter-name', item.name || ''));
    head.append(valueSpan(item.value, 'snapshot-meter-value'));
    row.append(head);

    if (typeof item.fraction === 'number' && Number.isFinite(item.fraction)) {
      const track = makeElement('div', 'snapshot-meter-track');
      track.append(meterFill(item));
      row.append(track);
    }

    const resetWording = resetText(item.resetsAt);

    if (resetWording) {
      row.append(makeElement('div', 'snapshot-meter-reset', resetWording));
    }

    if (item.note) {row.append(makeElement('div', 'snapshot-meter-note', item.note));}

    container.append(row);
  }
}

const alignClass = (column) => column.align === 'right' || column.align === 'center' ? ' snapshot-align-' + column.align : '';

const searchInputs = new Map();

function renderList(section, container, sectionIndex) {
  const columns = section.columns || [];
  const rows = [];
  const searchable = Boolean(section.searchable && section.searchColumn);
  let search = null;

  if (searchable) {
    const key = section.id || 'section-' + sectionIndex;
    search = searchInputs.get(key);

    if (!search) {
      search = document.createElement('input');
      search.className = 'snapshot-search';
      search.setAttribute('type', 'search');
      search.setAttribute('placeholder', 'Search');
      searchInputs.set(key, search);
    }

    container.append(search);
  }

  const heading = makeElement('div', 'snapshot-columns');

  for (const column of columns) {
    heading.append(makeElement('span', 'snapshot-column' + alignClass(column), column.title || ''));
  }

  container.append(heading);

  for (const entry of section.rows || []) {
    const row = makeElement('div', 'snapshot-row');

    for (const column of columns) {
      const cell = entry.cells ? entry.cells[column.id] : undefined;
      row.append(cell ? valueSpan(cell, 'snapshot-cell' + alignClass(column)) : makeElement('span', 'snapshot-cell' + alignClass(column) + ' snapshot-unavailable', 'Unavailable'));
    }

    container.append(row);
    const searched = entry.cells && entry.cells[section.searchColumn];
    rows.push({element: row, text: searched ? displayedText(searched).toLowerCase() : ''});
  }

  if (search) {
    const applyFilter = () => {
      const query = String(search.value || '').toLowerCase();

      for (const row of rows) {row.element.hidden = query !== '' && !row.text.includes(query);}
    };

    search.oninput = applyFilter;
    applyFilter();
  }

  if (section.note) {container.append(makeElement('div', 'snapshot-note', section.note));}
}

function renderLinks(section, container) {
  for (const item of section.items || []) {
    const link = openableLink(item.url, 'snapshot-link');
    link.append(makeElement('span', 'snapshot-link-title', item.title || ''));

    if (item.subtitle) {link.append(makeElement('span', 'snapshot-link-subtitle', item.subtitle));}

    container.append(link);
  }
}

// One snapshot section as every screen that shows one draws it: the menu bar
// pages (Usage and Memory, bar.js) and the main page's providers panel alike,
// so a section is drawn one way only and no second drawing stands beside this
// one. A section of no known kind draws nothing and hands back null.
function drawSnapshotSection(section, container, sectionIndex) {
  const box = makeElement('section', 'snapshot-section');
  sectionHeader(section, box);

  if (section.kind === 'figures') {
    for (const item of section.items || []) {
      const row = makeElement('div', 'snapshot-figure');
      row.append(makeElement('span', 'snapshot-figure-name', item.name || ''));
      row.append(valueSpan(item.value, 'snapshot-value'));
      box.append(row);
    }
  } else if (section.kind === 'meters') {
    renderMeters(section, box);
  } else if (section.kind === 'list') {
    renderList(section, box, sectionIndex);
  } else if (section.kind === 'links') {
    renderLinks(section, box);
  } else if (section.kind === 'notice') {
    box.append(makeElement('div', 'snapshot-notice' + colorWordClass(section.color), section.text || ''));
  } else {
    return null;
  }

  container.append(box);

  return box;
}
