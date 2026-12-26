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

function makeElement(tag, className, text) {
  const element = document.createElement(tag);

  if (className) {element.className = className;}

  if (text !== undefined) {element.textContent = text;}

  return element;
}

function valueSpan(value, baseClass) {
  return makeElement('span', baseClass + valueClass(value), displayedText(value));
}

function openableLink(url, className, serverLink) {
  // A bars' https address opens, as it always has. A relative address inside
  // this server's own paths opens only on a link this server itself joined
  // into the snapshot and marked serverLink (a waiting Run's link to its Ask
  // on the main page, fac-as77.24.5): the server takes that mark out of every
  // snapshot it serves before adding its own, so a marked link in what a page
  // receives is the server's own, and a relative address a snapshot itself
  // wrote stays plain text. A protocol-relative //host address is another
  // host's, and opens nothing, marked or not.
  const relative = typeof url === 'string' && (url.startsWith('../') || url.startsWith('./') || url.startsWith('#') || /^\/(?!\/)/.test(url));
  const safe = typeof url === 'string' && (/^https?:\/\//i.test(url) || (serverLink === true && relative));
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

function groupItem(item, container) {
  // Every group row carries capped-row (style.css): its title and its values
  // stay within 36rem at the left of a wide page, so the eye follows a row
  // from its left column to its right instead of crossing the whole page.
  const box = makeElement('div', 'snapshot-group-item capped-row');
  const head = makeElement('div', 'snapshot-group-head');
  const titles = makeElement('span', 'snapshot-group-titles');
  // A struck item's title alone is struck through and greyed (bar-kit v0.3.0,
  // its line in the primary colour from v0.4.0); a missing struck means not
  // struck, and the mark never reaches the item's children below.
  const title = makeElement('span', 'snapshot-group-title' + (item.struck === true ? ' snapshot-group-title-struck' : ''));
  // Each part of the title, split at its ' · ' separators, stands in its
  // own span with white-space: nowrap (style.css), the separators standing
  // between the parts as plain spans of their own, so a line can break
  // only between parts: a Bead id never splits inside the word or after
  // its hyphen at a phone width, whatever the Epic short name beside it,
  // and a part carrying spaces of its own (an Epic short name) stays whole.
  String(item.title || '').split(' · ').forEach((part, index) => {
    if (index > 0) {title.append(makeElement('span', '', ' · '));}

    title.append(makeElement('span', 'snapshot-group-title-part', part));
  });
  titles.append(title);

  // A detail stands on the title line right after the title, in the subtitle's
  // small secondary style on one truncated line (bar-kit v0.4.0); the title
  // keeps its full width first, so the detail is what gives way: it stands
  // beside the title when both fit together, drops below the title when
  // they do not (the titles line wraps), and is cut with an ellipsis only
  // when it is too wide even on a line of its own (style.css's group rules).
  if (typeof item.detail === 'string' && item.detail) {titles.append(makeElement('span', 'snapshot-group-detail', item.detail));}

  head.append(titles);
  const values = makeElement('span', 'snapshot-group-values');

  if (item.value) {values.append(valueSpan(item.value, 'snapshot-group-value'));}

  if (item.waiting) {
    const waitingWord = colorWordClass(item.waiting.color) || ' snapshot-color-orange';
    values.append(makeElement('span', 'snapshot-waiting' + waitingWord, 'waiting ' + displayedText(item.waiting)));
  }

  head.append(values);
  box.append(head);

  // A subtitle keeps its own line under the title line (bar-kit v0.4.0), so a
  // detail on the title line never crowds it; both stand as written.
  if (item.subtitle) {box.append(makeElement('div', 'snapshot-group-subtitle', item.subtitle));}

  for (const action of item.actions || []) {
    if (action.kind === 'link' && action.url) {
      const link = openableLink(action.url, 'snapshot-link snapshot-action', action.serverLink === true);
      link.textContent = action.label || '';
      box.append(link);
    }
  }

  if (item.children && item.children.length) {
    const children = makeElement('div', 'snapshot-group-children');

    for (const child of item.children) {groupItem(child, children);}

    box.append(children);
  }

  container.append(box);
}

function renderLinks(section, container) {
  for (const item of section.items || []) {
    const link = openableLink(item.url, 'snapshot-link');
    link.append(makeElement('span', 'snapshot-link-title', item.title || ''));

    if (item.subtitle) {link.append(makeElement('span', 'snapshot-link-subtitle', item.subtitle));}

    container.append(link);
  }
}

function renderSnapshot(snapshot) {
  const container = document.getElementById('snapshot');

  if (!container) {return;}

  // A search box the person is typing in keeps its focus across the
  // redraw: the redraw takes it out and puts the same box back, and a
  // browser drops focus from a box taken out, closing the phone's
  // keyboard mid-word. Putting focus back on that same box is the
  // difference between a five-second refresh and losing the search.
  let focusedSearch = null;

  for (const input of searchInputs.values()) {
    if (document.activeElement === input) {focusedSearch = input;}
  }

  container.textContent = '';
  const heading = document.getElementById('page-title');

  if (heading && snapshot.title) {heading.textContent = snapshot.title;}

  if (snapshot.label && snapshot.label.text) {
    container.append(makeElement('div', 'snapshot-label' + colorWordClass(snapshot.label.color), snapshot.label.text));
  }

  const sections = Array.isArray(snapshot.sections) ? snapshot.sections : [];
  sections.forEach((section, sectionIndex) => {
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
    } else if (section.kind === 'groups') {
      for (const item of section.items || []) {groupItem(item, box);}
    } else if (section.kind === 'links') {
      renderLinks(section, box);
    } else if (section.kind === 'notice') {
      box.append(makeElement('div', 'snapshot-notice' + colorWordClass(section.color), section.text || ''));
    } else {
      return;
    }

    container.append(box);
  });

  if (snapshot.generatedAt) {
    const at = Date.parse(snapshot.generatedAt);
    const when = Number.isNaN(at) ? String(snapshot.generatedAt) : new Date(at).toLocaleString();
    container.append(makeElement('div', 'snapshot-updated', 'Updated ' + when));
  }

  if (focusedSearch && typeof focusedSearch.focus === 'function') {focusedSearch.focus();}
}

// This page's own title, as the server served it where __BAR_TITLE__ stood
// (the same title in the page's heading): a page with no snapshot names
// itself in its one plain line, never another page.
const PAGE_TITLE = '__BAR_TITLE__';

function unavailableLine() {
  return PAGE_TITLE + ' is not available right now.';
}

// The filter the Runs page's address named (fac-as77.24.2), shown where the
// person opened it from: the project and Manager pane it keeps only those
// Runs for, with a tap that removes it and opens every Run again. No filter
// — every other Bar page, and the Runs page opened plain — shows nothing.
// The removal names this page itself (../runs/), so it stays inside
// whatever mount the page was reached through.
function renderRunsFilter(filter) {
  const container = document.getElementById('runs-filter');

  if (!container) {return;}

  container.textContent = '';
  container.className = '';

  if (!filter || (!filter.project && !filter.pane)) {return;}

  const shown = [filter.project, filter.pane].filter(Boolean).join(' \u00b7 ');
  container.className = 'runs-filter';
  container.append(makeElement('span', 'runs-filter-label', 'Showing only ' + shown + ' Runs'));
  const clear = makeElement('a', 'runs-filter-clear', 'Show all Runs');
  clear.href = '../runs/';
  container.append(clear);
}

function renderBarData(data) {
  renderSidebar(data.pages);
  renderRunsFilter(data.filter);

  if (!data.snapshot) {
    const container = document.getElementById('snapshot');

    if (container) {
      container.textContent = '';
      container.append(makeElement('p', 'snapshot-unavailable-line', data.message || unavailableLine()));
    }

    return;
  }

  renderSnapshot(data.snapshot);
}

async function loadBar() {
  try {
    // The page's own query rides along, so a filtered Runs page asks for
    // its filtered snapshot (fac-as77.24.2); a page opened plain asks as it
    // always did, location.search being empty there.
    const answer = await fetch(pagePrefix() + 'data.json' + (location.search || ''));
    renderBarData(await answer.json());
  } catch {
    const container = document.getElementById('snapshot');

    if (container) {container.textContent = unavailableLine();}
  }
}

// The settings window (fac-as77.24.3): what this page's Bar lets the person
// change, drawn from the bar-config/1 document its settings program printed
// (`get`, through this server), and handed back to that program (`set`) on a
// save. The page writes no settings file itself, and a save carries the key
// the page was served with and is accepted only from the person, exactly as
// answering an Ask is. A refusal keeps the window and its controls standing
// and shows the program's own sentence where the person is looking.
const ACTION_KEY = "__HUB_ACTION_KEY__";
const settingsReaders = new Map();
let settingsMessage = null;

function settingsButton(text, onclick) {
  const button = makeElement('button', '', text);
  button.setAttribute('type', 'button');
  button.onclick = onclick;

  return button;
}

function settingsChoices(field) {
  return (Array.isArray(field.choices) ? field.choices : []).filter((choice) => choice && typeof choice.id === 'string');
}

function settingsDefault(field) {
  if (field.kind === 'toggle') {return false;}

  if (field.kind === 'choice') {const choices = settingsChoices(field);

 return choices.length ? choices[0].id : '';}

  if (field.kind === 'choices' || field.kind === 'entries') {return [];}

  return '';
}

function settingsControl(field, value) {
  if (field.kind === 'toggle') {
    const input = document.createElement('input');
    input.setAttribute('type', 'checkbox');
    input.checked = value === true;
    const label = makeElement('label', 'settings-toggle');
    label.append(input);
    label.append(makeElement('span', '', field.name || field.id || ''));

    return {element: label, read: () => input.checked};
  }

  if (field.kind === 'choice') {
    const select = document.createElement('select');

    if (field.name) {select.setAttribute('aria-label', field.name);}

    for (const choice of settingsChoices(field)) {
      const option = makeElement('option', '', choice.text || choice.id);
      option.value = choice.id;
      select.append(option);
    }

    select.value = typeof value === 'string' ? value : '';

    return {element: select, read: () => select.value};
  }

  if (field.kind === 'choices') {
    const container = makeElement('div', 'settings-choices');
    const choices = settingsChoices(field);
    const wanted = Array.isArray(value) ? value.filter((id) => typeof id === 'string') : [];
    const ordered = [];

    for (const id of wanted) {
      const found = choices.find((choice) => choice.id === id);

      if (found && !ordered.includes(found)) {ordered.push(found);}
    }

    for (const choice of choices) {
      if (!ordered.includes(choice)) {ordered.push(choice);}
    }

    const rows = [];

    for (const choice of ordered) {
      const row = makeElement('div', 'settings-choice');
      row.setAttribute('data-choice', choice.id);
      const input = document.createElement('input');
      input.setAttribute('type', 'checkbox');
      input.value = choice.id;
      input.checked = wanted.includes(choice.id);
      const label = makeElement('label', '');
      label.append(input);
      label.append(makeElement('span', '', choice.text || choice.id));
      row.append(label);
      const entry = {id: choice.id, row, input};

      const move = (step) => {
        const at = rows.indexOf(entry);
        const to = at + step;

        if (to < 0 || to >= rows.length) {return;}

        rows.splice(at, 1);
        rows.splice(to, 0, entry);

        for (const each of rows) {container.append(each.row);}
      };

      const up = settingsButton('Move up', () => move(-1));
      up.setAttribute('aria-label', 'Move ' + (choice.text || choice.id) + ' up');
      const down = settingsButton('Move down', () => move(1));
      down.setAttribute('aria-label', 'Move ' + (choice.text || choice.id) + ' down');
      row.append(up);
      row.append(down);
      rows.push(entry);
      container.append(row);
    }

    return {element: container, read: () => rows.flatMap((entry) => entry.input.checked ? [entry.id] : [])};
  }

  if (field.kind === 'number') {
    const input = document.createElement('input');
    input.setAttribute('type', 'number');

    if (field.name) {input.setAttribute('aria-label', field.name);}

    for (const attribute of ['min', 'max', 'step']) {
      if (field[attribute] !== undefined && field[attribute] !== null) {input.setAttribute(attribute, String(field[attribute]));}
    }

    input.value = value === null || value === undefined ? '' : String(value);
    const wrap = makeElement('span', '');
    wrap.append(input);

    if (field.unit) {wrap.append(makeElement('span', 'settings-unit', String(field.unit)));}

    return {element: wrap, read: () => {
      if (input.value === '') {return null;}

      const number = Number(input.value);

      return Number.isFinite(number) ? number : null;
    }};
  }

  if (field.kind === 'text') {
    const input = document.createElement('input');
    input.setAttribute('type', 'text');

    if (field.name) {input.setAttribute('aria-label', field.name);}

    input.value = typeof value === 'string' ? value : '';

    return {element: input, read: () => input.value};
  }

  if (field.kind === 'entries') {
    const container = makeElement('div', 'settings-entries');
    const entryFields = (Array.isArray(field.entryFields) ? field.entryFields : []).filter((entryField) => entryField && typeof entryField === 'object');
    const entries = [];

    function addEntry(entryValue) {
      const source = entryValue && typeof entryValue === 'object' ? entryValue : {};
      const row = makeElement('div', 'settings-entry');
      const readers = new Map();

      for (const entryField of entryFields) {renderSettingsField(entryField, row, source[entryField.id], readers);}

      const entry = {row, readers};
      row.append(settingsButton('Remove', () => {
        const at = entries.indexOf(entry);

        if (at >= 0) {entries.splice(at, 1);}

        row.remove();
      }));
      container.append(row);
      entries.push(entry);
    }

    for (const entryValue of Array.isArray(value) ? value : []) {addEntry(entryValue);}

    container.append(settingsButton('Add entry', () => {
      const defaults = {};

      for (const entryField of entryFields) {
        if (typeof entryField.id === 'string') {defaults[entryField.id] = Object.hasOwn(entryField, 'value') ? entryField.value : settingsDefault(entryField);}
      }

      addEntry(defaults);
    }));

    return {element: container, read: () => entries.map((entry) => {
      const entryValues = {};

      for (const entryField of entryFields) {
        if (typeof entryField.id === 'string' && entry.readers.has(entryField.id)) {entryValues[entryField.id] = entry.readers.get(entryField.id)();}
      }

      return entryValues;
    })};
  }

  return {element: makeElement('span', 'settings-unavailable', 'Unavailable'), read: () => value};
}

function renderSettingsField(field, container, value, readers) {
  const box = makeElement('div', 'settings-field');

  if (typeof field.id === 'string') {box.setAttribute('data-field', field.id);}

  if (field.kind !== 'toggle' && field.name) {box.append(makeElement('div', 'settings-field-name', field.name));}

  const help = [];

  if (typeof field.help === 'string' && field.help) {help.push(field.help);}

  if (typeof field.patternText === 'string' && field.patternText) {help.push(field.patternText);}

  if (help.length) {box.append(makeElement('div', 'settings-help', help.join(' ')));}

  const control = settingsControl(field, value);
  box.append(control.element);

  if (typeof field.id === 'string') {readers.set(field.id, control.read);}

  container.append(box);
}

function drawSettings(settings, messageText) {
  const settingsWindow = document.getElementById('settings-window');

  if (!settingsWindow) {return;}

  settingsWindow.textContent = '';
  settingsReaders.clear();
  const title = settings && typeof settings.title === 'string' && settings.title ? settings.title : 'Settings';
  settingsWindow.append(makeElement('div', 'settings-title', title));
  settingsMessage = makeElement('div', 'settings-message', messageText || '');
  settingsWindow.append(settingsMessage);
  const fields = settings && Array.isArray(settings.fields) ? settings.fields : [];
  let group = null;

  for (const field of fields) {
    if (!field || typeof field !== 'object') {continue;}

    if (field.group && field.group !== group) {
      settingsWindow.append(makeElement('div', 'settings-group', field.group));
      group = field.group;
    }

    renderSettingsField(field, settingsWindow, field.value, settingsReaders);
  }

  const actions = makeElement('div', 'settings-actions');
  actions.append(settingsButton('Save settings', () => saveSettings()));
  actions.append(settingsButton('Close', () => {settingsWindow.hidden = true;}));
  settingsWindow.append(actions);
  settingsWindow.hidden = false;
}

function showSettingsUnavailable(settingsWindow, message) {
  settingsWindow.textContent = '';
  settingsWindow.append(makeElement('p', 'settings-unavailable', message || 'Settings are not available right now.'));
}

async function openSettings() {
  const settingsWindow = document.getElementById('settings-window');

  if (!settingsWindow) {return;}

  settingsWindow.hidden = false;
  settingsWindow.textContent = '';
  settingsWindow.append(makeElement('div', 'settings-message', 'Loading settings\u2026'));

  try {
    const answer = await fetch(pagePrefix() + 'settings.json');
    const data = await answer.json();

    if (data && data.settings) {
      drawSettings(data.settings, data.message);
    } else {
      showSettingsUnavailable(settingsWindow, data && data.message);
    }
  } catch {
    showSettingsUnavailable(settingsWindow);
  }
}

async function saveSettings() {
  const values = {};

  for (const [id, read] of settingsReaders) {values[id] = read();}

  if (settingsMessage) {settingsMessage.textContent = '';}

  try {
    const answer = await fetch(pagePrefix() + 'settings', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Hub-Key': ACTION_KEY},
      body: JSON.stringify({values}),
    });

    const data = await answer.json().catch(() => ({}));

    if (data && data.settings) {
      drawSettings(data.settings, data.message || 'Settings saved.');
    } else if (settingsMessage) {
      settingsMessage.textContent = (data && data.message) || 'Settings could not be saved right now.';
    }
  } catch {
    if (settingsMessage) {settingsMessage.textContent = 'Settings could not be saved right now.';}
  }
}

function wireSettingsButton() {
  const button = document.getElementById('settings-button');
  const settingsWindow = document.getElementById('settings-window');

  if (settingsWindow) {settingsWindow.hidden = true;}

  if (!button) {return;}

  button.onclick = () => openSettings();
}

wireSettingsButton();

void loadBar();

setInterval(loadBar, 5000);
