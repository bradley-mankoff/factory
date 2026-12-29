// The Settings page: every setting of this Mac in its group, with what it does, its value, what it
// takes, its default and when a change counts, and a control fitting its kind — a choice, a yes or
// no, a priority, a whole number typed as text so an unreadable word is refused rather than emptied
// away, one box for plain words, one tick box for each word a set of names takes, and one line for
// each add-on. The facts come from the one settings list (page/settings_facts.py, from
// factory_core/settings.py alone): this screen holds no rule of its own, so a setting added to the
// list stands here with no other change. Each setting is saved by itself through postAction
// (shared.js) to the server's one save path, and a refusal stands beside its field in the server's
// own words. A setting whose entry asks first shows that question here before anything is sent.
//
// Each setting's block and control are kept across refreshes, like the main page's controls, and a
// refresh writes the server's value only into a control holding no unsaved words: words typed in
// one field and not saved yet stay through saving another setting and through every poll, while a
// field just saved takes the value the server now reports, in the form the list keeps it.
const entries = new Map();
const groupElements = new Map();
let drawn = null;
let syncAfterSave = false;
let hashTargetHandled = false;

// A value as its control shows it: the word none, where a setting allows none, stands as the
// empty box or the none choice, as the main page's limits already show it. The choice kind is
// the one place none itself is a choice the value can hold.
function shownValue(setting, value) {
  if (setting.kind === 'choice' && setting.allows_none && value === '' && (setting.choices || []).includes('none')) {return 'none';}

  if (value === 'none' && setting.allows_none && !(setting.kind === 'choice' && (setting.choices || []).includes('none'))) {return '';}

  return value || '';
}

// What a control holding `value` would read back, for telling typed words from the server's.
function reprOfValue(setting, value) {
  if (setting.kind === 'list of words' && setting.choices) {
    const words = value.split(/\s+/).filter(Boolean);
    const held = words.some((word) => word.toLowerCase() === 'none') && words.length === 1 ? [] : words;

    return setting.choices.filter((choice) => held.includes(choice)).join(' ');
  }

  return shownValue(setting, value);
}

// The words under a setting apart from its warning, rebuilt from its facts at each refresh: what it takes,
// its default, when a change counts and what none means where it allows none.
function helpLines(setting) {
  const lines = [
    'Allowed: ' + setting.allowed,
    'Default: ' + setting.default,
    'Takes effect: ' + setting.effect,
  ];

  if (setting.none_means) {lines.push('None means: ' + setting.none_means);}

  return lines;
}

// One setting's block, built once and kept: its control is never rebuilt under the person, so a
// refresh neither drops keyboard focus nor the words typed in it.
function buildEntry(setting) {
  const element = makeElement('article', 'setting');
  element.setAttribute('id', setting.key);
  const heading = makeElement('h3', 'setting-name', setting.name);
  const warnings = makeElement('div', 'setting-warnings');
  const description = makeElement('p', 'setting-description', setting.description);
  const message = makeElement('span', 'setting-message small-message');
  const notes = makeElement('div', 'setting-notes');
  const help = makeElement('div', 'setting-help-lines');

  const entry = {
    setting, element, heading, warnings, description, message, notes, help,
    justSaved: false, lastServer: reprOfValue(setting, setting.value || ''),
    pending: null, readControl: () => '', writeControl: () => {}, buttons: [],
    confirmBox: null, confirmWords: null,
  };

  // Editing a field the confirmation question stands open for takes the question away: what
  // was asked about is no longer what the field holds.
  const markEdited = () => {
    if (entry.pending) {
      entry.pending = null;
      entry.confirmBox.hidden = true;
    }
  };

  let controlWrap;

  if (setting.kind === 'add-ons') {
    const area = makeElement('textarea', 'setting-input setting-addons');
    area.rows = 6;
    area.setAttribute('autocapitalize', 'off');
    area.setAttribute('aria-label', setting.name);
    area.oninput = markEdited;
    area.onchange = markEdited;
    entry.readControl = () => area.value;
    entry.writeControl = (value) => {area.value = shownValue(setting, value);};

    controlWrap = area;
  } else if (setting.kind === 'choice' || setting.kind === 'yes or no' || setting.kind === 'priority') {
    const control = makeElement('select', 'setting-input');
    control.setAttribute('aria-label', setting.name);

    for (const [value, words] of setting.options || []) {
      const option = makeElement('option', '', words);
      option.value = value;
      control.append(option);
    }

    control.onchange = markEdited;
    control.oninput = markEdited;
    entry.readControl = () => control.value;
    entry.writeControl = (value) => {control.value = shownValue(setting, value);};

    controlWrap = control;
  } else if (setting.kind === 'list of words' && setting.choices && setting.choices.length) {
    const wrap = makeElement('div', 'setting-choices');
    const boxes = [];

    for (const choice of setting.choices) {
      const box = makeElement('input', '');
      box.setAttribute('type', 'checkbox');
      box.value = choice;
      box.onchange = markEdited;
      box.oninput = markEdited;
      boxes.push(box);
      const label = makeElement('label', 'setting-choice');
      label.append(box, makeElement('span', '', choice));
      wrap.append(label);
    }

    entry.readControl = () => {
      const held = [];

      for (const box of boxes) {
        if (box.checked) {held.push(box.value);}
      }

      return held.join(' ');
    };

    entry.writeControl = (value) => {
      const held = new Set(reprOfValue(setting, value).split(' ').filter(Boolean));

      for (const box of boxes) {box.checked = held.has(box.value);}
    };

    controlWrap = wrap;
  } else {
    const box = makeElement('input', 'setting-input');
    box.setAttribute('type', 'text');

    if (setting.kind === 'whole number') {box.setAttribute('inputmode', 'numeric');}

    box.setAttribute('autocapitalize', 'off');
    box.setAttribute('aria-label', setting.name);

    if (setting.allows_none) {box.placeholder = 'none';}

    box.oninput = markEdited;
    box.onchange = markEdited;
    entry.readControl = () => box.value;
    entry.writeControl = (value) => {box.value = shownValue(setting, value);};

    controlWrap = box;
  }

  entry.writeControl(setting.value || '');

  const saveButton = makeElement('button', 'setting-save', 'Save');
  saveButton.setAttribute('type', 'button');
  saveButton.onclick = () => askToSave(entry, false);
  const defaultButton = makeElement('button', 'setting-default', 'Return to default');
  defaultButton.setAttribute('type', 'button');
  defaultButton.onclick = () => askToSave(entry, true);
  const buttons = makeElement('div', 'setting-buttons');
  buttons.append(saveButton, defaultButton);

  const confirmWords = makeElement('p', 'setting-confirmation-words', setting.confirmation || '');
  const yesButton = makeElement('button', 'setting-confirm', 'Yes, change it');
  yesButton.setAttribute('type', 'button');
  yesButton.onclick = () => confirmPending(entry);
  const cancelButton = makeElement('button', 'setting-cancel', 'Cancel');
  cancelButton.setAttribute('type', 'button');
  cancelButton.onclick = () => {
    entry.pending = null;
    entry.confirmBox.hidden = true;
    sayMessage(entry.message, 'Not changed.', 'help');
  };

  const confirmBox = makeElement('div', 'setting-confirmation');
  confirmBox.hidden = true;
  confirmBox.append(confirmWords, yesButton, cancelButton);
  entry.confirmBox = confirmBox;
  entry.confirmWords = confirmWords;
  entry.buttons = [saveButton, defaultButton, yesButton, cancelButton];

  element.append(heading, warnings, description, controlWrap, notes, help, buttons, message, confirmBox);

  return entry;
}

function entryFor(setting) {
  let entry = entries.get(setting.key);

  if (!entry) {
    entry = buildEntry(setting);
    entries.set(setting.key, entry);
  }

  return entry;
}

// The words under a setting besides its help: each project whose own value differs, and for
// ADDONS every add-on each pi loads with its marks and where the person's own pi differs.
function noteLines(setting) {
  const lines = [];

  if (setting.projects && setting.projects.length) {
    lines.push('Projects with their own value:');

    for (const project of setting.projects) {lines.push(project.project + ': ' + project.value);}
  }

  if (Array.isArray(setting.addons)) {
    lines.push('Every add-on each pi loads:');

    for (const addon of setting.addons) {
      const marks = ['managers', 'runs', 'person'].filter((pi) => addon[pi]).join(', ');
      lines.push(addon.source + ' (' + (marks || 'no pi') + ')' + (addon.shipped ? ' (shipped)' : ''));
    }

    if (setting.person_settings_unreadable) {
      lines.push("The person's own pi settings file cannot be read as JSON, so no differences are named.");
    } else {
      for (const difference of setting.differences || []) {
        lines.push(difference.kind === 'missing'
          ? "The person's own pi does not load " + difference.source + '.'
          : "The person's own pi loads " + difference.source + ', which this list does not mark for it.');
      }
    }
  }

  return lines;
}

// One setting's words refreshed from its facts, its control and its message left standing.
function updateTexts(entry, setting) {
  entry.setting = setting;
  entry.heading.textContent = setting.name;
  entry.description.textContent = setting.description;
  entry.confirmWords.textContent = setting.confirmation || '';

  entry.warnings.textContent = '';

  if (setting.warning) {
    const shown = makeElement('div', 'setting-warning');
    appendWithSlashBreaks(shown, setting.warning);
    entry.warnings.append(shown);
  }

  for (const projectWarning of setting.project_warnings || []) {
    const shown = makeElement('div', 'setting-warning');
    appendWithSlashBreaks(shown, projectWarning.warning);
    entry.warnings.append(shown);
  }

  entry.help.textContent = '';

  for (const line of helpLines(setting)) {entry.help.append(makeElement('div', 'setting-help small-message small-message-help', line));}

  entry.notes.textContent = '';

  for (const line of noteLines(setting)) {entry.notes.append(makeElement('div', 'setting-note', line));}
}

// One setting drawn at a refresh: its control takes the server's value unless unsaved words
// stand in it, or it was just saved and now takes the server's form of what was saved.
function drawEntry(entry, setting) {
  updateTexts(entry, setting);
  const serverRepr = reprOfValue(setting, setting.value || '');
  const unsaved = !entry.justSaved && entry.readControl() !== entry.lastServer;

  if (!unsaved) {entry.writeControl(setting.value || '');}

  entry.justSaved = false;
  entry.lastServer = serverRepr;
}

// The value a save sends for a control: an emptied field where none is allowed sends the word
// none, which the list reads as none in every kind.
function sentValue(entry) {
  const raw = entry.setting.kind === 'whole number' ? entry.readControl().trim() : entry.readControl();

  return entry.setting.allows_none && raw.trim() === '' ? 'none' : raw;
}

// One setting saved, its answer beside its field: a saved change marks the field to take the
// server's value at the refresh postAction reloads to, a refusal keeps the typed words, and a
// question the server answers with (a value changed under an entry that asks first, since the
// facts were drawn) opens here instead of standing as an error.
async function postEntry(entry, body) {
  for (const button of entry.buttons) {button.disabled = true;}

  const beside = sayBeside(entry);

  const say = (words, ok) => {
    for (const button of entry.buttons) {button.disabled = false;}

    if (!ok && entry.setting.confirmation && words === entry.setting.confirmation && !body.confirmed) {
      entry.pending = body;
      entry.confirmWords.textContent = words;
      entry.confirmBox.hidden = false;
      sayMessage(entry.message, '', null);

      return;
    }

    if (ok) {
      entry.justSaved = true;
      syncAfterSave = true;
    }

    beside(words, ok);
  };

  await postAction(say, 'save', body,
    'The setting change could not be sent. Try again.', 'The setting change was refused.');
}

// A save asked for: where the entry asks first and the value would change, its question stands
// here and nothing is sent until he answers it; otherwise the save goes at once.
function askToSave(entry, resetting) {
  const setting = entry.setting;
  const body = resetting ? { key: setting.key, default: true } : { key: setting.key, value: sentValue(entry) };
  const proposed = resetting ? reprOfValue(setting, setting.default) : reprOfValue(setting, body.value);
  const differs = proposed !== entry.lastServer;

  if (setting.confirmation && differs) {
    entry.pending = body;
    entry.confirmWords.textContent = setting.confirmation;
    entry.confirmBox.hidden = false;

    return;
  }

  // Confirmed is never sent unasked: if the value standing has moved since this page drew, the
  // server answers with its question and the box opens from that, in postEntry.
  return postEntry(entry, body);
}

function confirmPending(entry) {
  if (!entry.pending) {return;}

  const body = { ...entry.pending, confirmed: true };
  entry.pending = null;
  entry.confirmBox.hidden = true;

  return postEntry(entry, body);
}

// Children of a parent that this refresh did not place, taken out once it has run.
function dropStale(parent, wanted) {
  const stale = [];

  for (let place = 0; place < parent.children.length; place++) {
    const child = parent.children[place];

    if (!wanted.has(child)) {stale.push(child);}
  }

  for (const child of stale) {child.remove();}
}

// The settings in their groups, each group in the order it first stands in the list and each
// setting in its place within it, kept across refreshes by placeAt so nothing already standing
// is moved.
function draw(settings) {
  const container = document.getElementById('settings');

  if (!container) {return;}

  const grouped = [];
  const byName = new Map();

  for (const setting of settings || []) {
    let group = byName.get(setting.group);

    if (!group) {
      group = { name: setting.group, settings: [] };
      byName.set(setting.group, group);
      grouped.push(group);
    }

    group.settings.push(setting);
  }

  const wantedGroups = new Set();
  const seenKeys = new Set();

  grouped.forEach((group, place) => {
    let kept = groupElements.get(group.name);

    if (!kept) {
      const element = makeElement('section', 'setting-group');
      element.append(makeElement('h2', 'setting-group-name', group.name));
      kept = { element };
      groupElements.set(group.name, kept);
    }

    wantedGroups.add(kept.element);
    placeAt(container, kept.element, place);

    const wanted = new Set([kept.element.children[0]]);

    group.settings.forEach((setting, index) => {
      const entry = entryFor(setting);
      seenKeys.add(setting.key);
      wanted.add(entry.element);
      placeAt(kept.element, entry.element, index + 1);
      drawEntry(entry, setting);
    });
    dropStale(kept.element, wanted);
  });
  dropStale(container, wantedGroups);

  for (const [key, entry] of entries) {
    if (!seenKeys.has(key)) {entry.element.remove(); entries.delete(key);}
  }

  const staleGroups = [];

  for (const name of groupElements.keys()) {
    if (!byName.has(name)) {staleGroups.push(name);}
  }

  for (const name of staleGroups) {groupElements.delete(name);}
}

// The block the page's own address names, scrolled into view once it stands: the main page's
// mistyped-setting warnings link here by it, and a browser's own jump finds nothing before the
// facts are drawn. Once landed it never scrolls again, however often data arrives.
function showHashTarget() {
  if (hashTargetHandled) {return;}

  const hash = location.hash || '';

  if (hash.length < 2) {return;}

  let id = hash.slice(1);

  try {id = decodeURIComponent(id);} catch { /* then the id is as written */ }

  const target = document.getElementById(id);

  if (!target) {return;}

  hashTargetHandled = true;
  target.scrollIntoView();
}

async function loadSettings() {
  try {
    const answer = await fetch(pagePrefix() + 'data.json');
    const data = await answer.json();
    const text = JSON.stringify(data);

    // The same facts leave the page alone, so a refresh never takes away what he is about to tap —
    // unless a save just landed, whose field now takes the server's form of its value.
    if (text === drawn && !syncAfterSave) {return;}

    syncAfterSave = false;
    drawn = text;
    renderSidebar(data.pages);
    const note = document.getElementById('settings-load-message');

    if (note) {note.textContent = '';}

    draw(data.settings || []);
    showHashTarget();
  } catch {
    drawn = null;
    const note = document.getElementById('settings-load-message');

    if (note) {note.textContent = 'Could not load the settings.';}
  }
}

const reloadAfterAction = keepFresh(loadSettings, 15);
