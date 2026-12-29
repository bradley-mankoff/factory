// The Chains screen: every role with its models in order, each at its thinking level, and
// the editing of one role at a time — add a model found by typing part of its name, remove
// one, move one up or down, change a thinking level, and save. A save carries what the role
// held when the page opened (or as last saved), so a role changed elsewhere since is never
// saved over: the server answers with what is there now, and the screen shows that instead.
// An entry taking turns between several logins, or with the fast switch on, says so in
// words; moving it or changing its thinking level keeps both, and choosing another model
// for it clears both. The page is loaded once and never redrawn on a timer: a refresh
// would take the person's thumb edits away, and a save is how a change reaches the page.
// While a role's save is on its way, every control of that role is disabled and the page
// says it is saving, so no edit can be made during a save to lose or to save over a change
// made elsewhere — and a second tap on Save sends nothing, instead of letting it replace
// the first save's words with a stale refusal. The controls work again when the answer comes,
// whatever it is, and other roles stay editable throughout. A save touches only the role
// it saved: edits and messages standing on every other role are left as they are.

const ACTION_KEY = "__HUB_ACTION_KEY__";

// What the screen holds: the Chains as last read or saved (`savedByRole`, which a save
// sends back as what the role held), the person's edits beside it (`editedByRole`), the
// offered models and thinking levels sent once for the whole page, and each role's last
// server sentence.
let offeredModels = [];
let thinkingLevels = [];
let savedByRole = new Map();
let editedByRole = new Map();
const roleMessages = new Map();
const roleMessageKinds = new Map();
let roleParts = new Map();
let goneRoles = new Set();
let roleLabels = new Map();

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

function adoptRole(role) {
  if (typeof role.label === 'string' && role.label) {roleLabels.set(role.name, role.label);}

  const entries = (Array.isArray(role.entries) ? role.entries : []).map((entry) => ({...plainEntry(entry), unavailable: entry.unavailable === true}));
  savedByRole.set(role.name, entries.map(plainEntry));
  editedByRole.set(role.name, entries);
}

function adoptChains(chains) {
  adoptOffered(chains);
  savedByRole = new Map();
  editedByRole = new Map();
  goneRoles = new Set();
  roleLabels = new Map();

  for (const role of Array.isArray(chains.roles) ? chains.roles : []) {
    if (!role || typeof role.name !== 'string') {continue;}

    adoptRole(role);
  }
}

// One role as a save left it — saved, or changed elsewhere and handed back — beside the
// edits standing on every other role, which a save never touches and never falls back to
// re-adopting wholesale: saving one role must not throw away unsaved work on another, nor
// the refusal sentence standing beside it. No edit can stand from during the wait, because
// the role's controls were disabled while its save was on its way, so the role simply takes
// what the file now holds. A role the answer no longer lists left the Chains file while
// the page was open (a /chains --holistic editor can delete one); only that role changes,
// to saying so where it stood. Returns whether the role still stands in the answer.
function adoptSavedRole(chains, roleName) {
  adoptOffered(chains);

  const role = Array.isArray(chains.roles) ? chains.roles.find((each) => each && each.name === roleName) : undefined;

  if (!role) {
    goneRoles.add(roleName);
    savedByRole.set(roleName, []);
    editedByRole.set(roleName, []);

    return false;
  }

  goneRoles.delete(roleName);
  adoptRole(role);

  return true;
}

function defaultThinking(roleName) {
  const saved = savedByRole.get(roleName) || [];

  if (saved.length && saved[0].thinking) {return saved[0].thinking;}

  return thinkingLevels.includes('high') ? 'high' : (thinkingLevels[0] || '');
}

function drawMatches(entry, roleName, matches, queries) {
  matches.textContent = '';
  const query = String(queries.get(entry) || '').trim().toLowerCase();

  if (!query) {return;}

  // Several hundred models are offered; typing part of a name narrows them, and the
  // first matches stand as buttons a thumb can tap. The list is capped so a short
  // fragment never puts hundreds of buttons under the thumb.
  const matching = offeredModels.filter((model) => model.toLowerCase().includes(query));
  const found = matching.slice(0, 20);

  for (const model of found) {
    matches.append(makeButton(model, () => {
      // Choosing another model clears the logins it took turns between and its fast
      // switch: both belonged to the model replaced, and changing them stays with
      // /chains --holistic. Choosing the model it already holds changes nothing, so
      // its logins and its fast switch stand. Moving the entry or changing its thinking
      // level keeps them either way.
      const replaced = entry.model !== model;
      entry.model = model;

      if (replaced) {
        entry.seats = [];
        entry.fast = false;
        entry.unavailable = false;
      }

      clearRoleMessage(roleName);
      queries.set(entry, '');
      rerenderRole(roleName);
    }));
  }

  if (matching.length > found.length) {
    matches.append(makeElement('div', 'chain-more', 'More models match. Keep typing to narrow the list.'));
  }
}

function rerenderRole(roleName) {
  const parts = roleParts.get(roleName);

  if (!parts) {return;}

  drawRoleEntries(roleName, parts);
}

function drawRoleEntries(roleName, parts) {
  const {entriesBox} = parts;
  entriesBox.textContent = '';

  // A role that left the Chains file while the page was open says so where it stood,
  // with nothing to add or save into it here: roles are not added on this page.
  if (goneRoles.has(roleName)) {
    entriesBox.append(makeElement('p', 'chain-note', 'This role is no longer in the Chains file.'));

    if (parts.actions) {parts.actions.hidden = true;}

    return;
  }

  if (parts.actions) {parts.actions.hidden = false;}

  const entries = editedByRole.get(roleName) || [];

  if (!entries.length) {
    entriesBox.append(makeElement('p', 'chain-empty', 'No models yet.'));
  }

  entries.forEach((entry, place) => {
    const row = makeElement('div', 'chain-entry ' + (place === 0 ? 'chain-entry-first' : 'chain-entry-later') + (entry.unavailable ? ' chain-entry-unavailable' : entry.model ? '' : ' chain-entry-empty'));
    // A model nobody has chosen yet — an entry just added — reads as that, never as a
    // finished entry: saving it as it stands is refused until a model is picked.
    row.append(makeElement('div', 'chain-model' + (entry.unavailable ? ' chain-model-unavailable' : '') + (entry.model ? '' : ' chain-model-empty'), entry.model || 'No model chosen yet.'));

    if (entry.unavailable) {
      row.append(makeElement('div', 'chain-note chain-unavailable', 'This model can no longer be used on this Mac.'));
    }

    if (Array.isArray(entry.seats) && entry.seats.length > 1) {
      row.append(makeElement('div', 'chain-note', 'Takes turns between several logins: ' + entry.seats.join(', ')));
    }

    if (entry.fast) {
      row.append(makeElement('div', 'chain-note', 'Fast switch on.'));
    }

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
      clearRoleMessage(roleName);
    };

    thinkingLabel.append(makeElement('span', 'chain-thinking-name', 'Thinking'));
    thinkingLabel.append(select);
    row.append(thinkingLabel);

    // Finding a model by typing part of its name: the matches redraw alone, so the
    // box being typed in keeps its words and its keyboard.
    const queries = new Map();
    const find = document.createElement('input');
    find.className = 'chain-find';
    find.setAttribute('type', 'search');
    find.setAttribute('placeholder', 'Find a model');
    find.setAttribute('aria-label', 'Find a model to replace ' + (entry.model || 'the new model'));
    const matches = makeElement('div', 'chain-matches');
    find.oninput = () => {
      queries.set(entry, find.value);
      drawMatches(entry, roleName, matches, queries);
    };

    row.append(find);
    row.append(matches);

    const actions = makeElement('div', 'chain-entry-actions');

    const move = (step) => () => {
      const entriesNow = editedByRole.get(roleName) || [];
      const at = entriesNow.indexOf(entry);
      const to = at + step;

      if (at < 0 || to < 0 || to >= entriesNow.length) {return;}

      entriesNow.splice(at, 1);
      entriesNow.splice(to, 0, entry);
      clearRoleMessage(roleName);
      drawRoleEntries(roleName, parts);
    };

    // A move button stands only where a move exists: a dead button a thumb can tap
    // to no effect is worse than none, on the first entry's up and the last's down.
    if (place > 0) {actions.append(makeButton('Move up', move(-1), 'Move ' + entry.model + ' up'));}

    if (place < entries.length - 1) {actions.append(makeButton('Move down', move(1), 'Move ' + entry.model + ' down'));}

    actions.append(makeButton('Remove', () => {
      const entriesNow = editedByRole.get(roleName) || [];
      const at = entriesNow.indexOf(entry);

      if (at >= 0) {entriesNow.splice(at, 1);}

      clearRoleMessage(roleName);
      drawRoleEntries(roleName, parts);
    }));
    row.append(actions);
    entriesBox.append(row);
  });
}

function drawChains() {
  const container = document.getElementById('chains');

  if (!container) {return;}

  container.textContent = '';
  roleParts = new Map();

  if (!offeredModels.length) {
    container.append(makeElement('p', 'chain-note', 'No models to choose from are shown right now, so no model can be added.'));
  }

  for (const roleName of editedByRole.keys()) {
    const section = makeElement('section', 'chain-role');
    section.append(makeElement('h2', 'chain-role-name', roleLabels.get(roleName) || roleName));
    const entriesBox = makeElement('div', 'chain-entries');
    section.append(entriesBox);
    const messageKind = roleMessageKinds.get(roleName) || '';
    const message = makeElement('div', 'chain-message' + (messageKind ? ' chain-message-' + messageKind : ''), roleMessages.get(roleName) || '');
    section.append(message);
    const actions = makeElement('div', 'chain-role-actions');
    actions.append(makeButton('Add model', () => {
      const entries = editedByRole.get(roleName) || [];
      entries.push({model: '', thinking: defaultThinking(roleName), seats: [], fast: false, unavailable: false});
      editedByRole.set(roleName, entries);
      clearRoleMessage(roleName);
      drawRoleEntries(roleName, roleParts.get(roleName));
    }));
    actions.append(makeButton('Save', () => saveRole(roleName)));
    section.append(actions);
    container.append(section);
    const parts = {section, entriesBox, message, actions};
    roleParts.set(roleName, parts);
    drawRoleEntries(roleName, parts);
  }
}

// Every control standing in a role's section — its Add model and Save buttons, each
// entry's thinking choice, finder, open model matches and move and remove buttons —
// disabled while its save is on its way, and working again whatever the answer. Walking
// the section as it stands catches matches opened before the save. Another role's
// section is never walked.
function setRoleSaving(roleName, saving) {
  const parts = roleParts.get(roleName);

  if (!parts) {return;}

  const visit = (element) => {
    if (['BUTTON', 'SELECT', 'INPUT'].includes(element.tagName)) {element.disabled = saving;}

    for (const kid of element.children || []) {visit(kid);}
  };

  visit(parts.section);

  if (saving) {
    parts.message.className = 'chain-message chain-message-saving';
    parts.message.textContent = 'Saving\u2026';
  }
}

// A role's own server sentence goes when he edits that role again, whether it reported a
// save or a refusal: after the edit it no longer describes what stands, and a saved sentence
// left standing would let him leave believing unsaved edits were saved.
function clearRoleMessage(roleName) {
  setRoleMessage(roleName, '', '');
}

// One role's server sentence, in its kind's colour: saved, refused, or none standing.
function setRoleMessage(roleName, words, kind) {
  roleMessages.set(roleName, words);
  roleMessageKinds.set(roleName, kind);

  const parts = roleParts.get(roleName);

  if (parts) {
    parts.message.className = 'chain-message' + (kind ? ' chain-message-' + kind : '');
    parts.message.textContent = words;
  }
}

async function saveRole(roleName) {
  const sentEntries = (editedByRole.get(roleName) || []).map(plainEntry);

  setRoleSaving(roleName, true);

  try {
    const answer = await fetch(pagePrefix() + 'save', {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'X-Hub-Key': ACTION_KEY},
      body: JSON.stringify({
        role: roleName,
        expected: (savedByRole.get(roleName) || []).map(plainEntry),
        entries: sentEntries,
      }),
    });

    const data = await answer.json().catch(() => ({}));

    // A save the server answers with the Chains as they now stand — a saved role, or
    // a role that changed elsewhere — adopts only that role from them and redraws only
    // it, so unsaved edits and messages on every other role stand untouched. A refusal
    // with no document beside it keeps this role's edits standing likewise. A role the
    // answer no longer lists is gone from the file: the sentence where it stood says
    // so, and no server sentence stands beside it claiming to show what the file holds.
    if (data && data.chains && typeof data.chains === 'object') {
      const stands = adoptSavedRole(data.chains, roleName);
      rerenderRole(roleName);
      setRoleMessage(roleName, stands ? (data.message || '') : '', stands ? (answer.ok ? 'saved' : 'refused') : '');
    } else {
      setRoleMessage(roleName, (data && data.message) || 'Chains could not be saved right now.', 'refused');
    }
  } catch {
    setRoleMessage(roleName, 'Chains could not be saved right now.', 'refused');
  } finally {
    setRoleSaving(roleName, false);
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

// Started through a plain function, as the other screens start theirs: this script is
// served as a classic script, where a top-level await is not available to it.
function startChainsPage() {
  void loadChains();
}

startChainsPage();
