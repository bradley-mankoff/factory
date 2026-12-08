import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// The seam is the foreman command, run with stand-ins for pi and herdr on PATH. The stand-ins
// write down what the launcher asked them to do; the tests read that instead of looking
// inside the launcher. Prior art: tests/pm.test.ts.
const repoRoot = path.resolve(import.meta.dirname, "..");

type Launch = {
  cwd: string;
  args: Array<string>;
  env: Record<string, string>;
};

function readLaunch(capture: string): Launch {
  const launch: Launch = { cwd: "", args: [], env: {} };

  for (const line of fs.readFileSync(capture, "utf8").split("\n")) {
    if (line.startsWith("cwd=")) {
      launch.cwd = line.slice("cwd=".length);
    } else if (line.startsWith("arg=")) {
      launch.args.push(line.slice("arg=".length));
    } else if (line.startsWith("env.")) {
      const [key, ...rest] = line.slice("env.".length).split("=");
      launch.env[key] = rest.join("=");
    }
  }

  return launch;
}

function makeHarness() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "factory-foreman-"));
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

  fs.writeFileSync(
    path.join(home, ".config", "factory", "profile"),
    [
      "# Settings the test chose, not the Factory's defaults.",
      "PM_MODEL=test-provider/chosen-model",
      `PROJECTS_DIR=${projects}`,
      "LIBRARY=$HOME/.local/share/factory/archon/workflows",
      "ARCHON_HOME=$HOME/.local/share/factory/archon",
    ].join("\n") + "\n",
  );

  const pi = path.join(bin, "pi");
  fs.writeFileSync(
    pi,
    `#!/bin/sh
{
  printf 'cwd=%s\\n' "$PWD"
  printf 'env.PI_CODING_AGENT_DIR=%s\\n' "\${PI_CODING_AGENT_DIR-<unset>}"
  printf 'env.PI_CODING_AGENT_SESSION_DIR=%s\\n' "\${PI_CODING_AGENT_SESSION_DIR-<unset>}"
  printf 'env.PI_CHAINS_FILE=%s\\n' "\${PI_CHAINS_FILE-<unset>}"
  printf 'env.PI_SKIP_VERSION_CHECK=%s\\n' "\${PI_SKIP_VERSION_CHECK-<unset>}"
  printf 'env.FACTORY_PM_AGENT=%s\\n' "\${FACTORY_PM_AGENT-<unset>}"
  printf 'env.FACTORY_NOTICES_FILE=%s\\n' "\${FACTORY_NOTICES_FILE-<unset>}"
  printf 'env.BEADS_BOARD_PORT=%s\\n' "\${BEADS_BOARD_PORT-<unset>}"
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
  let count = 0;

  function childEnv(extraEnv: Record<string, string> = {}): NodeJS.ProcessEnv {
    return {
      ...baseEnv,
      HOME: home,
      PATH: `${bin}:${process.env.PATH}`,
      HERDR_LOG: herdrLog,
      PI_CODING_AGENT_DIR: "/inherited/not-the-managers-pi",
      FACTORY_DEMOS: "/inherited/demos",
      FACTORY_NOTICES_FILE: "/inherited/notices.md",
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

void test("foreman typed inside a scratch project starts pi in the Profile's projects folder, not the project", () => {
  const h = makeHarness();
  const result = h.run(path.join(repoRoot, "project-manager", "foreman"), {
    cwd: h.repo,
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, "");
  assert.equal(
    fs.realpathSync(h.readLaunch(result.capture).cwd),
    fs.realpathSync(h.projects),
    "pi starts in PROJECTS_DIR even when foreman is typed inside a project",
  );
});

void test("foreman started through a link on PATH starts the Factory's pi in the projects folder", () => {
  const h = makeHarness();
  // The link install makes: ~/.local/bin/foreman points at the Factory's own file, and the
  // person types the link's name on PATH. Without resolving the link the launcher would take
  // the link's folder as the Factory folder and load the wrong pi folder and instructions.
  fs.symlinkSync(path.join(repoRoot, "project-manager", "foreman"), path.join(h.bin, "foreman"));
  const result = h.run("foreman", { cwd: h.repo });

  assert.equal(result.status, 0, result.stderr);
  const launch = h.readLaunch(result.capture);
  assert.equal(
    fs.realpathSync(launch.cwd),
    fs.realpathSync(h.projects),
    "pi starts in PROJECTS_DIR even when foreman is reached through its link",
  );
  assert.deepEqual(launch.args, [
    "--model",
    "test-provider/chosen-model",
    "--append-system-prompt",
    path.join(repoRoot, "project-manager", "foreman.md"),
    "--append-system-prompt",
    path.join(repoRoot, "GLOSSARY.md"),
  ]);
  assert.equal(
    launch.env.PI_CODING_AGENT_DIR,
    path.join(repoRoot, "pm-agent"),
    "the link resolves to the Factory's pi folder, not the link's folder",
  );
  assert.equal(launch.env.PI_CHAINS_FILE, path.join(repoRoot, "pm-agent", "chains", "foreman.json"));
});

void test("a second foreman through a link jumps to the running pane and starts no second pi", () => {
  const h = makeHarness();
  fs.symlinkSync(path.join(repoRoot, "project-manager", "foreman"), path.join(h.bin, "foreman"));
  const panes = JSON.stringify([
    { label: "foreman", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
  ]);
  const result = h.run("foreman", {
    env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.ok(!fs.existsSync(result.capture), "no pi starts when the Foreman is already running");
  assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
    "pane list",
    "workspace focus w9",
    "tab focus w9:t2",
    "pane close w1:p1",
  ]);
});

void test("the pane is named foreman, with the Foreman's instructions and the glossary, in the Managers' pi folder, and no Notice file", () => {
  const h = makeHarness();
  const result = h.run(path.join(repoRoot, "project-manager", "foreman"), {
    cwd: h.repo,
  });

  assert.equal(result.status, 0, result.stderr);
  const launch = h.readLaunch(result.capture);
  assert.deepEqual(launch.args, [
    "--model",
    "test-provider/chosen-model",
    "--append-system-prompt",
    path.join(repoRoot, "project-manager", "foreman.md"),
    "--append-system-prompt",
    path.join(repoRoot, "GLOSSARY.md"),
  ]);
  assert.equal(
    launch.env.PI_CODING_AGENT_DIR,
    path.join(repoRoot, "pm-agent"),
    "the Foreman loads the Managers' pi folder, never the person's ~/.pi/agent",
  );
  assert.equal(launch.env.FACTORY_PM_AGENT, "foreman");
  assert.equal(launch.env.FACTORY_NOTICES_FILE, "<unset>", "no Notice reader is loaded");
  assert.equal(launch.env.BEADS_BOARD_PORT, "3917");
  assert.equal(launch.env.PI_CHAINS_FILE, path.join(repoRoot, "pm-agent", "chains", "foreman.json"));
  assert.equal(launch.env.PI_SKIP_VERSION_CHECK, "1");
});

void test("a second foreman jumps to the running pane and starts no second pi", () => {
  const h = makeHarness();
  const panes = JSON.stringify([
    { label: "foreman", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
  ]);
  const result = h.run(path.join(repoRoot, "project-manager", "foreman"), {
    env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.ok(!fs.existsSync(result.capture), "no pi starts when the Foreman is already running");
  assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
    "pane list",
    "workspace focus w9",
    "tab focus w9:t2",
    "pane close w1:p1",
  ]);
});

void test("foreman outside herdr prints one line and exits nonzero while the Foreman runs in herdr", () => {
  const h = makeHarness();
  const panes = JSON.stringify([
    { label: "foreman", agent: "pi", pane_id: "w9:p7", workspace_id: "w9", tab_id: "w9:t2" },
  ]);
  const result = h.run(path.join(repoRoot, "project-manager", "foreman"), {
    env: { HERDR_PANES: panes },
  });

  assert.notEqual(result.status, 0);
  assert.ok(!fs.existsSync(result.capture), "no pi starts outside herdr when the Foreman runs");
  assert.equal(result.stderr.trim().split("\n").length, 1, "it prints one line");
  assert.match(result.stderr, /Foreman.*already running in herdr/);
  assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), ["pane list"]);
});

void test("foreman restarts in its own pane as today when the name is on its own pane", () => {
  const h = makeHarness();
  const panes = JSON.stringify([
    { label: "foreman", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1" },
  ]);
  const result = h.run(path.join(repoRoot, "project-manager", "foreman"), {
    env: { HERDR_ENV: "1", HERDR_PANE_ID: "w1:p1", HERDR_PANES: panes },
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(h.readLaunch(result.capture).env.FACTORY_PM_AGENT, "foreman", "pi starts in the restarted pane");
  assert.deepEqual(fs.readFileSync(h.herdrLog, "utf8").split("\n").filter(Boolean), [
    "pane list",
    "pane rename w1:p1 foreman",
  ]);
});

void test("install links foreman beside pm when the commands add-on is on, and neither when it is off", async () => {
  const { makeMac, squashProfile } = await import("./fixtures/install-mac.ts");
  const { existsSync, lstatSync, realpathSync, rmSync } = await import("node:fs");
  const { dirname, join } = await import("node:path");

  const addonsProfile = (addons: string): string =>
    squashProfile.replace(/^FACTORY_ADDONS=.*$/m, `FACTORY_ADDONS="${addons}"`);

  // With the add-on on, both links resolve into the installed Factory.
  {
    const mac = makeMac({ profile: addonsProfile("commands") });

    try {
      const result = mac.install();
      assert.equal(result.status, 0, result.stderr || result.stdout);
      const factory = join(mac.home, ".local", "share", "factory");
      for (const name of ["pm", "foreman"]) {
        const link = join(mac.home, ".local", "bin", name);
        assert.ok(lstatSync(link).isSymbolicLink(), `~/.local/bin/${name} is a link`);
        assert.equal(
          realpathSync(link),
          realpathSync(join(factory, "project-manager", name === "pm" ? "pm" : "foreman")),
          `~/.local/bin/${name} resolves to the Factory's own file`,
        );
      }
      assert.ok(existsSync(join(factory, "project-manager", "foreman.md")), "the Foreman's instructions are installed");
    } finally {
      rmSync(dirname(mac.home), { recursive: true, force: true });
    }
  }

  // With a neutral Profile, neither link is made.
  {
    const mac = makeMac();

    try {
      const result = mac.install();
      assert.equal(result.status, 0, result.stderr || result.stdout);
      assert.equal(existsSync(join(mac.home, ".local", "bin")), false, "no command folder is made on PATH");
    } finally {
      rmSync(dirname(mac.home), { recursive: true, force: true });
    }
  }
});
