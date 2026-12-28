/**
 * The Factory depends on pi packages that live in repos of their own (fac-qpv.8.1), and on
 * the extensions it holds: a Project Manager runs in the Factory's own pi folder,
 * ~/.local/share/factory/pm-agent, and a Run in the Run folder beside it, each loading only
 * the packages and extensions its role needs (fac-0r6.1). The Manager extensions are
 * copied with the rest of project-manager/, and the recorder among them is copied into the
 * Run pi folder too, because every Run node loads it (fac-8xl, fac-0r6.5). The Human's
 * pi-herdr-ding and pi-soft-delete are his own packages, which install leaves where they
 * are; the Profile's one ADDONS setting adds a package to each folder it names for it
 * alone (fac-iaw.3). The seam is installation: scripts/install.sh runs with a temporary HOME and
 * stand-ins at the system's edges, `pi` among them, and the test reads back the calls pi
 * recorded and the files install leaves on that Mac. Nothing here looks inside install.sh.
 */
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { installedMac, logOf, makeMac, piCalls, squashProfile } from "./fixtures/install-mac.ts";
import { once } from "./fixtures/once.ts";

/** The Run pi folder, which every Run node reads. */
const runPiFolder = (home: string): string => join(home, ".local", "share", "factory", "pi-agent");

/** The Managers' pi folder, which every Project Manager reads. */
const managerPiFolder = (home: string): string => join(home, ".local", "share", "factory", "pm-agent");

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
 * without agy. The web search is pinned to one version so pi update --extensions cannot
 * move it (fac-691). The Gemini bridge joins them only where agy is (fac-as77.98). */
const neededManagerPackages = [
	"git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.3",
	"git:github.com/bradley-mankoff/pi-chains",
	"git:github.com/bradley-mankoff/pi-flows",
	"git:github.com/bradley-mankoff/pi-bash-timeout",
	"git:github.com/bradley-mankoff/pi-tool-result-cap",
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
	"git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.3",
	"git:github.com/bradley-mankoff/pi-chains",
	"git:github.com/bradley-mankoff/pi-flows",
	"git:github.com/bradley-mankoff/pi-bash-timeout",
	"git:github.com/bradley-mankoff/pi-tool-result-cap",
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

/** A Mac that held the person's own pi settings, extension, login and skills before its first
 * install, and what an earlier Factory left there. `before` is what his folders held then, and
 * `printed` what that install said. */
const personsInstall = once(() => {
	const mac = makeMac();
	const piFolder = join(mac.home, ".pi", "agent");
	const skillsFolder = join(mac.home, ".agents", "skills");
	const factory = join(mac.home, ".local", "share", "factory");
	mkdirSync(join(piFolder, "extensions"), { recursive: true });
	writeFileSync(join(piFolder, "settings.json"), '{"theme":"plain-test"}\n');
	writeFileSync(join(piFolder, "extensions", "file-links.ts"), "// the person's own extension\n");
	writeFileSync(join(piFolder, "extensions", "hide-tool-calls.ts"), "// the person's own extension\n");
	writeFileSync(join(piFolder, "auth.json"), '{"opencode-go": {"type": "oauth"}}\n');
	mkdirSync(join(skillsFolder, "tdd"), { recursive: true });
	writeFileSync(join(skillsFolder, "tdd", "SKILL.md"), "# the person's own copy\n");
	mkdirSync(join(skillsFolder, "domain-modeling"), { recursive: true });
	writeFileSync(join(skillsFolder, "domain-modeling", "SKILL.md"), "# Matt Pocock's skill\n");
	mkdirSync(join(factory, "pi-extensions"), { recursive: true });
	writeFileSync(join(factory, "pi-extensions", "bd-prime.ts"), "// an earlier install\n");
	symlinkSync(join(factory, "pi-extensions", "bd-prime.ts"), join(piFolder, "extensions", "bd-prime.ts"));
	writeFileSync(join(factory, "accounts.json"), '{"claude-bridge": "an earlier install"}\n');
	const before = { pi: treeContents(piFolder), skills: treeContents(skillsFolder) };

	const result = mac.install();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return { mac, before, printed: result.stdout };
});

const runExtras = ["git:github.com/bradley-mankoff/pi-soft-delete", "git:github.com/example/pi-extra"];
const managerExtras = ["git:github.com/bradley-mankoff/pi-herdr-ding", "git:github.com/example/pi-pm-extra"];

/** The Profile of a Mac that names packages of its own for its Runs and its Managers, and extension files for its Managers. */
const extrasProfile = (packages: Array<string>, extensions: Array<string>): string =>
	`${squashProfile}ADDONS='${[
		...runExtras.map((source) => `${source} runs`),
		...packages.map((source) => `${source} managers`),
		...extensions.map((name) => `$HOME/work/extensions/${name} managers`),
	].join("\n")}'\n`;

/** That Mac after its first install, which has every extension file named. `extrasDropped` installs on it
 * again, so all that a second install changes is read here before: what the install said and did, and what stood in the
 * Managers' folder. */
const extrasInstall = once(() => {
	const mac = makeMac({ profile: extrasProfile(managerExtras, ["chatgpt-seats.ts", "old-seats.ts", "left-seats.ts"]) });

	for (const name of ["chatgpt-seats.ts", "old-seats.ts", "left-seats.ts"]) {extensionFile(mac, name);}

	const result = mac.install();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return { mac, said: result.stderr, log: logOf(mac.logs.pi), linked: readdirSync(managerExtensions(mac.home)), managerPackages: settings(managerPiFolder(mac.home)).packages };
});

/** The same Mac after a second install, before which its Profile dropped a package and an extension. */
const extrasDropped = once(() => {
	const { mac } = extrasInstall();
	writeFileSync(mac.profile, extrasProfile(managerExtras.slice(1), ["chatgpt-seats.ts", "left-seats.ts"]));
	const result = mac.install();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return mac;
});

/** What an install finds of routing a Manager and a pane saved for themselves, and in the Runs' folder of an older install, and what it said. */
const secondInstall = once(() => {
	const mac = installedMac();
	const managerChains = join(managerPiFolder(mac.home), "chains.json");
	rmSync(managerChains);
	writeFileSync(managerChains, scopedChains);
	assert.ok(existsSync(join(managerPiFolder(mac.home), "chains")), "install makes the per-pane folder, so a pane's first scoped save has somewhere to land");
	writeFileSync(join(managerPiFolder(mac.home), "chains", "pm-repo.json"), scopedChains);
	const runExtensions = join(runPiFolder(mac.home), "extensions");
	writeFileSync(join(runExtensions, "activity.ts"), "// what an older install put here\n");
	symlinkSync(join(mac.home, ".local", "share", "factory", "project-manager", "renamed-since.ts"), join(runExtensions, "renamed-since.ts"));

	const result = mac.install();
	assert.equal(result.status, 0, result.stderr || result.stdout);

	return { mac, printed: result.stdout };
});

const scopedChains = '{"pm": [{"model": "scoped-only"}]}\n';

void test("a Mac whose Profile names no extra packages installs each Factory package into the pi folder that needs it", () => {
	const mac = installedMac({ profile: squashProfile });

	try {
		const log = logOf(mac.logs.pi);
		// The Manager's folder gets the Needed group, on the bridge the Chains reach Claude
		// through.
		assert.deepEqual(commandsFor(log, managerPiFolder(mac.home)), installCommands(neededManagerPackages));
		// The Run folder gets what its nodes need, and no Gemini bridge: inside a Run every
		// agy command would run twice (fac-as77.98, fac-as77.99.1).
		assert.deepEqual(commandsFor(log, runPiFolder(mac.home)), [
			"install git:github.com/bradley-mankoff/pi-chains",
			"install git:github.com/bradley-mankoff/pi-flows",
			"install git:github.com/bradley-mankoff/pi-bash-timeout",
			"install git:github.com/bradley-mankoff/pi-tool-result-cap",
			"install npm:pi-web-access@0.48.0",
		]);
		// The person's own pi folder is not the Factory's to write.
		assert.deepEqual(commandsFor(log, join(mac.home, ".pi", "agent")), []);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the Managers and the Runs load the tool-result cap as a package, and an update takes away the links to the Factory's old copy", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const folders = [managerPiFolder(mac.home), runPiFolder(mac.home)];
		const oldCopy = join(mac.home, ".local", "share", "factory", "project-manager", "tool-result-cap.ts");
		mkdirSync(dirname(oldCopy), { recursive: true });
		writeFileSync(oldCopy, "// the copy an earlier install left\n");

		for (const folder of folders) {
			mkdirSync(join(folder, "extensions"), { recursive: true });
			symlinkSync(oldCopy, join(folder, "extensions", "tool-result-cap.ts"));
		}

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		for (const folder of folders) {
			assert.ok(settings(folder).packages.includes("git:github.com/bradley-mankoff/pi-tool-result-cap"), `${folder} loads the package`);
			assert.equal(readdirSync(join(folder, "extensions")).includes("tool-result-cap.ts"), false, `${folder} links no Factory copy`);
		}

		assert.equal(existsSync(oldCopy), false, "the installed Factory holds no copy");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("on a Mac with agy, the Manager pi folder adds the pinned Gemini bridge and the Run folder still gets none", () => {
	const mac = installedMac({ agy: true });

	try {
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

void test("a fresh install writes nothing under ~/.pi/agent or ~/.agents/skills", () => {
	// The person's pi and shared skills folder stay exactly as they were; the Factory's
	// skills live in the Factory's own folders (fac-0r6.1).
	const { mac, before } = personsInstall();

	assert.deepEqual(treeContents(join(mac.home, ".pi", "agent")), before.pi, "~/.pi/agent is left exactly as it was");
	assert.deepEqual(treeContents(join(mac.home, ".agents", "skills")), before.skills, "~/.agents/skills is left exactly as it was");
});

void test("the Manager pi folder loads the Needed packages in the settings pi reads", () => {
	const mac = installedMac({ profile: squashProfile });

	try {
		assert.deepEqual(settings(managerPiFolder(mac.home)).packages, neededManagerPackages);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Manager's installed settings turn pi's background cache warming off", () => {
	const mac = installedMac({ profile: squashProfile });

	try {
		assert.equal(settings(managerPiFolder(mac.home)).cacheWarming, "off");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Run's installed settings turn pi's background cache warming off", () => {
	// From pi 1.5.1 the default sends billed warm-up calls between runs; the Runs move
	// past it with the build set, so their folder names off the way the Managers' does.
	const mac = installedMac({ profile: squashProfile });

	try {
		assert.equal(settings(runPiFolder(mac.home)).cacheWarming, "off");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a personal extension in the person's pi folder is not in the folder a Manager loads", () => {
	const { mac } = personsInstall();

	assert.deepEqual(
		readdirSync(join(managerPiFolder(mac.home), "extensions")).sort(),
		["ask-reminder.ts", "blocked-mark.ts", "factory-manager.ts", "herdr-agent-state.ts", "model-roles.ts", "notices.ts", "out-of-work.ts", "record.ts", "scout-lookups.ts", "status-check.md", "status-check.ts", "subagent", "tool-less-ember.ts"],
		"only the extensions install puts there load for a Manager",
	);
});

void test("the Manager folder holds the extensions that make a Manager a Manager", () => {
	const mac = installedMac({ profile: squashProfile });

	try {
		for (const name of ["status-check", "blocked-mark", "notices", "factory-manager", "record", "scout-lookups", "out-of-work", "model-roles", "ask-reminder", "tool-less-ember"]) {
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

void test("the Manager folder holds the prompts a person types", () => {
	const mac = installedMac({ profile: squashProfile });

	try {
		assert.equal(
			readlinkSync(join(managerPiFolder(mac.home), "prompts", "worktree-check.md")),
			join(mac.home, ".local", "share", "factory", "project-manager", "worktree-check.md"),
			"/worktree-check is linked from the installed project-manager folder into the prompts pi loads",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the Manager folder holds herdr's pi integration, so its pane state and blocked mark reach herdr", () => {
	const mac = installedMac({ profile: squashProfile });

	try {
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
	// in ADDONS for the Runs, as the test below does.
	const mac = installedMac();

	try {
		assert.deepEqual(
			commandsFor(logOf(mac.logs.pi), runPiFolder(mac.home)),
			[
				"install git:github.com/bradley-mankoff/pi-chains",
				"install git:github.com/bradley-mankoff/pi-flows",
				"install git:github.com/bradley-mankoff/pi-bash-timeout",
				"install git:github.com/bradley-mankoff/pi-tool-result-cap",
				"install npm:pi-web-access@0.48.0",
			],
			"the Run pi folder gets the Factory's own packages and no extra one",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("ADDONS naming a package for the Runs installs it into the Run pi folder and no other", () => {
	const { mac, log } = extrasInstall();

	assert.deepEqual(
		commandsFor(log, runPiFolder(mac.home)),
		[
			"install git:github.com/bradley-mankoff/pi-chains",
			"install git:github.com/bradley-mankoff/pi-flows",
			"install git:github.com/bradley-mankoff/pi-bash-timeout",
			"install git:github.com/bradley-mankoff/pi-tool-result-cap",
			"install npm:pi-web-access@0.48.0",
			...installCommands(runExtras),
		],
		"each source the Profile names goes into the Run pi folder after the Factory's own",
	);
	assert.deepEqual(
		piCalls(log).filter((call) => call.folder !== runPiFolder(mac.home) && /pi-soft-delete|pi-extra/.test(call.command)),
		[],
		"no other pi folder gets the Profile's extra packages, the person's own included",
	);
});

void test("ADDONS naming a package for the Managers installs it into the Manager pi folder and no other", () => {
	const { mac, log } = extrasInstall();

	assert.deepEqual(
		commandsFor(log, managerPiFolder(mac.home)),
		installCommands([...neededManagerPackages, ...managerExtras]),
		"each source the Profile names goes into the Manager pi folder after the Needed group",
	);
	assert.deepEqual(
		piCalls(log).filter((call) => call.folder !== managerPiFolder(mac.home) && /pi-herdr-ding|pi-pm-extra/.test(call.command)),
		[],
		"no other pi folder gets the Manager's extra packages, the person's own included",
	);
});

void test("a Manager's merged settings keep the packages ADDONS names for the Managers", () => {
	assert.deepEqual(extrasInstall().managerPackages, [...neededManagerPackages, ...managerExtras]);
});

void test("dropping a line from ADDONS stops a Manager loading its package at the next install", () => {
	assert.deepEqual(settings(managerPiFolder(extrasDropped().home)).packages, [...neededManagerPackages, managerExtras[1]]);
});

void test("the shipped example installs no extra package into the Manager pi folder", () => {
	// The example is neutral: a stranger's Managers run on the core alone, and a Mac that
	// wants its own packages names them in ADDONS for the Managers (fac-amz.5, fac-0r6.2),
	// as the test above does.
	const mac = installedMac();

	try {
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
	// ADDONS names it for the Managers (fac-amz.5, fac-0r6.2), as the test below does.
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

void test("ADDONS naming an extension file for the Managers links it into the Manager pi folder and no other", () => {
	const { mac, linked } = extrasInstall();

	for (const name of ["chatgpt-seats.ts", "old-seats.ts", "left-seats.ts"]) {
		assert.ok(linked.includes(name), `${name}, which the Profile names, is linked into the Manager folder`);
		assert.equal(existsSync(join(runPiFolder(mac.home), "extensions", name)), false, "a Run's folder is not a Manager's");
	}

	assert.equal(readlinkSync(join(managerExtensions(mac.home), "chatgpt-seats.ts")), join(mac.home, "work", "extensions", "chatgpt-seats.ts"));
});

void test("dropping an extension line from ADDONS removes that link and no other", () => {
	const mac = extrasDropped();

	assert.equal(hasExtension(mac.home, "old-seats.ts"), false, "the dropped extension's link is gone");
	assert.equal(readlinkSync(join(managerExtensions(mac.home), "chatgpt-seats.ts")), join(mac.home, "work", "extensions", "chatgpt-seats.ts"), "the kept extension stays linked");

	for (const name of ["status-check.ts", "status-check.md", "blocked-mark.ts", "notices.ts", "factory-manager.ts", "record.ts", "scout-lookups.ts", "out-of-work.ts", "model-roles.ts", "ask-reminder.ts", "tool-less-ember.ts", "subagent"]) {
		assert.ok(lstatSync(join(managerExtensions(mac.home), name)).isSymbolicLink(), `${name}, which install links itself, stays linked`);
	}
});

void test("ADDONS naming an extension file this Mac does not have stops install and links nothing", () => {
	// A line install cannot honour stops it before either folder changes, naming the line:
	// the remedy is to fix the line, not a dangling link a Manager would try to load
	// (fac-as77.30.1). A path an old line named is carried over differently: it loaded
	// nothing before, so the carry-over leaves it out and says so.
	const mac = makeMac({ profile: squashProfile, profileExtra: "ADDONS='$HOME/work/extensions/gone.ts managers'\n" });

	try {
		const result = mac.install();
		assert.notEqual(result.status, 0, "install stops");
		assert.match(result.stderr + result.stdout, /gone\.ts managers/, "install names the line it refused");

		assert.equal(hasExtension(mac.home, "gone.ts"), false, "no link is made, dangling or otherwise");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("an ADDONS extension file that has since left the Mac stops the next install, naming its line", () => {
	// The file the line named is gone, so the line is a source that is not a path on this
	// Mac: install stops before either folder changes, and the link stays until the line
	// is fixed or taken out (fac-as77.30.1).
	const mac = makeMac({ profile: squashProfile, profileExtra: "ADDONS='$HOME/work/extensions/chatgpt-seats.ts managers'\n" });

	try {
		const extension = extensionFile(mac, "chatgpt-seats.ts");
		const first = mac.install();
		assert.equal(first.status, 0, first.stderr || first.stdout);
		assert.equal(readlinkSync(join(managerExtensions(mac.home), "chatgpt-seats.ts")), extension, "the file is linked first");

		rmSync(extension);
		const second = mac.install();
		assert.notEqual(second.status, 0, "install stops");
		assert.match(second.stderr + second.stdout, /chatgpt-seats\.ts managers/, "and names the line whose file is gone");

		assert.equal(readlinkSync(join(managerExtensions(mac.home), "chatgpt-seats.ts")), extension, "the folder is as it was until the line is fixed");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Run's merged settings keep the packages ADDONS names for the Runs", () => {
	// install merges the Factory's settings.json over the file pi wrote, and that file is the
	// last word on which packages a Run loads. The list therefore writes the folder's
	// packages whole after the installs above, or pi's record of them would be overwritten
	// and the package fetched but never loaded (fac-iaw.3).
	assert.deepEqual(settings(runPiFolder(extrasInstall().mac.home)).packages, [...neededRunPackages, ...runExtras]);
});

void test("with ADDONS naming nothing for the Runs, a Run loads only the Factory's own packages", () => {
	const mac = installedMac({ profile: squashProfile });

	try {
		assert.deepEqual(settings(runPiFolder(mac.home)).packages, neededRunPackages);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Run's pi folder keeps the bash timeout in the settings pi reads", () => {
	// install runs `pi install` and then merges the Factory's own settings.json over the file
	// pi wrote, so the Factory's file is the last word on which packages a Run loads. A
	// package missing there is fetched but never loaded.
	const mac = installedMac();

	try {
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
	const mac = installedMac();

	try {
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
	const { mac } = secondInstall();
	const managerChains = join(managerPiFolder(mac.home), "chains.json");

	assert.equal(lstatSync(managerChains).isSymbolicLink(), false, "a Manager's own chains file is a scoped edit, so the next install never silently wipes it back to a link");
	assert.equal(readFileSync(managerChains, "utf8"), scopedChains, "the scoped edit survives the next install");
	assert.equal(
		readlinkSync(join(runPiFolder(mac.home), "chains.json")),
		join(mac.home, ".config", "factory", "chains.json"),
		"the Run folder still links, so a build's routing always comes from the Mac-wide file",
	);
});

void test("install keeps a pane's own chains file, so a scoped edit reaches only that pane", () => {
	// True per-pane scoping (fac-tue.2, Human decision option (a)): the pane's file lives
	// under the Manager folder in the per-pane path start names.
	const paneChains = join(managerPiFolder(secondInstall().mac.home), "chains", "pm-repo.json");

	assert.equal(lstatSync(paneChains).isSymbolicLink(), false, "a pane's own chains file stays a real file, so the edit reaches only that pane");
	assert.equal(readFileSync(paneChains, "utf8"), scopedChains, "the pane's scoped edit survives the next install");
});

void test("the Manager folder reads the person's login file rather than copying it", () => {
	const { mac } = personsInstall();

	assert.equal(readlinkSync(join(managerPiFolder(mac.home), "auth.json")), join(mac.home, ".pi", "agent", "auth.json"));
});

void test("install says that Project Managers use the person's pi login", () => {
	const { printed } = personsInstall();

	assert.match(
		printed,
		/Project Managers use your pi login at ~\/\.pi\/agent\/auth\.json; no separate login is needed\./,
		"the installer states the borrowed login in one line",
	);
});

void test("install says how to log in once when the Mac has no pi login to borrow", () => {
	const { mac, printed } = secondInstall();

	assert.match(
		printed,
		/Project Managers have no pi login yet; log in once with: PI_CODING_AGENT_DIR=.*pm-agent .*commands\/pi/,
		"the installer names the one login a Mac without a personal pi needs",
	);
	assert.ok(!existsSync(join(managerPiFolder(mac.home), "auth.json")), "no login file is invented");
});

void test("install makes no repairs for an earlier install, so a file it did not make is the Mac's own", () => {
	// The Factory is greenfield: install writes the Factory's own files and repairs nothing
	// an earlier install left. An old link into the pi-extensions folder and the old accounts
	// file stay as that Mac has them.
	const { mac } = personsInstall();
	const factory = join(mac.home, ".local", "share", "factory");

	assert.equal(readlinkSync(join(mac.home, ".pi", "agent", "extensions", "bd-prime.ts")), join(factory, "pi-extensions", "bd-prime.ts"), "the old link is left as it is");
	assert.equal(readFileSync(join(factory, "accounts.json"), "utf8"), '{"claude-bridge": "an earlier install"}\n', "the old accounts file is left alone");
});

void test("the Manager folder's subagent extension is a link to pi's own copy, so it moves with pi's version", () => {
	const mac = installedMac({ profile: squashProfile });

	try {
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

void test("an agent in a Run loads the extensions the Factory wrote for Runs, and one an older install left is taken away", () => {
	const { mac } = secondInstall();
	const extensions = join(runPiFolder(mac.home), "extensions");

	assert.deepEqual(readdirSync(extensions).sort(), ["end-leftovers.ts", "flow-check-heartbeat.ts", "record.ts", "tool-less-ember.ts"]);

	for (const name of readdirSync(extensions)) {assert.equal(readlinkSync(join(extensions, name)), join(mac.home, ".local", "share", "factory", "project-manager", name));}
});
