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
  sections.forEach((section, sectionIndex) => { drawSnapshotSection(section, container, sectionIndex); });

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

function renderBarData(data) {
  renderSidebar(data.pages);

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
    const answer = await fetch(pagePrefix() + 'data.json');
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
// The key it carries is shared.js's ACTION_KEY, as every screen's is.
const settingsReaders = new Map();
let settingsMessage = null;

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

      const up = makeButton('Move up', () => move(-1));
      up.setAttribute('aria-label', 'Move ' + (choice.text || choice.id) + ' up');
      const down = makeButton('Move down', () => move(1));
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
      row.append(makeButton('Remove', () => {
        const at = entries.indexOf(entry);

        if (at >= 0) {entries.splice(at, 1);}

        row.remove();
      }));
      container.append(row);
      entries.push(entry);
    }

    for (const entryValue of Array.isArray(value) ? value : []) {addEntry(entryValue);}

    container.append(makeButton('Add entry', () => {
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

  if (help.length) {box.append(makeElement('div', 'settings-help small-message small-message-help', help.join(' ')));}

  const control = settingsControl(field, value);
  box.append(control.element);

  if (typeof field.id === 'string') {readers.set(field.id, control.read);}

  container.append(box);
}

function drawSettings(settings, messageText, kind) {
  const settingsWindow = document.getElementById('settings-window');

  if (!settingsWindow) {return;}

  settingsWindow.textContent = '';
  settingsReaders.clear();
  const title = settings && typeof settings.title === 'string' && settings.title ? settings.title : 'Settings';
  settingsWindow.append(makeElement('div', 'settings-title', title));
  settingsMessage = makeElement('div', 'settings-message small-message', messageText || '');

  if (messageText) {markMessage(settingsMessage, kind || 'help');}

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
  actions.append(makeButton('Save settings', () => saveSettings()));
  actions.append(makeButton('Close', () => {settingsWindow.hidden = true;}));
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
  settingsWindow.append(makeElement('div', 'settings-message small-message small-message-help', 'Loading settings\u2026'));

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

  if (settingsMessage) {sayMessage(settingsMessage, '', null);}

  try {
    const answer = await fetch(pagePrefix() + 'settings', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Hub-Key': ACTION_KEY},
      body: JSON.stringify({values}),
    });

    const data = await answer.json().catch(() => ({}));

    if (data && data.settings) {
      drawSettings(data.settings, data.message || 'Settings saved.', 'saved');
    } else if (settingsMessage) {
      sayMessage(settingsMessage, (data && data.message) || 'Settings could not be saved right now.', 'error');
    }
  } catch {
    if (settingsMessage) {sayMessage(settingsMessage, 'Settings could not be saved right now.', 'error');}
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

keepFresh(loadBar);
