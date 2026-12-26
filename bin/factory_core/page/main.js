// The key this page was served with. An action posts it back, and the server
// refuses an action without it, so another website in the browser cannot
// act for the person. Made fresh by the server each time it starts.
const ACTION_KEY = "__HUB_ACTION_KEY__";
const sections = new Map();

function escapeHtml(text) {
  return String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function inlineMarkdown(escaped) {
  return escaped
    .replaceAll(/`([^`]+)`/g, '<code>$1</code>')
    .replaceAll(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replaceAll(/\*([^*]+)\*/g, '<em>$1</em>')
    .replaceAll(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2">$1</a>');
}

// A Bead's own text as Markdown: headings, paragraphs, lists and code blocks,
// with every word escaped first, so markup in the text shows as text.
function markdownHtml(markdown) {
  const lines = String(markdown || '').split('\n');
  let html = '', paragraph = [], list = null, code = null;

  const flushParagraph = () => {
    if (paragraph.length) { html += '<p>' + inlineMarkdown(paragraph.join(' ')) + '</p>'; paragraph = []; }
  };

  const flushList = () => { if (list) { html += '</' + list + '>'; list = null; } };
  const flushCode = () => { if (code !== null) { html += '<pre><code>' + escapeHtml(code.join('\n')) + '</code></pre>'; code = null; } };

  for (const line of lines) {
    if (code !== null) {
      if (line.trim().startsWith('```')) { flushCode(); }
      else { code.push(line); }

      continue;
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    const unordered = /^\s*[-*]\s+(.*)$/.exec(line);
    const ordered = /^\s*\d+\.\s+(.*)$/.exec(line);

    if (line.trim().startsWith('```')) { flushParagraph(); flushList(); code = []; continue; }

    if (heading) {
      flushParagraph(); flushList();
      const level = heading[1].length;
      html += '<h' + level + '>' + inlineMarkdown(escapeHtml(heading[2])) + '</h' + level + '>';
      continue;
    }

    if (unordered || ordered) {
      flushParagraph();
      const kind = unordered ? 'ul' : 'ol';

      if (list !== kind) { flushList(); html += '<' + kind + '>'; list = kind; }

      html += '<li>' + inlineMarkdown(escapeHtml((unordered || ordered)[1])) + '</li>';
      continue;
    }

    if (!line.trim()) { flushParagraph(); flushList(); continue; }

    paragraph.push(escapeHtml(line.trim()));
  }

  flushCode();
  flushParagraph(); flushList();

  return html;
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

// One Ask's key, by the project it belongs to and the Bead and Run it
// concerns: the one name an Ask block, a section's seen Asks and a refresh's
// shown Asks all keep it by.
function keyForAsk(projectName, ask) {
  return projectName + '\0' + ask.bead + '\0' + (ask.run || '');
}

// One collapsible section under its parent, kept across refreshes by its key,
// so the element itself — and the open or closed state the person chose for
// it — survives each poll. position is the section's wanted place among its
// parent's children in this refresh's data — its priority order at the top
// level, and likewise for Epic Manager sections inside their
// parent — so sections follow that order however often data arrives, a
// section that becomes active landing at its place rather than at the
// bottom, moved only when its place really changed (placeAt above).
// A section already on the page keeps whatever open or closed state it has,
// until an Ask new to it arrives (openForNewAsks below) — on first load
// every Ask it holds is new, so no question is hidden then either.
function section(key, parent, headerText, position) {
  let entry = sections.get(key);

  if (!entry) {
    const element = document.createElement('details');
    const header = document.createElement('summary');
    // The header's words in their own span, refreshed in place: a project
    // header carries its priority control beside this span, and resetting
    // the whole header's text each poll would take that control — and any
    // choice open in it — out from under the person every few seconds.
    const title = document.createElement('span');
    header.append(title);
    element.append(header);
    entry = { section: element, header, title };
    sections.set(key, entry);
  }

  entry.title.textContent = headerText;
  placeAt(parent, entry.section, position);

  return entry;
}

// The Asks each section held at the last refresh, by section key. A section
// opens when an Ask new to it appears — on first load every Ask is new, and an
// Ask arriving while the page is open is new to a section that already sits
// there closed by default, nobody having chosen it closed — and stays as the
// person left it while the same Asks are merely shown again, so a closed-by-
// hand section is not wrenched open every five seconds.
const seenAsks = new Map();

function openForNewAsks(sectionKey, entry, projectName, asks) {
  const previous = seenAsks.get(sectionKey);
  const current = new Set();

  for (const ask of asks || []) {
    const key = keyForAsk(projectName, ask);
    current.add(key);

    if (!previous || !previous.has(key)) { entry.section.open = true; }
  }

  seenAsks.set(sectionKey, current);
}

// One action sent to the server with the page's key, then the page reloads
// its data so the action's effect shows. An action that cannot be sent says
// so in its entry's message span; a refusal shows the server's own message
// there, where the person is looking, and so does a success: the server's own
// words — which projects a global go set going, say — stand in that span
// through the reload and the polls after it (the spans are kept across
// refreshes, like the blocks holding them), instead of being thrown away
// the moment the server answers. Both actions' senders below differ only
// in the path they post to, the body they send and those two wordings, so the
// mechanics live here once.
async function postAction(entry, path, body, unsent, refused) {
  let reply;

  try {
    reply = await fetch(pagePrefix() + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Hub-Key': ACTION_KEY },
      body: JSON.stringify(body),
    });
  } catch {
    entry.message.textContent = unsent;

    return;
  }

  const ok = reply.ok !== undefined ? reply.ok : reply.status >= 200 && reply.status < 300;
  let message = '';

  try { message = (await reply.json()).message || ''; } catch { /* an answer with no body says nothing more */ }

  if (!ok) {
    entry.message.textContent = message || refused;

    return;
  }

  entry.message.textContent = typeof message === 'string' ? message : '';
  await reloadAfterAction();
}

// One answer sent to the server in the person's words, then the page reloads
// its data so the answered question leaves it. The words are the person's,
// exactly as typed, or 'yes' from its one-tap button; the server records
// them through factory answer as a pane answer would. A refusal shows the
// server's own message on the Ask block itself, where the person is looking,
// and leaves the typed words in their box: the block is kept across
// refreshes (askBlock below), so neither the words nor the message is wiped
// by the next poll.
async function sendAnswer(entry, answer, decision) {
  await postAction(entry, 'answer',
    { project: entry.project, bead: entry.ask.bead, run: entry.ask.run, answer, decision },
    'The answer could not be sent. Try again.', 'The answer was refused.');
}

// One priority change sent to the server, then the page reloads its data so
// the project takes its new place by priority then name. A refusal shows the
// server's own message in the header, where the person is looking.
async function sendPriority(entry, priority) {
  await postAction(entry, 'priority', { project: entry.project, priority },
    'The priority change could not be sent. Try again.', 'The priority change was refused.');
}

// One tap on a project's own go: the server leaves that project's Project
// Manager the get-to-work Notice through report-pm, and the page reloads its
// data so the tap's effect shows. The server's own message shows on its
// own line below the header row, where the person is looking.
async function sendGo(entry) {
  await postAction(entry, 'go', { project: entry.project },
    'The go could not be sent. Try again.', 'The go was refused.');
}

// One tap on the one global go: the server leaves every project at or above
// the priority floor that Notice, and the page reloads its data. A refusal
// shows the server's own message beside the button.
async function sendGoAll(entry) {
  await postAction(entry, 'go-all', {},
    'The go could not be sent. Try again.', 'The go was refused.');
}

// One change of the priority floor control: the server changes the floor
// through factory floor, and the page reloads its data so the control shows
// the floor the Profile now names. A refusal shows the server's own message
// beside the control.
async function sendFloor(entry, floor) {
  await postAction(entry, 'floor', { floor },
    'The floor change could not be sent. Try again.', 'The floor change was refused.');
}

// The information icon that opens the Runs page (fac-as77.24.2): one on an
// Epic Manager section, one on each project section and one at the top of
// the page (in the global section), each a tap rather than a hover, a phone
// having no hover. It stands only where this Mac can serve the Runs page —
// the sidebar's Runs entry, whose address it opens — and names what it
// filters by, the project and the Manager that started the Runs:
// an Epic Manager icon its project and pane, a project icon its project
// alone, and the top icon neither, so every Run stands. The icon is kept
// across refreshes like a header's other controls, so a poll neither
// duplicates it nor drops it; its click stops there, as a header control's
// does, so tapping it opens the Runs page rather than toggling the section
// it sits in. The link itself is never stopped: the tap follows it.
const runsInfoIcons = new Map();

function runsPageHref(data) {
  const pages = data && Array.isArray(data.pages) ? data.pages : [];
  const runs = pages.find((page) => page && page.title === 'Runs' && typeof page.href === 'string');

  return runs ? runs.href : null;
}

function runsInfoIcon(key, header, runsHref, project, pane) {
  let link = runsInfoIcons.get(key);

  if (!runsHref) {
    if (link) {link.remove(); runsInfoIcons.delete(key);}

    return;
  }

  const named = [['project', project], ['pane', pane]].filter((pair) => pair[1]);
  const href = named.length ? runsHref + '?' + named.map((pair) => pair[0] + '=' + encodeURIComponent(pair[1])).join('&') : runsHref;
  const label = named.length ? 'Runs for ' + named.map((pair) => pair[1]).join(' \u00b7 ') : 'All Runs';

  if (!link) {
    link = document.createElement('a');
    link.className = 'runs-info-icon';
    link.textContent = '\u24d8';
    link.onclick = (event) => { if (event && event.stopPropagation) {event.stopPropagation();} };

    runsInfoIcons.set(key, link);
  }

  link.href = href;
  link.setAttribute('aria-label', label);

  if ((link.parentNode || link.parent) !== header) {header.append(link);}
}

// One project's header controls, beside its name and counts: its priority
// choice (P0 to P4, showing its priority now, changed with one tap) and its
// own go button. The controls, the counts after them and any answer messages
// are kept across refreshes in the header that holds them, the way an Ask
// block is kept, so a poll neither drops the controls nor closes a choice
// open in one. The messages stand on their own line below the header row
// (the .priority-message and .go-message rules in the shared stylesheet), in normal weight
// rather than the header's bold, so the counts read whole and each message
// reads as its own sentence instead of running straight into the counts.
// A project with no root Bead ranks at the roadmap's P2 default but has no
// Bead to hold a change, so its control stands disabled showing P\u2014 rather
// than a priority it does not have: there is nothing for a change to update.
// Opening the control must not toggle the section it sits in, so its click
// stops there.
const projectControlEntries = new Map();

function projectControls(projectName, header, current) {
  let entry = projectControlEntries.get(projectName);

  if (!entry) {
    const control = document.createElement('select');
    const go = document.createElement('button');
    go.textContent = 'go';
    const goMessage = document.createElement('span');
    goMessage.className = 'go-message';
    const counts = document.createElement('span');
    const message = document.createElement('span');
    message.className = 'priority-message';
    entry = { control, go, goMessage, counts, message, project: projectName, header: null };
    // The go speaks through its own entry, whose message span is where its
    // answer shows, on the line below the header row: not in the priority
    // message, which speaks for the priority control.
    entry.goEntry = { project: projectName, message: goMessage };
    control.onclick = (event) => { if (event) { event.stopPropagation(); } };

    go.onclick = async (event) => {
      if (event && event.stopPropagation) { event.stopPropagation(); }

      await sendGo(entry.goEntry);
    };

    control.onchange = async () => {
      if (control.value === '') { return; }

      const choice = Number(control.value);

      if (Number.isInteger(choice)) { await sendPriority(entry, choice); }
    };

    projectControlEntries.set(projectName, entry);
  }

  const choices = current === null ? [['', 'P\u2014']] : [0, 1, 2, 3, 4].map((value) => [String(value), 'P' + value]);
  const shown = Array.from(entry.control.children).map((option) => option.textContent);

  if (shown.length !== choices.length || shown.some((text, index) => text !== choices[index][1])) {
    entry.control.textContent = '';

    for (const [value, text] of choices) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      entry.control.append(option);
    }
  }

  entry.control.value = current === null ? '' : String(current);
  entry.control.disabled = current === null;

  if (entry.header !== header) {
    header.append(entry.control);
    header.append(entry.go);
    header.append(entry.counts);
    header.append(entry.message);
    header.append(entry.goMessage);
    entry.header = header;
  }

  return entry;
}

// A grilling round split into its questions, or null when it cannot be split.
//
// The grilling skill writes a round as a bold heading, each question opening
// with an emoji, Qn and a bold title, its context and question under it and a
// recommended answer on the arrow line, the questions separated by --- and
// For your information last, with no question after it: that part is parsed
// only so its lines are never mistaken for a question, and the page never
// shows it. A round is split only when every such header is whole, no
// question number repeats and each question carries a recommended answer:
// anything else returns null and the Ask shows as it always has, never as
// an error.
function parseGrillingRound(text) {
  if (typeof text !== 'string' || !text) { return null; }

  const questions = [];
  const numbers = new Set();
  const headingLines = [];
  let pastInformationPart = false;
  let current = null;
  let inRecommended = false;

  for (const line of text.split('\n')) {
    const trimmed = line.trim();

    if (pastInformationPart) { continue; }

    const informationHeading = /^\*\*For your information\*\*:?/.test(trimmed);

    if (informationHeading) {
      if (!questions.length) { return null; }

      pastInformationPart = true;
      current = null;
      continue;
    }

    const header = /^\u2753\s*\*\*Q(\d+)\*\*\s*-\s*\*\*(.+?)\*\*\s*$/.exec(trimmed);

    if (header) {
      const number = header[1];

      if (numbers.has(number)) { return null; }

      numbers.add(number);
      current = { number, title: header[2], body: [], recommended: [] };
      questions.push(current);
      inRecommended = false;
      continue;
    }

    if (trimmed.startsWith('\u2753')) { return null; }

    const recommended = /^\u27a1\uFE0F?\s*(.*)$/.exec(trimmed);

    if (recommended) {
      if (!current) { return null; }

      inRecommended = true;

      if (recommended[1]) { current.recommended.push(recommended[1]); }

      continue;
    }

    if (/^---\s*$/.test(trimmed)) { current = null; inRecommended = false; continue; }

    if (!trimmed) {
      if (current && !inRecommended) { current.body.push(line); }

      continue;
    }

    if (inRecommended && current) { current.recommended.push(trimmed); continue; }

    if (current) { current.body.push(line); continue; }

    if (questions.length) { return null; }

    headingLines.push(trimmed);
  }

  if (!questions.length) { return null; }

  for (const question of questions) {
    if (!question.recommended.join(' ').trim()) { return null; }
  }

  return {
    heading: headingLines.join('\n'),
    questions: questions.map((question) => ({
      number: question.number,
      title: question.title,
      body: question.body.join('\n').trim(),
      recommended: question.recommended.join(' '),
    })),
  };
}

// One composed answer for a round, as the grilling skill reads it.
//
// Each question with typed words answers with those words: as typed when
// they already open with yes or no ("Qn: yes.", "Qn: No way, use X."), and
// with a "no, " in front otherwise ("Qn: no, <words>."), and each one whose
// Yes was chosen answers "Qn: yes."; a question with neither is left out, so
// it stays open for the next round. When every question took its
// recommendation the whole answer is the one word "yes", as Yes to all sends.
// Typed words win over a chosen Yes on the same card, so a correction typed
// after tapping Yes is the answer that is recorded.
function composeGrillingAnswer(round, cards) {
  const entries = [];
  let everyRecommendation = round.questions.length > 0;

  for (const card of cards) {
    const words = card.typed.value.trim();

    if (words) {
      entries.push('Q' + card.number + ': ' + (/^(yes|no)\b/i.test(words) ? words : 'no, ' + words));
      everyRecommendation = false;
    } else if (card.accepted) {
      entries.push('Q' + card.number + ': yes.');
    } else {
      everyRecommendation = false;
    }
  }

  if (!entries.length) { return ''; }

  if (everyRecommendation) { return 'yes'; }

  return entries.map((entry) => /[.?!]$/.test(entry) ? entry : entry + '.').join(' ');
}

// One box for a typed answer, on a plain Ask and on each grilling card alike:
// a textarea holding several lines, so a long answer is typed and read over
// more than one line. The caller sets any kept words on it and reads them
// back exactly as typed.
function typedAnswerBox(placeholder) {
  const typed = document.createElement('textarea');
  typed.rows = 4;
  typed.placeholder = placeholder;

  return typed;
}

// One part of a round as rendered Markdown: the heading, each question's
// title, body and recommended answer are all shown the same way.
function markdownPart(markdown) {
  const part = document.createElement('div');
  part.innerHTML = markdownHtml(markdown);

  return part;
}

// One parsed round as cards under its Ask block: one card per question with its
// own Yes button and answer box, and one Yes to all and one submit for the
// round. The round's For your information part is not shown at all. Choosing
// Yes on a card only marks that question accepted; nothing is sent until the
// round is submitted, so the Ask records the one composed answer. A card kept
// from an earlier build of the same block keeps its typed words and its
// chosen Yes by question number, so a refresh rebuilding the cards never
// takes the person's half-typed answer away. The heading, each title, body
// and recommended answer go through markdownHtml, the page's one Markdown
// renderer, so the round reads as written instead of showing its asterisks
// and backticks literally.
function grillingRoundView(entry, round) {
  const previous = new Map();

  for (const card of (entry.grilling ? entry.grilling.cards : [])) {
    previous.set(card.number, card);
  }

  const container = document.createElement('div');
  container.className = 'grilling-round';

  if (round.heading) {
    const heading = markdownPart(round.heading);
    heading.className = 'grilling-heading';
    container.append(heading);
  }

  const cards = [];

  for (const question of round.questions) {
    const cardElement = document.createElement('div');
    cardElement.className = 'grilling-question';
    cardElement.append(markdownPart('**Q' + question.number + '** - **' + question.title + '**'));

    if (question.body) { cardElement.append(markdownPart(question.body)); }

    cardElement.append(markdownPart('\u27a1\uFE0F ' + question.recommended));
    const kept = previous.get(question.number);
    const card = { number: question.number, accepted: kept ? kept.accepted : false, typed: null };
    const controls = document.createElement('div');
    const yes = document.createElement('button');
    const showChosenYes = () => { yes.className = card.accepted ? 'grilling-yes selected' : 'grilling-yes'; };

    showChosenYes();
    yes.textContent = 'Yes';
    yes.onclick = () => {
      card.accepted = !card.accepted;
      showChosenYes();
    };

    const typed = typedAnswerBox('Type an answer for Q' + question.number);

    if (kept) { typed.value = kept.typed.value; }

    card.typed = typed;
    controls.append(yes);
    controls.append(typed);
    cardElement.append(controls);
    container.append(cardElement);
    cards.push(card);
  }

  const roundControls = document.createElement('div');
  const yesToAll = document.createElement('button');
  yesToAll.textContent = 'Yes to all';
  yesToAll.onclick = async () => { await sendAnswer(entry, 'yes', 'yes'); };

  const submit = document.createElement('button');
  submit.textContent = 'Submit answers';
  submit.onclick = async () => {
    const composed = composeGrillingAnswer(round, cards);

    if (!composed) {
      entry.message.textContent = 'Answer at least one question, or choose Yes to all.';

      return;
    }

    await sendAnswer(entry, composed);
  };

  roundControls.append(yesToAll);
  roundControls.append(submit);
  container.append(roundControls);

  return { container, cards };
}

// One Ask waiting on the person, in full: its question word for word, its
// demo video playing under the question when it has one (with its link under
// the player, kept for a screen that cannot play it, and a plain line when the
// video is gone), and a yes button beside a box for typed words.
// A plain block, never a collapsible section: what waits on the person is
// never shut away, at the project or Epic Manager level it belongs to.
//
// The block is kept across refreshes by its Ask's key, the way section()
// keeps a section's element, so the words typed into its boxes — and the
// focus on them — survive the next poll instead of being rebuilt empty every
// five seconds. showAskBody below rebuilds a kept block's body only when its
// kind, question or context changed, keeping each card's typed words and chosen Yes.
// position is the Ask's place
// among its section's Asks this refresh: Asks sit directly under the
// section's summary, ahead of the Epic Manager sections inside it,
// on the first load and after every refresh alike, and a block already
// sitting in its place is left where it is rather than moved.
const askEntries = new Map();

// A Spec split at its second heading: the first section — everything before
// that heading, its own heading and body included — and the rest from it on.
// A heading inside a fenced code block is the block's text, not a section, so
// the fence is tracked while looking. A Spec with fewer than two headings is
// one section whole, with nothing folded away.
function splitSpec(markdown) {
  const lines = String(markdown || '').split('\n');
  let inCode = false;
  let headings = 0;

  for (let index = 0; index < lines.length; index++) {
    if (lines[index].trim().startsWith('```')) { inCode = !inCode; continue; }

    if (!inCode && /^#{1,6}\s+/.test(lines[index])) {
      headings++;

      if (headings === 2) {
        return { first: lines.slice(0, index).join('\n'), rest: lines.slice(index).join('\n') };
      }
    }
  }

  return { first: String(markdown || ''), rest: '' };
}

// The Spec under a spec-review Ask, rendered as Markdown the way a Bead's own
// text is: collapsed to its first section, with the rest in a closed details
// the person taps open, so the question and the shape of the Spec are seen at
// once without the whole Spec pushing the answer controls down the page.
// Nothing here for an Ask with no Spec to show.
function specReviewView(ask) {
  if (!ask.spec) { return null; }

  const parts = splitSpec(ask.spec);
  const container = document.createElement('div');
  container.className = 'spec-review';
  const first = document.createElement('div');
  first.innerHTML = markdownHtml(parts.first);
  container.append(first);

  if (parts.rest.trim()) {
    const restDetails = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Show the rest of the Spec';
    const rest = document.createElement('div');
    rest.innerHTML = markdownHtml(parts.rest);
    restDetails.append(summary);
    restDetails.append(rest);
    container.append(restDetails);
  }

  return container;
}

// The address of the change a landing question names, or null when it names
// none by address: the first address in the question that is not the demo
// video's, spelled exactly as the question gives it, any sentence punctuation
// trailing it left off.
function changeAddressIn(question) {
  const matches = String(question || '').match(/https?:\/\/[^\s"'<>]+/g) || [];

  for (const match of matches) {
    const address = match.replace(/[.,;:!?)]+$/, '');

    if (address && !address.endsWith('.mp4')) { return address; }
  }

  return null;
}

// A word without the sentence's punctuation after it.
function withoutPunctuation(token) {
  return (token || '').replace(/[.,;:!?/_-]+$/, '');
}

function looksLikeABranch(token) {
  const lower = token.toLowerCase();

  return lower === 'develop' || lower === 'main' || token.includes('-') || token.includes('/');
}

// The branch a landing question names in plain words, or null when it names
// none that way: the branch-like word after "branch" ("on branch fac-…",
// "branch: develop", "the branch is fac-…") or before it ("the develop
// branch", "the fac-… branch"), spelled exactly as the question gives it
// with any sentence punctuation trailing it left off. Branch-like is
// develop or main, or a word carrying a hyphen or a slash — the shapes a
// branch name takes here — so a word that is no branch name is passed over
// for the next "branch" in the question, and "a demo video of the branch
// at /…/run.mp4" names no branch by itself. A branch named only in plain
// words, with no label behind it, is still taken exactly as given.
function branchIn(question) {
  const text = String(question || '');

  for (const match of text.matchAll(/\bbranch\b/gi)) {
    const after = text.slice(match.index + match[0].length);
    const prefix = (after.match(/^\s*(?:[:=([]\s*)?(?:(?:is|was|named|called)\s+)?["'`]?/) || [])[0] || '';
    const token = withoutPunctuation((after.slice(prefix.length).match(/^([A-Za-z0-9][A-Za-z0-9._/-]*)/) || [])[1]);

    if (token && looksLikeABranch(token) && !token.endsWith('.mp4')) { return token; }
  }

  for (const match of text.matchAll(/["'`]?([A-Za-z0-9][A-Za-z0-9._/-]*)["'`]?\s+branch\b/gi)) {
    const token = withoutPunctuation(match[1]);

    if (token && looksLikeABranch(token) && !token.endsWith('.mp4')) { return token; }
  }

  return null;
}

const inName = (character) => character !== undefined && /[A-Za-z0-9._/-]/.test(character);

// Whether a question gives a branch word for word: the branch stands in it
// as its own word, not as a piece of a longer word or name — "develop" in
// "development" is not the develop branch named. A plain scan checking the
// characters either side, so no pattern is built from the branch itself.
function namesBranch(question, branch) {
  if (!branch) { return false; }

  const text = String(question || '');

  for (let index = text.indexOf(branch); index !== -1; index = text.indexOf(branch, index + 1)) {
    if (!inName(text[index - 1]) && !inName(text[index + branch.length])) { return true; }
  }

  return false;
}

// The change a landing Ask shows: the pull request address its question
// names, as a link, or otherwise the branch its question names, as plain
// text — there being no address for a branch to link to. A branch the
// question gives word for word is the Epic's own branch, the one its
// epic-branch label names and the Ask carries (develop, for a promotion on
// the project root), checked against the question itself so the line never
// shows a branch the question does not give; a branch named only in plain
// words, with no label behind it, is taken as those words give it.
function changeIn(ask) {
  const address = changeAddressIn(ask.question);

  if (address) { return { text: address, href: address }; }

  const branch = namesBranch(ask.question, ask.change_branch) ? ask.change_branch : branchIn(ask.question);

  return branch ? { text: branch, href: null } : null;
}

// What a landing Ask shows under its question besides the demo video the page
// already plays there (fac-ook.12): the Epic's closed Beads, one line each by
// title with its id, and the change as the question gives it — its pull
// request address as its own link, or otherwise its branch as plain text,
// where a squash landing names no pull request and a promotion names the
// branch it promotes. The video and the answer controls follow it in the
// block, so the person reads what would land, where it is, and watches it,
// in that order. Nothing here for a landing with no closed Beads and no
// change — unless its closed Beads and branch were never read for it, where
// the page says they could not be read under the question instead of
// offering judgement with empty ones (fac-as77.24.14).
function landingView(ask) {
  const closed = ask.closed_beads || [];
  const change = changeIn(ask);

  if (!closed.length && !change && !ask.landing_context_unread) { return null; }

  const container = document.createElement('div');
  container.className = 'landing-context';

  if (ask.landing_context_unread) {
    const unread = document.createElement('div');
    unread.className = 'landing-context-unread';
    unread.textContent = 'Its closed Beads and branch could not be read.';
    container.append(unread);
  }

  if (closed.length) {
    const list = document.createElement('div');
    list.className = 'closed-beads';

    for (const bead of closed) {
      const line = document.createElement('div');
      const title = bead.title || bead.id;
      line.textContent = title && title !== bead.id ? title + ' \u00b7 ' + bead.id : bead.id;
      list.append(line);
    }

    container.append(list);
  }

  if (change) {
    const line = document.createElement('div');
    line.className = 'change-address';
    const label = document.createElement('span');
    label.textContent = 'Change: ';
    line.append(label);

    if (change.href) {
      const link = document.createElement('a');
      link.href = change.href;
      link.textContent = change.text;
      line.append(link);
    } else {
      const branch = document.createElement('span');
      branch.textContent = change.text;
      line.append(branch);
    }

    container.append(line);
  }

  return container;
}

// What an Ask shows beyond its question, by its kind (fac-ook.13): a
// spec-review Ask shows its Epic's Spec, a landing Ask shows what landing
// takes, and every other kind shows nothing extra, exactly as it always has.
function askContextView(ask) {
  if (ask.kind === 'spec-review') { return specReviewView(ask); }

  if (ask.kind === 'landing') { return landingView(ask); }

  return null;
}

// What one Ask block currently shows: its kind, question and the context that
// kind carries, the one set a refresh compares against before touching the
// block, so a kept block (and the typed words and focus in its boxes) is left
// exactly as it is while the same Ask is merely shown again. A changed Ask has
// its old body taken out and the new one — cards for a round it now parses as,
// the plain question otherwise — put before its message, keeping each card's
// typed words and chosen Yes and, for a plain Ask, the words already typed
// into its box, as they were kept before a changed question rebuilt the box
// at all.
function askBodySignature(ask) {
  return (ask.kind || '') + '\0' + ask.question + '\0' + (ask.spec || '') + '\0' + JSON.stringify(ask.closed_beads || []) + '\0' + (ask.change_branch || '') + '\0' + (ask.landing_context_unread ? 'unread' : '');
}

function showAskBody(entry, ask) {
  const keptTyped = entry.typed ? entry.typed.value : '';

  for (const shown of [entry.question, entry.controls, entry.context, entry.grilling ? entry.grilling.container : null]) {
    if (shown) { shown.remove(); }
  }

  entry.question = null;
  entry.controls = null;
  entry.context = null;
  const round = ask.kind === 'grilling' ? parseGrillingRound(ask.question) : null;

  if (round) {
    const view = grillingRoundView(entry, round);
    entry.grilling = view;
    // The plain box is gone with the plain body, so no stale typed words of
    // an earlier plain Ask survive into a later one through entry.typed.
    entry.typed = null;
    entry.block.insertBefore(view.container, entry.videoBox || entry.message);
  } else {
    entry.grilling = null;
    const question = document.createElement('p');
    question.textContent = ask.question;
    const controls = document.createElement('div');
    const yes = document.createElement('button');
    yes.textContent = 'Yes';
    yes.onclick = async () => { await sendAnswer(entry, 'yes', 'yes'); };

    // A gate takes Yes, or what to change: words typed beside it always send it back.
    const isGate = ask.kind === 'gate';
    const typed = typedAnswerBox(isGate ? 'What should change?' : 'Type an answer');
    typed.value = keptTyped;
    const send = document.createElement('button');
    send.textContent = isGate ? 'Send back' : 'Answer';
    send.onclick = async () => {
      const words = typed.value.trim();

      if (words) { await sendAnswer(entry, words, isGate ? 'no' : ''); }
    };

    controls.append(yes);
    controls.append(typed);
    controls.append(send);
    entry.block.insertBefore(question, entry.videoBox || entry.message);
    // The kind's context stands under the question, ahead of the video and
    // the answer controls alike, so what the person is judging is read first.
    const context = askContextView(ask);

    if (context) { entry.block.insertBefore(context, entry.videoBox || entry.message); }

    entry.context = context;
    entry.block.insertBefore(controls, entry.message);
    entry.question = question;
    entry.controls = controls;
    entry.typed = typed;
  }

  entry.shownSignature = askBodySignature(ask);
}

function askBlock(projectName, ask, parent, position) {
  const key = keyForAsk(projectName, ask);
  let entry = askEntries.get(key);

  if (!entry) {
    const block = document.createElement('div');
    block.className = 'ask';

    // Its anchor, ask-<run id>, on a gate Ask only: the Runs page links a
    // waiting Run to this block by that same name, spelled the same way in
    // runs_facts.py server-side, so the person lands on the one question
    // that Run waits on. An Ask that is no gate carries no anchor — nothing
    // links to it, and the Bead every Ask names would give two Asks on one
    // Bead the same id.
    if (ask.run) {block.setAttribute('id', 'ask-' + ask.run);}

    const message = document.createElement('p');
    message.className = 'ask-message';
    block.append(message);
    entry = { block, question: null, controls: null, context: null, grilling: null, videoBox: null, video: null, videoAddress: null, link: null, videoGone: null, typed: null, message, project: projectName, ask, shownSignature: null };
    askEntries.set(key, entry);
  }

  entry.project = projectName;
  entry.ask = ask;

  if (entry.shownSignature !== askBodySignature(ask)) { showAskBody(entry, ask); }

  if (ask.video || ask.video_gone) {
    if (!entry.videoBox) {
      const box = document.createElement('div');
      box.className = 'demo-video';
      const video = document.createElement('video');
      video.controls = true;
      video.playsInline = true;

      if (video.setAttribute) { video.setAttribute('playsinline', ''); video.setAttribute('controls', ''); }

      video.preload = 'metadata';
      video.autoplay = false;
      const link = document.createElement('a');
      const gone = document.createElement('p');
      gone.className = 'demo-video-gone';
      gone.textContent = 'This demo video is gone.';
      gone.hidden = true;
      // A video that cannot be played — its file is gone by the time the player
      // asks for it — shows the plain line instead of an error.
      video.onerror = () => { gone.hidden = false; };

      box.append(video);
      box.append(link);
      box.append(gone);
      entry.videoBox = box;
      entry.video = video;
      entry.videoAddress = null;
      entry.link = link;
      entry.videoGone = gone;
      // Ahead of the answer controls, so the player stands directly under the
      // question on the first showing exactly as showAskBody's anchors put it
      // on every later one.
      entry.block.insertBefore(box, entry.controls || entry.message);
    }

    if (ask.video) {
      entry.video.hidden = false;
      entry.link.hidden = false;

      // Compare with the address the page stored itself, never with video.src:
      // a browser reads src back resolved against the page, so this server's own
      // relative demos/<file> address would never match, and setting src again
      // on every refresh would restart the video and hide the gone line again.
      if (entry.videoAddress !== ask.video) {
        entry.videoAddress = ask.video;
        entry.video.src = ask.video;
        entry.link.href = ask.video;
        entry.videoGone.hidden = true;
      }

      if (entry.link.textContent !== ask.video) { entry.link.textContent = ask.video; }
    } else {
      entry.videoAddress = null;
      entry.video.hidden = true;
      entry.link.hidden = true;
      entry.videoGone.hidden = false;
    }
  } else if (entry.videoBox) {
    entry.videoBox.remove();
    entry.videoBox = null;
    entry.video = null;
    entry.videoAddress = null;
    entry.link = null;
    entry.videoGone = null;
  }

  // Asks sit under the summary, ahead of the sections inside this one.
  placeAt(parent, entry.block, 1 + position);

  return entry.block;
}

// The Ask blocks no longer in the data, taken out once the refresh that
// dropped them has run, so a waiting question is shown once however often
// data arrives and an answered one leaves the page.
function clearAsks(shown) {
  for (const [key, entry] of askEntries) {
    if (!shown.has(key)) { entry.block.remove(); askEntries.delete(key); }
  }
}

// The global section at the top of the page (fac-ook.14): only this Mac's
// priority floor control and the one global go button that sets going every
// project at or above the floor — no project stands here, each project's own
// go rides in its section's header. The control and the button are kept
// across refreshes, like an Ask block, so a refusal's message stays beside
// them through the next poll and a choice open in the control is not dropped.
// Showing them sends nothing: only tapping the go calls sendGoAll, and only
// changing the control calls sendFloor. The Runs page's information icon
// stands here too (fac-as77.24.2), opening every Run: beside the go, kept
// across refreshes with the controls above.
let globalEntry = null;

function renderGlobal(data, container) {
  if (!container) { return; }

  if (!globalEntry) {
    const label = document.createElement('span');
    label.textContent = 'Priority floor';
    const control = document.createElement('select');

    for (const [value, text] of [['', 'no floor'], ['0', 'P0'], ['1', 'P1'], ['2', 'P2'], ['3', 'P3'], ['4', 'P4']]) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      control.append(option);
    }

    const go = document.createElement('button');
    go.textContent = 'go';
    const message = document.createElement('span');
    message.className = 'global-message';
    globalEntry = { control, message };
    go.onclick = async () => { await sendGoAll(globalEntry); };

    control.onclick = (event) => { if (event) { event.stopPropagation(); } };

    control.onchange = async () => {
      const floor = control.value === '' ? null : Number(control.value);

      if (floor === null || Number.isInteger(floor)) { await sendFloor(globalEntry, floor); }
    };

    container.append(label);
    container.append(control);
    container.append(go);
    container.append(message);
  }

  globalEntry.control.value =
    data.priority_floor === null || data.priority_floor === undefined ? '' : String(data.priority_floor);
  const runsHref = runsPageHref(data);
  runsInfoIcon('global\0runs', container, runsHref, null, null);
}

// A count with the word that agrees with it: '1 project', '2 projects'.
function counted(count, word) {
  return count + ' ' + word + (count === 1 ? '' : 's');
}

// One Manager section's facts as one compact footer row under its heading
// (fac-as77.24.6, reworked at the person's gate: footer-like tid-bits, not
// a plain sentence). The model its latest turn answered with stands as a
// small muted monospace label (style.css .manager-model), its provider
// prefix left out as an internal word, as the page's Run lines drop it.
// When that turn was stands short: the time of day alone for today, the
// day and time for an earlier day, with the full time on the answered
// item for hover. Then one small item per account window: its label, a
// thin bar filled to the percent left and coloured by how much is left
// (half or more green, a fifth or more orange, less red), the percent
// left beside the bar, and the window's reset rebuilt from the snapshot's
// instant the way the Usage page draws it. A Manager with no usage spells
// only its model and time. The row is styled in style.css; its words
// are only ever set as text, never as markup.
function managerModelText(model) {
  const id = String(model || '').split('/').pop();

  return id || String(model || '');
}

function managerAnswered(at) {
  const parsed = Date.parse(at);

  if (Number.isNaN(parsed)) {return {text: 'answered ' + at, title: ''};}

  const date = new Date(parsed);
  const now = new Date();
  const time = date.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
  const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
  const sameYear = date.getFullYear() === now.getFullYear();
  const day = date.toLocaleDateString([], sameYear ? {month: 'short', day: 'numeric'} : {month: 'short', day: 'numeric', year: 'numeric'});

  return {text: 'answered ' + (sameDay ? time : day + ', ' + time), title: date.toLocaleString()};
}

function managerWindowColor(left) {
  return left >= 50 ? 'green' : left >= 20 ? 'orange' : 'red';
}

// The row's items as data first, so one formatting pass serves both the
// change check in managerBlock and the elements it builds: a model item,
// an answered item, and one window item per window the snapshot reads.
function managerRowItems(manager) {
  const items = [{className: 'manager-model', text: managerModelText(manager.model)}];

  if (manager.at) {
    const answered = managerAnswered(manager.at);
    items.push({className: 'manager-answered', text: answered.text, title: answered.title});
  }

  const usage = manager.usage || {};

  for (const [key, label] of [['five_hour', '5h'], ['weekly', 'week']]) {
    const facts = usage[key];

    if (!facts || typeof facts.left !== 'number' || !Number.isFinite(facts.left)) {continue;}

    const left = Math.max(0, Math.min(100, facts.left));
    items.push({className: 'manager-window', label, left, color: managerWindowColor(left), reset: resetText(facts.resets_at)});
  }

  return items;
}

function managerSpan(className, text) {
  const span = document.createElement('span');
  span.className = className;
  span.textContent = text;

  return span;
}

// Each section's Manager row and the signature of the items it was built
// from, kept together across refreshes by the section's key like the
// section itself, so its items are rebuilt only when they change (a
// reset's ticking wording counts, so a row shown across a minute redraws
// then) and stand in place under the summary, ahead of the section's
// Asks; a Manager with no latest turn leaves no row behind. Returns
// whether a row stands there, which the Asks and sections below it count
// in their wanted places.
const managerRows = new Map();

function managerBlock(key, parent, manager, position) {
  let row = managerRows.get(key);

  if (!manager) {
    if (row) {row.entry.remove(); managerRows.delete(key);}

    return false;
  }

  if (!row) {
    const entry = document.createElement('div');
    entry.className = 'manager-facts';
    row = {entry, signature: null};
    managerRows.set(key, row);
  }

  const entry = row.entry;
  const items = managerRowItems(manager);
  const signature = JSON.stringify(items);

  if (row.signature !== signature) {
    entry.textContent = '';

    for (const item of items) {
      if (item.className === 'manager-window') {
        const windowItem = managerSpan('manager-window', '');
        windowItem.append(managerSpan('manager-window-label', item.label));
        const track = managerSpan('manager-window-track', '');
        const fill = managerSpan('manager-window-fill snapshot-color-' + item.color, '');
        fill.setAttribute('style', 'width:' + item.left + '%');
        track.append(fill);
        windowItem.append(track);
        windowItem.append(managerSpan('manager-window-left', item.left + '% left'));

        if (item.reset) {windowItem.append(managerSpan('manager-window-reset', item.reset));}

        entry.append(windowItem);
      } else {
        const span = managerSpan(item.className, item.text);

        if (item.title) {span.setAttribute('title', item.title);}

        entry.append(span);
      }
    }

    row.signature = signature;
  }

  placeAt(parent, entry, position);

  return true;
}

// One Manager's live Runs as lines under its section (fac-as77.24.7), from
// the page's facts: each line is the Run's workflow, epic and Bead,
// then the node it is on and that node's model, with a Run waiting on the
// person marked. The block and the signature of the lines it was built from
// are kept by the section's key like the Manager row, so the lines are
// rebuilt only when they change; a Manager with no Run leaves no block
// behind. Returns whether a block stands there, which the sections below it
// count in their wanted places.
const runLineBlocks = new Map();

function runLinesBlock(key, parent, runs, position) {
  let block = runLineBlocks.get(key);

  if (!runs || !runs.length) {
    if (block) {block.entry.remove(); runLineBlocks.delete(key);}

    return false;
  }

  if (!block) {
    const entry = document.createElement('div');
    entry.className = 'run-lines';
    block = {entry, signature: null};
    runLineBlocks.set(key, block);
  }

  const lines = runs.map(({title, detail, waiting}) => ({title, detail, waiting}));
  const signature = JSON.stringify(lines);

  if (block.signature !== signature) {
    block.entry.textContent = '';

    for (const line of lines) {
      const row = document.createElement('div');
      row.className = line.waiting ? 'run-line run-line-waiting' : 'run-line';
      row.append(managerSpan('run-line-title', line.title));

      if (line.detail) {row.append(managerSpan('run-line-detail', line.detail));}

      block.entry.append(row);
    }

    block.signature = signature;
  }

  placeAt(parent, block.entry, position);

  return true;
}

function render(data) {
  renderSidebar(data.pages);
  renderGlobal(data, document.getElementById('global'));
  document.getElementById('counts').textContent =
    counted(data.counts.projects, 'project') + ' · ' + counted(data.counts.ems, 'Epic Manager') + ' · ' +
    counted(data.counts.runs, 'Run') + ' in motion';
  const main = document.getElementById('projects');
  const runsHref = runsPageHref(data);
  const shown = new Set();
  const shownAsks = new Set();
  let projectPosition = 0;

  for (const project of data.projects || []) {
    shown.add(project.project);
    // A project section holding an Ask, at its own level or under one of its
    // Epic Managers, is opened by openForNewAsks below (on first load every
    // Ask is new to it, so the question is seen); a section already on the
    // page keeps the person's own choice until an Ask new to it arrives.
    // The header's words stop where its priority control stands, and the
    // project's counts follow the controls: name, priority, go, counts.
    const projectEntry = section(project.project, main, project.project + ' · ', projectPosition++);
    const controls = projectControls(project.project, projectEntry.header, project.priority);
    // The project's information icon (fac-as77.24.2): every Run of this
    // project, under all its Manager panes, and no other project's.
    runsInfoIcon(project.project + '\0runs', projectEntry.header, runsHref, project.project, null);
    controls.counts.textContent = ' · ' + counted(project.em_count, 'EM') + ' · ' + counted(project.run_count, 'Run');
    // New to the project means new at its own level or under any of its Epic
    // Managers: opening only the Epic Manager section would leave its Ask
    // hidden inside this closed one.
    openForNewAsks(project.project, projectEntry, project.project,
      (project.asks || []).concat(...(project.epic_managers || []).map((em) => em.asks || [])));
    // The project's own Asks first, at its level and never collapsed, before
    // the Epic Manager sections inside it: each block is placed by its
    // position among them, so they stay first however often data arrives.
    // The Project Manager's own row stands under the summary, ahead of the
    // project's Asks: the Asks and Epic Manager sections below it count it
    // in their wanted places.
    const projectManagerShown = managerBlock(project.project, projectEntry.section, project.manager, 1);
    let askPosition = projectManagerShown ? 1 : 0;

    for (const ask of project.asks || []) {
      shownAsks.add(keyForAsk(project.project, ask));
      askBlock(project.project, ask, projectEntry.section, askPosition++);
    }

    // The Runs a Project Manager started, and any whose Epic Manager is not
    // up, stand under the project's Asks, ahead of the Epic Manager sections.
    const projectRunsShown = runLinesBlock(project.project, projectEntry.section, project.runs, 1 + (projectManagerShown ? 1 : 0) + (project.asks || []).length);
    let emPosition = 0;

    for (const em of project.epic_managers || []) {
      const emKey = project.project + '\0' + em.label;
      shown.add(emKey);
      // The Epic Manager sections sit under the summary, the Project
      // Manager row and the project's own Ask blocks, so their wanted
      // place counts all of those ahead of them.
      const emEntry = section(emKey, projectEntry.section, (em.epic_title || em.epic || em.label) + ' · ' + counted(em.run_count, 'Run'), 1 + (projectManagerShown ? 1 : 0) + (project.asks || []).length + (projectRunsShown ? 1 : 0) + emPosition++);
      // That Epic Manager's information icon (fac-as77.24.2): only the Runs
      // its pane started, named by its project and its pane label.
      runsInfoIcon(emKey + '\0runs', emEntry.header, runsHref, project.project, em.label);
      openForNewAsks(emKey, emEntry, project.project, em.asks || []);
      const emManagerShown = managerBlock(emKey, emEntry.section, em.manager, 1);
      let emAskPosition = emManagerShown ? 1 : 0;

      for (const ask of em.asks || []) {
        shownAsks.add(keyForAsk(project.project, ask));
        askBlock(project.project, ask, emEntry.section, emAskPosition++);
      }

      runLinesBlock(emKey, emEntry.section, em.runs, 1 + (emManagerShown ? 1 : 0) + (em.asks || []).length);
    }
  }

  clearAsks(shownAsks);

  for (const [key, entry] of sections) {
    if (!shown.has(key)) { entry.section.remove(); sections.delete(key); seenAsks.delete(key); managerRows.delete(key); runLineBlocks.delete(key); runsInfoIcons.delete(key + '\0runs'); }
  }
}

const parentOf = (element) => element.parentNode || element.parent;

// The block the page's own address names, scrolled into view once it stands.
// A browser's own jump to a fragment happens while the document
// is still parsing, and this page's Ask blocks exist only after its data
// arrives, so that jump finds nothing and the person lands at the top. The
// Runs page links a waiting Run to its gate Ask's block by that fragment
// (fac-as77.24.5), so the page itself opens every section holding the named
// block and scrolls the block into view — after the first render, or on a
// later poll if that first data held no such block yet. Once landed it
// never scrolls again: the person may have scrolled away by then, and the
// five-second refresh must not wrench the page back.
let hashTargetHandled = false;

function showHashTarget() {
  if (hashTargetHandled) {return;}

  const hash = location.hash || '';

  if (hash.length < 2) {return;}

  let id = hash.slice(1);

  try {id = decodeURIComponent(id);} catch { /* then the block's id is as written */ }

  const target = document.getElementById(id);

  if (!target) {return;}

  hashTargetHandled = true;
  let ancestor = parentOf(target);

  while (ancestor) {
    if (String(ancestor.tagName || '').toLowerCase() === 'details') {ancestor.open = true;}

    ancestor = parentOf(ancestor);
  }

  if (typeof target.scrollIntoView === 'function') {target.scrollIntoView();}
}

// One load at a time: an interval tick that finds a load still answering
// stands down instead of piling a second request behind it, and the next
// tick five seconds later loads again. An action's reload does not stand
// down: the load in flight may carry the data from before the action, so
// standing down would leave the action's effect — the answered question
// gone, say — off the page until the next tick. reloadAfterAction queues
// one more load behind the one answering and waits for that load, so the
// action's sender finishes only once the page shows the action's effect;
// several actions queued behind one load share the one more load.
let loadInFlight = false;
let queuedReloads = [];

async function load() {
  if (loadInFlight) {return;}

  await loadNow();
}

async function reloadAfterAction() {
  if (loadInFlight) {await new Promise((resolve) => {queuedReloads.push(resolve);});}
  else {await loadNow();}
}

async function loadNow() {
  loadInFlight = true;

  try {
    do {
      const waiting = queuedReloads;
      queuedReloads = [];

      try {
        // The data address is built from this page's own address, slash-ended, never
        // from the root: through tailscale serve's /hub/ mount the prefix is stripped
        // before the server sees the request, so /hub/data.json reaches it as
        // /data.json, while an absolute /data.json would land outside the mount and
        // fail — and a bare /hub has no trailing slash to resolve a plain relative
        // name against. On the Mac alone the page sits at /, so the same build asks
        // for /data.json there.
        const answer = await fetch(pagePrefix() + 'data.json');
        render(await answer.json());
        showHashTarget();
      } catch {
        document.getElementById('counts').textContent = 'Could not load the Factory’s data.';
      }

      for (const resolve of waiting) {resolve();}
    } while (queuedReloads.length);
  } finally {
    loadInFlight = false;
    const waiting = queuedReloads;
    queuedReloads = [];

    for (const resolve of waiting) {resolve();}
  }
}

void load();

setInterval(load, 5000);
