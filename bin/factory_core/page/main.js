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

// One Ask's key, by the project it belongs to and the Bead and Run it
// concerns: the one name an Ask block and a refresh's shown Asks
// both keep it by.
function keyForAsk(projectName, ask) {
  return projectName + '\0' + ask.bead + '\0' + (ask.run || '');
}

// One collapsible section under its parent, kept across refreshes by its key,
// so the element itself — and the open or closed state the person chose for
// it — survives each poll. position is the section's wanted place among its
// parent's children in this refresh's data — its priority order at the top
// level, and likewise for Epic sections inside their
// parent — so sections follow that order however often data arrives, a
// section that becomes active landing at its place rather than at the
// bottom, moved only when its place really changed (placeAt above).
// A section keeps whatever open or closed state it has across refreshes,
// first load included: sections start folded, and a question arriving does
// not open them — the red number in the heading (`waiting`, how many open
// questions the facts hold for this section, a project's with its Epics')
// says that something inside waits, one tap away.
// The one thing that opens sections for him is an address naming a question
// (showHashTarget below). Nothing waiting shows no number.
function section(key, parent, headerText, position, waiting, incomplete, written) {
  let entry = sections.get(key);

  if (!entry) {
    const element = document.createElement('details');
    const header = document.createElement('summary');
    // The header's words in their own span, refreshed in place: a project
    // header carries its priority control beside this span, and resetting
    // the whole header's text each poll would take that control — and any
    // choice open in it — out from under the person every few seconds.
    const title = document.createElement('span');
    // How many questions wait inside, as a red counter beside the words and
    // ahead of the header's other controls: the facts counted it (a project's
    // `open_ask_count`, an Epic's `ask_count`), so this span only ever shows the
    // number it is handed, and shows nothing where nothing waits.
    const badge = document.createElement('span');
    badge.className = 'waiting-count';
    // Beside the number, where a read that could have found more questions
    // for this section did not finish: the number stays the count of those
    // read, and these words say so. With nothing read they say the
    // questions are not known instead (fac-as77.24.16).
    const more = document.createElement('span');
    more.className = 'asks-may-wait';
    header.append(title);
    header.append(badge);
    header.append(more);
    element.append(header);
    entry = { section: element, header, title, badge, more };
    sections.set(key, entry);
  }

  entry.title.textContent = headerText;

  // The Original button behind a reworded name in this heading, kept while the name stays the same.
  if ((entry.written ?? '') !== (written ?? '')) {
    if (entry.original) {entry.original.remove();}

    entry.written = written;
    entry.original = written ? nameOriginal(key, written) : null;

    if (entry.original) {entry.header.append(entry.original);}
  }

  entry.badge.textContent = waiting ? String(waiting) : '';
  entry.badge.hidden = !waiting;
  entry.more.textContent = incomplete ? (waiting ? 'more may wait' : 'questions not known') : '';
  entry.more.hidden = !incomplete;
  placeAt(parent, entry.section, position);

  return entry;
}

// The one line held at the top while he scrolls inside an open section
// (fac-as77.24.10): it names the project he is in, and the Epic when he is
// inside one — "factory › main page", or the project alone at its own
// level — with that section's red number, the heading's .waiting-count
// number it was handed in render() below. Scrolling into the next section
// replaces its words, so lines never pile up: there is only this one line
// (style.css .held-line, fixed and one line high), and before the first
// project it holds nothing. A tap on it brings its section's heading back
// into view below the line and folds nothing, because the line is a button
// of its own, never the heading whose tap folds a section. heldSections is
// rebuilt by every render, in page order, each heading with the words and
// number the line shows for it.
const heldSections = [];
let heldEntry = null;
let heldCurrent = null;
let heldHeight = 0;

function rectOf(element) {
  return element && typeof element.getBoundingClientRect === 'function' ? element.getBoundingClientRect() : null;
}

function heightOf(element) {
  const rect = rectOf(element);

  return rect && typeof rect.height === 'number' ? rect.height : 0;
}

// The held line itself, made once: its words and its red number, kept so a
// poll neither rebuilds them nor takes a tap's target away mid-scroll. Its
// tap goes to its section's top (goToHeldSection below).
function heldLine() {
  const line = document.getElementById('held-line');

  if (!line) {return null;}

  if (heldEntry && heldEntry.line === line) {return heldEntry;}

  const words = document.createElement('span');
  words.className = 'held-words';
  const badge = document.createElement('span');
  badge.className = 'waiting-count held-count';
  badge.hidden = true;
  line.append(words, badge);
  line.onclick = () => { goToHeldSection(); };

  heldEntry = { line, words, badge };

  return heldEntry;
}

// How high the held line stands when it shows: measured while it shows,
// and while it does not, the height its stylesheet gives it — the one
// height it ever takes, because its words are cut short rather than
// wrapped and its number never leaves the line (style.css .held-line).
function lineHeight(line) {
  const measured = heightOf(line);

  if (measured) {
    heldHeight = measured;

    return measured;
  }

  if (typeof getComputedStyle === 'function') {
    const specified = Number.parseFloat(getComputedStyle(line).height);

    if (specified > 0) {return specified;}
  }

  return heldHeight;
}

// How high the answer message stands at the top, while it stands there:
// the held line holds below it, so the message stays readable and the
// line never covers it (fac-as77.24.10).
function answerHeight() {
  const line = document.getElementById('answer-message');

  return line && line.textContent ? heightOf(line) : 0;
}

// Which section the held line names: the deepest open section whose
// own box spans the line's bottom. The box is measured, not the heading,
// which stands a few pixels further down: between two open sections the
// line would otherwise go blank for those pixels. That
// is the project's own heading while he reads at its level, an Epic's
// once he has scrolled into it, and the next section's as its heading
// reaches the line. Counting only sections that stand open, their
// project included: a folded Epic's heading still lays out inside an
// open project, and inside a folded project nothing stands open at
// all, so neither is a section he is in. Past an open section's end
// — into a folded Epic below it or folded projects after it — its box
// no longer spans the line and it stops being named: the project
// alone while its box still spans, and nothing held once it does not.
// The last pixel on the box's reach is tolerance: a tap's scroll
// can stop a fraction of a pixel past the line's bottom
// (goToHeldSection below aims exactly at it). Before the first heading
// reaches the line, nothing is held. Where no layout can be read (the
// tests' stand-in browser), nothing is held either.
function updateHeldLine() {
  const entry = heldLine();

  if (!entry) {return;}

  const above = answerHeight();

  if (entry.line.style) {entry.line.style.top = above + 'px';}

  const bottom = above + lineHeight(entry.line);
  let current = null;

  for (const held of heldSections) {
    if (!held.section.open || (held.parentSection && !held.parentSection.open)) {continue;}

    const box = rectOf(held.section);

    if (box && box.height && box.top <= bottom + 1 && box.bottom > bottom) {current = held;}
  }

  heldCurrent = current;

  if (!current) {
    entry.line.hidden = true;
    entry.words.textContent = '';
    entry.badge.hidden = true;

    return;
  }

  entry.words.textContent = current.words;
  entry.badge.textContent = current.waiting ? String(current.waiting) : '';
  entry.badge.hidden = !current.waiting;
  entry.line.hidden = false;
}

// A tap on the held line: its section's heading comes to stand just below
// the line, in view, and nothing folds. Where the page cannot scroll by
// measuring (the tests' stand-in browser), the heading is scrolled to as
// the page's own address scrolled to its question (showHashTarget below).
function goToHeldSection() {
  if (!heldCurrent) {return;}

  const header = heldCurrent.header;
  const rect = rectOf(header);
  const entry = heldEntry;

  if (rect && entry && typeof window !== 'undefined' && typeof window.scrollTo === 'function' && typeof window.scrollY === 'number') {
    window.scrollTo(0, window.scrollY + rect.top - (answerHeight() + lineHeight(entry.line)));
    updateHeldLine();

    return;
  }

  if (typeof header.scrollIntoView === 'function') {header.scrollIntoView();}
}

// Scrolling is when the line's section changes; a resize can move the
// answer message's height, and folding or opening a section by its
// heading changes which headings stand at all, with no scroll to say so.
document.addEventListener('scroll', updateHeldLine, { passive: true });

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {window.addEventListener('resize', updateHeldLine);}

document.addEventListener('toggle', updateHeldLine, true);

// Which questions stood on the page at the last refresh, in their order and
// each with its id, and when a refresh last changed that. A phone that wakes
// refreshes about when he taps, so the button under his finger may belong to
// another question than the one he read: an answer tapped within a second of
// such a change is not sent. The first showing changes nothing he had read.
let questionsShown = null;
let questionsMovedAt = -Infinity;

function noteQuestions(shownAsks) {
  const now = JSON.stringify([...shownAsks]);

  if (questionsShown !== null && questionsShown !== now) { questionsMovedAt = performance.now(); }

  questionsShown = now;
}

// One answer sent to the server for the question the block shows, named by
// its id, then the page reloads its data so the answered question leaves it.
// What is said is `{ answer, decision }`, the person's words exactly as
// typed or 'yes' from its one-tap button, or a round's `{ answers }` by
// number; the server records either through factory answer as a pane answer
// would. Until the reply, which can take a minute, that question's buttons are
// off and its block says so, and after a recorded answer until the page has read
// its data again, or it would look as if nothing had happened. What went wrong
// then stands on the block itself while that question is on it, and otherwise
// in the one line at the top of the page, until the next answer is sent. The
// typed words stay in their box.
async function sendAnswer(entry, said) {
  if (performance.now() - questionsMovedAt <= 1000) {
    sayMessage(entry.message, 'The questions changed just before your tap, so nothing was sent. Look again, then tap again.', 'error');

    return;
  }

  const id = entry.ask.id;
  const stands = () => entry.block.parentNode && entry.ask.id === id;
  let recorded = null;

  const say = (words, ok) => {
    // The line may have broken after the server took the answer, and a question that is gone cannot be tried again.
    const onceGone = ok === null ? 'No reply came to an answer whose question is gone now. It may have been recorded.' : words;

    const kind = ok ? 'saved' : 'error';

    if (!stands()) {
      sayAtTop(onceGone, kind);

      return;
    }

    entry.said = onceGone;
    entry.saidKind = kind;

    if (ok) { recorded = words; }
    else { setSending(entry, false); }

    if (words) { sayMessage(entry.message, words, kind); }
  };

  sayMessage(document.getElementById('answer-message'), '', null);
  // The held line held below that message while it stood; with it cleared, the line holds at the top again.
  updateHeldLine();

  // What was said before this answer never comes to the top after it.
  for (const other of askEntries.values()) { other.said = ''; other.saidKind = null; }

  setSending(entry, true);
  sayMessage(entry.message, 'Sending…', 'help');
  await postAction(say, 'answer',
    { project: entry.project, bead: entry.ask.bead, run: entry.ask.run, ask: id, ...said },
    'The answer could not be sent. Try again.', 'The answer was refused.');

  if (recorded !== null && stands()) {
    setSending(entry, false);
    sayMessage(entry.message, recorded, 'saved');
  }
}

// What a card's box holds after blanks are trimmed — the one meaning of
// holding words, which roundAnswers below sends by and this rule switches
// by, so the two can never disagree on whether words are there.
function typedWords(card) {
  return card.typed ? card.typed.value.trim() : '';
}

// The buttons that answer the question a block shows, off while its answer is
// being sent, and on the body a refresh draws anew meanwhile too. A round's
// Yes to all is off besides while any of its boxes holds words, however the
// words got there — typed, kept across a redraw, or left when a send ended —
// because tapping it would answer yes over words the person took care to type.
function setSending(entry, sending) {
  entry.sending = sending;

  for (const button of entry.buttons) { button.disabled = sending; }

  if (entry.grilling && entry.grilling.yesToAll) {
    entry.grilling.yesToAll.disabled = sending || entry.grilling.cards.some((card) => typedWords(card));
  }

  // The picture controls are buttons and an input of this question too, so
  // they go off with its answer buttons and a chosen picture cannot change
  // under an answer already being sent.
  if (entry.picker) { entry.picker.setDisabled(sending); }

  if (entry.grilling) {
    for (const card of entry.grilling.cards) {
      if (card.picker) { card.picker.setDisabled(sending); }
    }
  }
}

// A send tapped while chosen pictures are still being read waits for those
// reads — with the question's buttons off and its Sending words showing, as
// a send already under way reads — rather than going without the pictures
// still coming. Where nothing is still being read it returns null and the
// caller sends at once, exactly as it always has. Where it waited, it answers
// true only where the question it waited for is still the question standing
// there and every picture it waited for made it into its list: the id is taken
// at the tap, before the wait, because a refresh during the wait can put
// another question into this same entry, and an answer must never go to a
// question he never saw. Either failure stops the send here — the one shared
// place every send handler waits — with its reason standing where he tapped,
// and its buttons back on, its typed words still in their box. A caller whose
// send would answer over words typed during the wait (Yes to all) passes
// `stopped`, judged only when the reads end against the cards standing then:
// the sentence it answers stops the send here too, so words typed in the
// wait are never dropped by a yes tapped before they were typed. A picture that
// could not be read is counted here when its batch ends and says so, however
// early in that batch it failed: a failure already made when he taps, in a
// batch still being read, is still his chosen picture missing from the list.
function awaitPicturesReading(entry, pickers, stopped) {
  const settling = [];
  const reportedBefore = [];

  for (const picker of pickers) {
    reportedBefore.push(picker && picker.reportedFailureCount ? picker.reportedFailureCount() : 0);

    const reading = picker && picker.settled ? picker.settled() : null;

    if (reading) {settling.push(reading);}
  }

  if (!settling.length) {return null;}

  const wanted = entry.ask ? entry.ask.id : null;

  setSending(entry, true);
  sayMessage(entry.message, 'Sending…', 'help');

  return Promise.all(settling).then(() => {
    setSending(entry, false);

    if (entry.ask && entry.ask.id !== wanted) {
      sayMessage(entry.message, 'The question changed just before your tap, so nothing was sent. Look again, then tap again.', 'error');

      return false;
    }

    for (let place = 0; place < pickers.length; place++) {
      const picker = pickers[place];

      if (picker && picker.reportedFailureCount && picker.reportedFailureCount() > reportedBefore[place]) {
        const words = picker.lastFailure && picker.lastFailure() ? picker.lastFailure() : 'A chosen picture could not be added.';
        sayMessage(entry.message, words + ' Nothing was sent.', 'error');

        return false;
      }
    }

    const sentence = stopped ? stopped() : null;

    if (sentence) {
      sayMessage(entry.message, sentence, 'error');

      return false;
    }

    return true;
  });
}

// The pictures standing on the page for one question counted together, as
// the server counts them: a plain picker's list, or each card's list where
// this is a round, whose cards each hold their own list but share the one
// limit for the answer. Counted here alone, when he sends, from the lists
// as they stand at that moment — choosing a picture is never refused for
// size, and a picture on a card that has gone is not counted against the
// cards that stand.
function picturesTooLarge(groups) {
  let total = 0;

  for (const pictures of groups) {
    for (const picture of pictures || []) {
      total += decodedBytes(picture.data);

      if (total > 20 * 1024 * 1024) {return true;}
    }
  }

  return false;
}

// The one step before every send: `send` runs once the chosen pictures are read
// and fit the limit, and the reason is said beside the question where they do
// not. With nothing to wait for it runs within the tap itself, so the buttons
// are off before a second tap can come. `stopped`, where a caller passes one,
// is the wait's own stop, judged in awaitPicturesReading above.
function sendWithPictures(entry, pickers, send, stopped) {
  const unlessTooLarge = () => {
    if (!picturesTooLarge(pickers.map((picker) => picker.pictures))) {return send();}

    sayMessage(entry.message, 'The pictures are more than 20 MB together, so nothing was sent.', 'error');

    return null;
  };

  const settling = awaitPicturesReading(entry, pickers, stopped);

  return settling ? settling.then((ready) => (ready ? unlessTooLarge() : null)) : unlessTooLarge();
}

// The one line at the top of the page. Two answers can be under way at once, so
// words join what stands there; only sending the next answer clears it. The
// line is marked by the words joining it, except that a refusal already
// standing there stays marked as one until the line is cleared, so a later
// saved change never recolours a failure still being shown.
function sayAtTop(words, kind) {
  const line = document.getElementById('answer-message');

  if (words) {
    const standing = line.textContent;
    const refusedStanding = line.className.split(' ').includes('small-message-error');
    line.textContent = standing ? standing + ' · ' + words : words;
    markMessage(line, standing && refusedStanding ? 'error' : kind || 'error');
  }

  // The held line holds below these words while they stand, so they stay readable (fac-as77.24.10).
  updateHeldLine();
}

// The question a block showed is gone from it: answered, or another stands in
// its place. What was said about its answer moves to the top of the page.
function questionLeft(entry) {
  if (entry.said) { sayAtTop(entry.said, entry.saidKind || 'error'); }

  entry.said = '';
  entry.saidKind = null;
  entry.sending = false;
  sayMessage(entry.message, '', null);
}

// One priority change sent to the server, then the page reloads its data so
// the project takes its new place by priority then name. A refusal shows the
// server's own message in the header, where the person is looking.
async function sendPriority(entry, priority) {
  await postAction(sayBeside(entry), 'priority', { project: entry.project, priority },
    'The priority change could not be sent. Try again.', 'The priority change was refused.');
}

// One tap on a project's own go: the server leaves that project's Project
// Manager the get-to-work Notice through report-pm, and the page reloads its
// data so the tap's effect shows. The server's own message shows on its
// own line below the header row, where the person is looking.
async function sendGo(entry) {
  await postAction(sayBeside(entry), 'go', { project: entry.project },
    'The go could not be sent. Try again.', 'The go was refused.');
}

// One tap on the one global go: the server runs factory wake, and the page
// reloads its data. A refusal shows the server's own message beside the
// button.
async function sendGoAll(entry) {
  await postAction(sayBeside(entry), 'go-all', {},
    'The go could not be sent. Try again.', 'The go was refused.');
}

// One change of the priority floor control: the server changes the floor
// through factory floor, and the page reloads its data so the control shows
// the floor the Profile now names. A refusal shows the server's own message
// beside the control.
async function sendFloor(entry, floor) {
  await postAction(sayBeside(entry), 'floor', { floor },
    'The floor change could not be sent. Try again.', 'The floor change was refused.');
}

// One change of a limit control: the server changes the limit through the
// settings list, and the page reloads its data so the control shows the
// limit the Profile now names. A refusal shows the server's own reason —
// what the new value is not allowed to be, and what the limit takes — in
// the message span beside that control.
async function sendRunLimit(entry, runs) {
  await postAction(sayBeside(entry), 'runs-limit', { runs },
    'The Run limit change could not be sent. Try again.', 'The Run limit change was refused.');
}

async function sendProjectLimit(entry, projects) {
  await postAction(sayBeside(entry), 'project-limit', { projects },
    'The project limit change could not be sent. Try again.', 'The project limit change was refused.');
}

// One tap on the plain words switch: the server writes the PLAIN_WORDS setting on or off
// through the settings list, as `factory settings` does, and the page reloads its data so
// the switch shows the setting standing. The next message follows it; no restart anywhere.
// A refusal shows the server's own message beside the switch.
async function sendPlainWords(entry, on) {
  await postAction(sayBeside(entry), 'plain-words', { on },
    'The plain words change could not be sent. Try again.', 'The plain words change was refused.');
}

// The information icon beside a project, which opens that project's Epics on
// the Epics page: a tap rather than a hover, a phone having no hover. It
// stands only where this Mac can serve the Epics page — the sidebar's Epics
// entry, whose address it opens on the project (`epics/#<project>`, as the
// Chains page opens on a role) — and no icon stands beside an Epic, whose
// builds fold open where they stand instead. The icon is kept across
// refreshes like a header's other controls, so a poll neither duplicates it
// nor drops it; its click stops there, as a header control's does, so tapping
// it opens the Epics page rather than toggling the section it sits in. The
// link itself is never stopped: the tap follows it.
const epicsInfoIcons = new Map();

function epicsPageHref(data) {
  const pages = data && Array.isArray(data.pages) ? data.pages : [];
  const epics = pages.find((page) => page && page.title === 'Epics' && typeof page.href === 'string');

  return epics ? epics.href : null;
}

function epicsInfoIcon(key, header, epicsHref, project) {
  let link = epicsInfoIcons.get(key);

  if (!epicsHref) {
    if (link) {link.remove(); epicsInfoIcons.delete(key);}

    return;
  }

  if (!link) {
    link = document.createElement('a');
    link.className = 'epics-info-icon';
    link.textContent = '\u24d8';
    link.onclick = (event) => { if (event && event.stopPropagation) {event.stopPropagation();} };

    epicsInfoIcons.set(key, link);
  }

  link.href = epicsHref + '#' + encodeURIComponent(project);
  link.setAttribute('aria-label', 'Epics for ' + project);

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
    // A select cannot carry a tappable area past its own box, so a label wrapped
    // round it does (style.css .control-reach): a tap in the reach is passed to
    // the choice itself, and does not fold the section it stands in.
    const controlReach = document.createElement('label');
    controlReach.className = 'control-reach';
    controlReach.append(control);

    const go = document.createElement('button');
    go.textContent = 'go';
    const goMessage = document.createElement('span');
    goMessage.className = 'go-message small-message';
    const counts = document.createElement('span');
    const message = document.createElement('span');
    message.className = 'priority-message small-message';
    entry = { control, controlReach, go, goMessage, counts, message, project: projectName, header: null };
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
    header.append(entry.controlReach);
    header.append(entry.go);
    header.append(entry.counts);
    header.append(entry.message);
    header.append(entry.goMessage);
    entry.header = header;
  }

  return entry;
}

// The answers a round's cards hold, by number, as `factory answer --answers`
// reads them: a card's typed words where it has any — his words as he typed
// them, with no guess put in front — over its chosen Yes, and each chosen Yes
// as yes. A card's pictures go on its own answer, with its words, its Yes or
// alone where the card has neither, so the server saves them at that card's
// number. A card with none of these holds no answer here, so it stays open.
function roundAnswers(cards) {
  const answers = [];

  for (const card of cards) {
    const words = typedWords(card);
    const pictures = card.pictures && card.pictures.length ? card.pictures : null;
    let answer = null;

    if (words) { answer = { number: card.number, words }; }
    else if (card.accepted) { answer = { number: card.number, yes: true }; }
    else if (pictures) { answer = { number: card.number }; }

    if (answer) {
      if (pictures) { answer.pictures = pictures; }

      answers.push(answer);
    }
  }

  return answers;
}

// The pictures an answer carries, beside its words: present only where he
// chose any, so an answer with none is sent exactly as it always was.
function withPictures(body, pictures) {
  if (pictures && pictures.length) { body.pictures = pictures; }

  return body;
}

// One chosen file read as the page sends it: its name and the data URL a
// browser reads it as, which is also the small preview shown for it. A file
// that cannot be read comes back null and is simply not chosen.
function readPicture(file) {
  return new Promise((resolve) => {
    try {
      const reader = new FileReader();
      reader.onload = () => { resolve({ name: file.name || 'picture', data: reader.result }); };

      reader.onerror = () => { resolve(null); };

      reader.readAsDataURL(file);
    } catch { resolve(null); }
  });
}

// The bytes a picture sent as a data URL holds, counted from its base64.
function decodedBytes(data) {
  const text = typeof data === 'string' ? data : '';
  const comma = text.indexOf(',');
  const encoded = comma >= 0 ? text.slice(comma + 1) : text;
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;

  return Math.max(0, Math.floor(encoded.length * 3 / 4) - padding);
}

// The files a paste carries, as a browser hands them over: the clipboard's
// files where it holds them, or the file of each pasted item. A paste of
// plain words carries none, and is left alone.
function pastedPictures(event) {
  const clipboard = event && event.clipboardData;

  if (!clipboard) {return [];}

  // A paste carrying words beside a picture — a copied span from a spreadsheet
  // can carry both — is left to the browser as the words paste it always was:
  // taking its picture and stopping the paste would lose the words.
  try {
    if (clipboard.getData && clipboard.getData('text/plain')) {return [];}
  } catch { /* fall through to the files it carries */ }

  for (let place = 0; clipboard.items && place < clipboard.items.length; place++) {
    if (clipboard.items[place] && clipboard.items[place].kind === 'string' && clipboard.items[place].type === 'text/plain') {return [];}
  }

  if (clipboard.files && clipboard.files.length) {return Array.from(clipboard.files);}

  const files = [];

  for (let place = 0; clipboard.items && place < clipboard.items.length; place++) {
    const item = clipboard.items[place];
    const file = item && item.getAsFile ? item.getAsFile() : null;

    if (file) {files.push(file);}
  }

  return files;
}

// The kinds a picture can be, by the type a chosen or pasted file states: the
// picker's own kinds wherever a file states one. Content is still judged by
// the server, which saves nothing that is no picture whatever its type says.
const PICTURE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp']);

// Where pictures are added to one answer: a button that asks the phone for
// JPEG, PNG, GIF and WebP files — which is also how an iPhone is asked to
// turn its own photo format into JPEG — each chosen or pasted picture shown
// small with a way to take it out again before anything is sent. The pictures
// themselves stay in the one list this picker holds, so the answer that sends
// them and a refresh that rebuilds the box read the same chosen pictures.
function picturePicker(onRejected) {
  const pictures = [];
  let failures = 0;
  let reportedFailures = 0;
  let failureWords = '';
  const container = document.createElement('div');
  container.className = 'answer-pictures';
  const input = document.createElement('input');
  input.setAttribute('type', 'file');
  input.setAttribute('accept', 'image/jpeg,image/png,image/gif,image/webp');
  input.setAttribute('multiple', '');
  input.className = 'picture-input';
  const addButton = makeButton('Add picture', () => { input.click(); });
  const previews = document.createElement('div');
  previews.className = 'picture-previews';
  container.append(addButton);
  container.append(input);
  container.append(previews);

  let removeButtons = [];

  const show = () => {
    previews.textContent = '';
    removeButtons = [];

    for (const picture of pictures) {
      const shown = document.createElement('span');
      shown.className = 'answer-picture';
      const image = document.createElement('img');
      image.src = picture.data;
      image.setAttribute('alt', picture.name || 'Chosen picture');

      const remove = makeButton('Remove', () => {
        const place = pictures.indexOf(picture);

        if (place >= 0) { pictures.splice(place, 1); }

        show();
        addButton.focus();
      }, 'Remove picture');

      removeButtons.push(remove);

      shown.append(image);
      shown.append(remove);
      previews.append(shown);
    }
  };

  // Chosen and pasted files are read one batch after another, so their order
  // stands however the reads finish. A file whose own stated type is no picture
  // kind is not read at all — no broken preview for it — and says which kinds
  // can be added; a file with no stated type is read and left to the server,
  // which judges every picture by its content before saving anything.
  let chain = Promise.resolve();
  let pendingReads = 0;

  const add = (files) => {
    // Copied now: the browser empties its own list once the input is cleared for the next choice.
    const chosen = Array.from(files || []);
    pendingReads++;

    const task = chain.then(async () => {
      let refusedWords = '';

      for (const file of chosen) {
        if (file.type && !PICTURE_TYPES.has(String(file.type).toLowerCase())) {
          failures++;
          refusedWords = 'Only JPEG, PNG, GIF or WebP pictures can be added.';
          failureWords = refusedWords;

          continue;
        }

        const picture = await readPicture(file);

        if (picture && picture.data) {
          pictures.push(picture);
        } else {
          failures++;
          refusedWords = 'A picture could not be read, so it was not added.';
          failureWords = refusedWords;
        }
      }

      show();
      reportedFailures = failures;

      if (refusedWords && onRejected) {onRejected(refusedWords);}
    });

    const done = () => { pendingReads--; };

    task.then(done, done);
    chain = task.catch(() => {});

    return task;
  };

  // The promise of every read still under way, or null where none is: a send
  // tapped right after choosing waits on this rather than going without them.
  const settled = () => (pendingReads ? chain : null);

  input.onchange = async () => {
    await add(input.files);
    input.value = '';
  };

  // Every control of this picker off or on together, remove buttons included
  // as they stand now, for while its answer is being sent.
  const setDisabled = (disabled) => {
    addButton.disabled = disabled;
    input.disabled = disabled;

    for (const button of removeButtons) { button.disabled = disabled; }
  };

  show();

  return { container, pictures, addFiles: add, setDisabled, settled, reportedFailureCount: () => reportedFailures, lastFailure: () => failureWords };
}

// A paste of pictures onto the box beside them, taken as pictures instead of
// as words in the box. A paste carrying none is left to the browser.
function takePastedPictures(typed, picker) {
  typed.onpaste = async (event) => {
    const files = pastedPictures(event);

    if (!files.length) {return;}

    if (event && event.preventDefault) {event.preventDefault();}

    await picker.addFiles(files);
  };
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
// title, text and recommended answer are all shown the same way.
function markdownPart(markdown) {
  const part = document.createElement('div');
  part.innerHTML = markdownHtml(markdown);

  return part;
}

// One round as cards under its Ask block, read only from the parts the Ask
// carries (`ask.round`, which the server has checked), never out of its
// wording: one card per question, with its own Yes button and answer box, and one Yes to all and one submit
// for the round. Choosing Yes on a card only marks that question accepted;
// nothing is sent until the round is submitted, and then its answers go by
// number (roundAnswers above), a card with neither left open. A card kept
// from an earlier build of the same block keeps its typed words by question
// number, so a refresh rebuilding the cards never takes the person's
// half-typed answer away. It keeps its chosen Yes only while the round is the
// same one by its id: he sees his words again before he sends them, and would
// not see that a Yes was given to another question. The heading, each title, text
// and recommended answer go through markdownHtml, the page's one Markdown
// renderer, so the round reads as written instead of showing its asterisks
// and backticks literally. Under PLAIN_WORDS=on the parts are his version and
// `originalRound` holds what was written: a card whose original differs carries the
// one Original button (shared.js) opening its written parts, and a round with no
// version kept carries the Not reworded mark instead.
function grillingRoundView(entry, round, sameAsk, originalRound, notReworded) {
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

  if (originalRound && originalRound.heading && originalRound.heading !== round.heading) {
    container.append(originalToggle(markdownPart(originalRound.heading)));
  }

  if (notReworded) {
    const mark = document.createElement('p');
    mark.className = 'not-reworded';
    mark.textContent = 'Not reworded';
    container.append(mark);
  }

  const cards = [];
  const buttons = [];

  for (const question of round.questions) {
    const cardElement = document.createElement('div');
    cardElement.className = 'grilling-question';
    cardElement.append(markdownPart('**Q' + question.number + '** - **' + question.title + '**'));

    if (question.text) { cardElement.append(markdownPart(question.text)); }

    cardElement.append(markdownPart('\u27a1\uFE0F ' + question.recommended));
    const original = originalRound ? originalRound.questions.find((one) => one.number === question.number) : null;

    if (original && (original.title !== question.title || original.text !== question.text || original.recommended !== question.recommended)) {
      const written = document.createElement('div');
      written.append(markdownPart('**Q' + original.number + '** - **' + original.title + '**'));

      if (original.text) { written.append(markdownPart(original.text)); }

      written.append(markdownPart('\u27a1\uFE0F ' + original.recommended));
      cardElement.append(originalToggle(written));
    }

    const kept = previous.get(question.number);
    const card = { number: question.number, accepted: Boolean(kept && sameAsk && kept.accepted), typed: null, pictures: [] };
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
    // While the same round stands, a card keeps its picker itself, its list and
    // its reads still under way, so a refresh never takes a chosen picture away.
    // Another round starts without: unlike typed words a picture goes with a
    // yes, so an old one would ride on the yes to a question it was not for.
    const picker = kept && sameAsk ? kept.picker : picturePicker((words) => { sayMessage(entry.message, words, 'error'); });
    card.pictures = picker.pictures;
    card.picker = picker;
    // Typing changes the words in the moment, so each input re-asks
    // setSending — the one place the round's buttons are decided — rather
    // than this box keeping a second copy of the rule to decide by.
    typed.oninput = () => { setSending(entry, entry.sending); };

    takePastedPictures(typed, picker);
    controls.append(yes);
    controls.append(typed);
    controls.append(picker.container);
    cardElement.append(controls);
    container.append(cardElement);
    cards.push(card);
    buttons.push(yes);
  }

  const roundControls = document.createElement('div');
  const yesToAll = document.createElement('button');
  yesToAll.textContent = 'Yes to all';
  yesToAll.onclick = () => sendWithPictures(entry, cards.map((card) => card.picker), async () => {
    // Pictures chosen on cards ride on their own yes at their numbers, every
    // card yes either way, rather than being thrown away by the round's yes.
    if (cards.some((card) => card.pictures && card.pictures.length)) {
      await sendAnswer(entry, { answers: cards.map((card) => withPictures({ number: card.number, yes: true }, card.pictures)) });

      return;
    }

    await sendAnswer(entry, { answer: 'yes', decision: 'yes' });
  }, () => (entry.grilling && entry.grilling.cards.some((card) => typedWords(card))
    ? 'Yes to all was not sent because words were typed while a picture was being read.'
    : null));

  const submit = document.createElement('button');
  submit.textContent = 'Submit answers';
  submit.onclick = () => sendWithPictures(entry, cards.map((card) => card.picker), async () => {
    const answers = roundAnswers(cards);

    if (!answers.length) {
      sayMessage(entry.message, 'Answer at least one question, or choose Yes to all.', 'error');

      return;
    }

    await sendAnswer(entry, { answers });
  });

  roundControls.append(yesToAll);
  roundControls.append(submit);
  container.append(roundControls);
  buttons.push(yesToAll, submit);

  return { container, cards, buttons, yesToAll };
}

// One Ask waiting on the person, in full: its question word for word, its
// demo playing under the question when it has one — a slideshow turned in
// place, or a video played as before (with its link under it, kept for a
// screen that cannot show it, and a plain line when the demo is gone) — and a
// yes button beside a box for typed words.
// A plain block, never a collapsible section of its own: it stands in full
// at the project or Epic level it belongs to, inside a section that starts
// folded and whose heading's red number says what waits in it.
//
// The block is kept across refreshes by its Ask's key, the way section()
// keeps a section's element, so the words typed into its boxes — and the
// focus on them — survive the next poll instead of being rebuilt empty every
// five seconds. showAskBody below rebuilds a kept block's body only when its
// id, kind, question or context changed, keeping what grillingRoundView above says it keeps.
// position is the Ask's place
// among its section's Asks this refresh: Asks sit directly under the
// section's summary, ahead of the Epic sections inside it,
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

// The change a landing Ask shows: the change the Ask itself names — its
// pull request address as a link, or otherwise its branch as plain text —
// and where it names none, the branch read for its Bead, which a promotion
// puts at develop. The change is never searched for in the question's words:
// what the Ask carries is what the page shows, alike on every screen.
function changeIn(ask) {
  const change = ask.change || ask.change_branch;

  if (!change) { return null; }

  return { text: change, href: /^https?:\/\//.test(change) ? change : null };
}

// What a landing Ask shows under its question besides the demo the page
// already shows there (fac-ook.12): the Epic's closed Beads, one line each by
// title with its id, and the Ask's change — its pull request address as its
// own link, or otherwise its branch as plain text, where a squash landing
// names no pull request and a promotion names the branch it promotes. The
// demo and the answer controls follow it in the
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

// The plan under a spec-review Ask where PLAIN_WORDS is on (the facts then carry
// `reworded_plan`): one button that opens the reworded plan, with the plan as written
// behind its Original button, or the plan as written until there is a reworded one.
// The words above the plan say which of the two he is reading. Whether it stands open
// is kept on the Ask's entry, so the reworded plan arriving does not close it.
function planView(entry, ask) {
  const container = document.createElement('div');
  container.className = 'spec-review';
  const panel = document.createElement('div');
  panel.className = 'plan-panel';
  panel.hidden = !entry.planOpen;
  const which = document.createElement('p');
  which.className = 'plan-which';
  which.textContent = ask.reworded_plan ? 'In plain words' : 'As written';
  panel.append(which);
  panel.append(markdownPart(ask.reworded_plan || ask.spec));

  if (ask.reworded_plan) { panel.append(originalToggle(markdownPart(ask.spec))); }

  const button = makeButton('Read the plan', () => {
    entry.planOpen = !entry.planOpen;
    panel.hidden = !entry.planOpen;
    button.setAttribute('aria-expanded', entry.planOpen ? 'true' : 'false');
  });

  button.className = 'plan-button';
  button.setAttribute('aria-expanded', entry.planOpen ? 'true' : 'false');
  container.append(button);
  container.append(panel);

  return container;
}

// What an Ask shows beyond its question, by its kind (fac-ook.13): a
// spec-review Ask shows its Epic's Spec, a landing Ask shows what landing
// takes, and every other kind shows nothing extra, exactly as it always has.
function askContextView(entry, ask) {
  if (ask.kind === 'spec-review') { return typeof ask.reworded_plan === 'string' ? planView(entry, ask) : specReviewView(ask); }

  if (ask.kind === 'landing') { return landingView(ask); }

  return null;
}

// What one Ask block currently shows: its id, kind, question and the context that
// kind carries, the one set a refresh compares against before touching the
// block, so a kept block (and the typed words and focus in its boxes) is left
// exactly as it is while the same Ask is merely shown again. A changed Ask has
// its old body taken out and the new one — cards for a round it carries as
// its parts, the plain question otherwise — put before its message, keeping
// for a plain Ask the words already typed into its box.
function askBodySignature(ask) {
  return (ask.id || '') + '\0' + (ask.kind || '') + '\0' + ask.question + '\0' + JSON.stringify(ask.round || null) + '\0' + (ask.original || '') + '\0' + JSON.stringify(ask.original_round || null) + '\0' + (ask.not_reworded ? 'not-reworded' : '') + '\0' + (ask.spec || '') + '\0' + JSON.stringify(ask.reworded_plan ?? null) + '\0' + JSON.stringify(ask.closed_beads || []) + '\0' + (ask.change || '') + '\0' + (ask.change_branch || '') + '\0' + (ask.landing_context_unread ? 'unread' : '');
}

function showAskBody(entry, ask) {
  const keptTyped = entry.typed ? entry.typed.value : '';

  // Another question's plan starts closed.
  if (entry.shownId !== ask.id) { entry.planOpen = false; }

  for (const shown of [entry.question, entry.controls, entry.context, entry.grilling ? entry.grilling.container : null]) {
    if (shown) { shown.remove(); }
  }

  entry.question = null;
  entry.controls = null;
  entry.context = null;
  const round = ask.kind === 'grilling' ? ask.round : null;

  if (round) {
    const view = grillingRoundView(entry, round, entry.shownId === ask.id, ask.original_round || null, Boolean(ask.not_reworded));
    entry.grilling = view;
    entry.buttons = view.buttons;
    // The plain box is gone with the plain body, so no stale typed words of
    // an earlier plain Ask survive into a later one through entry.typed,
    // and no stale chosen pictures through entry.picker either.
    entry.typed = null;
    entry.picker = null;
    entry.block.insertBefore(view.container, entry.demoBox || entry.message);
  } else {
    entry.grilling = null;
    const question = document.createElement('p');
    question.textContent = ask.question;
    // His version stands first; where it is the original itself the Not reworded mark says
    // so, and where it differs the one Original button opens what was written.
    const shownQuestion = document.createElement('div');
    shownQuestion.append(question);

    if (ask.not_reworded) {
      const mark = document.createElement('p');
      mark.className = 'not-reworded';
      mark.textContent = 'Not reworded';
      shownQuestion.append(mark);
    }

    if (ask.original && ask.original !== ask.question) {
      const original = document.createElement('p');
      original.textContent = ask.original;
      shownQuestion.append(originalToggle(original));
    }

    const controls = document.createElement('div');
    // A gate takes Yes, or what to change: words typed beside it always send it back.
    const isGate = ask.kind === 'gate';
    const typed = typedAnswerBox(isGate ? 'What should change?' : 'Type an answer');
    typed.value = keptTyped;
    // While the same question stands, its picker is kept across a redraw, its
    // list and its reads still under way. Another question starts without, as
    // a round's card does (grillingRoundView).
    const picker = entry.picker && entry.shownId === ask.id ? entry.picker : picturePicker((words) => { sayMessage(entry.message, words, 'error'); });
    entry.picker = picker;
    takePastedPictures(typed, picker);
    const yes = document.createElement('button');
    yes.textContent = 'Yes';
    yes.onclick = () => sendWithPictures(entry, [picker], async () => {
      // A demo's approval carries no words, so a picture cannot ride on its
      // Yes: nothing is sent, and he is told to send the picture back instead.
      if (isGate && picker.pictures.length) {
        sayMessage(entry.message, 'Use Send back to send a picture.', 'error');

        return;
      }

      await sendAnswer(entry, withPictures({ answer: 'yes', decision: 'yes' }, picker.pictures));
    });

    const send = document.createElement('button');
    send.textContent = isGate ? 'Send back' : 'Answer';
    send.onclick = () => sendWithPictures(entry, [picker], async () => {
      const words = typed.value.trim();

      if (words || picker.pictures.length) { await sendAnswer(entry, withPictures({ answer: words, decision: isGate ? 'no' : '' }, picker.pictures)); }
    });

    controls.append(yes);
    controls.append(typed);
    controls.append(picker.container);
    controls.append(send);
    entry.block.insertBefore(shownQuestion, entry.demoBox || entry.message);
    // The kind's context stands under the question, ahead of the demo and
    // the answer controls alike, so what the person is judging is read first.
    const context = askContextView(entry, ask);

    if (context) { entry.block.insertBefore(context, entry.demoBox || entry.message); }

    entry.context = context;
    entry.block.insertBefore(controls, entry.message);
    entry.question = shownQuestion;
    entry.controls = controls;
    entry.typed = typed;
    entry.buttons = [yes, send];
  }

  setSending(entry, entry.sending);
  entry.shownId = ask.id;
  entry.shownSignature = askBodySignature(ask);
}

// The demo of an Ask, directly under its question: its slideshow, turned in
// place, or else its video, with a link under it that opens it alone, or one
// plain line where there is none to show.
function showDemo(entry, ask) {
  if (!(ask.slideshow || ask.slideshow_gone || ask.video || ask.video_gone || ask.demo_unread)) {
    if (entry.demoBox) { entry.demoBox.remove(); }

    entry.demoBox = null;

    return;
  }

  if (!entry.demoBox) { addDemoBox(entry); }

  // A demo already shown stays when a refresh could not read it again.
  if (ask.demo_unread && entry.demoAddress) { return; }

  const address = ask.slideshow || ask.video || null;
  entry.demoFrame.hidden = !ask.slideshow;
  entry.demoVideo.hidden = !address || Boolean(ask.slideshow);
  entry.demoLink.hidden = !address;

  if (!address) {
    entry.demoNote.textContent = ask.demo_unread ? 'The demo could not be read.' : ask.slideshow_gone ? DEMO_GONE : VIDEO_GONE;
    entry.demoNote.hidden = false;
  } else if (entry.demoAddress !== address) {
    // Compared with the address the page stored itself, never with src: a
    // browser reads src back resolved against the page, so this server's own
    // relative demos/ address would look new every time, and setting it again
    // on every refresh would send a slideshow back to its first slide, start a
    // video again and hide its gone line.
    (ask.slideshow ? entry.demoFrame : entry.demoVideo).src = address;
    entry.demoLink.href = address;
    entry.demoNote.hidden = true;
  }

  entry.demoAddress = address;
}

const DEMO_GONE = 'This demo is gone.';
const VIDEO_GONE = 'This demo video is gone.';

function addDemoBox(entry) {
  const box = document.createElement('div');
  box.className = 'demo';
  // The slideshow is a file an agent made, so it is held apart from this
  // page: sandboxed with its scripts allowed to turn its slides, but no
  // same origin — a script inside it reaches neither this page's address
  // nor the box where the answer is typed, and cannot navigate this page.
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-scripts');
  frame.setAttribute('title', 'Demo slideshow');
  const video = document.createElement('video');
  video.controls = true;
  video.playsInline = true;

  if (video.setAttribute) { video.setAttribute('playsinline', ''); video.setAttribute('controls', ''); }

  video.preload = 'metadata';
  video.autoplay = false;
  const link = document.createElement('a');
  link.textContent = 'Open full size';
  const note = document.createElement('p');
  note.className = 'demo-note';
  note.hidden = true;
  // A video that cannot be played, because its file is gone by the time the
  // player asks for it, shows the plain line instead of an error. A frame
  // raises no such error, so the page's data looks for a slideshow's file.
  video.onerror = () => { note.textContent = VIDEO_GONE; note.hidden = false; };

  box.append(frame);
  box.append(video);
  box.append(link);
  box.append(note);
  entry.demoBox = box;
  entry.demoFrame = frame;
  entry.demoVideo = video;
  entry.demoAddress = null;
  entry.demoLink = link;
  entry.demoNote = note;
  // Ahead of the answer controls, so the demo stands directly under the
  // question on the first showing exactly as showAskBody's anchors put it
  // on every later one.
  entry.block.insertBefore(box, entry.controls || entry.message);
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
    message.className = 'ask-message small-message';
    block.append(message);
    entry = { block, question: null, controls: null, context: null, grilling: null, demoBox: null, demoFrame: null, demoVideo: null, demoAddress: null, demoLink: null, demoNote: null, typed: null, picker: null, message, project: projectName, ask, buttons: [], sending: false, said: '', saidKind: null, shownId: null, shownSignature: null };
    askEntries.set(key, entry);
  }

  if (entry.ask.id !== ask.id) { questionLeft(entry); }

  entry.project = projectName;
  entry.ask = ask;

  if (entry.shownSignature !== askBodySignature(ask)) { showAskBody(entry, ask); }

  showDemo(entry, ask);

  // Asks sit under the summary, ahead of the sections inside this one.
  placeAt(parent, entry.block, 1 + position);

  return entry.block;
}

// The Ask blocks no longer in the data, taken out before the refresh that
// dropped them places anything (see render), so a waiting question is shown
// once however often data arrives and an answered one leaves the page.
function clearAsks(shown) {
  for (const [key, entry] of askEntries) {
    if (!shown.has(key)) { questionLeft(entry); entry.block.remove(); askEntries.delete(key); }
  }
}

// The providers panel under the counts: a folded section, folded on the first
// load and kept as he left it across refreshes, one entry for the panel itself
// standing across polls while its body is drawn anew each poll, so the reset
// times under its limits tick as they do on the Usage page. Its heading says
// how many accounts are in use, in amber words how many of their limits have
// less than a fifth left, and — while Archon cannot say which Runs are going —
// that the Runs' providers are not known. Usage older than ten minutes, as a
// stopped usage app leaves it, has its time said there too, so old numbers never
// pass for current ones; the app renews them every minute or so. Opened, each account stands as the
// Usage page draws its section (drawSnapshotSection in shared.js, the one
// drawing), with this page's colours put on its limits before it is drawn: red
// here means something waits for him, so a limit that runs low is amber where
// the Usage page has red, the orange middle band is green, a fifth or more
// left is green, and nothing in the panel is red. Every limit is coloured by
// its fraction used here, a balance in money included: usage-bar colours a
// balance orange from 60% used and red only from 85%, so following its word
// would draw a balance with 15 to 20 percent left green while the heading
// counted it as running low; below a fifth left it is amber here whatever
// word usage-bar gave it, and red shown as amber where it gave red. A login
// the snapshot does not know stands with its name and its usage not known,
// there being no section to draw. The facts carry the sections; this counts a
// limit running low once, here, from its fraction used, and nothing else is
// counted a second way.
let providersEntry = null;

// One limit's colour word on this page, for drawSnapshotSection to draw: green
// with a fifth or more left and amber with less where the snapshot sized the
// limit by its fraction used; without a fraction, the snapshot's own word put
// into this page's meanings — red as amber, the orange middle band as green.
function panelColorWord(item) {
  const value = item && item.value && typeof item.value === 'object' ? item.value : null;
  const word = value && SNAPSHOT_COLORS.has(value.color) ? value.color : '';

  if (word === 'gray') {return 'gray';}

  if (item && typeof item.fraction === 'number' && Number.isFinite(item.fraction)) {return itemRunsLow(item) ? 'yellow' : 'green';}

  return word === 'red' ? 'yellow' : word === 'orange' ? 'green' : word;
}

// Whether one limit has less than a fifth left: its fraction used stands over
// four fifths, a money balance's dollars spent proportion included. A limit
// with no readable fraction, or one standing gray as unavailable, runs low in
// no count here.
function itemRunsLow(item) {
  return Boolean(item && typeof item.fraction === 'number' && Number.isFinite(item.fraction) && item.fraction > 0.8 && !(item.value && item.value.color === 'gray'));
}

// One provider's section as this panel draws it: a copy carrying this page's
// colour words and the provider's name where the section names none, so the
// facts as handed over are never written on.
function panelSection(provider) {
  const section = provider.section;

  const items = (Array.isArray(section.items) ? section.items : []).map((item) => {
    if (!item || typeof item !== 'object') {return item;}

    const value = item.value && typeof item.value === 'object' ? {...item.value, color: panelColorWord(item)} : item.value;

    return {...item, value};
  });

  return {...section, title: typeof section.title === 'string' && section.title ? section.title : provider.name || '', items};
}

// The words that say when old usage was taken, or none while it is current.
const USAGE_OLD_AFTER_MS = 10 * 60 * 1000;

function oldUsageWords(takenAt) {
  const taken = new Date(takenAt || Number.NaN);

  if (Number.isNaN(taken.getTime()) || Date.now() - taken.getTime() <= USAGE_OLD_AFTER_MS) {return '';}

  return 'usage as of ' + asOfWhen(takenAt);
}

function renderProviders(data, container) {
  if (!container) {return;}

  const providers = data.providers;

  if (!providers || !Array.isArray(providers.in_use)) {
    if (providersEntry) {providersEntry.panel.remove(); providersEntry = null;}

    return;
  }

  if (!providersEntry) {
    const panel = document.createElement('details');
    const header = document.createElement('summary');
    const title = document.createElement('span');
    const low = document.createElement('span');
    low.className = 'providers-runs-low';
    const runsUnknown = document.createElement('span');
    runsUnknown.className = 'providers-runs-not-known';
    const old = document.createElement('span');
    old.className = 'providers-usage-old';
    const body = document.createElement('div');
    header.append(title, low, runsUnknown, old);
    panel.append(header, body);
    container.append(panel);
    providersEntry = { panel, title, low, runsUnknown, old, body };
  }

  const inUse = providers.in_use;
  const runsLow = inUse.reduce((total, provider) => total + (provider && provider.section && Array.isArray(provider.section.items) ? provider.section.items.filter(itemRunsLow).length : 0), 0);
  providersEntry.title.textContent = 'Providers in use \u00b7 ' + inUse.length;
  providersEntry.low.textContent = runsLow ? (runsLow === 1 ? '1 runs low' : runsLow + ' run low') : '';
  providersEntry.low.hidden = !runsLow;
  providersEntry.runsUnknown.textContent = providers.runs_not_known ? "Runs' providers not known" : '';
  providersEntry.runsUnknown.hidden = !providers.runs_not_known;
  providersEntry.old.textContent = inUse.some((provider) => provider && provider.section) ? oldUsageWords(providers.usage_taken_at) : '';
  providersEntry.old.hidden = !providersEntry.old.textContent;
  const body = providersEntry.body;
  body.textContent = '';

  if (!inUse.length) {body.append(makeElement('div', 'snapshot-note', 'No provider is in use right now.'));}

  for (const provider of inUse) {
    if (!provider || !provider.section) {
      const box = makeElement('section', 'snapshot-section');
      box.append(makeElement('div', 'snapshot-section-title', provider ? provider.name || '' : ''));
      box.append(makeElement('div', 'snapshot-note', 'usage not known'));
      body.append(box);
    } else {
      drawSnapshotSection(panelSection(provider), body);
    }
  }
}

// The global section at the top of the page (fac-ook.14): only this Mac's
// priority floor control, the two limits beside it — how many Runs may build
// at once and how many projects may be going at once, each with how many
// there are now — the one global go button, and, only where the facts give
// `plain_words` (the layer has ever been shown; on `off` and on `record` before
// that the facts give none and no switch stands), the plain words switch above
// the floor row. The button runs factory wake, which sets going only as
// many projects as there are free places, from
// those the priority floor does not hold back. No other setting stands here: the full Settings
// page is reached elsewhere, and no project stands here, each project's own
// go rides in its section's header. The controls and the button are kept
// across refreshes, like an Ask block, so a refusal's message stays beside
// the control it refused through the next poll and a choice open in a control
// is not dropped; a limit box being typed in is not written over by a poll
// either, so half-typed numbers survive, while its now count beside it
// follows the facts. Showing them sends nothing: only tapping the go calls
// sendGoAll, only changing the floor calls sendFloor, only changing a
// limit box calls sendRunLimit or sendProjectLimit — an emptied project box
// sends no limit — and only tapping the plain words switch calls sendPlainWords.
// Under the floor row stands the GM's own line, of the same kind as a Manager
// section's (fac-as77.144.3): GM, then what the GM runs on.
let globalEntry = null;

// One limit beside the floor, in its own place on its own line: its name,
// the box holding the number standing, how many there are now, its own
// message span, so a refusal stands inside this limit's place and never
// runs into the next control, and a line saying what 0 does while the limit
// stands at 0. The box is text with a numeric keyboard, not
// a number box: a browser empties a number box holding unreadable text
// (a slip like `5-`), and an emptied project box would read as no limit
// and silently remove it. As text, exactly what was typed is sent and the
// server refuses what is not allowed, naming the typed words. The placeholder
// is what the box says while it is empty, and zeroWords stands under it
// while the limit stands at 0.
function limitBoxes(name, placeholder, zeroWords) {
  const wrapper = document.createElement('div');
  wrapper.className = 'global-limit';
  const limitLabel = document.createElement('span');
  limitLabel.className = 'limit-label';
  limitLabel.textContent = name;
  const box = document.createElement('input');
  box.setAttribute('type', 'text');
  box.setAttribute('inputmode', 'numeric');
  box.setAttribute('aria-label', name);
  box.setAttribute('placeholder', placeholder);
  // The box's label wrapper carries its tappable reach, as a heading choice's
  // does: an input cannot carry one past its own box (style.css .control-reach).
  const boxReach = document.createElement('label');
  boxReach.className = 'control-reach';
  boxReach.append(box);
  const now = document.createElement('span');
  now.className = 'limit-now';
  const limitMessage = document.createElement('span');
  limitMessage.className = 'global-message small-message';
  const zero = document.createElement('span');
  zero.className = 'limit-zero small-message small-message-help';
  wrapper.append(limitLabel);
  wrapper.append(boxReach);
  wrapper.append(now);
  wrapper.append(zero);
  wrapper.append(limitMessage);

  return { wrapper, box, now, zero, zeroWords, entry: { message: limitMessage } };
}

function renderGlobal(data, container) {
  if (!container) { return; }

  if (!globalEntry) {
    const floorRow = document.createElement('div');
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
    message.className = 'global-message small-message';

    const runsLimit = limitBoxes('Runs building at once', '', 'No new build starts. Those going finish.');
    // No limit is said in the empty box and not after the count, where it would
    // push the count under its box on a phone.
    const projectsLimit = limitBoxes('Projects going at once', 'no limit', 'No new project is set going. Those going carry on.');
    // The plain words switch, built once and kept like the other controls but standing
    // in the section only where the facts give it (below): its own message span, so a
    // refusal stands inside its row. The setting standing is kept on its entry, so a tap
    // sends the other standing, on or off.
    const plainRow = document.createElement('div');
    plainRow.className = 'global-plain-words';
    // A switch, and not a button whose words change: beside the go button, "Plain words off"
    // reads as an action. Its label stands still, and a screen reader is told the state.
    const plainLabel = document.createElement('span');
    plainLabel.textContent = 'Plain words';
    const plainButton = document.createElement('button');
    plainButton.type = 'button';
    plainButton.className = 'plain-words-switch';
    plainButton.setAttribute('role', 'switch');
    plainButton.setAttribute('aria-label', 'Plain words');
    const track = document.createElement('span');
    track.className = 'switch-track';
    const thumb = document.createElement('span');
    thumb.className = 'switch-thumb';
    const plainWord = document.createElement('span');
    plainWord.className = 'switch-word';
    track.append(thumb);
    plainButton.append(track);
    plainButton.append(plainWord);
    const plainMessage = document.createElement('span');
    plainMessage.className = 'global-message small-message';
    plainRow.append(plainLabel);
    plainRow.append(plainButton);
    plainRow.append(plainMessage);
    const plainEntry = { message: plainMessage, on: false };
    globalEntry = { floorRow, control, message, runsLimit, projectsLimit, plainRow, plainButton, plainWord, plainEntry };
    go.onclick = async () => { await sendGoAll(globalEntry); };

    plainButton.onclick = async () => { await sendPlainWords(plainEntry, plainEntry.on !== true); };

    control.onclick = (event) => { if (event) { event.stopPropagation(); } };

    control.onchange = async () => {
      const floor = control.value === '' ? null : Number(control.value);

      if (floor === null || Number.isInteger(floor)) { await sendFloor(globalEntry, floor); }
    };

    runsLimit.box.onchange = async () => { await sendRunLimit(runsLimit.entry, runsLimit.box.value.trim()); };

    projectsLimit.box.onchange = async () => {
      const value = projectsLimit.box.value.trim();

      await sendProjectLimit(projectsLimit.entry, value === '' ? null : value);
    };

    const controlReach = document.createElement('label');
    controlReach.className = 'control-reach';
    controlReach.append(control);
    floorRow.append(label);
    floorRow.append(controlReach);
    floorRow.append(go);
    floorRow.append(message);
    container.append(floorRow);
    container.append(runsLimit.wrapper);
    container.append(projectsLimit.wrapper);
  }

  globalEntry.control.value =
    data.priority_floor === null || data.priority_floor === undefined ? '' : String(data.priority_floor);

  // The plain words switch stands only where the facts give the setting — the layer has
  // ever been shown — first in the section, above the floor row, and then also while the
  // setting stands off, so it can be turned back on there. `record` after a showing
  // stands as off: the switch writes only on and off, and a tap from record turns on.
  // Where the facts give none, no switch stands, and the section is as it was.
  const plainStands = data.plain_words === 'on' || data.plain_words === 'off' || data.plain_words === 'record';

  if (plainStands) {
    placeAt(container, globalEntry.plainRow, 0);
    globalEntry.plainEntry.on = data.plain_words === 'on';
    globalEntry.plainWord.textContent = globalEntry.plainEntry.on ? 'On' : 'Off';
    globalEntry.plainButton.setAttribute('aria-checked', String(globalEntry.plainEntry.on));
  } else if (globalEntry.plainRow.parentNode) {
    globalEntry.plainRow.remove();
  }

  // A limit box being typed in keeps its typed value through the poll; the
  // box beside it and both now counts follow the facts.
  if (document.activeElement !== globalEntry.runsLimit.box && data.run_limit !== null && data.run_limit !== undefined) {
    globalEntry.runsLimit.box.value = String(data.run_limit);
  }

  if (document.activeElement !== globalEntry.projectsLimit.box && data.project_limit !== undefined) {
    globalEntry.projectsLimit.box.value = data.project_limit === null ? '' : String(data.project_limit);
  }

  globalEntry.runsLimit.now.textContent = typeof data.runs_building === 'number' ? data.runs_building + ' building now' : '';
  globalEntry.projectsLimit.now.textContent = typeof data.projects_going === 'number'
    ? data.projects_going + ' going now'
    : '';
  // While a limit stands at 0 its line says so under its control, on every
  // poll alike, so it stays through refreshes and goes once the limit is
  // raised; no limit (an emptied project box) is not 0 and says nothing.
  globalEntry.runsLimit.zero.textContent = data.run_limit === 0 ? globalEntry.runsLimit.zeroWords : '';
  globalEntry.projectsLimit.zero.textContent = data.project_limit === 0 ? globalEntry.projectsLimit.zeroWords : '';
  // The GM's own line, of the same kind as a Manager section's, stands here
  // directly under the priority floor row (with the plain words switch above the
  // floor row, where it stands), starting with GM: no GM running, or none answered
  // yet, leaves no line (managerBlock).
  managerBlock('global\0gm', container, data.gm || null, plainStands ? 2 : 1, 'GM ');
}

// When something shown was taken, as the person reads it on his phone: HH:MM, with the
// date before it for another day than today.
function asOfWhen(builtAt) {
  const taken = new Date(builtAt);

  if (Number.isNaN(taken.getTime())) {return '';}

  const day = taken.toDateString() === new Date().toDateString() ? '' : taken.toLocaleDateString([], {day: 'numeric', month: 'short'}) + ' ';

  return day + taken.toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', hourCycle: 'h23'});
}

// A count with the word that agrees with it: '1 project', '2 projects'. A count that is not
// known (null) is said in words, never as 0: 'Runs not known'.
function counted(count, word) {
  if (count === null || count === undefined) {return word[0].toUpperCase() + word.slice(1) + 's not known';}

  return count + ' ' + word + (count === 1 ? '' : 's');
}

// One Manager's line under its heading (fac-as77.24.6, fac-as77.144.3): what
// it runs on and nothing else — its model and thinking level as written
// (style.css .manager-on), no login, no time of its last answer and no usage
// bar. Where the facts name the role its session recorded, those words link
// to that role on the Chains page (onElement in shared.js); where they name
// none, they stand plain. The GM's line at the top is a line of this same kind
// (renderGlobal), prefixed with GM so whose it is needs no asking. The line is
// styled in style.css; its words are only ever set as text, never as markup.
//
// Each section's Manager line and the words it was built from, kept together
// across refreshes by the section's key like the section itself, so it is
// rebuilt only when they change and stands in place under the summary, ahead
// of the section's Asks; a Manager with no latest turn leaves no line behind.
// Returns whether a line stands there, which the Asks and sections below it
// count in their wanted places.
const managerRows = new Map();

function managerBlock(key, parent, manager, position, prefix = '') {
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
  const signature = JSON.stringify([prefix, String(manager.on || ''), manager.role || null]);

  if (row.signature !== signature) {
    entry.textContent = '';
    const words = makeElement('span', 'manager-on');

    if (prefix) {words.append(makeElement('span', '', prefix));}

    words.append(onElement(String(manager.on || ''), manager.role, 'chains/#'));
    entry.append(words);
    row.signature = signature;
  }

  placeAt(parent, entry, position);

  return true;
}

// An Epic's or a project's live Runs as lines under its section
// (fac-as77.24.7), from the page's facts: each line is what the Run builds,
// the node it is on and what that node runs on, with a Run waiting on the
// person marked and one paused for anything else said to be paused — no
// Bead's id and no Workflow name, which the Runs page keeps. Where an Epic
// heading stands above the line, the Epic is named there and not again on
// the line. Each line folds open where it stands to the steps of its build,
// drawn by runStepLines in shared.js as the Runs page draws them, its going
// step in the line's colour and carrying its ticking time: the line's head
// button carries its name over the full width, and the row under the head says what that step
// runs on. What it runs on stands outside the head button, so a tap on the model opens the
// Chains page and folds nothing. Which lines he opened is kept by each Run's id, so a line
// redrawn by a poll stands open as he left it — and stands open too when
// its Run moves between the project's own level and an Epic section,
// because what was kept for a Run that has ended is dropped once, after the
// whole page is drawn (render below), not as each block is rebuilt. A
// redraw gives the keyboard back to the same button or model link, in
// whichever block now holds it (render below). The block and the signature of the
// lines it was built from are kept by the section's key like the Manager
// row, so the lines are rebuilt only when they change; a section with no
// Run leaves no block behind. Returns whether a block stands there, which
// the sections below it count in their wanted places.
const runLineBlocks = new Map();
const openRunLines = new Set();

/** The key an opened line is kept by: its Run's id, else its name where the facts hold none. */
function runKey(run) {
  return run.id || run.title;
}

function runLinesBlock(key, parent, runs, position) {
  let block = runLineBlocks.get(key);

  if (!runs || !runs.length) {
    if (block) {block.entry.remove(); runLineBlocks.delete(key);}

    return false;
  }

  if (!block) {
    const entry = document.createElement('div');
    entry.className = 'run-lines';
    block = {entry, signature: null, times: [], reachable: new Map()};
    runLineBlocks.set(key, block);
  }

  const lines = runs.map(({id, title, original_title: written, step, on, role, waiting, paused, steps}) => ({key: runKey({id, title}), title, written, step: paused && !waiting ? (step ? 'paused at ' + step : 'paused') : step, on, role, waiting, paused, steps: steps || []}));
  const signature = JSON.stringify(lines);

  if (block.signature !== signature) {
    const reachable = new Map();
    const times = [];
    block.entry.textContent = '';

    for (const line of lines) {
      const row = document.createElement('div');
      row.className = line.waiting ? 'run-line run-line-waiting' : line.paused ? 'run-line run-line-paused' : 'run-line run-line-building';
      const isOpen = openRunLines.has(line.key);
      const head = makeElement('button', 'run-line-head');
      head.setAttribute('type', 'button');
      head.setAttribute('aria-expanded', String(isOpen));
      head.append(makeElement('span', 'run-line-title', line.title));
      reachable.set('head:' + line.key, head);
      const stepsBox = makeElement('div', 'run-line-steps');
      stepsBox.hidden = !isOpen;
      stepsBox.append(...runStepLines(line, 'chains/#', (since) => tickingSpan(since, times), (link, step) => reachable.set('model:' + line.key + ':' + step.name, link)));

      const toggle = () => {
        const nowOpen = !openRunLines.has(line.key);

        if (nowOpen) {openRunLines.add(line.key);} else {openRunLines.delete(line.key);}

        head.setAttribute('aria-expanded', String(nowOpen));
        stepsBox.hidden = !nowOpen;
      };

      head.onclick = toggle;
      row.append(head);

      if (line.written) {row.append(nameOriginal(line.key, line.written));}

      if (line.step || line.on) {
        const detail = makeElement('span', 'run-line-detail');

        if (line.step) {detail.append(makeElement('span', '', line.on ? line.step + ' \u00b7 ' : line.step));}

        if (line.on) {
          const link = onElement(line.on, line.role, 'chains/#');
          detail.append(link);

          if (line.role) {reachable.set('model:' + line.key, link);}
        }

        row.append(detail);
      }

      row.append(stepsBox);
      block.entry.append(row);
    }

    block.signature = signature;
    block.times = times;
    block.reachable = reachable;
  }

  showTicking(block.times);
  placeAt(parent, block.entry, position);

  return true;
}

// The warnings about mistyped settings at the top of the main page: each in the caution colour
// and the size of the text around it (style.css), under its plain name as a link to that setting
// on the Settings page, with no other setting shown here — except a Profile that cannot be read
// at all, which stands once under the name "Settings" as a link to the Settings page itself
// (settings/), since no one setting carries it. The section stands empty while no
// value is mistyped, so a corrected value takes its warning away on the next refresh by itself.
const warningLines = new Map();

function renderSettingWarnings(data) {
  const container = document.getElementById('setting-warnings');

  if (!container) {return;}

  const shown = new Set();

  (data.setting_warnings || []).forEach((warning, place) => {
    const key = warning.href + '\0' + warning.warning;
    let line = warningLines.get(key);

    if (!line) {
      line = makeElement('p', 'setting-warning');
      const link = makeElement('a', '', warning.name);
      link.href = warning.href;
      const sentence = makeElement('span', '');
      appendWithSlashBreaks(sentence, warning.warning);
      line.append(link, sentence);
      warningLines.set(key, line);
    }

    shown.add(key);
    placeAt(container, line, place);
  });

  for (const [key, line] of warningLines) {
    if (!shown.has(key)) {line.remove(); warningLines.delete(key);}
  }
}

function render(data) {
  renderSidebar(data.pages);
  renderSettingWarnings(data);
  renderProviders(data, document.getElementById('providers'));
  renderGlobal(data, document.getElementById('global'));
  // A build older than the page's stale limit — and the last state kept after an action,
  // whatever its age — is served with the time it was taken (its `built_at`, set by the
  // server for that answer), never as if it were current.
  const staleWords = data.stale && data.built_at ? ' · as of ' + asOfWhen(data.built_at) : '';
  document.getElementById('counts').textContent =
    counted(data.counts.projects, 'project') + ' · ' + counted(data.counts.epics, 'Epic') + ' · ' +
    (data.counts.runs === null || data.counts.runs === undefined ? counted(data.counts.runs, 'Run') : counted(data.counts.runs, 'Run') + ' in motion') + staleWords;
  const main = document.getElementById('projects');
  const epicsHref = epicsPageHref(data);
  const shown = new Set();
  // Each Ask's key with its id, in the order they stand on the page.
  const shownAsks = new Map();
  let projectPosition = 0;

  // What this refresh shows, worked out before anything is placed, and what
  // it no longer shows taken out first: a block still standing where a
  // departed neighbour stood would be moved by placeAt below for no change
  // of its own, and moving a node reloads a slideshow frame inside it,
  // sending it back to its first slide.
  // Each Run's key this refresh shows, for the kept openings below.
  const shownRuns = new Set();

  for (const project of data.projects || []) {
    shown.add(project.project);

    for (const ask of project.asks || []) { shownAsks.set(keyForAsk(project.project, ask), ask.id); }

    for (const run of project.runs || []) { shownRuns.add(runKey(run)); }

    for (const epic of project.epics || []) {
      shown.add(project.project + '\0' + epic.id);

      for (const ask of epic.asks || []) { shownAsks.set(keyForAsk(project.project, ask), ask.id); }

      for (const run of epic.runs || []) { shownRuns.add(runKey(run)); }
    }
  }

  clearAsks(shownAsks);
  // The held line's sections rebuilt below, in page order (fac-as77.24.10).
  heldSections.length = 0;
  // Where the keyboard stands among the run lines, by name, so a redraw can give it back
  // to the same button or model link in whichever block now holds that Run.
  const [heldRunLine] = [...runLineBlocks.values()].flatMap((block) => [...block.reachable]).find(([, element]) => element === document.activeElement) ?? [];

  for (const [key, entry] of sections) {
    if (!shown.has(key)) { entry.section.remove(); sections.delete(key); managerRows.delete(key); runLineBlocks.delete(key); epicsInfoIcons.delete(key + '\0epics'); }
  }

  for (const project of data.projects || []) {
    // Every section starts folded and keeps the person's own choice after
    // that: a question arriving, at the project's level or under an Epic,
    // does not open it — the number in its heading grows instead.
    // The header's words stop where its priority control stands, and the
    // project's counts follow the controls: name, waiting number, priority,
    // go, counts.
    const projectEntry = section(project.project, main, project.project + ' ·', projectPosition++, project.open_ask_count, project.asks_incomplete);
    heldSections.push({ header: projectEntry.header, words: project.project, waiting: project.open_ask_count, section: projectEntry.section, parentSection: null });
    const controls = projectControls(project.project, projectEntry.header, project.priority);
    // The project's information icon: this project's Epics, on the Epics page.
    epicsInfoIcon(project.project + '\0epics', projectEntry.header, epicsHref, project.project);
    // An Epic count no finished Beads read has answered is None in the facts
    // and is said in words here, never as 0.
    const epicsCount = counted(project.open_epics, 'Epic');
    // Each count in its own part (.heading-count in style.css never breaks), so a heading
    // wrapping over two lines on the phone cannot part a number from its word (fac-as77.24.10).
    controls.counts.textContent = '';
    controls.counts.append(makeElement('span', 'heading-count', epicsCount));
    controls.counts.append(makeElement('span', 'heading-count', ' · ' + counted(project.run_count, 'Run')));
    // The project's own Asks first, at its level, before
    // the Epic sections inside it: each block is placed by its
    // position among them, so they stay first however often data arrives.
    // The Project Manager's own row stands under the summary, ahead of the
    // project's Asks: the Asks and Epic sections below it count it
    // in their wanted places.
    const projectManagerShown = managerBlock(project.project, projectEntry.section, project.manager, 1);
    let askPosition = projectManagerShown ? 1 : 0;

    for (const ask of project.asks || []) {
      askBlock(project.project, ask, projectEntry.section, askPosition++);
    }

    // The Runs of no Epic stand under the project's Asks, ahead of the
    // Epic sections.
    const projectRunsShown = runLinesBlock(project.project, projectEntry.section, project.runs, 1 + (projectManagerShown ? 1 : 0) + (project.asks || []).length);
    let epicPosition = 0;

    for (const epic of project.epics || []) {
      const epicKey = project.project + '\0' + epic.id;
      // The Epic sections sit under the summary, the Project
      // Manager row and the project's own Ask blocks, so their wanted
      // place counts all of those ahead of them.
      const epicEntry = section(epicKey, projectEntry.section, (epic.name || epic.id) + ' · ' + counted(epic.run_count, 'Run'), 1 + (projectManagerShown ? 1 : 0) + (project.asks || []).length + (projectRunsShown ? 1 : 0) + epicPosition++, epic.ask_count, epic.asks_incomplete, epic.original_name);
      heldSections.push({ header: epicEntry.header, words: project.project + ' \u203a ' + (epic.name || epic.id), waiting: epic.ask_count, section: epicEntry.section, parentSection: projectEntry.section });
      // The Epic Owner's own row, where one runs: under the summary, ahead
      // of the Epic's Asks, as a Manager's row stands in its own section.
      const epicManagerShown = managerBlock(epicKey, epicEntry.section, epic.manager, 1);
      let epicAskPosition = epicManagerShown ? 1 : 0;

      for (const ask of epic.asks || []) {
        askBlock(project.project, ask, epicEntry.section, epicAskPosition++);
      }

      runLinesBlock(epicKey, epicEntry.section, epic.runs, 1 + (epicManagerShown ? 1 : 0) + (epic.asks || []).length);
    }
  }

  // What was kept open for a Run that has ended goes, once the whole page stands drawn,
  // so a Run that only moved between blocks in this refresh keeps its opening.
  for (const key of openRunLines) {
    if (!shownRuns.has(key)) {openRunLines.delete(key);}
  }

  if (heldRunLine) {
    for (const block of runLineBlocks.values()) {
      const element = block.reachable.get(heldRunLine);

      if (element) {element.focus({preventScroll: true}); break;}
    }
  }

  noteQuestions(shownAsks);
  // Wherever he has scrolled to by now, the held line is refreshed for the
  // headings this render placed (fac-as77.24.10).
  updateHeldLine();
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

  // The page's scroll padding (style.css) leaves room for the held line;
  // the answer message stands above that line while it stands there, so
  // landing leaves its height too and the question's first line is not
  // under either (fac-as77.24.10).
  const above = answerHeight();

  if (above && typeof window !== 'undefined' && typeof window.scrollBy === 'function') {
    window.scrollBy(0, -above);
    updateHeldLine();
  }
}

async function load() {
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
}

const reloadAfterAction = keepFresh(load);
