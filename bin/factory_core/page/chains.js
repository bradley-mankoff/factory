// The Chains screen: a folded list to read first, with one role open to edit at a time.
// A tap folds the clean role that was open, never one with unsaved changes, and a role's
// address (chains/#<role>) opens it. The finder for a model shows only after a tap on
// its name; Save and Undo changes stand only while the role differs from what is saved.
// A save carries what the role held when the page opened (or as last saved), so a role
// changed elsewhere since is never saved over. While a save is on its way its controls
// are disabled, so no edit can be made during the wait and a second tap sends nothing,
// and the page never redraws on a timer, which would take thumb edits away.

// One place per role (`roles`): what it held as last read or saved (`saved`, sent back
// with a save as what the role held), the person's edits (`entries`), its plain name,
// whether it left the file or stands open, its last server sentence, and its section's
// parts. An entry's `finding` and `focus` flags are its finder's, and are never sent.
let offeredModels = [];
let thinkingLevels = [];
let roles = new Map();

function plainEntry(entry) {
  return {
    model: entry && typeof entry.model === 'string' ? entry.model : '',
    thinking: entry && typeof entry.thinking === 'string' ? entry.thinking : '',
    seats: entry && Array.isArray(entry.seats) ? entry.seats.filter((seat) => typeof seat === 'string') : [],
    fast: Boolean(entry && entry.fast === true),
  };
}

function adoptOffered(chains) {
  if (Array.isArray(chains.models)) {offeredModels = chains.models.filter((model) => typeof model === 'string');}

  if (Array.isArray(chains.thinking)) {thinkingLevels = chains.thinking.filter((level) => typeof level === 'string');}
}

function adoptRole(role, data) {
  if (typeof data.label === 'string' && data.label) {role.label = data.label;}

  const entries = (Array.isArray(data.entries) ? data.entries : []).map((entry) => ({...plainEntry(entry), unavailable: entry.unavailable === true}));
  role.saved = entries;
  role.entries = entries.map((entry) => ({...entry}));
  role.gone = false;
}

function adoptChains(chains) {
  adoptOffered(chains);
  roles = new Map();

  for (const data of Array.isArray(chains.roles) ? chains.roles : []) {
    if (!data || typeof data.name !== 'string') {continue;}

    const role = {name: data.name, label: data.name, saved: [], entries: [], gone: false, open: false, message: {words: '', kind: ''}, parts: null};
    roles.set(role.name, role);
    adoptRole(role, data);
  }
}

// One role as a save left it; every other role's edits stand untouched.
function adoptSavedRole(chains, role) {
  adoptOffered(chains);
  const data = Array.isArray(chains.roles) ? chains.roles.find((each) => each && each.name === role.name) : undefined;

  if (!data) {
    role.gone = true; role.saved = []; role.entries = [];

    return false;
  }

  adoptRole(role, data);

  return true;
}

function defaultThinking(role) {
  return role.saved[0]?.thinking || (thinkingLevels.includes('high') ? 'high' : (thinkingLevels[0] || ''));
}

// Whether edits differ from saved, in plain entries only, so an unusable mark cannot make a clean role dirty.
function roleDirty(role) {
  return JSON.stringify(role.saved.map(plainEntry)) !== JSON.stringify(role.entries.map(plainEntry));
}

function drawMatches(entry, role, matches, typed) {
  matches.textContent = '';
  const query = String(typed || '').trim().toLowerCase();

  if (!query) {return;}

  // Capped so a short fragment never puts hundreds of buttons under the thumb.
  const matching = offeredModels.filter((model) => model.toLowerCase().includes(query));
  const found = matching.slice(0, 20);

  for (const model of found) {
    matches.append(makeButton(model, () => {
      // Another model clears its logins and fast switch; the one it holds keeps both.
      const replaced = entry.model !== model;
      entry.model = model;

      if (replaced) {entry.seats = []; entry.fast = false; entry.unavailable = false;}

      entry.finding = false;
      changed(role);
    }));
  }

  if (matching.length > found.length) {
    matches.append(makeElement('div', 'chain-more', 'More models match. Keep typing to narrow the list.'));
  }
}

// An edit: the last server sentence no longer describes what stands, and the role redraws.
function changed(role) {
  setRoleMessage(role, '', '');
  rerenderRole(role);
}

function rerenderRole(role) {
  if (!role.parts) {return;}

  drawRoleEntries(role);
  refreshRole(role);
}

// Opening folds the clean role that was open, never one with unsaved changes; a tap
// on the open role itself folds it either way, with its edits standing.
function toggleRole(role) {
  if (role.open) {setRoleOpen(role, false);}
  else {
    for (const other of roles.values()) {
      if (other.open && !roleDirty(other)) {setRoleOpen(other, false);}
    }

    setRoleOpen(role, true);
  }
}

function setRoleOpen(role, open) {
  role.open = open;

  if (role.parts) {
    role.parts.fold.setAttribute('aria-expanded', open ? 'true' : 'false');
    role.parts.body.hidden = !open;
  }
}

function undoRole(role) {
  // Copies of what was saved, mark included, so editing them never writes into it.
  role.entries = role.saved.map((entry) => ({...entry}));
  changed(role);
}

function drawRoleEntries(role) {
  const {entriesBox} = role.parts;
  entriesBox.textContent = '';

  // A role that left the Chains file while the page was open says so where it stood.
  if (role.gone) {
    entriesBox.append(makeElement('p', 'chain-note', 'This role is no longer in the Chains file.'));

    return;
  }

  if (!role.entries.length) {entriesBox.append(makeElement('p', 'chain-empty', 'No models yet.'));}

  role.entries.forEach((entry, place) => {
    const row = makeElement('div', 'chain-entry ' + (place === 0 ? 'chain-entry-first' : 'chain-entry-later') + (entry.unavailable ? ' chain-entry-unavailable' : entry.model ? '' : ' chain-entry-empty'));
    // Hidden until the model's name is tapped; matches redraw alone, so the box keeps its keyboard.
    const findBox = makeElement('div', 'chain-find-box');
    const find = document.createElement('input');
    const matches = makeElement('div', 'chain-matches');
    find.className = 'chain-find';
    find.setAttribute('type', 'search');
    find.setAttribute('placeholder', 'Find a model');
    find.setAttribute('aria-label', 'Find a model to replace ' + (entry.model || 'the new model'));
    findBox.hidden = !entry.finding;
    findBox.append(find, matches);
    find.oninput = () => {drawMatches(entry, role, matches, find.value);};

    // The model's name is the tap that shows its finder, and reads "No model chosen yet." until a model is chosen.
    const modelButton = makeButton(entry.model || 'No model chosen yet.', () => {
      entry.finding = !entry.finding;
      findBox.hidden = !entry.finding;

      if (entry.finding) {find.focus();}
    }, entry.model ? 'Find a model to replace ' + entry.model : 'Find a model for this entry');

    modelButton.className = 'chain-model' + (entry.unavailable ? ' chain-model-unavailable' : '') + (entry.model ? '' : ' chain-model-empty');
    const thinkingLabel = makeElement('div', 'chain-thinking');
    const select = document.createElement('select');
    select.setAttribute('aria-label', 'Thinking level for ' + (entry.model || 'a new model'));
    const levels = thinkingLevels.includes(entry.thinking) ? thinkingLevels : [...thinkingLevels, entry.thinking].filter(Boolean);

    for (const level of levels) {
      const option = document.createElement('option');
      option.value = level;
      option.textContent = level;
      select.append(option);
    }

    select.value = entry.thinking;
    select.onchange = () => {
      entry.thinking = select.value;
      setRoleMessage(role, '', '');
      refreshRole(role);
    };

    thinkingLabel.append(makeElement('span', 'chain-thinking-name', 'Thinking'), select);
    const top = makeElement('div', 'chain-entry-top');
    top.append(modelButton, thinkingLabel);
    row.append(top);

    if (entry.unavailable) {row.append(makeElement('div', 'chain-note chain-unavailable', 'This model can no longer be used on this Mac.'));}

    if (Array.isArray(entry.seats) && entry.seats.length > 1) {row.append(makeElement('div', 'chain-note', 'Takes turns between several logins: ' + entry.seats.join(', ')));}

    if (entry.fast) {row.append(makeElement('div', 'chain-note', 'Fast switch on.'));}

    row.append(findBox);
    const actions = makeElement('div', 'chain-entry-actions');

    // Every order change redraws, so `place` is current; a button stands only where valid.
    const moveTo = (to) => () => {
      const [moved] = role.entries.splice(place, 1);

      if (to >= 0) {role.entries.splice(to, 0, moved);}

      changed(role);
    };

    if (place > 0) {actions.append(makeButton('Move up', moveTo(place - 1), 'Move ' + entry.model + ' up'));}

    if (place < role.entries.length - 1) {actions.append(makeButton('Move down', moveTo(place + 1), 'Move ' + entry.model + ' down'));}

    actions.append(makeButton('Remove', moveTo(-1)));
    row.append(actions);
    entriesBox.append(row);

    if (entry.focus) {entry.focus = false; find.focus();}
  });
}

// The folded row and Save/Undo, updated without redrawing entries, so a thinking
// change keeps the person's place.
function refreshRole(role) {
  const parts = role.parts;

  if (!parts) {return;}

  parts.summary.textContent = '';
  const first = role.entries[0];
  const unusable = role.entries.filter((entry) => entry.unavailable).length;
  let words = 'No models yet';

  if (role.gone) {words = 'No longer in the Chains file';}
  else if (first && !first.model) {words = 'No model chosen yet';}
  else if (first) {
    // The model's own name stays whole beside its level, so a narrow row breaks after the provider.
    const own = first.model.lastIndexOf('/') + 1;
    const name = makeElement('span', 'chain-summary-name');
    name.append(makeElement('span', 'chain-summary-model', first.model.slice(own)), makeElement('span', '', ' · ' + first.thinking));
    parts.summary.append(makeElement('span', 'chain-summary-model', first.model.slice(0, own)), name);
    words = role.entries.length > 1 ? ` · ${role.entries.length - 1} more` : '';
  }

  parts.summary.append(makeElement('span', '', words));

  if (unusable) {parts.summary.append(makeElement('span', 'chain-summary-unavailable', ` · ${unusable} unavailable`));}

  const dirty = roleDirty(role);
  parts.dirty.hidden = !dirty;
  parts.saveButton.hidden = !dirty;
  parts.undoButton.hidden = !dirty;
  parts.actions.hidden = role.gone;
}

function drawChains() {
  const container = document.getElementById('chains');

  if (!container) {return;}

  container.textContent = '';

  if (!offeredModels.length) {
    container.append(makeElement('p', 'chain-note', 'No models to choose from are shown right now, so no model can be added.'));
  }

  for (const role of roles.values()) {
    const section = makeElement('section', 'chain-role');
    section.setAttribute('id', role.name);
    const fold = makeButton('', () => toggleRole(role));
    fold.className = 'fold chain-fold';
    const summary = makeElement('span', 'chain-summary');
    const dirty = makeElement('span', 'chain-dirty', 'Unsaved changes');
    fold.append(makeElement('span', 'chain-role-name', role.label), summary, dirty);
    const body = makeElement('div', 'chain-role-body');
    const entriesBox = makeElement('div', 'chain-entries');
    const message = makeElement('div', 'chain-message' + (role.message.kind ? ' chain-message-' + role.message.kind : ''), role.message.words);
    const actions = makeElement('div', 'chain-role-actions');
    const saveButton = makeButton('Save', () => saveRole(role));
    saveButton.className = 'chain-save';
    const undoButton = makeButton('Undo changes', () => undoRole(role));
    undoButton.className = 'chain-undo';
    actions.append(makeButton('Add model', () => {
      const entry = {model: '', thinking: defaultThinking(role), seats: [], fast: false, unavailable: false, finding: true, focus: true};
      role.entries.push(entry);
      changed(role);
    }), saveButton, undoButton);
    body.append(entriesBox, message, actions);
    section.append(fold, body);
    container.append(section);
    role.parts = {section, fold, body, entriesBox, message, actions, saveButton, undoButton, summary, dirty};
    setRoleOpen(role, role.open);
    rerenderRole(role);
  }

  openHashRole();
}

// chains/#<role> opens that role and scrolls to it; an unknown name leaves all folded.
function openHashRole() {
  const role = roles.get(location.hash.slice(1));

  if (!role) {return;}

  for (const other of roles.values()) {setRoleOpen(other, other === role);}

  role.parts.section.scrollIntoView();
}

// Every control in a role's section disabled while its save is on its way, and working
// again whatever the answer. Walking the section catches matches opened before the save.
function setRoleSaving(role, saving) {
  if (!role.parts) {return;}

  const visit = (element) => {
    if (['BUTTON', 'SELECT', 'INPUT'].includes(element.tagName)) {element.disabled = saving;}

    for (const kid of element.children || []) {visit(kid);}
  };

  visit(role.parts.section);

  if (saving) {
    role.parts.message.className = 'chain-message chain-message-saving';
    role.parts.message.textContent = 'Saving\u2026';
  }
}

// One role's server sentence, in its kind's colour: saved, refused, or none standing.
function setRoleMessage(role, words, kind) {
  role.message = {words, kind};

  if (role.parts) {
    role.parts.message.className = 'chain-message' + (kind ? ' chain-message-' + kind : '');
    role.parts.message.textContent = words;
  }
}

async function saveRole(role) {
  setRoleSaving(role, true);

  try {
    const answer = await fetch(pagePrefix() + 'save', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Hub-Key': ACTION_KEY},
      body: JSON.stringify({role: role.name, expected: role.saved.map(plainEntry), entries: role.entries.map(plainEntry)}),
    });

    const data = await answer.json().catch(() => ({}));

    // Adopt only this role from an answer carrying the Chains, so other roles' edits
    // and messages stand; a refusal without one keeps this role's edits standing.
    if (data && data.chains && typeof data.chains === 'object') {
      const stands = adoptSavedRole(data.chains, role);
      rerenderRole(role);
      setRoleMessage(role, stands ? (data.message || '') : '', stands ? (answer.ok ? 'saved' : 'refused') : '');
    } else {
      setRoleMessage(role, (data && data.message) || 'Chains could not be saved right now.', 'refused');
    }
  } catch {
    setRoleMessage(role, 'Chains could not be saved right now.', 'refused');
  } finally {
    setRoleSaving(role, false);
  }
}

function showUnavailable(message) {
  const container = document.getElementById('chains');

  if (container) {container.textContent = message || 'Chains are not available right now.';}
}

async function loadChains() {
  try {
    const answer = await fetch(pagePrefix() + 'data.json');
    const data = await answer.json();
    renderSidebar(data.pages);

    if (!data.chains) {
      showUnavailable(data.message);

      return;
    }

    adoptChains(data.chains);
    drawChains();
  } catch {
    showUnavailable();
  }
}

// A plain function, as the other screens start theirs: no top-level await in a classic script.
function startChainsPage() {
  void loadChains();
}

startChainsPage();
