/**
 * The Factory depends on pi packages that live in repos of their own (fac-qpv.8.1); its own
 * pi extensions are the four a Project Manager loads, which install copies with the rest of
 * project-manager/, and the recorder among those four, which install also copies into the Run
 * pi folder, because every Run node loads it (fac-8xl, fac-0r6.5). The Human's pi-herdr-ding
 * and pi-soft-delete are his own packages, which install leaves where they are, and a
 * Profile's RUN_PACKAGES is how a Mac's Runs load a package beyond the Factory's (fac-iaw.3).
 * The seam is installation:
 * scripts/install.sh runs with a temporary HOME and stand-ins at the system's edges, `pi`
 * among them, and the test reads back the calls pi recorded and the files install leaves on
 * that Mac. Nothing here looks inside install.sh.
 */
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

/** The pi commands install ran for one folder, in the order pi received them. */
const commandsFor = (log: string, folder: string): string[] =>
	piCalls(log)
		.filter((call) => call.folder === folder)
		.map((call) => call.command);

/** The settings a pi folder loads, as pi wrote and install merged them. */
const settings = (folder: string): { packages: string[] } =>
	JSON.parse(readFileSync(join(folder, "settings.json"), "utf8"));

test("a Mac whose Profile names no extra packages installs each Factory package into the pi folder that needs it", () => {
	const mac = makeMac({ profile: squashProfile });
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const log = logOf(mac.logs.pi);
		// The Human's own pi gets the four packages Project Managers and his sessions use:
		// Beads, Bead links, Chains and the bash timeout.
		assert.deepEqual(commandsFor(log, join(mac.home, ".pi", "agent")), [
			"install git:github.com/bradley-mankoff/pi-beads",
			"install git:github.com/bradley-mankoff/pi-links",
			"install git:github.com/bradley-mankoff/pi-chains",
			"install git:github.com/bradley-mankoff/pi-bash-timeout",
		]);
		// The Factory's pi folder, which every Run node reads, gets the Chains, Flows and bash
		// timeout. pi-herdr-ding and pi-soft-delete are not here: they are the Human's own.
		assert.deepEqual(commandsFor(log, runPiFolder(mac.home)), [
			"install git:github.com/bradley-mankoff/pi-chains",
			"install git:github.com/bradley-mankoff/pi-flows",
			"install git:github.com/bradley-mankoff/pi-bash-timeout",
		]);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

test("a Mac whose Profile names no extra packages gets neither pi-herdr-ding nor pi-soft-delete", () => {
	// The Human's own pi and pi setup carry those two packages; the Factory neither needs them
	// for a third party to run it nor should put them anywhere (fac-iaw.3).
	const mac = makeMac({ profile: squashProfile });
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const packages = piCalls(logOf(mac.logs.pi)).filter((call) => /pi-herdr-ding|pi-soft-delete/.test(call.command));
		assert.deepEqual(packages, [], "the two packages are installed by the Mac's own setup, not by install");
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
			"no other pi folder gets the Profile's extra packages, the Human's own included",
		);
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

test("with RUN_PACKAGES unset, a Run loads only the Factory's own packages", () => {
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

test("both pi folders read the Chains file the Profile names", () => {
	const mac = makeMac();
	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const chains = join(mac.home, ".config", "factory", "chains.json");
		assert.equal(readlinkSync(join(mac.home, ".pi", "agent", "chains.json")), chains, "the Human's pi links to the Profile's Chains");
		assert.equal(
			readlinkSync(join(runPiFolder(mac.home), "chains.json")),
			chains,
			"the Factory's pi links to the Profile's Chains, so a Run's nodes read the same Chains",
		);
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
		assert.equal(readFileSync(own, "utf8"), "// the Human's own copy\n", "the Human's own extension file is left alone");
		assert.equal(readFileSync(accounts, "utf8"), '{"claude-bridge": "an earlier install"}\n', "the old accounts file is left alone");
		assert.equal(lstatSync(join(extensions, "subagent")).isSymbolicLink(), true, "the subagent extension stays a link install makes");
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
