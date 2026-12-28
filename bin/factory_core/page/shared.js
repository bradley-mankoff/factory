// The address answers and data are asked for at: this page's own address,
// slash-ended. The same rule load() in main.js builds its data address by, so
// an answer posts through the /hub/ mount on the phone and to the Mac's root alike.
function pagePrefix() {
  return location.pathname.endsWith('/') ? location.pathname : location.pathname + '/';
}

function makeElement(tag, className, text) {
  const element = document.createElement(tag);

  if (className) {element.className = className;}

  if (text !== undefined) {element.textContent = text;}

  return element;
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

// Loads the page's data now, every five seconds, and at the moment a hidden
// page is shown again; `load` asks once, draws the answer and never throws.
// A page in a hidden tab or behind a locked screen asks nothing. One load at
// a time: a tick that finds one still unanswered stands down, so slow answers
// never overlap and an older one never replaces a newer one.
//
// What it hands back loads once more, for whoever cannot make do with the
// answer under way: that one may be from before the person's act, or from
// before the page was hidden. The load is queued behind the one unanswered,
// several share it, and each waits until it is drawn, on a hidden page until it
// is shown again: an answered question's buttons stay off until then.
function keepFresh(load) {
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
  setInterval(tick, 5000);
  tick();

  return loadAgain;
}
