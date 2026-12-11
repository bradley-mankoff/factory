/**
 * The rest of the guided first run (fac-amz.3): the model roles, the projects folder, the two
 * add-on lists, herdr not blocking the start, and the phone choice. The seam is setup's
 * command, `scripts/setup <step>`, run on a temporary Mac with stand-ins at the system's edges
 * (the install fixture's pi, brew, herdr and the rest), and SETUP.md read the way a newcomer's
 * agent reads it. The test checks what the step prints and what the Mac's Profile holds; it
 * misses what a real pi sign-in and a real phone app do, which a live first run proves.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, profileValue, repoRoot, stub } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** The Chains a test writes, with models and levels that are not the shipped example's. */
const testChains = {
	pm: [{ model: "test-provider/pm-model", thinking: "high" }],
	em: [{ model: "test-provider/em-model", thinking: "medium" }],
	gm: [{ model: "test-provider/gm-model", thinking: "low" }],
	"spec-review": [{ model: "test-provider/spec-model", thinking: "medium" }],
	work: [{ model: "test-provider/work-model", thinking: "max" }],
	scout: [{ model: "test-provider/scout-model", thinking: "low" }],
};

/** The Chains file a Mac with no Profile reads. */
const chainsFile = (mac: Mac): string => join(mac.home, ".config", "factory", "chains.json");

/** Write a Chains file with known models, so a test's expected lines come from itself. */
const writeChains = (mac: Mac, chains: typeof testChains): string => {
	const path = chainsFile(mac);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, `${JSON.stringify(chains, null, 2)}\n`);

	return path;
};

/** A pi sign-in, as pi keeps one: a non-empty auth.json in the person's pi folder. */
const signIn = (mac: Mac): void => {
	const path = join(mac.home, ".pi", "agent", "auth.json");
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, '{"test-provider":{"type":"oauth","access":"token"}}\n');
};

/** One setup step, as the agent runs it, with the environment the test gives it. */
const setupWith = (mac: Mac, env: NodeJS.ProcessEnv, ...args: Array<string>) =>
	spawnSync(join(repoRoot, "scripts", "setup"), args, { cwd: mac.home, encoding: "utf8", env });

/** One setup step with the Mac's own environment. */
const setup = (mac: Mac, ...args: Array<string>) => setupWith(mac, mac.env, ...args);

/** One step with the person's yes, which must succeed; a test reads what it printed. */
const setupWithYes = (mac: Mac, step: string, ...rest: Array<string>): string => {
	const result = setup(mac, step, "--yes", ...rest);
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return result.stdout;
};

/** A fresh Mac after the Factory's core is installed, as the guided run leaves it before its choices. */
const installFactory = (mac: Mac): void => {
	setupWithYes(mac, "factory");
};

/** The Profile's value for a key, read the way the scripts read it. */
const profile = (mac: Mac, key: string): string => profileValue(mac.home, mac.profile, key);

/** Run a test's body on its own temporary Mac, then remove the Mac. */
const onMac = (mac: Mac, body: (mac: Mac) => void): void => {
	try {
		body(mac);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
};

/** A Mac's environment with the provider keys removed, so only its auth.json decides. */
const withoutApiKeys = (mac: Mac): NodeJS.ProcessEnv => {
	const env = { ...mac.env };

	for (const key of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "GOOGLE_API_KEY"]) {delete env[key];}

	return env;
};

void test("the models step sends a person with no sign-in to pi's own /login", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const result = setupWith(mac, withoutApiKeys(mac), "models", "--yes");
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /\/login/, "the person is told to sign in through pi");
		assert.match(result.stdout, /then run .*scripts\/setup models --yes again/i, "the step says what to do next");
	});
});

void test("an API key in the shell is not a sign-in, since a Manager that launchd starts may not have it", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const result = setupWith(mac, { ...withoutApiKeys(mac), OPENAI_API_KEY: "test-key" }, "models", "--yes");
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /\/login/, "the person is still sent to pi's own /login");
	});
});

void test("the models step explains each role with its model and the file that sets them", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		writeChains(mac, testChains);
		signIn(mac);
		const printed = setupWithYes(mac, "models");
		assert.ok(
			printed.includes("pm: plans the project and starts its Runs (test-provider/pm-model at high)"),
			"the Project Manager's role and model are one line",
		);
		assert.ok(
			printed.includes("em: builds one Epic, starting its Runs (test-provider/em-model at medium)"),
			"the Epic Manager's role and model are one line",
		);
		assert.ok(
			printed.includes("gm: looks after the whole Mac: admin, the roadmap and questions about the Factory (test-provider/gm-model at low)"),
			"the GM's role and model are one line",
		);
		assert.ok(
			printed.includes("spec-review: checks that a Run did what its Bead asked (test-provider/spec-model at medium)"),
			"the spec review's role and model are one line",
		);
		assert.ok(
			printed.includes("work: builds each Bead (test-provider/work-model at max)"),
			"the work agent's role and model are one line",
		);
		assert.ok(
			printed.includes("scout: looks up one question and hands back a short answer (test-provider/scout-model at low)"),
			"the Scout's role and model are one line",
		);
		assert.ok(printed.includes(chainsFile(mac)), "the person is pointed to the Chains file");
	});
});

void test("the models step says Claude is used only on a Mac installed with --claude, through the bridge after a Claude Code sign-in, and skipping it leaves Claude unused", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		writeChains(mac, testChains);
		signIn(mac);
		const printed = setupWithYes(mac, "models");
		assert.ok(
			printed.includes("Claude is used only on a Mac installed with --claude, through the Claude bridge, which uses the Claude Code sign-in: run claude auth login once"),
			"the step says Claude is used only on a Mac installed with --claude, and names the bridge and the sign-in that unlocks it",
		);
		assert.ok(
			printed.includes("Without that sign-in Claude is simply not used, and each role runs on the next model in its Chain, with no other harm."),
			"the step says skipping the sign-in leaves Claude unused, with no other harm",
		);
	});
});

void test("a fresh setup's Chains name no Claude model, as a plain install writes no Claude lists", () => {
	// The guided factory step installs without --claude, so the Chains it writes are the lists
	// naming no Claude model; a Mac installed with --claude gets the Claude-first lists instead
	// (fac-as77.19.1, proved at the install seam in install-claude-choice.test.ts).
	onMac(makeMac({ bare: true }), (mac) => {
		installFactory(mac);
		const chains = JSON.parse(readFileSync(chainsFile(mac), "utf8"));
		const models: Array<string> = Object.values(chains).flat().map((entry: { model: string }) => entry.model);
		assert.ok(
			models.every((model) => !model.startsWith("claude-bridge/") && !model.startsWith("anthropic/")),
			"no role's Chain names Claude or pi's own anthropic route, which Anthropic can bill as extra usage",
		);
		assert.equal(
			readFileSync(chainsFile(mac), "utf8"),
			readFileSync(join(repoRoot, "config", "chains-without-claude.json"), "utf8"),
			"a fresh setup writes the shipped Chains naming no Claude model",
		);
	});
});

void test("a sign-in made after the Factory installed reaches its Managers and Runs", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		installFactory(mac);
		signIn(mac);
		setupWithYes(mac, "models");
		const personal = readFileSync(join(mac.home, ".pi", "agent", "auth.json"), "utf8");
		const factory = join(mac.home, ".local", "share", "factory");
		assert.equal(
			readFileSync(join(factory, "pm-agent", "auth.json"), "utf8"),
			personal,
			"the Project Manager folder reads the sign-in",
		);
		assert.equal(readFileSync(join(factory, "pi-agent", "auth.json"), "utf8"), personal, "the Run folder reads the sign-in");
	});
});

void test("a sign-in made inside the Factory's own pi reaches its Runs", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		installFactory(mac);
		const factory = join(mac.home, ".local", "share", "factory");
		const pmAuth = join(factory, "pm-agent", "auth.json");
		mkdirSync(dirname(pmAuth), { recursive: true });
		writeFileSync(pmAuth, '{"test-provider":{"type":"oauth","access":"token"}}\n');
		assert.ok(!existsSync(join(mac.home, ".pi", "agent", "auth.json")), "the person's own pi has no sign-in");
		const printed = setupWithYes(mac, "models");
		assert.match(printed, /now reaches the Factory's Project Managers and Runs/, "the step says the sign-in reaches both folders");
		assert.equal(
			readFileSync(join(factory, "pi-agent", "auth.json"), "utf8"),
			readFileSync(pmAuth, "utf8"),
			"the Run folder reads the Factory pi's sign-in",
		);
	});
});

void test("the models step offers to open the Chains file for editing", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const path = writeChains(mac, testChains);
		signIn(mac);
		const editor = join(mac.home, "bin", "editor");
		const editorLog = join(mac.home, "editor.log");
		mkdirSync(dirname(editor), { recursive: true });
		writeFileSync(editor, `#!/bin/sh\nprintf '%s\\n' "$1" >> "${editorLog}"\n`);
		chmodSync(editor, 0o755);
		const result = setupWith(mac, { ...mac.env, EDITOR: editor }, "models", "--yes", "--edit");
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(logOf(editorLog).trim(), path, "the offer opens the Chains file, the one place models are set");
	});
});

void test("the projects step suggests and makes ~/Projects", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const printed = setupWithYes(mac, "projects");
		assert.ok(existsSync(join(mac.home, "Projects")), "the suggested folder is made");
		assert.equal(profile(mac, "PROJECTS_DIR"), join(mac.home, "Projects"), "the Profile names the folder");
		assert.ok(printed.includes(join(mac.home, "Projects")), "the person is told where new projects will go");
	});
});

void test("the projects step takes the folder the person picks, spaces and all", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const picked = join(mac.home, "work", "my projects");
		setupWithYes(mac, "projects", "--path", picked);
		assert.ok(existsSync(picked), "the picked folder is made");
		assert.equal(profile(mac, "PROJECTS_DIR"), picked, "the Profile names the picked folder");
	});
});

void test("the projects step with the chooser records the folder the person picks", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const picked = join(mac.home, "work", "my chosen");
		const binDir = String(mac.env.PATH).split(":")[0];
		stub(join(binDir, "osascript"), `printf '%s\\n' '${picked}'`);
		const result = setup(mac, "projects", "--yes", "--choose");
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(existsSync(picked), "the chosen folder is made");
		assert.equal(profile(mac, "PROJECTS_DIR"), picked, "the Profile names the chosen folder");
		assert.ok(result.stdout.includes(picked), "the person is told where new projects will go");
	});
});

void test("the projects step with the chooser changes nothing when the person cancels", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		mkdirSync(dirname(mac.profile), { recursive: true });
		const before = "PROJECTS_DIR=/before/path\nPHONE=none\n";
		writeFileSync(mac.profile, before);
		const binDir = String(mac.env.PATH).split(":")[0];
		stub(join(binDir, "osascript"), `printf 'User canceled.\\n' >&2\nexit 1`);
		const result = setup(mac, "projects", "--yes", "--choose");
		assert.notEqual(result.status, 0, "a cancelled chooser exits nonzero");
		assert.equal(readFileSync(mac.profile, "utf8"), before, "an existing Profile is left byte for byte as it was");
		assert.ok(!existsSync(join(mac.home, "Projects")), "no folder is made");
		assert.equal(result.stdout.trim().split("\n").length, 1, "the step prints one line");
		assert.match(result.stdout, /No folder was chosen/, "the line says no folder was chosen");
		assert.match(result.stdout, /scripts\/setup projects --yes --choose/, "the line says how to run the step again");
	});
});

void test("the add-ons step shows the Factory's add-ons ticked and the vetted ones unticked", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const result = setup(mac, "addons");
		assert.notEqual(result.status, 0, "the step changes nothing without a yes");
		assert.match(result.stdout, /\[x\] archon-bar — a menu bar item that lists the Runs in flight/);
		assert.match(result.stdout, /\[x\] archon-web — starts Archon's web page at login/);
		assert.match(result.stdout, /\[x\] bead-preview — opens a Bead as a rendered page beside the pane/);
		assert.match(result.stdout, /\[x\] commands — links the Factory's commands into ~\/\.local\/bin/);
		assert.match(result.stdout, /\[x\] login-jobs — starts the herdr server and the Beads board at login/);
		assert.match(result.stdout, /\[ \] pi-herdr-ding — a sound when a pane waits for you/);
		assert.match(result.stdout, /\[ \] pi-soft-delete — keeps what a destructive command would destroy/);
		assert.match(result.stdout, /\[ \] herdr-click-open — control-click a link in a pane/);
	});
});

void test("the add-ons step records every Factory add-on and no vetted extension by default", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		setupWithYes(mac, "addons");
		assert.equal(profile(mac, "FACTORY_ADDONS"), "archon-bar archon-web bead-preview commands login-jobs", "the Factory's add-ons are ticked");
		assert.equal(profile(mac, "VETTED_EXTENSIONS"), "", "no vetted extension is ticked");
	});
});

void test("the add-ons step records the ticks and unticks the person asks for", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		setupWithYes(mac, "addons", "--on", "pi-soft-delete", "--off", "archon-bar");
		assert.equal(profile(mac, "FACTORY_ADDONS"), "archon-web bead-preview commands login-jobs", "the Factory add-on the person unticked is off");
		assert.equal(profile(mac, "VETTED_EXTENSIONS"), "pi-soft-delete", "the vetted extension the person ticked is on");
	});
});

void test("a fresh setup's install ships a Profile with no phone, so none is inherited from the example", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		installFactory(mac);
		assert.equal(profile(mac, "PHONE"), "none", "the Profile the install shipped says no phone");
		assert.ok(
			!readFileSync(mac.profile, "utf8").split("\n").some((line) => line.startsWith("OUTER_LAYER=")),
			"the shipped Profile sets no outer layer",
		);
		assert.ok(
			!readFileSync(mac.profile, "utf8").split("\n").some((line) => line.startsWith("CONNECTORS=")),
			"the shipped Profile holds no connector key",
		);
	});
});

void test("the phone step after a fresh setup leaves the phone off by default and names the command for later", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		installFactory(mac);
		const printed = setupWithYes(mac, "phone");
		assert.equal(profile(mac, "PHONE"), "none", "the Profile says no phone");
		assert.ok(
			!readFileSync(mac.profile, "utf8").split("\n").some((line) => line.startsWith("OUTER_LAYER=")),
			"the phone step sets no outer layer",
		);
		assert.match(printed, /No phone connection is set up/, "the person is told the phone is off");
		assert.match(printed, /scripts\/setup phone --yes --heeler/, "the command for adding Heeler later is named");
	});
});

void test("the phone step without a yes offers Heeler with its reason and changes nothing", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		installFactory(mac);
		const result = setup(mac, "phone");
		assert.notEqual(result.status, 0, "the step changes nothing without a yes");
		assert.match(result.stdout, /Heeler shows each Project Manager on your phone/, "Heeler is offered with its reason");
	});
});

void test("the phone step without a choice keeps the phone the Profile already names", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		mkdirSync(dirname(mac.profile), { recursive: true });
		writeFileSync(mac.profile, "PHONE=heeler\n");
		setupWithYes(mac, "phone");
		assert.equal(profile(mac, "PHONE"), "heeler", "a re-run keeps Heeler");
		assert.ok(
			!readFileSync(mac.profile, "utf8").split("\n").some((line) => line.startsWith("OUTER_LAYER=")),
			"Heeler stays a screen, not an outer layer",
		);
	});
});

void test("the phone step with --none turns the phone off on a Mac that had Telegram", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		mkdirSync(dirname(mac.profile), { recursive: true });
		writeFileSync(mac.profile, "PHONE=telegram\nOUTER_LAYER=factoryclaw\n");
		setupWithYes(mac, "phone", "--none");
		assert.equal(profile(mac, "PHONE"), "none", "the person's not-now is recorded");
		// Setup writes no outer-layer key of its own; the stale key stays for the Mac's
		// hand cleanup, and install ignores it (fac-38p.2).
		assert.equal(profile(mac, "OUTER_LAYER"), "factoryclaw", "the stale outer-layer key is left alone");
		assert.ok(
			!readFileSync(mac.profile, "utf8").split("\n").some((line) => line.startsWith("CONNECTORS=")),
			"turning the phone off writes no connector key",
		);
	});
});

void test("the phone step with no choice on a legacy Telegram Profile turns the phone off", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		mkdirSync(dirname(mac.profile), { recursive: true });
		writeFileSync(mac.profile, "PHONE=telegram\nOUTER_LAYER=factoryclaw\n");
		setupWithYes(mac, "phone");
		assert.equal(profile(mac, "PHONE"), "none", "the legacy Telegram value is read as none");
		assert.equal(profile(mac, "OUTER_LAYER"), "factoryclaw", "a re-run writes no outer-layer key of its own");
	});
});

void test("the phone step prints the Heeler guide for Heeler", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		const printed = setupWithYes(mac, "phone", "--heeler");
		assert.equal(profile(mac, "PHONE"), "heeler", "the Profile records Heeler");
		assert.ok(
			!readFileSync(mac.profile, "utf8").split("\n").some((line) => line.startsWith("OUTER_LAYER=")),
			"Heeler is a screen, not an outer layer",
		);
		assert.match(printed, /Tailscale/, "the guide names Tailscale");
		assert.match(printed, /Remote Login/, "the guide names Remote Login");
		assert.match(printed, /pair it with this Mac/, "the guide says how to pair Heeler");
	});
});

void test("the phone step refuses --telegram with the usage line", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		installFactory(mac);
		const result = setup(mac, "phone", "--yes", "--telegram");
		assert.notEqual(result.status, 0, "Telegram is gone, so the step refuses it");
		assert.match(result.stderr, /scripts\/setup phone --yes \[--heeler\|--none\]/, "the usage line names the remaining choices");
	});
});

void test("the phone step refuses --both with the usage line", () => {
	onMac(makeMac({ bare: true }), (mac) => {
		installFactory(mac);
		const result = setup(mac, "phone", "--yes", "--both");
		assert.notEqual(result.status, 0, "Telegram is gone, so the step refuses both too");
		assert.match(result.stderr, /scripts\/setup phone --yes \[--heeler\|--none\]/, "the usage line names the remaining choices");
	});
});

void test("the factory step finishes when herdr's pi integration fails", () => {
	onMac(makeMac({ bare: true, herdrIntegrationFails: true }), (mac) => {
		setupWithYes(mac, "herdr");
		const result = setup(mac, "factory", "--yes");
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stderr, /herdr's pi integration did not install/, "the person is told what is missing");
		assert.ok(existsSync(join(mac.home, ".local", "share", "factory", "bin", "factory")), "the Factory still installs");
	});
});

void test("SETUP.md sends an unsigned-in person to pi's own /login and points at the Chains", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.ok(guide.includes("scripts/setup models --yes"), "SETUP.md runs the models step only after the yes");
	assert.match(guide, /`\/login`/, "SETUP.md names pi's own sign-in");
	assert.ok(guide.includes("~/.config/factory/chains.json"), "SETUP.md points at the file that sets the models");
	assert.ok(guide.includes("scripts/setup models --yes --edit"), "SETUP.md offers to open that file");
	assert.match(guide, /changes no model/, "SETUP.md says the step changes no model");
	assert.match(guide, /links that sign-in/, "SETUP.md says a later sign-in reaches the Factory's folders");
});

void test("SETUP.md says Claude is used only on a Mac installed with --claude, through the bridge after a Claude Code sign-in, and skipping it leaves Claude unused", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.match(guide, /Claude is used only on a Mac installed with --claude/, "SETUP.md says Claude is used only on a Mac installed with --claude");
	assert.match(guide, /through the Claude bridge/, "SETUP.md names the bridge as Claude's only route");
	assert.match(guide, /claude auth login/, "SETUP.md names the Claude Code sign-in");
	assert.match(guide, /Claude is simply not used/, "SETUP.md says skipping the sign-in leaves Claude unused");
});

void test("SETUP.md asks for the projects folder, Projects suggested, and the two add-on lists", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.ok(guide.includes("scripts/setup projects --yes"), "SETUP.md runs the projects step");
	assert.match(guide, /`~\/Projects`/, "SETUP.md suggests Projects");
	assert.ok(guide.includes("scripts/setup addons"), "SETUP.md shows the add-on lists");
	assert.match(guide, /all ticked/, "SETUP.md says the Factory add-ons start ticked");
	assert.match(guide, /all unticked/, "SETUP.md says the vetted extensions start unticked");
});

void test("SETUP.md runs install again after the add-ons, and says two add-ons wait for their own installers", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.match(guide, /scripts\/install\.sh\n/, "SETUP.md runs install again so the ticked commands and login jobs take effect");
	assert.match(
		guide,
		/archon-bar and bead-preview are recorded for their own installers/,
		"SETUP.md says archon-bar and bead-preview wait for their own installers",
	);
});

void test("SETUP.md says the core is already installed and names no herdr install", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.match(guide, /already installed the core/, "SETUP.md says the one command already installed the core");
	assert.equal(guide.includes("scripts/setup herdr --yes"), false, "SETUP.md names no herdr install");
});

void test("SETUP.md offers Heeler with a reason and a yes, and names the command for later on a no", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.match(guide, /Heeler shows each Project Manager on your phone/, "SETUP.md gives Heeler's one-line reason");
	assert.ok(guide.includes("scripts/setup phone --yes --heeler"), "a yes runs the Heeler step");
	assert.ok(guide.includes("scripts/setup phone --yes --none"), "a no leaves the phone off");
	assert.match(guide, /add Heeler later/, "SETUP.md says how a no is changed later");
});

void test("SETUP.md ends by saying the Factory is ready and factory new opens its Project Manager", () => {
	const guide = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.match(guide, /Factory is ready/, "SETUP.md says the Factory is ready");
	assert.ok(guide.includes("factory new <name>"), "SETUP.md names factory new as the step after setup");
	assert.match(guide, /opens its Project Manager/, "SETUP.md says the new project opens its Project Manager");
	assert.match(guide, /describes? what they want/, "SETUP.md says the person describes what they want there");
});

