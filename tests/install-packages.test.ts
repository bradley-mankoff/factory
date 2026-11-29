/**
/**
 * The Factory depends on pi packages that live in repos of their own (fac-qpv.8.1), and on
 * the extensions it holds: a Project Manager runs in the Factory's own pi folder,
 * ~/.local/share/factory/pm-agent, and a Run in the Run folder beside it, each loading only
 * the packages and extensions its role needs (fac-0r6.1). The four Manager extensions are
 * copied with the rest of project-manager/, and the recorder among them is copied into the
 * Run pi folder too, because every Run node loads it (fac-8xl, fac-0r6.5). The Human's
 * pi-herdr-ding and pi-soft-delete are his own packages, which install leaves where they
 * are; a Profile's PM_PACKAGES or RUN_PACKAGES adds a package to its own folder alone
 * (fac-iaw.3). The seam is installation: scripts/install.sh runs with a temporary HOME and
 * stand-ins at the system's edges, `pi` among them, and the test reads back the calls pi
 * recorded and the files install leaves on that Mac. Nothing here looks inside install.sh.
 */
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { logOf, makeMac, squashProfile } from "./fixtures/install-mac.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

/** The pi install commands install made, by the agent folder each ran for. */
const piCalls = (log: string): { folder: string; command: string }[] =>
	log
		.trim()
		.split("\n")
		.filter(Boolean)
		.map((line) => {
			const [folder, command] = line.split("\t");
			return { folder, command };
		});

/** The Run pi folder, which every Run node reads. */
const runPiFolder = (home: string): string => join(home, ".local", "share", "factory", "pi-agent");

/** The Managers' pi folder, which every Project Manager reads. */
const managerPiFolder = (home: string): string => join(home, ".local", "share", "factory", "pm-agent");

/** The pi commands install ran for one folder, in the order pi received them. */
const commandsFor = (log: string, folder: string): string[] =>
	piCalls(log)
		.filter((call) => call.folder === folder)
		.map((call) => call.command);

/** The settings a pi folder loads, as pi wrote and install merged them. */
const settings = (folder: string): { packages: string[] } =>
	JSON.parse(readFileSync(join(folder, "settings.json"), "utf8"));

/** Every path under a folder, so a test says a whole tree is untouched, not just its top. */
const tree = (folder: string): string[] =>
	existsSync(folder)
		? readdirSync(folder, { recursive: true, encoding: "utf8" })
			.map((path) => `${path}:${lstatSync(join(folder, path)).isFile() ? readFileSync(join(folder, path), "utf8") : ""}`)
			.sort()
		: [];

test("a Mac whose Profile names no extra packages installs each Factory package into the pi folder that needs it", () => {
	const mac = makeMac({ profile: squashProfile });
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const log = logOf(mac.logs.pi);
		// The Manager's folder gets the Needed group: the Chains, Flows checks, bash
		// timeout, Beads context and the Bead links its replies carry, on the bridge the
		// Chains reach Claude through.
		assert.deepEqual(commandsFor(log, managerPiFolder(mac.home)), [
			"install npm:pi-claude-bridge@0.9.3",
			"install git:github.com/bradley-mankoff/pi-chains",
			"install git:github.com/bradley-mankoff/pi-flows",
			"install git:github.com/bradley-mankoff/pi-bash-timeout",
			"install git:github.com/bradley-mankoff/pi-beads",
			"install git:github.com/bradley-mankoff/pi-links",
		]);
		// The Run folder gets the Chains, Flows checks and bash timeout its nodes need.
		assert.deepEqual(commandsFor(log, runPiFolder(mac.home)), [
			"install git:github.com/bradley-mankoff/pi-chains",
			"install git:github.com/bradley-mankoff/pi-flows",
			"install git:github.com/bradley-mankoff/pi-bash-timeout",
		]);
		// The person's own pi folder is not the Factory's to write.
		assert.deepEqual(commandsFor(log, join(mac.home, ".pi", "agent")), []);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("a fresh install writes nothing under ~/.pi/agent or ~/.agents/skills", () => {
	// The person's pi and shared skills folder stay exactly as they were; the Factory's
	// skills live in the Factory's own folders (fac-0r6.1).
	const mac = makeMac({ profile: squashProfile });
	try {
		const piFolder = join(mac.home, ".pi", "agent");
		const skillsFolder = join(mac.home, ".agents", "skills");
		mkdirSync(join(piFolder, "extensions"), { recursive: true });
		writeFileSync(join(piFolder, "settings.json"), '{"theme":"plain-test"}\n');
		writeFileSync(join(piFolder, "extensions", "hide-tool-calls.ts"), "// the person's own extension\n");
		writeFileSync(join(piFolder, "auth.json"), '{"opencode-go": {"type": "oauth"}}\n');
		mkdirSync(join(skillsFolder, "tdd"), { recursive: true });
		writeFileSync(join(skillsFolder, "tdd", "SKILL.md"), "# the person's own copy\n");
		mkdirSync(join(skillsFolder, "domain-modeling"), { recursive: true });
		writeFileSync(join(skillsFolder, "domain-modeling", "SKILL.md"), "# Matt Pocock's skill\n");
		const piBefore = tree(piFolder);
		const skillsBefore = tree(skillsFolder);

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(tree(piFolder), piBefore, "~/.pi/agent is left exactly as it was");
		assert.deepEqual(tree(skillsFolder), skillsBefore, "~/.agents/skills is left exactly as it was");
		assert.ok(!existsSync(join(skillsFolder, "codebase-design")), "the Factory links no skill into the shared folder");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("the Manager pi folder loads the Needed packages in the settings pi reads", () => {
	const mac = makeMac({ profile: squashProfile });
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(settings(managerPiFolder(mac.home)).packages, [
			"npm:pi-claude-bridge@0.9.3",
			"git:github.com/bradley-mankoff/pi-chains",
			"git:github.com/bradley-mankoff/pi-flows",
			"git:github.com/bradley-mankoff/pi-bash-timeout",
			"git:github.com/bradley-mankoff/pi-beads",
			"git:github.com/bradley-mankoff/pi-links",
		]);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("a personal extension in the person's pi folder is not in the folder a Manager loads", () => {
	const mac = makeMac({ profile: squashProfile });
	try {
		const personal = join(mac.home, ".pi", "agent", "extensions", "hide-tool-calls.ts");
		mkdirSync(dirname(personal), { recursive: true });
		writeFileSync(personal, "// the person's own extension\n");

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(
			readdirSync(join(managerPiFolder(mac.home), "extensions")).sort(),
			["blocked-mark.ts", "ding-hold.ts", "herdr-agent-state.ts", "notices.ts", "status-check.ts", "subagent"],
			"only the extensions install puts there load for a Manager",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("the Manager folder holds the four extensions that make a Manager a Manager", () => {
	const mac = makeMac({ profile: squashProfile });
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		for (const name of ["status-check", "blocked-mark", "notices", "ding-hold"]) {
			const link = join(managerPiFolder(mac.home), "extensions", `${name}.ts`);
			assert.equal(
				readlinkSync(link),
				join(mac.home, ".local", "share", "factory", "project-manager", `${name}.ts`),
				`${name}.ts is linked from the installed project-manager folder`,
			);
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("the Manager folder holds herdr's pi integration, so its pane state and blocked mark reach herdr", () => {
	const mac = makeMac({ profile: squashProfile });
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.ok(
			existsSync(join(managerPiFolder(mac.home), "extensions", "herdr-agent-state.ts")),
			"the integration is in the folder a Manager loads, because the blocked mark reaches herdr through it",
		);
		assert.ok(
			!existsSync(join(mac.home, ".pi", "agent", "extensions", "herdr-agent-state.ts")),
			"the person's own pi folder gets no copy",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("the shipped example Profile's RUN_PACKAGES puts pi-soft-delete in the personal Mac's Run pi folder", () => {
	// The example is the personal Mac's Profile, and its Runs kept soft delete after the
	// Factory stopped installing it (fac-iaw.1, fac-iaw.3).
	const mac = makeMac();
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const softDelete = commandsFor(logOf(mac.logs.pi), runPiFolder(mac.home)).filter((command) =>
			command.includes("pi-soft-delete"),
		);
		assert.deepEqual(
			softDelete,
			["install git:github.com/bradley-mankoff/pi-soft-delete"],
			"the Run pi folder installs the source the example names, once",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("a Profile's RUN_PACKAGES installs each named package into the Run pi folder and no other", () => {
	const mac = makeMac({
		profile: squashProfile,
		profileExtra:
			'RUN_PACKAGES="git:github.com/bradley-mankoff/pi-soft-delete git:github.com/example/pi-extra"\n',
	});
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const log = logOf(mac.logs.pi);
		assert.deepEqual(
			commandsFor(log, runPiFolder(mac.home)),
			[
				"install git:github.com/bradley-mankoff/pi-chains",
				"install git:github.com/bradley-mankoff/pi-flows",
				"install git:github.com/bradley-mankoff/pi-bash-timeout",
				"install git:github.com/bradley-mankoff/pi-soft-delete",
				"install git:github.com/example/pi-extra",
			],
			"each source the Profile names goes into the Run pi folder after the Factory's own",
		);
		assert.deepEqual(
			piCalls(log).filter((call) => call.folder !== runPiFolder(mac.home) && /pi-soft-delete|pi-extra/.test(call.command)),
			[],
			"no other pi folder gets the Profile's extra packages, the person's own included",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("a Profile's PM_PACKAGES installs each named package into the Manager pi folder and no other", () => {
	const mac = makeMac({
		profile: squashProfile,
		profileExtra: 'PM_PACKAGES="git:github.com/bradley-mankoff/pi-herdr-ding git:github.com/example/pi-pm-extra"\n',
	});
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const log = logOf(mac.logs.pi);
		assert.deepEqual(
			commandsFor(log, managerPiFolder(mac.home)),
			[
				"install npm:pi-claude-bridge@0.9.3",
				"install git:github.com/bradley-mankoff/pi-chains",
				"install git:github.com/bradley-mankoff/pi-flows",
				"install git:github.com/bradley-mankoff/pi-bash-timeout",
				"install git:github.com/bradley-mankoff/pi-beads",
				"install git:github.com/bradley-mankoff/pi-links",
				"install git:github.com/bradley-mankoff/pi-herdr-ding",
				"install git:github.com/example/pi-pm-extra",
			],
			"each source the Profile names goes into the Manager pi folder after the Needed group",
		);
		assert.deepEqual(
			piCalls(log).filter((call) => call.folder !== managerPiFolder(mac.home) && /pi-herdr-ding|pi-pm-extra/.test(call.command)),
			[],
			"no other pi folder gets the Manager's extra packages, the person's own included",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("a Manager's merged settings keep the packages the Profile's PM_PACKAGES names", () => {
	const mac = makeMac({
		profile: squashProfile,
		profileExtra: "PM_PACKAGES='git:github.com/bradley-mankoff/pi-herdr-ding'\n",
	});
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(settings(managerPiFolder(mac.home)).packages, [
			"npm:pi-claude-bridge@0.9.3",
			"git:github.com/bradley-mankoff/pi-chains",
			"git:github.com/bradley-mankoff/pi-flows",
			"git:github.com/bradley-mankoff/pi-bash-timeout",
			"git:github.com/bradley-mankoff/pi-beads",
			"git:github.com/bradley-mankoff/pi-links",
			"git:github.com/bradley-mankoff/pi-herdr-ding",
		]);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("dropping a source from PM_PACKAGES stops a Manager loading it at the next install", () => {
	const mac = makeMac({
		profile: squashProfile,
		profileExtra: "PM_PACKAGES='git:github.com/bradley-mankoff/pi-herdr-ding'\n",
	});
	try {
		const first = mac.install();
		assert.equal(first.status, 0, first.stderr || first.stdout);
		assert.ok(settings(managerPiFolder(mac.home)).packages.includes("git:github.com/bradley-mankoff/pi-herdr-ding"));

		writeFileSync(mac.profile, squashProfile);
		const second = mac.install();
		assert.equal(second.status, 0, second.stderr || second.stdout);
		assert.deepEqual(settings(managerPiFolder(mac.home)).packages, [
			"npm:pi-claude-bridge@0.9.3",
			"git:github.com/bradley-mankoff/pi-chains",
			"git:github.com/bradley-mankoff/pi-flows",
			"git:github.com/bradley-mankoff/pi-bash-timeout",
			"git:github.com/bradley-mankoff/pi-beads",
			"git:github.com/bradley-mankoff/pi-links",
		]);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("a Run's merged settings keep the packages the Profile's RUN_PACKAGES names", () => {
	// install merges the Factory's settings.json over the file pi wrote, and that file is the
	// last word on which packages a Run loads. The Profile's extras therefore go in after the
	// merge, or pi's record of them would be overwritten and the package fetched but never
	// loaded (fac-iaw.3).
	const mac = makeMac({
		profile: squashProfile,
		profileExtra: "RUN_PACKAGES='git:github.com/bradley-mankoff/pi-soft-delete'\n",
	});
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(settings(runPiFolder(mac.home)).packages, [
			"npm:pi-claude-bridge@0.9.3",
			"git:github.com/bradley-mankoff/pi-chains",
			"git:github.com/bradley-mankoff/pi-flows",
			"git:github.com/bradley-mankoff/pi-bash-timeout",
			"git:github.com/bradley-mankoff/pi-soft-delete",
		]);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("with RUN_PACKAGES and PM_PACKAGES unset, each folder loads only the Factory's own packages", () => {
	const mac = makeMac({ profile: squashProfile });
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(settings(runPiFolder(mac.home)).packages, [
			"npm:pi-claude-bridge@0.9.3",
			"git:github.com/bradley-mankoff/pi-chains",
			"git:github.com/bradley-mankoff/pi-flows",
			"git:github.com/bradley-mankoff/pi-bash-timeout",
		]);
		assert.deepEqual(settings(managerPiFolder(mac.home)).packages, [
			"npm:pi-claude-bridge@0.9.3",
			"git:github.com/bradley-mankoff/pi-chains",
			"git:github.com/bradley-mankoff/pi-flows",
			"git:github.com/bradley-mankoff/pi-bash-timeout",
			"git:github.com/bradley-mankoff/pi-beads",
			"git:github.com/bradley-mankoff/pi-links",
		]);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("a Run's pi folder keeps the bash timeout in the settings pi reads", () => {
	// install runs `pi install` and then merges the Factory's own settings.json over the file
	// pi wrote, so the Factory's file is the last word on which packages a Run loads. A
	// package missing there is fetched but never loaded.
	const mac = makeMac();
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const loaded = settings(runPiFolder(mac.home));
		assert.ok(
			loaded.packages.includes("git:github.com/bradley-mankoff/pi-bash-timeout"),
			`the merged settings list the bash timeout, so a hung bash call ends: ${JSON.stringify(loaded.packages)}`,
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("both pi folders read the Chains file the Profile names, and the Manager folder shares the person's login", () => {
	const mac = makeMac();
	try {
		const auth = join(mac.home, ".pi", "agent", "auth.json");
		writeFileSync(auth, '{"opencode-go": {"type": "oauth"}}\n');
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const chains = join(mac.home, ".config", "factory", "chains.json");
		assert.equal(
			readlinkSync(join(runPiFolder(mac.home), "chains.json")),
			chains,
			"the Factory's pi folder links to the Profile's Chains, so a Run's nodes read the same Chains",
		);
		assert.equal(
			readlinkSync(join(managerPiFolder(mac.home), "chains.json")),
			chains,
			"the Manager folder links to the Profile's Chains, so a Project Manager starts on its Chain",
		);
		assert.equal(
			readlinkSync(join(managerPiFolder(mac.home), "auth.json")),
			auth,
			"the Manager folder reads the person's login file rather than copying it",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("install says that Project Managers use the person's pi login", () => {
	const mac = makeMac({ profile: squashProfile });
	try {
		writeFileSync(join(mac.home, ".pi", "agent", "auth.json"), '{"opencode-go": {"type": "oauth"}}\n');
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.match(
			result.stdout,
			/Project Managers use your pi login at ~\/\.pi\/agent\/auth\.json; no separate login is needed\./,
			"the installer states the borrowed login in one line",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("install says how to log in once when the Mac has no pi login to borrow", () => {
	const mac = makeMac({ profile: squashProfile });
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.match(
			result.stdout,
			/Project Managers have no pi login yet; log in once with: PI_CODING_AGENT_DIR=.*pm-agent pi/,
			"the installer names the one login a Mac without a personal pi needs",
		);
		assert.ok(!existsSync(join(managerPiFolder(mac.home), "auth.json")), "no login file is invented");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("install makes no repairs for an earlier install, so a file it did not make is the Mac's own", () => {
	// The Factory is greenfield: install writes the Factory's own files and repairs nothing
	// an earlier install left. An old link into the pi-extensions folder and the old accounts
	// file stay as that Mac has them.
	const mac = makeMac();
	try {
		const extensions = join(mac.home, ".pi", "agent", "extensions");
		const old = join(mac.home, ".local", "share", "factory", "pi-extensions");
		mkdirSync(old, { recursive: true });
		writeFileSync(join(old, "bd-prime.ts"), "// an earlier install\n");
		mkdirSync(extensions, { recursive: true });
		symlinkSync(join(old, "bd-prime.ts"), join(extensions, "bd-prime.ts"));
		const own = join(extensions, "hide-tool-calls.ts");
		writeFileSync(own, "// the Human's own copy\n");
		const accounts = join(mac.home, ".local", "share", "factory", "accounts.json");
		writeFileSync(accounts, '{"claude-bridge": "an earlier install"}\n');

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(readlinkSync(join(extensions, "bd-prime.ts")), join(old, "bd-prime.ts"), "the old link is left as it is");
		assert.equal(readFileSync(own, "utf8"), "// the Human's own copy\n", "the person's own extension file is left alone");
		assert.equal(readFileSync(accounts, "utf8"), '{"claude-bridge": "an earlier install"}\n', "the old accounts file is left alone");
		assert.equal(
			lstatSync(join(managerPiFolder(mac.home), "extensions", "subagent")).isSymbolicLink(),
			true,
			"the subagent extension in the Manager's own folder is a link install makes",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("install puts the session activity recorder in the Run pi folder, a real file rather than a link", () => {
	// A Run node appends its Workflow, Bead, model, outcome and cost to the local store
	// (fac-0r6.5), so every Run node loads the recorder. A real file, so install replaces it
	// on every run and no Profile entry is needed to keep it.
	const mac = makeMac({ profile: squashProfile });
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const installed = join(runPiFolder(mac.home), "extensions", "activity.ts");
		assert.equal(
			readFileSync(installed, "utf8"),
			readFileSync(join(repoRoot, "project-manager", "activity.ts"), "utf8"),
			"the Run pi folder holds the recorder this repo ships",
		);
		assert.equal(lstatSync(installed).isSymbolicLink(), false, "the recorder is install's own file, not a Profile's link");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("install links the activity command where a session's PATH finds it", () => {
	// The recorder appends by running `activity`, so install puts it beside factory in
	// ~/.local/bin (fac-0r6.5).
	const mac = makeMac({ profile: squashProfile });
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const link = join(mac.home, ".local", "bin", "activity");
		assert.equal(readlinkSync(link), join(mac.home, ".local", "share", "factory", "bin", "activity"), "activity is on PATH");
		assert.equal(existsSync(join(mac.home, ".local", "share", "factory", "bin", "activity")), true, "the command install copies is there");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
