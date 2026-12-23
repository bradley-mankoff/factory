/**
 * The Factory depends on pi packages that live in repos of their own (fac-qpv.8.1), and on
 * the extensions it holds: a Project Manager runs in the Factory's own pi folder,
 * ~/.local/share/factory/pm-agent, and a Run in the Run folder beside it, each loading only
 * the packages and extensions its role needs (fac-0r6.1). The Manager extensions are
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
import { logOf, makeMac, piCalls, squashProfile } from "./fixtures/install-mac.ts";

const repoRoot = join(import.meta.dirname, "..");

/** The Run pi folder, which every Run node reads. */
const runPiFolder = (home: string): string => join(home, ".local", "share", "factory", "pi-agent");

/** The Managers' pi folder, which every Project Manager reads. */
const managerPiFolder = (home: string): string => join(home, ".local", "share", "factory", "pm-agent");
const flat = (text: string): string => text.replaceAll(/\s+/g, " ");

/** The pi commands install ran for one folder, in the order pi received them. */
const commandsFor = (log: string, folder: string): Array<string> =>
	piCalls(log)
		.filter((call) => call.folder === folder)
		.map((call) => call.command);

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks the pi settings before the test reads the packages they load. */
function isSettings(value: unknown): value is { packages: Array<string>; cacheWarming?: string } {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("packages" in value)) {
		return false;
	}

	if (!Array.isArray(value.packages) || !value.packages.every(isString)) {
		return false;
	}

	if ("cacheWarming" in value && typeof value.cacheWarming !== "string") {
		return false;
	}

	return true;
}

/** The settings a pi folder loads, as pi wrote and install merged them. */
const settings = (folder: string): { packages: Array<string>; cacheWarming?: string } => {
	const parsed: unknown = JSON.parse(readFileSync(join(folder, "settings.json"), "utf8"));

	if (!isSettings(parsed)) {
		throw new Error(`install left ${folder}/settings.json without a package list`);
	}

	return parsed;
};

/** The Gemini bridge a Manager Chain's antigravity entry reaches the Google plan through,
 * which install adds only on a Mac where agy is installed (fac-as77.98). */
const geminiBridge = "npm:@estebanforge/pi-antigravity-bridge@1.23.12";

/** The Needed group a Manager loads, in the order pi records it (fac-qpv.8.1), on a Mac
 * without agy: the bridge a Chain's claude-bridge entries reach Claude through, then the
 * Chains, the Flows checks, the bash timeout, the Beads context, the Bead links and the web
 * search the agents research with, pinned to one version so pi update --extensions cannot
 * move it (fac-691, fac-as77.98). The Gemini bridge joins them only where agy is. */
const neededManagerPackages = [
	"git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.2",
	"git:github.com/bradley-mankoff/pi-chains",
	"git:github.com/bradley-mankoff/pi-flows",
	"git:github.com/bradley-mankoff/pi-bash-timeout",
	"git:github.com/bradley-mankoff/pi-beads",
	"git:github.com/bradley-mankoff/pi-links",
	"npm:pi-web-access@0.48.0",
];

/** The same group on a Mac where agy is installed: the Gemini bridge goes in after the
 * Claude bridge, where install puts it before the rest of the Needed group. */
const [claudeBridge, ...otherManagerPackages] = neededManagerPackages;
const neededManagerPackagesWithAgy = [claudeBridge, geminiBridge, ...otherManagerPackages];

/** A list of package sources as the pi commands that install them. */
const installCommands = (sources: Array<string>): Array<string> => sources.map((source) => `install ${source}`);

/** An extension file on the Mac, outside every Factory folder, as a Mac's own extension is. */
const extensionFile = (mac: { home: string }, name: string): string => {
	const path = join(mac.home, "work", "extensions", name);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, "// this Mac's own extension\n");

	return path;
};

/** The extensions folder in the Managers' pi folder, where a Manager loads an extension from. */
const managerExtensions = (home: string): string => join(managerPiFolder(home), "extensions");

/** Whether the extensions folder holds an entry of that name. lstat does not follow a link,
 * so a link to a file that is gone still counts: a Manager would still try to load it. */
const hasExtension = (home: string, name: string): boolean =>
	lstatSync(join(managerExtensions(home), name), { throwIfNoEntry: false }) !== undefined;

/** The packages every Run loads, in the order pi records it (fac-qpv.8.1), with the web
 * search a research or task node searches with (fac-691). */
const neededRunPackages = [
	"git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.2",
	"git:github.com/bradley-mankoff/pi-chains",
	"git:github.com/bradley-mankoff/pi-flows",
	"git:github.com/bradley-mankoff/pi-bash-timeout",
	"npm:pi-web-access@0.48.0",
];

/** Every path under a folder with the file's contents, so a test says a whole tree is
 * untouched, not just its top; a link or a folder carries no contents. */
const treeContents = (folder: string): Array<string> =>
	existsSync(folder)
		? readdirSync(folder, { recursive: true, encoding: "utf8" })
			.map((path) => `${path}:${lstatSync(join(folder, path)).isFile() ? readFileSync(join(folder, path), "utf8") : ""}`)
			.sort()
		: [];

void test("a Mac whose Profile names no extra packages installs each Factory package into the pi folder that needs it", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const log = logOf(mac.logs.pi);
		// The Manager's folder gets the Needed group, on the bridge the Chains reach Claude
		// through.
		assert.deepEqual(commandsFor(log, managerPiFolder(mac.home)), installCommands(neededManagerPackages));
		// The Run folder gets the Chains, Flows checks, bash timeout and web search its nodes
		// need, and no Gemini bridge: inside a Run every agy command would run twice
		// (fac-as77.98, fac-as77.99.1).
		assert.deepEqual(commandsFor(log, runPiFolder(mac.home)), [
			"install git:github.com/bradley-mankoff/pi-chains",
			"install git:github.com/bradley-mankoff/pi-flows",
			"install git:github.com/bradley-mankoff/pi-bash-timeout",
			"install npm:pi-web-access@0.48.0",
		]);
		// The person's own pi folder is not the Factory's to write.
		assert.deepEqual(commandsFor(log, join(mac.home, ".pi", "agent")), []);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("on a Mac with agy, the Manager pi folder adds the pinned Gemini bridge and the Run folder still gets none", () => {
	const mac = makeMac({ profile: squashProfile, agy: true });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const log = logOf(mac.logs.pi);
		assert.deepEqual(commandsFor(log, managerPiFolder(mac.home)), installCommands(neededManagerPackagesWithAgy));
		assert.deepEqual(settings(managerPiFolder(mac.home)).packages, neededManagerPackagesWithAgy);
		// The Runs' folder gets no Gemini bridge: inside a Run every agy command would run twice
		// (fac-as77.98, fac-as77.99.1).
		assert.equal(commandsFor(log, runPiFolder(mac.home)).includes(`install ${geminiBridge}`), false);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Mac whose Factory pi folders hold the old npm bridge installs the fork into both and removes the npm copy", () => {
	// The bridge is pinned once for both Factory pi folders, so a Mac on the old npm pin moves
	// to the fork in the Run folder and the Managers' folder alike, and keeps no npm copy
	// beside it (fac-mre8.20).
	const mac = makeMac({ profile: squashProfile });

	try {
		for (const folder of [runPiFolder(mac.home), managerPiFolder(mac.home)]) {
			rmSync(join(folder, "git", "github.com", "bradley-mankoff", "pi-claude-bridge"), { recursive: true, force: true });
			mkdirSync(join(folder, "npm", "node_modules", "pi-claude-bridge"), { recursive: true });
			writeFileSync(join(folder, "npm", "node_modules", "pi-claude-bridge", "package.json"), '{"version": "0.9.3"}\n');
			writeFileSync(join(folder, "settings.json"), `${JSON.stringify({ packages: ["npm:pi-claude-bridge@0.9.3"] })}\n`);
		}

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const log = logOf(mac.logs.pi);

		for (const folder of [runPiFolder(mac.home), managerPiFolder(mac.home)]) {
			assert.ok(
				commandsFor(log, folder).includes("install git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.2"),
				`${folder} installs the fork in its own git folder`,
			);
			assert.equal(
				existsSync(join(folder, "npm", "node_modules", "pi-claude-bridge")),
				false,
				`${folder} keeps no npm copy of the bridge`,
			);
			assert.ok(
				settings(folder).packages.includes("git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.2"),
				`${folder} loads the fork`,
			);
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a fresh install writes nothing under ~/.pi/agent or ~/.agents/skills", () => {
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
		const piBefore = treeContents(piFolder);
		const skillsBefore = treeContents(skillsFolder);

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(treeContents(piFolder), piBefore, "~/.pi/agent is left exactly as it was");
		assert.deepEqual(treeContents(skillsFolder), skillsBefore, "~/.agents/skills is left exactly as it was");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the Manager pi folder loads the Needed packages in the settings pi reads", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(settings(managerPiFolder(mac.home)).packages, neededManagerPackages);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Manager's installed settings turn pi's background cache warming off", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(settings(managerPiFolder(mac.home)).cacheWarming, "off");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Run's installed settings turn pi's background cache warming off", () => {
	// From pi 1.5.1 the default sends billed warm-up calls between runs; the Runs move
	// past it with the build set, so their folder names off the way the Managers' does.
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(settings(runPiFolder(mac.home)).cacheWarming, "off");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a personal extension in the person's pi folder is not in the folder a Manager loads", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const personal = join(mac.home, ".pi", "agent", "extensions", "hide-tool-calls.ts");
		mkdirSync(dirname(personal), { recursive: true });
		writeFileSync(personal, "// the person's own extension\n");

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(
			readdirSync(join(managerPiFolder(mac.home), "extensions")).sort(),
			["activity.ts", "ask-reminder.ts", "blocked-mark.ts", "herdr-agent-state.ts", "model-roles.ts", "notices.ts", "out-of-work.ts", "pane-name.ts", "scout-lookups.ts", "status-check.md", "status-check.ts", "subagent", "tool-less-ember.ts", "tool-result-cap.ts"],
			"only the extensions install puts there load for a Manager",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the Manager folder holds the eleven extensions that make a Manager a Manager", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		for (const name of ["status-check", "blocked-mark", "notices", "pane-name", "activity", "scout-lookups", "out-of-work", "model-roles", "ask-reminder", "tool-result-cap", "tool-less-ember"]) {
			const link = join(managerPiFolder(mac.home), "extensions", `${name}.ts`);
			assert.equal(
				readlinkSync(link),
				join(mac.home, ".local", "share", "factory", "project-manager", `${name}.ts`),
				`${name}.ts is linked from the installed project-manager folder`,
			);
		}

		assert.equal(
			readlinkSync(join(managerPiFolder(mac.home), "extensions", "status-check.md")),
			join(mac.home, ".local", "share", "factory", "project-manager", "status-check.md"),
			"status-check.md sits beside the extension that reads it (fac-oky)",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the Manager folder holds the worktree-check prompt template beside the check's text", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			readlinkSync(join(managerPiFolder(mac.home), "prompts", "worktree-check.md")),
			join(mac.home, ".local", "share", "factory", "project-manager", "worktree-check.md"),
			"/worktree-check is linked from the installed project-manager folder into the prompts pi loads",
		);
		const template = readFileSync(join(managerPiFolder(mac.home), "prompts", "worktree-check.md"), "utf8");
		assert.match(template, /bin\/worktrees/, "the template runs the worktree report");
		assert.match(template, /approv/i, "the template asks for approval before removing anything");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the installed /chains prompt, linked into the Manager folder, and shared rules say a pane's Chains file is made only at a /chains save (fac-as77.139.2)", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			readlinkSync(join(managerPiFolder(mac.home), "prompts", "chains.md")),
			join(mac.home, ".local", "share", "factory", "project-manager", "chains.md"),
			"/chains is linked from the installed project-manager folder into the prompts pi loads",
		);

		const installedShared = flat(readFileSync(join(mac.home, ".local", "share", "factory", "project-manager", "shared.md"), "utf8"));
		assert.match(installedShared, /Every Manager pane reads the Mac's shared Chains file unless the person ran `\/chains` in that pane without `--holistic`/, "the installed shared rules say a pane follows the shared Chains file until the person runs /chains there without --holistic");
		assert.match(installedShared, /No agent writes, edits or copies a pane's own Chains file any other way/, "the installed shared rules say no agent makes a pane's Chains file any other way");

		const installedChains = flat(readFileSync(join(managerPiFolder(mac.home), "prompts", "chains.md"), "utf8"));
		assert.match(installedChains, /when it is missing, copy the Mac-wide file to the scratch file instead/, "the installed /chains prompt starts a first scoped edit from a scratch copy of the shared file");
		assert.match(installedChains, /Do not create this pane's file[^.]*yet: it comes into being only at the save/, "the installed /chains prompt creates the pane's file only at the save");
		assert.match(installedChains, /an abandoned or refused edit leaves no pane file/, "the installed /chains prompt leaves no pane file after an abandoned or refused edit");
		assert.match(installedChains, /for a scoped save, first make the target's folder if it is missing/, "the installed /chains prompt makes the pane's folder at the save, just before the move");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the Manager folder holds herdr's pi integration, so its pane state and blocked mark reach herdr", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.ok(
			existsSync(join(managerPiFolder(mac.home), "extensions", "herdr-agent-state.ts")),
			"herdr's integration is in the folder a Manager loads, which is where the blocked mark reaches herdr",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the shipped example installs no extra package into the Run pi folder", () => {
	// The example is neutral: a stranger's install adds nothing outside the Factory's folders
	// until the Profile names it (fac-amz.5, fac-0r6.2). A Mac that wants soft delete names it
	// in RUN_PACKAGES, as the test below does.
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(
			commandsFor(logOf(mac.logs.pi), runPiFolder(mac.home)),
			[
				"install git:github.com/bradley-mankoff/pi-chains",
				"install git:github.com/bradley-mankoff/pi-flows",
				"install git:github.com/bradley-mankoff/pi-bash-timeout",
				"install npm:pi-web-access@0.48.0",
			],
			"the Run pi folder gets the Factory's own packages and no extra one",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Profile's RUN_PACKAGES installs each named package into the Run pi folder and no other", () => {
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
				"install npm:pi-web-access@0.48.0",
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

void test("a Profile's PM_PACKAGES installs each named package into the Manager pi folder and no other", () => {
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
			[...installCommands(neededManagerPackages), "install git:github.com/bradley-mankoff/pi-herdr-ding", "install git:github.com/example/pi-pm-extra"],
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

void test("a Manager's merged settings keep the packages the Profile's PM_PACKAGES names", () => {
	const mac = makeMac({
		profile: squashProfile,
		profileExtra: "PM_PACKAGES='git:github.com/bradley-mankoff/pi-herdr-ding'\n",
	});

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(settings(managerPiFolder(mac.home)).packages, [
			...neededManagerPackages,
			"git:github.com/bradley-mankoff/pi-herdr-ding",
		]);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("dropping a source from PM_PACKAGES stops a Manager loading it at the next install", () => {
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
		assert.deepEqual(settings(managerPiFolder(mac.home)).packages, neededManagerPackages);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the shipped example installs no extra package into the Manager pi folder", () => {
	// The example is neutral: a stranger's Managers run on the core alone, and a Mac that
	// wants its own packages names them in PM_PACKAGES (fac-amz.5, fac-0r6.2), as the test
	// above does.
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(
			commandsFor(logOf(mac.logs.pi), managerPiFolder(mac.home)),
			installCommands(neededManagerPackages),
			"the Manager folder gets the Needed group and no extra package",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the shipped example links no outside extension file into the Manager folder", () => {
	// The example is neutral: a loose extension file on the Mac reaches a Manager only where
	// the Profile's PM_EXTENSIONS names it (fac-amz.5, fac-0r6.2), as the test below does.
	const mac = makeMac();

	try {
		const extensions = join(mac.home, ".pi", "agent", "extensions");
		mkdirSync(extensions, { recursive: true });

		for (const name of ["file-links.ts", "hide-tool-calls.ts"]) {writeFileSync(join(extensions, name), "// the person's own extension\n");}

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		for (const name of ["file-links.ts", "hide-tool-calls.ts"]) {
			assert.equal(hasExtension(mac.home, name), false, `${name} is not linked into the folder a Manager loads`);
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Profile's PM_EXTENSIONS links each named extension into the Manager pi folder and no other", () => {
	const mac = makeMac({ profile: squashProfile, profileExtra: 'PM_EXTENSIONS="$HOME/work/extensions/chatgpt-seats.ts"\n' });

	try {
		const extension = extensionFile(mac, "chatgpt-seats.ts");

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(readlinkSync(join(managerExtensions(mac.home), "chatgpt-seats.ts")), extension, "the named extension is linked into the Manager folder");
		assert.equal(existsSync(join(runPiFolder(mac.home), "extensions", "chatgpt-seats.ts")), false, "a Run's folder is not a Manager's");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("dropping a path from PM_EXTENSIONS removes that link and no other", () => {
	const mac = makeMac({
		profile: squashProfile,
		profileExtra: 'PM_EXTENSIONS="$HOME/work/extensions/chatgpt-seats.ts $HOME/work/extensions/old-seats.ts"\n',
	});

	try {
		const kept = extensionFile(mac, "chatgpt-seats.ts");
		const dropped = extensionFile(mac, "old-seats.ts");
		const first = mac.install();
		assert.equal(first.status, 0, first.stderr || first.stdout);
		assert.equal(readlinkSync(join(managerExtensions(mac.home), "old-seats.ts")), dropped, "both listed extensions are linked first");

		writeFileSync(mac.profile, squashProfile + 'PM_EXTENSIONS="$HOME/work/extensions/chatgpt-seats.ts"\n');
		const second = mac.install();
		assert.equal(second.status, 0, second.stderr || second.stdout);

		assert.equal(hasExtension(mac.home, "old-seats.ts"), false, "the dropped extension's link is gone");
		assert.equal(readlinkSync(join(managerExtensions(mac.home), "chatgpt-seats.ts")), kept, "the kept extension stays linked");

		for (const name of ["status-check.ts", "status-check.md", "blocked-mark.ts", "notices.ts", "pane-name.ts", "activity.ts", "scout-lookups.ts", "out-of-work.ts", "model-roles.ts", "ask-reminder.ts", "tool-result-cap.ts", "tool-less-ember.ts", "subagent"]) {
			assert.ok(lstatSync(join(managerExtensions(mac.home), name)).isSymbolicLink(), `${name}, which install links itself, stays linked`);
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("PM_EXTENSIONS naming a file this Mac does not have links nothing and says so", () => {
	// The shipped example names the personal Mac's own files, which another Mac need not
	// have: install reports the path and makes no link, rather than leaving one that dangles.
	const mac = makeMac({ profile: squashProfile, profileExtra: 'PM_EXTENSIONS="$HOME/work/extensions/gone.ts"\n' });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(hasExtension(mac.home, "gone.ts"), false, "no link is made, dangling or otherwise");
		assert.match(result.stderr, /PM_EXTENSIONS names .*gone\.ts, which this Mac does not have/, "install names the path it did not link");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a link to a named extension that has since left the Mac is removed at the next install", () => {
	// A Manager must not start with a link to a file that is gone: install says the Profile
	// names a path it cannot link, and drops the link the earlier install made to it.
	const mac = makeMac({ profile: squashProfile, profileExtra: 'PM_EXTENSIONS="$HOME/work/extensions/chatgpt-seats.ts"\n' });

	try {
		const extension = extensionFile(mac, "chatgpt-seats.ts");
		const first = mac.install();
		assert.equal(first.status, 0, first.stderr || first.stdout);
		assert.equal(readlinkSync(join(managerExtensions(mac.home), "chatgpt-seats.ts")), extension, "the file is linked first");

		rmSync(extension);
		const second = mac.install();
		assert.equal(second.status, 0, second.stderr || second.stdout);

		assert.equal(hasExtension(mac.home, "chatgpt-seats.ts"), false, "the link to the missing file is gone");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Run's merged settings keep the packages the Profile's RUN_PACKAGES names", () => {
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
			...neededRunPackages,
			"git:github.com/bradley-mankoff/pi-soft-delete",
		]);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with RUN_PACKAGES unset, a Run loads only the Factory's own packages", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(settings(runPiFolder(mac.home)).packages, neededRunPackages);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Run's pi folder keeps the bash timeout in the settings pi reads", () => {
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

void test("both pi folders read the Chains file the Profile names", () => {
	const mac = makeMac();

	try {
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
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install keeps a Manager's own chains file instead of re-linking it", () => {
	const mac = makeMac();

	try {
		const first = mac.install();
		assert.equal(first.status, 0, first.stderr || first.stdout);

		const managerChains = join(managerPiFolder(mac.home), "chains.json");
		rmSync(managerChains);
		const scoped = '{"pm": [{"model": "scoped-only"}]}\n';
		writeFileSync(managerChains, scoped);

		const second = mac.install();
		assert.equal(second.status, 0, second.stderr || second.stdout);

		assert.equal(
			lstatSync(managerChains).isSymbolicLink(),
			false,
			"a Manager's own chains file is a scoped edit, so the next install never silently wipes it back to a link",
		);
		assert.equal(readFileSync(managerChains, "utf8"), scoped, "the scoped edit survives the next install");
		assert.equal(
			readlinkSync(join(runPiFolder(mac.home), "chains.json")),
			join(mac.home, ".config", "factory", "chains.json"),
			"the Run folder still links, so a build's routing always comes from the Mac-wide file",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install keeps a pane's own chains file, so a scoped edit reaches only that pane", () => {
	// True per-pane scoping (fac-tue.2, Human decision option (a)): the pane's file lives
	// under the Manager folder in the per-pane path start names. Install makes the folder
	// and leaves real pane files as they are, so the next install never wipes a scoped edit.
	const mac = makeMac();

	try {
		const first = mac.install();
		assert.equal(first.status, 0, first.stderr || first.stdout);
		assert.ok(
			existsSync(join(managerPiFolder(mac.home), "chains")),
			"install makes the per-pane folder, so a pane's first scoped save has somewhere to land",
		);

		const paneChains = join(managerPiFolder(mac.home), "chains", "pm-repo.json");
		const scoped = '{"pm": [{"model": "scoped-only"}]}\n';
		writeFileSync(paneChains, scoped);

		const second = mac.install();
		assert.equal(second.status, 0, second.stderr || second.stdout);

		assert.equal(
			lstatSync(paneChains).isSymbolicLink(),
			false,
			"a pane's own chains file stays a real file, so the edit reaches only that pane",
		);
		assert.equal(readFileSync(paneChains, "utf8"), scoped, "the pane's scoped edit survives the next install");
		assert.equal(
			readlinkSync(join(managerPiFolder(mac.home), "chains.json")),
			join(mac.home, ".config", "factory", "chains.json"),
			"the shared fallback still links to the Mac-wide file",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the Manager folder reads the person's login file rather than copying it", () => {
	const mac = makeMac();

	try {
		const auth = join(mac.home, ".pi", "agent", "auth.json");
		writeFileSync(auth, '{"opencode-go": {"type": "oauth"}}\n');
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(readlinkSync(join(managerPiFolder(mac.home), "auth.json")), auth);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install says that Project Managers use the person's pi login", () => {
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

void test("install says how to log in once when the Mac has no pi login to borrow", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.match(
			result.stdout,
			/Project Managers have no pi login yet; log in once with: PI_CODING_AGENT_DIR=.*pm-agent .*commands\/pi/,
			"the installer names the one login a Mac without a personal pi needs",
		);
		assert.ok(!existsSync(join(managerPiFolder(mac.home), "auth.json")), "no login file is invented");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install makes no repairs for an earlier install, so a file it did not make is the Mac's own", () => {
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
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the Manager folder's subagent extension is a link to pi's own copy, so it moves with pi's version", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			readlinkSync(join(managerPiFolder(mac.home), "extensions", "subagent")),
			join(
				mac.home,
				".local",
				"share",
				"factory",
				"pi",
				"node_modules",
				"@earendil-works",
				"pi-coding-agent",
				"examples",
				"extensions",
				"subagent",
			),
			"the subagent extension is linked from the Factory's own pi rather than copied",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install puts the session activity recorder in the Run pi folder, a real file rather than a link", () => {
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

void test("install puts the Flow-check heartbeat in the Run pi folder, a real file rather than a link", () => {
	// While a checked node's Flow checks run at settle, the heartbeat reports them as
	// activity so Archon's idle watchdog does not kill a finished agent (fac-as77.95), so
	// every Run node loads it. A real file like the recorder above, so install replaces it
	// on every run and it is not a Manager extension: the Manager folder's list below has
	// no heartbeat, because a Manager's session never runs Flow checks.
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const installed = join(runPiFolder(mac.home), "extensions", "flow-check-heartbeat.ts");
		assert.equal(
			readFileSync(installed, "utf8"),
			readFileSync(join(repoRoot, "project-manager", "flow-check-heartbeat.ts"), "utf8"),
			"the Run pi folder holds the heartbeat this repo ships",
		);
		assert.equal(lstatSync(installed).isSymbolicLink(), false, "the heartbeat is install's own file, not a Profile's link");
		assert.equal(existsSync(join(managerPiFolder(mac.home), "extensions", "flow-check-heartbeat.ts")), false, "the Manager folder has no heartbeat");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install links the activity command where a session's PATH finds it", () => {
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
