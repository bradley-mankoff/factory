/**
 * The Epics screen: one project's open Epics in the order they are built, one low row each
 * between the bars P0 to P4, and a row held and dragged to its new place. With a finger the
 * row lifts after a quarter of a second held still — a moving finger scrolls instead — and
 * with the mouse a press and move lifts it. The lifted row floats under the finger showing
 * the level it would land in, a gap stands where it would land, and the page scrolls itself
 * near an edge. Letting go inside the list saves at once through postAction (`epics/place`);
 * letting go outside it, or Escape, puts the row back.
 *
 * What the page holds in memory, for the project picked and no more (the Spec's shared
 * design): the known order, what Beads last said, and the waiting moves, the rows let go
 * and not saved yet in the order they were let go. The list is always drawn from the known
 * order with the waiting moves applied, never from what stood on the page before. From
 * that, five rules: a saved move joins the known order in the step it leaves the waiting
 * moves, before the page asks Beads again; a failed move empties the waiting moves of its
 * project and ends a drag that is going, so the list is drawn from the known order and the
 * moves of that project let go after it, aimed at an order that never came about, are not
 * sent; an answer from the
 * server is used only when its project is still the one picked, nothing is held or
 * pressed, no move of that project waits, and none was saved since the answer was asked
 * for — any other answer is dropped and the next refresh brings a new one; picking
 * another project clears the list, the known order and the words at once and ends a drag,
 * while moves already let go are still sent under the project they were made in; and the
 * reason a move failed stands until a later move is saved or another project is picked,
 * while the reason a load failed stands until any load succeeds.
 *
 * The address epics/#<project> opens the page on that project, as chains/#<role> does.
 */
let knownEpics = null;
let knownProject = null;
let projectNames = [];
let pickedProject = projectFromHash();
let dragging = null;
let touchStart = null;
let mouseStart = null;
let waitingMoves = [];
let saveChain = Promise.resolve();
const savedSeq = {};
let moveWords = '';
let loadWords = '';
let drawPending = false;
let drawnKey = null;
let drawnProjectsKey = null;

function projectFromHash() {
  const named = location.hash ? location.hash.slice(1) : '';

  if (!named) {return null;}

  try {return decodeURIComponent(named);} catch {return named;}
}

function hasClass(element, name) {
  return element.className.split(' ').includes(name);
}

function siblingBefore(element) {
  if (!element || !element.parentNode) {return null;}

  const siblings = element.parentNode.children;
  const at = Array.prototype.indexOf.call(siblings, element);

  return at > 0 ? siblings[at - 1] : null;
}

function siblingAfter(element) {
  if (!element || !element.parentNode) {return null;}

  const siblings = element.parentNode.children;
  const at = Array.prototype.indexOf.call(siblings, element);

  return at >= 0 && at < siblings.length - 1 ? siblings[at + 1] : null;
}

function listElement() {
  return document.getElementById('epics-list');
}

// The one message line carries two things that must not hide each other: why a move was
// lost, standing until a later move is saved or another project is picked, and why the
// page could not load, standing until any load succeeds. A saved move says nothing: the
// row standing where he dropped it is the confirmation.
function renderMessage() {
  const element = document.getElementById('epics-message');

  if (!element) {return;}

  const words = [moveWords, loadWords].filter(Boolean).join(' ');
  sayMessage(element, words, words ? 'error' : '');
}

// The known order with every waiting move applied in the order the rows were let go. The
// moves passed are for one project.
function applyMoves(epics, moves) {
  if (!Array.isArray(epics)) {return epics;}

  const shown = epics.map((epic) => ({...epic}));

  for (const move of moves) {
    const at = shown.findIndex((epic) => epic.id === move.id);

    if (at < 0) {continue;}

    const [moved] = shown.splice(at, 1);
    moved.level = move.level;
    let put;

    if (move.after) {
      const afterAt = shown.findIndex((epic) => epic.id === move.after);
      put = afterAt >= 0 ? afterAt + 1 : shown.length;
    } else {
      put = shown.findIndex((epic) => epic.level === move.level);

      if (put < 0) {put = shown.findIndex((epic) => epic.level > move.level);}

      if (put < 0) {put = shown.length;}
    }

    shown.splice(put, 0, moved);
  }

  return shown;
}

// The order drawn: the known order with the waiting moves of the project drawn applied.
function orderShown() {
  if (!Array.isArray(knownEpics)) {return null;}

  return applyMoves(knownEpics, waitingMoves.filter((move) => move.project === knownProject));
}

function levelOf(row) {
  for (let element = siblingBefore(row); element; element = siblingBefore(element)) {
    if (hasClass(element, 'epic-bar')) {return Number(element.getAttribute('data-level') || 0);}
  }

  return 0;
}

function draw() {
  renderMessage();

  const select = document.getElementById('epic-project');
  const projectsKey = JSON.stringify(projectNames);

  if (select && projectsKey !== drawnProjectsKey) {
    drawnProjectsKey = projectsKey;
    select.textContent = '';
    const placeholder = makeElement('option', '', 'Choose a project');
    placeholder.value = '';
    select.append(placeholder);

    for (const name of projectNames) {
      const option = makeElement('option', '', name);
      option.value = name;
      select.append(option);
    }
  }

  if (select) {select.value = pickedProject && projectNames.includes(pickedProject) ? pickedProject : '';}

  const list = listElement();

  if (!list) {return;}

  if (!Array.isArray(knownEpics)) {
    drawnKey = null;
    list.textContent = '';

    return;
  }

  const shown = orderShown();
  const key = JSON.stringify({project: knownProject, epics: shown});

  if (key === drawnKey) {return;}

  drawnKey = key;
  list.textContent = '';

  for (let level = 0; level <= 4; level++) {
    const bar = makeElement('div', 'epic-bar', 'P' + level);
    bar.setAttribute('data-level', String(level));
    bar.setAttribute('style', '--c:var(--level-' + level + ')');
    list.append(bar);

    for (const epic of shown.filter((each) => each.level === level)) {
      const row = makeElement('div', 'epic-row');
      row.setAttribute('data-epic', epic.id);
      row.setAttribute('style', '--c:var(--level-' + level + ')');
      row.append(makeElement('span', 'epic-row-name', epic.title));

      if (epic.original_title) {row.append(nameOriginal(epic.id, epic.original_title));}

      list.append(row);
    }
  }

  if (!shown.length) {list.append(makeElement('div', 'epic-empty', 'This project has no open Epics.'));}
}

// Drawn again whatever stood on the page: used when a drag ends, because the gap the
// lifted row left in the list is not in the known order at all.
function redraw() {
  drawPending = false;
  drawnKey = null;
  draw();
}

function applyFacts(data) {
  loadWords = data && typeof data.message === 'string' && data.message ? data.message : '';

  if (data && Array.isArray(data.projects)) {projectNames = data.projects;}

  renderSidebar(data && data.pages);
  knownProject = data && data.project ? data.project : null;
  knownEpics = data && Array.isArray(data.epics) ? data.epics.map((epic) => ({...epic})) : null;

  if (knownProject) {pickedProject = knownProject;}

  draw();
}

async function loadEpics() {
  const requested = pickedProject;
  const savedAtAsk = savedSeq[requested] || 0;
  let data;

  try {
    const answer = await fetch(pagePrefix() + 'data.json' + (requested ? '?project=' + encodeURIComponent(requested) : ''));
    data = await answer.json();
  } catch {
    if (requested === pickedProject) {
      loadWords = 'Could not load the Epics.';
      renderMessage();
    }

    return;
  }

  // An answer counts only for the project still picked, with nothing held or pressed, no
  // move of that project waiting, and no save of that project since it was asked for. Any
  // other answer is dropped; the next refresh brings a new one.
  if (requested !== pickedProject) {return;}

  // The load succeeded, even if the answer is dropped below for the order's sake: the
  // reason a load failed stands until any load succeeds.
  if (data && !(typeof data.message === 'string' && data.message) && loadWords) {
    loadWords = '';
    renderMessage();
  }

  if (dragging || touchStart || mouseStart) {return;}

  if (waitingMoves.some((move) => move.project === requested)) {return;}

  if ((savedSeq[requested] || 0) !== savedAtAsk) {return;}

  applyFacts(data);
}

function place() {
  const held = dragging;

  if (!held) {return;}

  const list = listElement();

  if (!list) {return;}

  // Rows and bars in the list's order. A bar held at the top by its sticky place reports
  // that place, not the one it stands in, so a bar is judged by the bottom of what stands
  // before it: below that, the finger is past the bar.
  let afterEl = null;

  for (const child of list.children) {
    if (child === held.row) {continue;}

    if (hasClass(child, 'epic-bar')) {
      const prev = siblingBefore(child);
      const at = prev ? prev.getBoundingClientRect().bottom : child.getBoundingClientRect().top;

      if (!prev || at + 8 < held.y) {afterEl = child;} else {break;}
    } else if (hasClass(child, 'epic-row')) {
      const box = child.getBoundingClientRect();

      if (box.top + box.height / 2 < held.y) {afterEl = child;} else {break;}
    }
  }

  if (afterEl) {
    const next = siblingAfter(afterEl);

    if (next !== held.row) {list.insertBefore(held.row, next);}
  } else if (list.children[0] !== held.row) {
    list.insertBefore(held.row, list.children[0] || null);
  }

  const level = levelOf(held.row);
  held.badge.textContent = 'P' + level;
  held.float.setAttribute(
    'style',
    `left:${held.left}px;width:${held.width}px;top:${held.y - 15}px;--c:var(--level-${level})`,
  );
}

function tickScroll() {
  if (!dragging) {return;}

  const height = window.innerHeight || 800;
  const edge = 70;
  let by = 0;

  if (dragging.y < edge) {by = -(edge - dragging.y) / 6;}
  else if (dragging.y > height - edge) {by = (dragging.y - (height - edge)) / 6;}

  if (by && typeof window.scrollBy === 'function') {
    window.scrollBy(0, Math.max(-14, Math.min(14, by)));
    place();
  }

  if (typeof requestAnimationFrame === 'function') {requestAnimationFrame(tickScroll);}
}

function lift(row, x, y) {
  if (dragging) {return;}

  const rect = row.getBoundingClientRect();
  const badge = makeElement('span', 'epic-floating-level', 'P' + levelOf(row));
  const label = makeElement('span', 'epic-row-name', row.children[0] ? row.children[0].textContent : row.textContent);
  const float = makeElement('div', 'epic-row epic-floating');
  float.append(badge, label);
  document.body.append(float);
  row.className = 'epic-row epic-hole';
  dragging = {
    row,
    float,
    badge,
    epicId: row.getAttribute('data-epic'),
    project: knownProject,
    x,
    y,
    left: rect.left,
    width: rect.width,
  };

  if (window.navigator && window.navigator.vibrate) {window.navigator.vibrate(10);}

  place();

  if (typeof requestAnimationFrame === 'function') {requestAnimationFrame(tickScroll);}
}

function endDrag() {
  if (!dragging) {return;}

  dragging.float.remove();
  dragging = null;
}

function clearTouch() {
  if (touchStart && touchStart.timer !== null && typeof clearTimeout === 'function') {clearTimeout(touchStart.timer);}

  touchStart = null;
}

function abortPress() {
  clearTouch();
  mouseStart = null;
}

// A change to the known order or the waiting moves while a row is held or pressed does
// not redraw: the pressed row must still stand in the list to be lifted, and the gap a
// drag stands in is the finger's, not the order's. The draw owed happens when the press
// or drag ends.
function drawWhenClear() {
  if (dragging || touchStart || mouseStart) {
    drawPending = true;
    renderMessage();
  } else {
    drawPending = false;
    draw();
  }
}

function flushDraw() {
  if (drawPending && !dragging && !touchStart && !mouseStart) {
    drawPending = false;
    redraw();
  }
}

// Where the held row would land: the level of the gap it stands in, after the nearest row
// above the gap that stands in that level in the known order with the waiting moves
// applied. The rows as drawn are only the finger's guide to the gap; the neighbour sent
// is worked out from the order, so a row shown in a wrong level could not be named.
function targetAtDrop(held) {
  const level = levelOf(held.row);
  const standing = new Map((orderShown() || []).map((epic) => [epic.id, epic.level]));

  for (let element = siblingBefore(held.row); element; element = siblingBefore(element)) {
    if (hasClass(element, 'epic-bar')) {break;}

    if (hasClass(element, 'epic-row')) {
      const id = element.getAttribute('data-epic');

      if (id !== held.epicId && standing.get(id) === level) {return {level, after: id};}
    }
  }

  return {level, after: null};
}

// Where the held Epic stands in the known order with the waiting moves applied: its
// level, and the Epic directly above it in that level, if any.
function currentPlace(epicId) {
  const shown = orderShown() || [];
  const at = shown.findIndex((epic) => epic.id === epicId);

  if (at < 0) {return null;}

  return {
    level: shown[at].level,
    after: at > 0 && shown[at - 1].level === shown[at].level ? shown[at - 1].id : null,
  };
}

// A save answered: true when Beads did it, false when it refused, null when no reply
// came. A saved move joins the known order in the step it leaves the waiting moves,
// before postAction asks Beads again, and clears the reason a failed move left. A failed
// move empties the waiting moves of its project — the moves of that project let go after
// it were aimed at an order that never came about, so they are not sent, while a waiting
// move of another project, let go after a pick, is still sent under its own name — and
// ends a drag or press that is going, so the list is drawn from the known order alone.
function onMoveAnswered(body, words, ok) {
  if (ok === true) {
    waitingMoves = waitingMoves.filter((waiting) => waiting !== body);

    if (body.project === knownProject && Array.isArray(knownEpics)) {
      knownEpics = applyMoves(knownEpics, [body]);
    }

    savedSeq[body.project] = (savedSeq[body.project] || 0) + 1;
    moveWords = '';
    drawWhenClear();

    return;
  }

  waitingMoves = waitingMoves.filter((waiting) => waiting.project !== body.project);
  moveWords = body.project === pickedProject ? words : body.project + ': ' + words;
  endDrag();
  abortPress();
  drawPending = false;
  redraw();
}

function enqueueMove(body) {
  waitingMoves.push(body);
  redraw();
  saveChain = saveChain.then(async () => {
    // Emptied by a failed move ahead of it in the queue: aimed at an order that never
    // came about, so it is not sent.
    if (!waitingMoves.includes(body)) {return;}

    // The queue moves on when this move is answered, in onMoveAnswered, not when the
    // reload postAction makes after the answer is drawn: a hidden page draws no reload
    // until it is shown again, and a second move let go before that must still be sent.
    // The reload runs on behind it, and rule 3 drops its answer while a move waits.
    let resolveAnswered;
    const answered = new Promise((resolve) => { resolveAnswered = resolve; });

    void postAction(
      (words, ok) => {
        onMoveAnswered(body, words, ok);
        resolveAnswered();
      },
      'place',
      body,
      'The move could not be sent, so nothing was saved.',
      'The move was refused, so nothing was changed.',
    ).catch(() => {
      if (waitingMoves.includes(body)) {
        onMoveAnswered(body, 'The move could not be sent, so nothing was saved.', null);
      }

      resolveAnswered();
    });
    await answered;
  });
}

function drop() {
  const held = dragging;

  if (!held) {return;}

  dragging = null;
  held.float.remove();

  const list = listElement();
  const rect = list ? list.getBoundingClientRect() : null;
  const outside = rect ? held.x < rect.left || held.x > rect.right || held.y < rect.top || held.y > rect.bottom : false;

  if (outside) {
    redraw();

    return;
  }

  const target = targetAtDrop(held);
  const current = currentPlace(held.epicId);

  if (current && target.level === current.level && target.after === current.after) {
    redraw();

    return;
  }

  // The move goes out under the project its row was drawn from, and joins the waiting
  // moves the drawn order is worked out from.
  enqueueMove({
    project: held.project,
    id: held.epicId,
    level: target.level,
    after: target.after,
    first: target.after === null,
  });
}

function cancel() {
  if (!dragging) {return;}

  endDrag();
  redraw();
}

// Picking another project, by the drop-down or by the address: the list, the known order
// and the words go at once and a drag ends. Moves already let go stay in the waiting
// moves and are still sent, under the project they were made in.
function pickProject(name) {
  endDrag();
  abortPress();
  drawPending = false;
  pickedProject = name || null;
  knownEpics = null;
  knownProject = null;
  moveWords = '';
  loadWords = '';
  redraw();
  void reloadAfterAction();
}

function rowOf(target) {
  return target && typeof target.closest === 'function' ? target.closest('.epic-row') : null;
}

function nowMs() {
  return window.performance && typeof window.performance.now === 'function' ? window.performance.now() : Date.now();
}

const reloadAfterAction = keepFresh(loadEpics);

const list = listElement();

if (list) {
  // A finger held still on a row for a quarter of a second lifts it; a finger that moves
  // first cancels the lift and scrolls, as it always has.
  list.ontouchstart = (event) => {
    if (dragging) {return;}

    const row = rowOf(event.target);
    const touch = event.touches && event.touches[0];

    if (!row || !touch || (event.touches && event.touches.length > 1)) {return;}

    clearTouch();
    touchStart = {x: touch.clientX, y: touch.clientY, at: nowMs(), row, timer: null};

    if (typeof setTimeout === 'function') {
      touchStart.timer = setTimeout(() => {
        const start = touchStart;
        touchStart = null;

        if (start) {lift(start.row, start.x, start.y);}
      }, 250);
    }
  };

  list.onmousedown = (event) => {
    if (dragging || event.button) {return;}

    const row = rowOf(event.target);

    if (!row) {return;}

    mouseStart = {x: event.clientX, y: event.clientY, row};

    if (event.preventDefault) {event.preventDefault();}
  };

  list.oncontextmenu = (event) => {
    if (event.preventDefault) {event.preventDefault();}
  };
}

document.addEventListener('touchmove', (event) => {
  const touch = event.touches && event.touches[0];

  if (!touch) {return;}

  if (dragging) {
    if (event.preventDefault) {event.preventDefault();}

    dragging.x = touch.clientX;
    dragging.y = touch.clientY;
    place();

    return;
  }

  if (touchStart) {
    if (Math.hypot(touch.clientX - touchStart.x, touch.clientY - touchStart.y) > 8) {clearTouch();}
    else if (nowMs() - touchStart.at >= 250) {
      const start = touchStart;
      clearTouch();
      lift(start.row, touch.clientX, touch.clientY);

      if (event.preventDefault) {event.preventDefault();}
    }
  }
}, {passive: false});

document.addEventListener('touchend', (event) => {
  clearTouch();

  if (dragging) {
    const touch = event.changedTouches && event.changedTouches[0];

    if (touch) {
      dragging.x = touch.clientX;
      dragging.y = touch.clientY;
    }

    drop();
  } else {
    flushDraw();
  }
});

document.addEventListener('touchcancel', () => {
  clearTouch();

  if (dragging) {cancel();}
  else {flushDraw();}
});

document.addEventListener('mousemove', (event) => {
  if (dragging) {
    dragging.x = event.clientX;
    dragging.y = event.clientY;
    place();
  } else if (mouseStart && Math.abs(event.clientY - mouseStart.y) > 3) {
    const start = mouseStart;
    mouseStart = null;
    lift(start.row, event.clientX, event.clientY);
  }
});

document.addEventListener('mouseup', (event) => {
  mouseStart = null;

  if (dragging) {
    if (typeof event.clientX === 'number') {
      dragging.x = event.clientX;
      dragging.y = event.clientY;
    }

    drop();
  } else {
    flushDraw();
  }
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    abortPress();

    if (dragging) {cancel();}
    else {flushDraw();}
  }
});

// The hashchange event fires on the window, not the document, so a listener on the
// document alone never hears it: the address epics/#<project> changing while the page
// is open would leave the old project standing.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('hashchange', () => {
    const named = projectFromHash();

    if (named !== pickedProject) {pickProject(named);}
  });
}

const picker = document.getElementById('epic-project');

if (picker) {
  picker.onchange = () => {
    const name = picker.value || null;

    try {location.hash = name ? encodeURIComponent(name) : '';} catch { /* a browser that holds no address to write */ }

    pickProject(name);
  };
}
