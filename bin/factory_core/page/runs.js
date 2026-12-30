// The Runs page: each project, the Epics in it and their Runs, and the builds
// that wait for their turn. The server gives the facts (runs_facts.py) and this
// script says how they stand on the page: what is folded, what comes first in
// its group and which colour a Run has.
//
// Projects and Epics start open and Runs folded. Only what the person changed is
// kept, in this browser, under the name of the project, Epic or Run.
const KEPT_AS = 'factory-runs-folds';
let folds = {};

// Read each time, because the page may be open twice. Where the browser keeps
// nothing for a page, what he changed holds until he leaves.
function readFolds() {
  try {folds = JSON.parse(localStorage.getItem(KEPT_AS)) || {};} catch { /* as they were */ }
}

function keepFolds() {
  try {localStorage.setItem(KEPT_AS, JSON.stringify(folds));} catch { /* only until he leaves */ }
}

// The facts as they were drawn last, the times that go on by themselves, and what
// can hold the keyboard, by name.
let drawn = null;
let facts = null;
let ticking = [];
let reachable = new Map();

function timeSpan(since) {
  const span = makeElement('span', 'run-time');
  ticking.push([span, Date.parse(since)]);

  return span;
}

function showTimes() {
  for (const [span, at] of ticking) {span.textContent = Number.isNaN(at) ? '' : tickingText((Date.now() - at) / 1000, false);}
}

// A heading that folds what stands under it: the button, which carries `parts`
// after its words, and the box it opens and closes.
function foldable(key, startsOpen, words, parts) {
  const isOpen = folds[key] ?? startsOpen;
  const button = makeElement('button', 'fold');
  button.setAttribute('type', 'button');
  button.setAttribute('aria-expanded', String(isOpen));
  button.append(makeElement('span', 'fold-words', words), ...parts(isOpen));

  button.onclick = () => {
    readFolds();

    if (isOpen === startsOpen) {folds[key] = !startsOpen;} else {delete folds[key];}

    keepFolds();
    draw();
  };

  reachable.set(key, button);
  const box = makeElement('div', 'folded');
  box.hidden = !isOpen;

  return {button, box};
}

const waitsForYou = (count) => count + (count === 1 ? ' waits for you' : ' wait for you');
const asking = (runs) => runs.filter((run) => run.state === 'asks').length;

// A project or an Epic: its heading, with how many Runs it holds and, while it is
// folded, how many of them wait for him.
function group(tag, className, key, name, runs) {
  const element = makeElement('section', className);

  const {button, box} = foldable(key, true, name, (isOpen) => [
    ...(!isOpen && asking(runs) ? [makeElement('span', 'waits-for-you', waitsForYou(asking(runs)))] : []),
    makeElement('span', 'fold-count', String(runs.length)),
  ]);

  const heading = makeElement(tag);
  heading.append(button);
  element.append(heading, box);

  return {element, box};
}

// The line under a Run's name: what it waits for, its step in the Run's colour,
// and what that step runs on.
function nowLine(run) {
  const line = makeElement('div', 'run-now');

  if (run.state === 'asks') {
    line.append(makeElement('span', 'run-says', 'Waits for you'));
    // The question's own block on the main page, which opens and scrolls to it.
    const link = makeElement('a', '', 'Answer its question');
    link.href = '../#ask-' + run.id;
    reachable.set('question:' + run.id, link);
    line.append(link);
  } else if (run.state === 'paused') {
    line.append(makeElement('span', 'run-says', 'Paused'));
  }

  if (run.step) {line.append(makeElement('span', 'run-step', run.step));}

  if (run.on) {
    const on = makeElement('span', 'run-on');
    const link = onElement(run.on, run.role, '../chains/#');
    on.append(link);

    // Registered like the fold buttons and the question link, so a redraw with new facts gives
    // the keyboard back to this link where it stood (draw() below), instead of dropping it.
    if (run.role) {reachable.set('model:' + run.id, link);}

    line.append(on);
  }

  return line;
}

function stepLine(runId, step) {
  const line = makeElement('div', 'step step-' + step.state);
  line.append(makeElement('span', 'step-name', step.name));

  // What the step going now runs on already stands above, under the Run's name.
  if (step.on && step.state !== 'now') {
    const on = makeElement('span', 'run-on');
    const link = onElement(step.on, step.role, '../chains/#');
    on.append(link);

    if (step.role) {reachable.set('model:' + runId + ':' + step.name, link);}

    line.append(on);
  }

  if (step.since) {line.append(timeSpan(step.since));}

  return line;
}

function card(key, state, title, atTheEnd, line, opened) {
  const element = makeElement('article', 'run run-' + state);
  const {button, box} = foldable(key, false, title, () => [atTheEnd]);
  box.append(...opened);
  element.append(button, line, box);

  return element;
}

const runCard = (run) => card('run:' + run.id, run.state, run.title, timeSpan(run.since), nowLine(run), [...run.steps.map((step) => stepLine(run.id, step)), makeElement('div', 'run-note', run.note)]);

// The ones that wait for him first, and the rest in the order they came.
const cards = (runs) => [...runs].sort((one, other) => Number(other.state === 'asks') - Number(one.state === 'asks')).map(runCard);

const runsOf = (project) => [...project.runs, ...project.epics.flatMap((epic) => epic.runs)];

function projectSection(project) {
  const {element, box} = group('h2', 'runs-project', 'project:' + project.name, project.name, runsOf(project));
  box.append(...cards(project.runs));

  for (const epic of project.epics) {
    const held = group('h3', 'runs-epic', 'epic:' + epic.id, epic.name, epic.runs);
    held.box.append(...cards(epic.runs));
    box.append(held.element);
  }

  return element;
}

function ordinal(place) {
  const teen = place % 100 > 10 && place % 100 < 14;

  return place + ((!teen && ['th', 'st', 'nd', 'rd'][place % 10]) || 'th');
}

// A start has no id until it is a Run, so what is kept for it goes by its words.
function startCard(start) {
  const line = makeElement('div', 'run-now');
  line.append(makeElement('span', 'run-on', [start.project, start.epic].filter(Boolean).join(' · ')));

  return card(['start', start.project, start.note, start.title].join(':'), 'queued', start.title, makeElement('span', 'run-time', ordinal(start.place)), line, [makeElement('div', 'run-note', start.note)]);
}

function startsSection(starts, heldBack) {
  const {element, box} = group('h2', 'runs-project', 'starts', 'Waiting to start', starts);

  if (heldBack) {box.append(makeElement('p', 'runs-held-back', heldBack));}

  box.append(...starts.map(startCard));

  return element;
}

function counted(projects, starts) {
  const every = projects.flatMap(runsOf);
  const how = (state) => every.filter((run) => run.state === state).length;
  const parts = [[how('asks'), waitsForYou(how('asks'))], [how('building'), how('building') + ' building'], [how('paused'), how('paused') + ' paused'], [starts.length, starts.length + ' waiting to start']];

  return parts.flatMap(([count, words]) => (count ? [words] : [])).join(' · ') || 'Nothing is building and nothing waits.';
}

// The filter this page's address named (fac-as77.24.2), with a tap that takes it
// away. It names this page itself (../runs/), so it stays inside whatever mount
// the page was reached through.
function showFilter(filter) {
  const container = document.getElementById('runs-filter');
  const named = [filter?.project, filter?.epic].filter(Boolean).join(' · ');
  container.textContent = '';
  container.className = named ? 'runs-filter' : '';

  if (!named) {return;}

  const clear = makeElement('a', 'runs-filter-clear', 'Show all Runs');
  clear.href = '../runs/';
  container.append(makeElement('span', 'runs-filter-label', 'Showing only ' + named + ' Runs'), clear);
}

function draw() {
  const [held] = [...reachable].find(([, element]) => element === document.activeElement) ?? [];
  const container = document.getElementById('runs');
  ticking = [];
  reachable = new Map();
  container.textContent = '';
  showFilter(facts.filter);
  document.getElementById('counts').textContent = facts.projects ? counted(facts.projects, facts.starts) : facts.message;

  if (!facts.projects) {return;}

  container.append(...facts.projects.map(projectSection));

  if (facts.starts.length) {container.append(startsSection(facts.starts, facts.held_back));}

  showTimes();
  reachable.get(held)?.focus({preventScroll: true});
}

// What was kept for a Run that has ended goes, or it would gather for ever. A page
// that shows only some of the Runs cannot tell which ended.
function dropEnded() {
  if (!facts.projects || facts.filter) {return;}

  const ended = Object.keys(folds).filter((key) => /^(run|start):/.test(key) && !reachable.has(key));

  if (!ended.length) {return;}

  for (const key of ended) {delete folds[key];}

  keepFolds();
}

async function loadRuns() {
  try {
    // The page's own query rides along, so a filtered page gets filtered facts.
    const answer = await fetch(pagePrefix() + 'data.json' + (location.search || ''));
    const data = await answer.json();
    const text = JSON.stringify(data);

    // The same facts leave the page alone, so a refresh never takes away what
    // he is about to tap.
    if (text === drawn) {
      showTimes();

      return;
    }

    facts = data;
    readFolds();
    renderSidebar(facts.pages);
    draw();
    dropEnded();
    drawn = text;
  } catch {
    drawn = null;
    document.getElementById('counts').textContent = 'Could not load the Runs.';
  }
}

keepFresh(loadRuns);
