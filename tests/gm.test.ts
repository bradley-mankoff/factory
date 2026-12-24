import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

import { makeMac, squashProfile } from "./fixtures/install-mac.ts";
import { loadedSkillPaths, writePackage, writeSkill } from "./fixtures/manager-skills.ts";
import { scratchDir } from "./fixtures/scratch.ts";

// The seam is the gm command, run with stand-ins for pi and herdr on PATH. The stand-ins
// write down what the launcher asked them to do; the tests read that instead of looking
// inside the launcher. Prior art: tests/pm.test.ts.
const repoRoot = path.resolve(import.meta.dirname, "..");

type Launch = {
  cwd: string;
  pid: string;
  args: Array<string>;
  env: Record<string, string>;
};

function readLaunch(capture: string): Launch {
  const launch: Launch = { cwd: "", pid: "", args: [], env: {} };

  for (const line of fs.readFileSync(capture, "utf8").split("\n")) {
    if (line.startsWith("cwd=")) {
      launch.cwd = line.slice("cwd=".length);
    } else if (line.startsWith("pid=")) {
      launch.pid = line.slice("pid=".length);
    } else if (line.startsWith("arg=")) {
      launch.args.push(line.slice("arg=".length));
    } else if (line.startsWith("env.")) {
      const [key, ...rest] = line.slice("env.".length).split("=");
      launch.env[key] = rest.join("=");
    }
  }

  return launch;
}

function makeHarness(options: { gmModel?: string | null; omitFolderLines?: boolean; chains?: Record<string, Array<{ model: string; thinking: string }>> } = {}) {
  const root = scratchDir("factory-gm-");
  const home = path.join(root, "home");
  const repo = path.join(root, "repo");
  const projects = path.join(root, "projects");
  const bin = path.join(root, "bin");
  const herdrLog = path.join(root, "herdr.log");
  fs.mkdirSync(path.join(home, ".config", "factory"), { recursive: true });
  fs.mkdirSync(path.join(home, ".pi", "agent"), { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(projects, { recursive: true });
  execFileSync("git", ["init", "-q", "-b", "main", repo]);

  // The GM's own model by default in this harness; null leaves GM_MODEL out, so the
  // launcher's own default (chain/gm) is what the test proves.
  const gmModel = options.gmModel === undefined ? "test-provider/gm-model" : options.gmModel;
  fs.writeFileSync(
    path.join(home, ".config", "factory", "profile"),
    [
      "# Settings the test chose, not the Factory's defaults.",
      "PM_MODEL=test-provider/chosen-model",
      ...(gmModel ? [`GM_MODEL=${gmModel}`] : []),
      `PROJECTS_DIR=${projects}`,
      ...(options.omitFolderLines ? [] : ["LIBRARY=$HOME/.local/share/factory/archon/workflows", "ARCHON_HOME=$HOME/.local/share/factory/archon"]),
    ].join("\n") + "\n",
  );

  if (options.chains) {
    fs.writeFileSync(
      path.join(home, ".config", "factory", "chains.json"),
      `${JSON.stringify(options.chains, null, 2)}\n`,
    );
  }

  const pi = path.join(bin, "pi");
  fs.writeFileSync(
    pi,
    `#!/bin/sh
{
  printf 'pid=%s\\n' "$$"
  printf 'cwd=%s\\n' "$PWD"
  printf 'env.PI_CODING_AGENT_DIR=%s\\n' "\${PI_CODING_AGENT_DIR-<unset>}"
  printf 'env.PI_CODING_AGENT_SESSION_DIR=%s\\n' "\${PI_CODING_AGENT_SESSION_DIR-<unset>}"
  printf 'env.PI_CHAINS_FILE=%s\\n' "\${PI_CHAINS_FILE-<unset>}"
  printf 'env.PI_SKIP_VERSION_CHECK=%s\\n' "\${PI_SKIP_VERSION_CHECK-<unset>}"
  printf 'env.FACTORY_PM_AGENT=%s\\n' "\${FACTORY_PM_AGENT-<unset>}"
  printf 'env.LIBRARY=%s\\n' "\${LIBRARY-<unset>}"
  printf 'env.ARCHON_HOME=%s\\n' "\${ARCHON_HOME-<unset>}"
  printf 'env.FACTORY_EM_EPIC=%s\\n' "\${FACTORY_EM_EPIC-<unset>}"
  printf 'env.FACTORY_NOTICES_FILE=%s\\n' "\${FACTORY_NOTICES_FILE-<unset>}"
  printf 'env.FACTORY_ACCUMULATED_FILE=%s\\n' "\${FACTORY_ACCUMULATED_FILE-<unset>}"
  printf 'env.BEADS_BOARD_PORT=%s\\n' "\${BEADS_BOARD_PORT-<unset>}"
  printf 'env.PI_HERDR_DING_HOLD_COMMAND=%s\\n' "\${PI_HERDR_DING_HOLD_COMMAND-<unset>}"
  for arg in "$@"; do printf 'arg=%s\\n' "$arg"; done
} > "$CAPTURE"
exit 0
`,
  );
  const herdr = path.join(bin, "herdr");
  fs.writeFileSync(
    herdr,
    `#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_LOG"
case "$1 $2" in
  "pane list")
    [ "\${HERDR_LIST_EXIT:-0}" = 0 ] || exit "\${HERDR_LIST_EXIT:-1}"
    printf '{"result":{"panes":%s}}\\n' "\${HERDR_PANES:-[]}"
    ;;
esac
exit 0
`,
  );
  fs.chmodSync(pi, 0o755);
  fs.chmodSync(herdr, 0o755);

  const baseEnv: NodeJS.ProcessEnv = { ...process.env };

  for (const key of Object.keys(baseEnv)) {
    if (key.startsWith("HERDR_")) {
      delete baseEnv[key];
    }
  }

  delete baseEnv.FACTORY_CHECK;
  delete baseEnv.WORKSPACE;
  delete baseEnv.FACTORY_PM_BRANCH;
  delete baseEnv.FACTORY_NOTICES_FILE;
  delete baseEnv.FACTORY_ACCUMULATED_FILE;
  // The calling shell's live Archon home and Epic Manager identity are a
  // Manager's launch settings, not this test's: the child carries the scratch
  // Archon home below and no inherited Epic (fac-as77.41.1).
  delete baseEnv.FACTORY_EM_EPIC;
  delete baseEnv.ARCHON_HOME;
  delete baseEnv.PM_MODEL;
  delete baseEnv.GM_MODEL;
  delete baseEnv.PI_HERDR_DING_HOLD_COMMAND;
  let count = 0;

  function childEnv(extraEnv: Record<string, string> = {}): NodeJS.ProcessEnv {
    return {
      ...baseEnv,
      HOME: home,
      PATH: `${bin}:${process.env.PATH}`,
      HERDR_LOG: herdrLog,
      // The scratch Archon home inside the test's temporary HOME, matching the
      // Profile's: a Profile naming another home overwrites it as gm reads the
      // Profile, and one naming none leaves this scratch one standing, never
      // the calling shell's live home (fac-as77.41.1).
      ARCHON_HOME: path.join(home, ".local", "share", "factory", "archon"),
      PI_CODING_AGENT_DIR: "/inherited/not-the-managers-pi",
      FACTORY_DEMOS: "/inherited/demos",
      FACTORY_NOTICES_FILE: "/inherited/notices.md",
      FACTORY_ACCUMULATED_FILE: "/inherited/accumulated",
      GM_MODEL: "/inherited/gm-model",
      ...extraEnv,
    };
  }

  type RunOptions = {
    env?: Record<string, string>;
    cwd?: string;
    args?: Array<string>;
  };

  function run(file: string, { env = {}, cwd = repo, args = [] }: RunOptions = {}) {
    const capture = path.join(root, `capture-${++count}`);

    const result = spawnSync(file, args, {
      cwd,
      encoding: "utf8",
      env: childEnv({ CAPTURE: capture, ...env }),
    });

    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      capture,
    };
  }

  return { root, home, repo, projects, bin, herdrLog, childEnv, run, readLaunch };
}

// The pi invocation every fresh start makes: the GM's model (GM_MODEL in this harness)
// with the shared file, the GM's file and the glossary appended, in the Bead's words.
function expectedArgs(model = "test-provider/gm-model"): Array<string> {
  return [
    "--model",
    model,
    "--append-system-prompt",
    path.join(repoRoot, "project-manager", "shared.md"),
    "--append-system-prompt",
    path.join(repoRoot, "project-manager", "gm.md"),
    "--append-system-prompt",
    path.join(repoRoot, "GLOSSARY.md"),
    "--no-skills",
  ];
}

/** Every skill a Manager can load, by the name pi loads it under: the Factory's ten and Archon's archon-cli. */
const everyManagerSkill = [
  "archon-cli",
  "codebase-design",
  "gm-council",
  "grilling",
  "record-demo",
  "report-factory-fault",
  "setup",
  "tdd",
  "to-beads",
  "to-spec",
  "wayfinder",
];

/** A scratch Factory folder holding the files gm reads and a Managers' pi folder whose skills/
 * holds every skill a Manager can load, so a start runs from the scratch folder and nothing is
 * written into the real checkout (fac-as77.31.2). */
function scratchFactory(h: ReturnType<typeof makeHarness>): string {
  const factory = path.join(h.root, "factory-copy");

  for (const file of ["GLOSSARY.md", "bin/manager-skills", "bin/pm-find-manager", "project-manager/gm", "project-manager/gm.md", "project-manager/shared.md", "project-manager/skill-args.sh"]) {
    const source = path.join(repoRoot, file);
    const copy = path.join(factory, file);
    fs.mkdirSync(path.dirname(copy), { recursive: true });
    fs.copyFileSync(source, copy);
    fs.chmodSync(copy, fs.statSync(source).mode);
  }

  for (const name of everyManagerSkill) {
    const dir = path.join(factory, "pm-agent", "skills", name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), `---\nname: ${name}\n---\n`);
  }

  return factory;
}

// The link install makes, so the person types gm on PATH instead of its file.
function linkGm(h: { bin: string }): void {
  fs.symlinkSync(path.join(repoRoot, "project-manager", "gm"), path.join(h.bin, "gm"));
}

void test("gm typed inside a scratch project starts pi in the Profile's projects folder, not the project", () => {
  const h = makeHarness();

  const result = h.run(path.join(repoRoot, "project-manager", "gm"), {
    cwd: h.repo,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.equal(
    fs.realpathSync(h.readLaunch(result.capture).cwd),
    fs.realpathSync(h.projects),
    "pi starts in PROJECTS_DIR even when gm is typed inside a project",
  );
});

void test("a GM start exports the default library and Archon home when the Profile names neither", () => {
  const h = makeHarness({ omitFolderLines: true });

  const result = h.run(path.join(repoRoot, "project-manager", "gm"), {
    cwd: h.repo,
    env: { LIBRARY: "", ARCHON_HOME: "" },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");

  const launch = h.readLaunch(result.capture);

  assert.equal(
    launch.env.LIBRARY,
    path.join(h.home, ".local", "share", "factory", "archon", "workflows"),
    "the library pi is pointed at is the settings list's default, not nothing",
  );
  assert.equal(
    launch.env.ARCHON_HOME,
    path.join(h.home, ".local", "share", "factory", "archon"),
    "Archon's home pi is pointed at is the settings list's default, not nothing",
  );
});

void test("a GM start leaves a pid record naming its pid in the Managers' folder, for an install to read (fac-as77.68.1)", () => {
  const h = makeHarness();
  // Gm names the Managers' folder beside itself, so this test runs a copy of the
  // Factory tree in the harness's scratch folder, the one place its pm-agent folder
  // can stand without other tests' starts writing into the real checkout's.
  const factory = path.join(h.root, "factory");
  const excludedNames = new Set([".git", ".beads", ".code-review-graph", "node_modules", "pm-agent"]);
  fs.cpSync(repoRoot, factory, { recursive: true, filter: (source) => !excludedNames.has(path.basename(source)) });
  fs.mkdirSync(path.join(factory, "pm-agent"), { recursive: true });

  const result = h.run(path.join(factory, "project-manager", "gm"));

  assert.equal(result.status, 0, result.stderr);
  const launch = h.readLaunch(result.capture);
  const record = path.join(factory, "pm-agent", "pids", launch.pid);
  assert.equal(
    fs.readFileSync(record, "utf8").trim(),
    launch.pid,
    "the record names the pid pi runs under, the pid the launcher exec'd with",
  );
});

void test("gm started through a link on PATH starts the Factory's pi in the projects folder", () => {
  const h = makeHarness();
  // The link install makes: ~/.local/bin/gm points at the Factory's own file, and the
  // person types the link's name on PATH. Without resolving the link the launcher would take
  // the link's folder as the Factory folder and load the wrong pi folder and instructions.
  linkGm(h);
  const result = h.run("gm", { cwd: h.repo });

  assert.equal(result.status, 0, result.stderr);
  const launch = h.readLaunch(result.capture);
  assert.equal(
    fs.realpathSync(launch.cwd),
    fs.realpathSync(h.projects),
    "pi starts in PROJECTS_DIR even when gm is reached through its link",
  );
  assert.deepEqual(launch.args, expectedArgs());
  assert.equal(
    launch.env.PI_CODING_AGENT_DIR,
    path.join(repoRoot, "pm-agent"),
    "the link resolves to the Factory's pi folder, not the link's folder",
  );
  assert.equal(launch.env.PI_CHAINS_FILE, path.join(repoRoot, "pm-agent", "chains", "gm.json"));
});

void test("a second gm through a link jumps to the running pane and starts no second pi", () => {
  const h = makeHarness();
  linkGm(h);

  const panes = JSON.stringify([
    { label: "gm", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
  ]);

  const result = h.run("gm", {
    env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.ok(!fs.existsSync(result.capture), "no pi starts when the GM is already running");
  assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
    "pane list",
    "workspace focus w9",
    "tab focus w9:t2",
    "pane close w1:p1",
  ]);
});

void test("the pane is named gm, with the shared file, the GM's file and the glossary, in the Managers' pi folder, and the GM's Notice file", () => {
  const h = makeHarness();

  const result = h.run(path.join(repoRoot, "project-manager", "gm"), {
    cwd: h.repo,
  });

  assert.equal(result.status, 0, result.stderr);
  const launch = h.readLaunch(result.capture);
  assert.deepEqual(launch.args, expectedArgs());
  assert.equal(
    launch.env.PI_CODING_AGENT_DIR,
    path.join(repoRoot, "pm-agent"),
    "the GM loads the Managers' pi folder, never the person's ~/.pi/agent",
  );
  assert.equal(launch.env.FACTORY_PM_AGENT, "gm");
  assert.equal(
    launch.env.FACTORY_NOTICES_FILE,
    path.join(h.home, ".local", "share", "factory", "notices", "gm.md"),
    "the Notice reader the Managers' folder loads reads the GM's Notice file",
  );
  assert.equal(
    launch.env.FACTORY_ACCUMULATED_FILE,
    path.join(h.home, ".local", "share", "factory", "notices", "gm.accumulated"),
    "the GM's second, accumulated file reaches its session, and an inherited one does not",
  );
  assert.equal(
    launch.env.ARCHON_HOME,
    path.join(h.home, ".local", "share", "factory", "archon"),
    "the GM carries the scratch Archon home, never the calling shell's live one",
  );
  assert.equal(launch.env.FACTORY_EM_EPIC, "<unset>", "no inherited Epic Manager identity reaches the GM");
  assert.equal(launch.env.BEADS_BOARD_PORT, "3917");
  assert.equal(launch.env.PI_CHAINS_FILE, path.join(repoRoot, "pm-agent", "chains", "gm.json"));
  assert.equal(launch.env.PI_SKIP_VERSION_CHECK, "1");
});

void test("the GM loads only gm-council, setup and report-factory-fault, and pi discovers no others", () => {
  const h = makeHarness();
  const factory = scratchFactory(h);
  const result = h.run(path.join(factory, "project-manager", "gm"), { cwd: h.repo });

  assert.equal(result.status, 0, result.stderr);
  const launch = h.readLaunch(result.capture);
  assert.ok(launch.args.includes("--no-skills"), "pi discovers no skill the launcher did not name");
  const skillsFolder = path.join(factory, "pm-agent", "skills");
  assert.deepEqual(
    loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
    ["gm-council", "report-factory-fault", "setup"].map((name) => fs.realpathSync(path.join(skillsFolder, name))).sort(),
    "the GM's skills are gm-council and setup, with report-factory-fault, and no other role's skill",
  );
});

void test("the GM still loads a Mac's own skill and the person's shared skills, and no other role's Factory skill from either folder", () => {
  const h = makeHarness();
  const factory = scratchFactory(h);
  const ownSkill = path.join(factory, "pm-agent", "skills", "my-skill");
  fs.mkdirSync(ownSkill, { recursive: true });
  fs.writeFileSync(path.join(ownSkill, "SKILL.md"), "---\nname: my-skill\n---\n");
  fs.writeFileSync(path.join(factory, "pm-agent", "skills", "LICENSE.txt"), "a plain file, not a skill\n");
  const sharedFolder = path.join(h.home, ".agents", "skills");

  for (const name of ["plain-voice", "grilling", "tdd"]) {
    fs.mkdirSync(path.join(sharedFolder, name), { recursive: true });
  }

  fs.writeFileSync(path.join(sharedFolder, "LICENSE-mattpocock-skills.txt"), "a plain file, not a skill\n");
  const result = h.run(path.join(factory, "project-manager", "gm"), { cwd: h.repo });

  assert.equal(result.status, 0, result.stderr);
  const launch = h.readLaunch(result.capture);
  assert.deepEqual(
    loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
    [
      ...["gm-council", "my-skill", "report-factory-fault", "setup"].map((name) => path.join(factory, "pm-agent", "skills", name)),
      path.join(sharedFolder, "plain-voice"),
    ].map((skill) => fs.realpathSync(skill)).sort(),
    "a Mac's own skill and the person's shared plain-voice still load, and the person's own grilling and tdd do not",
  );
});

void test("the GM still loads the working folder's own skills, and passes no plain file as a skill", () => {
  // The review of the first pass (fac-as77.31.2): --no-skills also turned off
  // skill discovery outside the Managers' folder, and every plain file in a
  // skills folder was passed to pi, which warns on it. The GM starts in the
  // projects folder, so it names that folder's .agents/skills (each folder up
  // to a repo root) and .pi/skills itself, folders only.
  const h = makeHarness();
  const factory = scratchFactory(h);

  const local = writeSkill(path.join(h.projects, ".agents", "skills", "gm-local"), "gm-local");
  const ancestor = writeSkill(path.join(path.dirname(h.projects), ".agents", "skills", "gm-ancestor"), "gm-ancestor");
  const piSkill = writeSkill(path.join(h.projects, ".pi", "skills", "gm-pi"), "gm-pi");
  fs.writeFileSync(path.join(h.projects, ".agents", "skills", "LICENSE.txt"), "a plain file, not a skill\n");
  fs.writeFileSync(path.join(h.projects, ".pi", "skills", "notes.txt"), "a plain file, not a skill\n");
  const sharedSkill = path.join(h.home, ".agents", "skills", "plain-voice");
  fs.mkdirSync(sharedSkill, { recursive: true });
  fs.writeFileSync(path.join(sharedSkill, "SKILL.md"), "---\nname: plain-voice\n---\n");
  fs.writeFileSync(path.join(h.home, ".agents", "skills", "LICENSE-mattpocock-skills.txt"), "a plain file, not a skill\n");
  const result = h.run(path.join(factory, "project-manager", "gm"), { cwd: h.repo });

  assert.equal(result.status, 0, result.stderr);
  const launch = h.readLaunch(result.capture);
  const skillsFolder = path.join(factory, "pm-agent", "skills");
  assert.deepEqual(
    loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
    [
      ...["gm-council", "report-factory-fault", "setup"].map((name) => path.join(skillsFolder, name)),
      local,
      ancestor,
      piSkill,
      sharedSkill,
    ].map((skill) => fs.realpathSync(skill)).sort(),
    "the projects folder's and its parent's skills and its .pi skill load beside the GM's own, and no plain file is passed as a skill",
  );
});

void test("the GM still loads the skills a pi package ships, from a local, an npm and a git package", () => {
  const h = makeHarness();
  const factory = scratchFactory(h);
  const pmAgent = path.join(factory, "pm-agent");
  const pkgRoot = path.join(h.root, "local-pkg");
  const localSkill = writePackage(pkgRoot, "local-skill");
  const npmSkill = writePackage(path.join(pmAgent, "npm", "node_modules", "npm-pkg"), "npm-skill");
  const gitSkill = writePackage(path.join(pmAgent, "git", "github.com", "acme", "git-pkg"), "git-skill");
  fs.writeFileSync(path.join(pmAgent, "settings.json"), `${JSON.stringify({ packages: [pkgRoot, "npm:npm-pkg@1.0.0", "git:github.com/acme/git-pkg@v1"] })}\n`);
  const result = h.run(path.join(factory, "project-manager", "gm"), { cwd: h.repo });

  assert.equal(result.status, 0, result.stderr);
  const launch = h.readLaunch(result.capture);
  const skillsFolder = path.join(pmAgent, "skills");
  assert.deepEqual(
    loadedSkillPaths(launch.args).map((skill) => fs.realpathSync(skill)).sort(),
    [
      ...["gm-council", "report-factory-fault", "setup"].map((name) => path.join(skillsFolder, name)),
      localSkill,
      npmSkill,
      gitSkill,
    ].map((skill) => fs.realpathSync(skill)).sort(),
    "each package's shipped skill loads beside gm-council, setup and report-factory-fault, and no other role's skill does",
  );
});

void test("the GM holds its end-of-turn sound with the same command a Manager carries", () => {
  // Like a Project Manager and an EM, the GM is a Manager: its launcher names
  // factory quiet --project . as the hold command pi-herdr-ding runs at the end of
  // a turn, from its own folder (fac-as77.6.1).
  const h = makeHarness();
  const result = h.run(path.join(repoRoot, "project-manager", "gm"), { cwd: h.repo });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    h.readLaunch(result.capture).env.PI_HERDR_DING_HOLD_COMMAND,
    "factory quiet --project .",
  );
});

void test("a GM started with a hold command of its own keeps that command", () => {
  // A person's own choice wins over the Factory's default, for the GM as for every
  // other Manager (fac-as77.6.1).
  const h = makeHarness();

  const result = h.run(path.join(repoRoot, "project-manager", "gm"), {
    cwd: h.repo,
    env: { PI_HERDR_DING_HOLD_COMMAND: "hold-for-my-own-reason" },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    h.readLaunch(result.capture).env.PI_HERDR_DING_HOLD_COMMAND,
    "hold-for-my-own-reason",
  );
});

void test("gm starts on GM_MODEL when the Chains file names the gm role", () => {
  const h = makeHarness({
    gmModel: "chain/gm",
    chains: {
      pm: [{ model: "test-provider/pm-chain-model", thinking: "high" }],
      gm: [{ model: "test-provider/gm-chain-model", thinking: "low" }],
    },
  });

  const result = h.run(path.join(repoRoot, "project-manager", "gm"), { cwd: h.repo });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.deepEqual(h.readLaunch(result.capture).args, expectedArgs("chain/gm"));
});

void test("gm starts on chain/gm when the Profile names no GM_MODEL and the Chains file names gm", () => {
  const h = makeHarness({
    gmModel: null,
    chains: { gm: [{ model: "test-provider/gm-chain-model", thinking: "low" }] },
  });

  const result = h.run(path.join(repoRoot, "project-manager", "gm"), { cwd: h.repo });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(h.readLaunch(result.capture).args, expectedArgs("chain/gm"));
});

void test("gm starts on chain/gm with no fallback when the Chains file names no gm role", () => {
  const h = makeHarness({
    gmModel: "chain/gm",
    chains: { pm: [{ model: "test-provider/pm-chain-model", thinking: "high" }] },
  });

  const result = h.run(path.join(repoRoot, "project-manager", "gm"), { cwd: h.repo });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "", "no fallback line: the model-roles block warns in the session instead");
  assert.deepEqual(h.readLaunch(result.capture).args, expectedArgs("chain/gm"));
});

void test("a second gm jumps to the running pane and starts no second pi", () => {
  const h = makeHarness();

  const panes = JSON.stringify([
    { label: "gm", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
  ]);

  const result = h.run(path.join(repoRoot, "project-manager", "gm"), {
    env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.ok(!fs.existsSync(result.capture), "no pi starts when the GM is already running");
  assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
    "pane list",
    "workspace focus w9",
    "tab focus w9:t2",
    "pane close w1:p1",
  ]);
});

void test("gm outside herdr prints one line and exits nonzero while the GM runs in herdr", () => {
  const h = makeHarness();

  const panes = JSON.stringify([
    { label: "gm", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
  ]);

  const result = h.run(path.join(repoRoot, "project-manager", "gm"), {
    env: { HERDR_PANES: panes },
  });

  assert.notEqual(result.status, 0);
  assert.ok(!fs.existsSync(result.capture), "no pi starts outside herdr when the GM runs");
  assert.equal(result.stderr.trim().split("\n").length, 1, "it prints one line");
  assert.match(result.stderr, /GM.*already running in herdr/);
  assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), ["pane list"]);
});

void test("the GM's start does not rename its tab PM", () => {
  // Only a Project Manager's tab reads PM (fac-as77.56.2): the GM starts through its own
  // launcher, which renames the pane gm and leaves the tab herdr numbered as it was.
  const h = makeHarness();

  const result = h.run(path.join(repoRoot, "project-manager", "gm"), {
    cwd: h.repo,
    env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_TAB_ID: "w1:t1" },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(h.readLaunch(result.capture).env.FACTORY_PM_AGENT, "gm");
  assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
    "pane list",
    "pane rename w1:p1 gm",
  ]);
});

void test("gm restarts in its own pane as today when the name is on its own pane", () => {
  const h = makeHarness();

  const panes = JSON.stringify([
    { label: "gm", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1" },
  ]);

  const result = h.run(path.join(repoRoot, "project-manager", "gm"), {
    env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(h.readLaunch(result.capture).env.FACTORY_PM_AGENT, "gm", "pi starts in the restarted pane");
  assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
    "pane list",
    "pane rename w1:p1 gm",
  ]);
});

/** A herdr stand-in, logging every call the way the harness's own stand-in does, whose
 * server state lives in the folder the test names: `pane list` fails while no `up` file
 * stands there, which bin/pm-find-manager reads as exit 2, and a `herdr server` call
 * writes that file, the way a started default server begins to answer. That is the down
 * server on a Mac whose Profile names no login-jobs add-on: no factory.herdr job starts
 * it there, so a helper that only waits for herdr to answer waits for ever and the GM
 * never starts at login. A test that wants a server already running writes `up` itself
 * before running gm-login. It also opens a workspace and runs a command in its pane.
 * With GM_LOGIN_HERDR_DOWN_POLLS set to a number, the stand-in keeps failing that many
 * pane lists after the server call, the way a server still starting answers nothing
 * usable for a few polls. The test reads the calls at the herdr seam and nothing else. */
function herdrWithServerState(bin: string, state: string): void {
  fs.mkdirSync(state, { recursive: true });
  fs.writeFileSync(
    path.join(bin, "herdr"),
    `#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_LOG"
case "$1 $2" in
  "pane list")
    [ -f "$GM_LOGIN_HERDR_STATE/up" ] || exit 1
    polls=0
    [ -f "$GM_LOGIN_HERDR_STATE/polls" ] && polls=$(cat "$GM_LOGIN_HERDR_STATE/polls")
    if [ "$polls" -lt "\${GM_LOGIN_HERDR_DOWN_POLLS:-0}" ]; then
      printf '%s' "$((polls + 1))" > "$GM_LOGIN_HERDR_STATE/polls"
      exit 1
    fi
    printf '{"result":{"panes":%s}}\\n' "\${HERDR_PANES:-[]}"
    ;;
  "server"|"server ")
    touch "$GM_LOGIN_HERDR_STATE/up"
    printf '0' > "$GM_LOGIN_HERDR_STATE/polls"
    ;;
  "workspace create")
    printf '{"result":{"root_pane":{"pane_id":"w9:p1"}}}\n'
    ;;
esac
exit 0
`,
  );
  fs.chmodSync(path.join(bin, "herdr"), 0o755);
}

void test("at login the GM helper opens the GM's pane in the projects folder when no GM runs", () => {
  const h = makeHarness();
  const state = path.join(h.root, "herdr-state");
  herdrWithServerState(h.bin, state);
  fs.writeFileSync(path.join(state, "up"), "");

  const result = h.run(path.join(repoRoot, "bin", "gm-login"), {
    env: { GM_LOGIN_HERDR_STATE: state },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
    "pane list",
    `workspace create --cwd ${h.projects} --label gm --no-focus`,
    `pane run w9:p1 ${path.join(repoRoot, "project-manager", "gm")}`,
  ]);
});

void test("at login, when no herdr server runs, the GM helper starts the server itself and then opens the GM's pane", () => {
  // On a neutral Profile the login-jobs add-on is off, so install writes no factory.herdr
  // job and nothing starts the herdr server at login. The helper must start the default
  // server itself (herdr server, in the background, as factory.herdr runs it) and then
  // open the pane, or the GM silently never starts there: launchd swallows its one line.
  const h = makeHarness();
  const state = path.join(h.root, "herdr-state");
  herdrWithServerState(h.bin, state);

  const result = h.run(path.join(repoRoot, "bin", "gm-login"), {
    env: { GM_LOGIN_HERDR_STATE: state },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
    "pane list",
    "server",
    "pane list",
    `workspace create --cwd ${h.projects} --label gm --no-focus`,
    `pane run w9:p1 ${path.join(repoRoot, "project-manager", "gm")}`,
  ]);
});

void test("at login, the GM helper waits for the herdr server it started to answer, starting it only once", () => {
  // A server that has just been started answers nothing usable for a few polls. The
  // helper waits for it to answer that no GM runs before opening the workspace, and it
  // starts the server once, not once per poll: a second start beside a starting server
  // would race the first for the same socket.
  const h = makeHarness();
  const state = path.join(h.root, "herdr-state");
  herdrWithServerState(h.bin, state);

  const result = h.run(path.join(repoRoot, "bin", "gm-login"), {
    env: { GM_LOGIN_HERDR_STATE: state, GM_LOGIN_HERDR_DOWN_POLLS: "2" },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
    "pane list",
    "server",
    "pane list",
    "pane list",
    "pane list",
    `workspace create --cwd ${h.projects} --label gm --no-focus`,
    `pane run w9:p1 ${path.join(repoRoot, "project-manager", "gm")}`,
  ]);
});

void test("at login the GM helper opens nothing when a GM already runs", () => {
  const h = makeHarness();
  const state = path.join(h.root, "herdr-state");
  herdrWithServerState(h.bin, state);
  fs.writeFileSync(path.join(state, "up"), "");

  const panes = JSON.stringify([
    { label: "gm", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
  ]);

  const result = h.run(path.join(repoRoot, "bin", "gm-login"), {
    env: { GM_LOGIN_HERDR_STATE: state, HERDR_PANES: panes },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(
    fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean),
    ["pane list"],
    "no second GM pane is opened beside the running one",
  );
});

/** A guard that checks a string before the install test reads it as text. */
function isString(value: unknown): value is string {
  return typeof value === "string";
}

/** A guard that checks the launchd job before the install test reads its program. */
function isJob(value: unknown): value is {
  Label: string;
  RunAtLoad: boolean;
  AbandonProcessGroup: boolean;
  ProgramArguments: Array<string>;
} {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  if (!("Label" in value) || !("RunAtLoad" in value) || !("AbandonProcessGroup" in value) || !("ProgramArguments" in value)) {
    return false;
  }

  if (!isString(value.Label) || typeof value.RunAtLoad !== "boolean" || typeof value.AbandonProcessGroup !== "boolean") {
    return false;
  }

  return Array.isArray(value.ProgramArguments) && value.ProgramArguments.every(isString);
}

void test("install writes the GM login job on a neutral Profile, with no setting naming it", () => {
  const mac = makeMac();

  try {
    const result = mac.install();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    const jobPath = path.join(mac.home, "Library", "LaunchAgents", "factory.gm.plist");
    const parsed: unknown = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", jobPath], { encoding: "utf8" }));
    assert.ok(isJob(parsed), "plutil read the GM login job");
    assert.equal(parsed.Label, "factory.gm");
    assert.equal(parsed.RunAtLoad, true, "the GM's pane starts at login");
    // bin/gm-login starts the herdr server in the background when none runs, in its own
    // process group. When the job dies launchd kills every process left in that group,
    // so without AbandonProcessGroup the server gm-login just started — and the GM's
    // pane hanging off it — dies the moment gm-login exits (fac-as77.31.4, third pass).
    assert.equal(parsed.AbandonProcessGroup, true, "the herdr server gm-login starts survives the job exiting");
    assert.deepEqual(parsed.ProgramArguments, [
      path.join(mac.home, ".local", "share", "factory", "bin", "gm-login"),
    ]);
    assert.equal(
      fs.existsSync(path.join(mac.home, "Library", "LaunchAgents", "factory.herdr.plist")),
      false,
      "no herdr login job is written on a neutral Profile, so nothing else starts the server at login",
    );
  } finally {
    fs.rmSync(path.dirname(mac.home), { recursive: true, force: true });
  }
});

void test("on a neutral Profile the job's installed gm-login starts the GM when no herdr server runs", () => {
  const mac = makeMac();

  try {
    const result = mac.install();
    assert.equal(result.status, 0, result.stderr || result.stdout);

    // A neutral Profile names no login-jobs add-on, so no factory.herdr job starts the
    // herdr server at login there. The plist alone would pass while the GM never starts:
    // run the installed gm-login the job runs, against a herdr stand-in whose server is
    // down, and read the calls it makes. It must start the server itself and then open
    // the GM's pane in the shipped Profile's projects folder.
    assert.equal(
      fs.existsSync(path.join(mac.home, "Library", "LaunchAgents", "factory.herdr.plist")),
      false,
      "no herdr login job is written on a neutral Profile, so nothing else starts the server at login",
    );
    const state = path.join(path.dirname(mac.home), "gm-login-herdr-state");
    herdrWithServerState(path.join(path.dirname(mac.home), "bin"), state);
    const herdrLog = path.join(path.dirname(mac.home), "gm-login-herdr.log");

    const login = spawnSync(path.join(mac.home, ".local", "share", "factory", "bin", "gm-login"), [], {
      cwd: mac.home,
      encoding: "utf8",
      env: { ...mac.env, HERDR_LOG: herdrLog, GM_LOGIN_HERDR_STATE: state },
    });

    assert.equal(login.status, 0, login.stderr || login.stdout);
    assert.deepEqual(fs.readFileSync(herdrLog, "utf8").split("\n").filter(Boolean), [
      "pane list",
      "server",
      "pane list",
      `workspace create --cwd ${path.join(mac.home, "Projects")} --label gm --no-focus`,
      `pane run w9:p1 ${path.join(mac.home, ".local", "share", "factory", "project-manager", "gm")}`,
    ]);
  } finally {
    fs.rmSync(path.dirname(mac.home), { recursive: true, force: true });
  }
});

const addonsProfile = (addons: string): string =>
  squashProfile.replace(/^FACTORY_ADDONS=.*$/m, `FACTORY_ADDONS="${addons}"`);

/**
 * Takes every gm off this test Mac's PATH, so the "no other gm" case is the same on a Mac that
 * has GraphicsMagick installed as on one that does not. A folder holding an executable gm
 * leaves the PATH whole; a shim holding only node keeps the stand-ins' `env node` shebang
 * working when node's own folder was the one holding gm.
 */
function pathWithNoGm(mac: ReturnType<typeof makeMac>): void {
  const shim = path.join(path.dirname(mac.home), "node-shim");
  fs.mkdirSync(shim, { recursive: true });
  const nodeShim = path.join(shim, "node");

  if (!fs.existsSync(nodeShim)) {
    fs.symlinkSync(process.execPath, nodeShim);
  }

  const entries = (mac.env.PATH ?? "").split(":").filter((entry) => {
    if (!entry) {
      return false;
    }

    try {
      fs.accessSync(path.join(entry, "gm"), fs.constants.X_OK);

      return false;
    } catch {
      return true;
    }
  });

  mac.env.PATH = [...entries, shim].join(":");
}

/** The one disclosure line install prints when another gm keeps the name: it names that gm
 * and gives the full path that starts the GM. */
function assertGmDisclosure(
  result: { stdout: string; stderr: string },
  otherGm: string,
  factory: string,
): void {
  const disclosure = `${result.stdout}\n${result.stderr}`
    .split("\n")
    .filter((line) => line.includes(otherGm));

  assert.equal(disclosure.length, 1, "exactly one printed line names the other gm");
  assert.match(disclosure[0], /another gm is installed/, "the line says another gm is installed");
  assert.ok(
    disclosure[0].includes(path.join(factory, "project-manager", "gm")),
    "the line gives the full path that starts the GM",
  );
}

void test("install links gm beside pm when the commands add-on is on and no other gm is on PATH, and neither when it is off", () => {
  // With the add-on on, both links resolve into the installed Factory.
  {
    const mac = makeMac({ profile: addonsProfile("commands") });
    pathWithNoGm(mac);

    try {
      const result = mac.install();
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const factory = path.join(mac.home, ".local", "share", "factory");

      for (const name of ["pm", "gm"]) {
        const link = path.join(mac.home, ".local", "bin", name);
        assert.ok(fs.lstatSync(link).isSymbolicLink(), `~/.local/bin/${name} is a link`);
        assert.equal(
          fs.realpathSync(link),
          fs.realpathSync(path.join(factory, "project-manager", name)),
          `~/.local/bin/${name} resolves to the Factory's own file`,
        );
      }

      assert.ok(fs.existsSync(path.join(factory, "project-manager", "gm.md")), "the GM's instructions are installed");
    } finally {
      fs.rmSync(path.dirname(mac.home), { recursive: true, force: true });
    }
  }

  // With a neutral Profile, neither link is made.
  {
    const mac = makeMac();

    try {
      const result = mac.install();
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.equal(fs.existsSync(path.join(mac.home, ".local", "bin")), false, "no command folder is made on PATH");
    } finally {
      fs.rmSync(path.dirname(mac.home), { recursive: true, force: true });
    }
  }
});

void test("install replaces a gm link an earlier install made for the GM", () => {
  const mac = makeMac({ profile: addonsProfile("commands") });
  pathWithNoGm(mac);
  const factory = path.join(mac.home, ".local", "share", "factory");
  const gmLink = path.join(mac.home, ".local", "bin", "gm");
  fs.mkdirSync(path.dirname(gmLink), { recursive: true });
  fs.symlinkSync(path.join(factory, "project-manager", "gm"), gmLink);

  try {
    const result = mac.install();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(
      fs.realpathSync(gmLink),
      fs.realpathSync(path.join(factory, "project-manager", "gm")),
      "the earlier GM link is replaced as usual, resolving to the GM launcher",
    );
  } finally {
    fs.rmSync(path.dirname(mac.home), { recursive: true, force: true });
  }
});

void test("with another gm on PATH install links nothing at ~/.local/bin/gm and prints one line naming it and the full path to the GM", () => {
  const mac = makeMac({ profile: addonsProfile("commands") });
  const factory = path.join(mac.home, ".local", "share", "factory");
  const stubBin = (mac.env.PATH ?? "").split(":")[0];
  const otherGm = path.join(stubBin, "gm");
  fs.writeFileSync(otherGm, "#!/bin/sh\nexit 0\n");
  fs.chmodSync(otherGm, 0o755);

  try {
    const result = mac.install();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(
      fs.existsSync(path.join(mac.home, ".local", "bin", "gm")),
      false,
      "nothing is linked at ~/.local/bin/gm over the other gm",
    );
    assertGmDisclosure(result, otherGm, factory);
  } finally {
    fs.rmSync(path.dirname(mac.home), { recursive: true, force: true });
  }
});

void test("with a file already at ~/.local/bin/gm install leaves it and prints one line naming it and the full path to the GM", () => {
  const mac = makeMac({ profile: addonsProfile("commands") });
  pathWithNoGm(mac);
  const factory = path.join(mac.home, ".local", "share", "factory");
  const gmLink = path.join(mac.home, ".local", "bin", "gm");
  fs.mkdirSync(path.dirname(gmLink), { recursive: true });
  fs.writeFileSync(gmLink, "mine\n");

  try {
    const result = mac.install();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(fs.readFileSync(gmLink, "utf8"), "mine\n", "the person's own file at ~/.local/bin/gm is left alone");
    assertGmDisclosure(result, gmLink, factory);
  } finally {
    fs.rmSync(path.dirname(mac.home), { recursive: true, force: true });
  }
});

void test("install removes an old ~/.local/bin/foreman link into the Factory", () => {
  const mac = makeMac({ profile: addonsProfile("commands") });
  pathWithNoGm(mac);
  const factory = path.join(mac.home, ".local", "share", "factory");
  const oldLink = path.join(mac.home, ".local", "bin", "foreman");
  fs.mkdirSync(path.dirname(oldLink), { recursive: true });
  fs.symlinkSync(path.join(factory, "project-manager", "foreman"), oldLink);

  try {
    const result = mac.install();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(fs.existsSync(oldLink), false, "the old Factory link at ~/.local/bin/foreman is removed");
  } finally {
    fs.rmSync(path.dirname(mac.home), { recursive: true, force: true });
  }
});

void test("install leaves a person's own ~/.local/bin/foreman link alone", () => {
  const mac = makeMac({ profile: addonsProfile("commands") });
  pathWithNoGm(mac);
  const oldLink = path.join(mac.home, ".local", "bin", "foreman");
  fs.mkdirSync(path.dirname(oldLink), { recursive: true });
  fs.symlinkSync("/elsewhere/their-own-command", oldLink);

  try {
    const result = mac.install();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.ok(fs.lstatSync(oldLink).isSymbolicLink(), "a link not into the Factory is left alone");
    assert.equal(fs.readlinkSync(oldLink), "/elsewhere/their-own-command");
  } finally {
    fs.rmSync(path.dirname(mac.home), { recursive: true, force: true });
  }
});

void test("starting the GM makes its grants list stand empty when missing and leaves a granted list as it was", () => {
  // The grants list is the person's word on what the GM may decide: a start that
  // finds none makes it empty — no grants, as on a new install — and a start that
  // finds the person's list leaves every line untouched (fac-as77.31.7).
  const h = makeHarness();
  const grants = path.join(h.home, ".local", "state", "factory", "gm", "grants");

  const first = h.run(path.join(repoRoot, "project-manager", "gm"), { cwd: h.repo });
  assert.equal(first.status, 0, first.stderr);
  assert.equal(fs.readFileSync(grants, "utf8"), "", "a missing grants list is made empty");

  fs.writeFileSync(grants, "spec approval\n");
  const second = h.run(path.join(repoRoot, "project-manager", "gm"), { cwd: h.repo });
  assert.equal(second.status, 0, second.stderr);
  assert.equal(fs.readFileSync(grants, "utf8"), "spec approval\n", "a list the person granted stands as it was");
});

const grantsIn = (home: string): string => path.join(home, ".local", "state", "factory", "gm", "grants");

void test("install makes a new Mac's GM grants list empty and leaves a granted list as it was", () => {
  // A new install grants the GM nothing: install makes the grants file empty, and
  // a later install over a Mac whose person already granted a kind leaves that
  // line standing (fac-as77.31.7).
  const fresh = makeMac();

  try {
    const result = fresh.install();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(fs.readFileSync(grantsIn(fresh.home), "utf8"), "", "a new install's grants list is empty");
  } finally {
    fs.rmSync(path.dirname(fresh.home), { recursive: true, force: true });
  }

  const granted = makeMac();

  try {
    fs.mkdirSync(path.dirname(grantsIn(granted.home)), { recursive: true });
    fs.writeFileSync(grantsIn(granted.home), "spec approval\n");
    const result = granted.install();
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(fs.readFileSync(grantsIn(granted.home), "utf8"), "spec approval\n", "install never overwrites a granted list");
  } finally {
    fs.rmSync(path.dirname(granted.home), { recursive: true, force: true });
  }
});
