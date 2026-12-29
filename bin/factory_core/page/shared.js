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
