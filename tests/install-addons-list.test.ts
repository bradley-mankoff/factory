/**
 * One list says what each pi loads (fac-as77.30.1): the Factory's shipped packages and this
 * Mac's own additions in the one ADDONS setting, one add-on per line as its source then its
 * pis (`managers`, `runs`, `person`). The first install carries PM_PACKAGES, RUN_PACKAGES,
 * PM_EXTENSIONS and RUN_EXTENSIONS into ADDONS, leaving the old lines as comments, and marks
 * a carried add-on `person` where the person's own pi loads it that day.
 *
 * The seam is installation: scripts/install.sh runs on a temporary Mac with stand-ins at the
 * system's edges, and the test reads back each Factory pi folder's package list and outside
 * extension links. A test that asks only what the carry-over writes into the Profile runs that
 * one step of the installer (`carried`), and does not show what the folders then load. The expected lists below are the recorded result of the install before
 * this change on the same scratch Mac: the Needed group each folder loaded, then the old
 * lines' packages in the order they named them, and a link for each extension file they
 * named that this Mac has. Nothing here looks inside install.sh.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { carried, logOf, makeMac, piCalls, pinnedValue, preparedMac, profileValue, repoRoot, squashProfile } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** The Runs' pi folder, which every Run node reads. */
const runPiFolder = (home: string): string => join(home, ".local", "share", "factory", "pi-agent");

/** The Managers' pi folder, which every Project Manager reads. */
const managerPiFolder = (home: string): string => join(home, ".local", "share", "factory", "pm-agent");

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks the pi settings before the test reads the packages they load. */
function isSettings(value: unknown): value is { packages: Array<string> } {
	if (typeof value !== "object" || value === null || !("packages" in value)) {
		return false;
	}

	return Array.isArray(value.packages) && value.packages.every(isString);
}

/** The packages a pi folder loads, as its settings name them. */
const packagesOf = (folder: string): Array<string> => {
	const parsed: unknown = JSON.parse(readFileSync(join(folder, "settings.json"), "utf8"));

	assert.ok(isSettings(parsed), `${folder}/settings.json names a package list`);

	return parsed.packages;
};

/** The outside extension links a pi folder holds, by entry name: links into the Mac's own
 * work folder, which is how the old PM_EXTENSIONS and RUN_EXTENSIONS lines landed. Links
 * into the Factory's own folders are install's own and not counted here. */
const outsideLinksOf = (mac: Mac, folder: string) => {
	const work = join(mac.home, "work");
	const extensions = join(folder, "extensions");
	const links: Record<string, string> = {};

	if (existsSync(extensions)) {
		for (const name of readdirSync(extensions)) {
			const path = join(extensions, name);

			if (lstatSync(path).isSymbolicLink()) {
				const target = readlinkSync(path);

				if (target.startsWith(work)) {
					links[name] = target;
				}
			}
		}
	}

	return links;
};

/** What `factory settings ADDONS` prints on a scratch Mac. */
const shownAddons = (mac: Mac) =>
	spawnSync(join(repoRoot, "bin", "factory"), ["settings", "ADDONS"], { encoding: "utf8", env: mac.env });

/** The Needed group a Manager loads on this stand-in Mac (the bridge seeded in the Runs'
 * folder counts as choosing Claude), in the order pi records it. */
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

/** The Needed group a Run loads on this stand-in Mac, in the order pi records it. */
const neededRunPackages = [
	"git:github.com/bradley-mankoff/pi-claude-bridge@v0.13.4-factory.3",
	"git:github.com/bradley-mankoff/pi-chains",
	"git:github.com/bradley-mankoff/pi-flows",
	"git:github.com/bradley-mankoff/pi-bash-timeout",
	"git:github.com/bradley-mankoff/pi-tool-result-cap",
	"npm:pi-web-access@0.48.0",
];

type FormsMac = {
	mac: Mac;
	pkgFolder: string;
	pmTool: string;
	pmConfig: string;
	runTool: string;
	gone: string;
	personSettings: string;
};

/**
 * A scratch Mac whose Profile holds the four old lines in the forms a real Mac uses: a
 * $HOME path to a package folder, a git source with and without a version, an npm source
 * with a scope and a version, extension files and a .json file beside them, and one
 * extension path this Mac does not have. The person's own pi loads the versioned git
 * package (at another version), the scoped npm package (as an object with a source), the
 * package folder (by the relative path pi records for it from his own folder, though the
 * folder's name differs from its package name) and pm-tool.ts (linked from his extensions
 * folder to the file itself).
 */
const formsMac = (): FormsMac => {
	const mac = makeMac({ profile: squashProfile });
	const pkgFolder = join(mac.home, "work", "pi-local-pkg");
	mkdirSync(pkgFolder, { recursive: true });
	writeFileSync(join(pkgFolder, "package.json"), '{"name": "pi-differs"}\n');

	const extension = (name: string): string => {
		const path = join(mac.home, "work", "extensions", name);
		mkdirSync(dirname(path), { recursive: true });
		writeFileSync(path, "// this Mac's own extension\n");

		return path;
	};

	const pmTool = extension("pm-tool.ts");
	const pmConfig = extension("pm-config.json");
	const runTool = extension("run-tool.ts");
	const gone = join(mac.home, "work", "extensions", "gone.ts");

	// Real pi records a local package by its path relative to its own folder
	// (normalizePackageSourceForSettings), so his settings hold ../../work/pi-local-pkg,
	// not the absolute folder the old PM_PACKAGES line named.
	const personPkgFolder = relative(join(mac.home, ".pi", "agent"), pkgFolder);

	const personSettings = `${JSON.stringify(
		{
			packages: [
				"git:github.com/example/pi-versioned@v9.9.9",
				{ source: "npm:@example/pi-scoped@1.0.0" },
				personPkgFolder,
			],
		},
		null,
		2,
	)}\n`;

	mkdirSync(join(mac.home, ".pi", "agent", "extensions"), { recursive: true });
	writeFileSync(join(mac.home, ".pi", "agent", "settings.json"), personSettings);
	symlinkSync(pmTool, join(mac.home, ".pi", "agent", "extensions", "pm-tool.ts"));

	writeFileSync(
		mac.profile,
		squashProfile +
			`PM_PACKAGES="$HOME/work/pi-local-pkg git:github.com/example/pi-versioned@v1.2.3 npm:@example/pi-scoped@2.0.0 git:github.com/example/pi-shared"\n` +
			`RUN_PACKAGES="git:github.com/example/pi-run-extra git:github.com/example/pi-shared git:github.com/example/pi-versioned@v1.2.3"\n` +
			`PM_EXTENSIONS="$HOME/work/extensions/pm-tool.ts $HOME/work/extensions/pm-config.json $HOME/work/extensions/gone.ts"\n` +
			`RUN_EXTENSIONS="$HOME/work/extensions/run-tool.ts"\n`,
	);

	return { mac, pkgFolder, pmTool, pmConfig, runTool, gone, personSettings };
};

/** The ADDONS lines the carry-over writes on the forms Mac, in order: the source, then its
 * pis in managers, runs, person order, person marked where his pi loads it today. */
const expectedAddonsLines = (forms: FormsMac): Array<string> => [
	`${forms.pkgFolder} managers person`,
	"git:github.com/example/pi-versioned@v1.2.3 managers runs person",
	"npm:@example/pi-scoped@2.0.0 managers person",
	"git:github.com/example/pi-shared managers runs",
	"git:github.com/example/pi-run-extra runs",
	`${forms.pmTool} managers person`,
	`${forms.pmConfig} managers`,
	`${forms.runTool} runs`,
];

void test("the first install carries the four old lines into ADDONS and loads exactly what the install before did", () => {
	const forms = formsMac();
	const { mac } = forms;

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stderr + result.stdout, /gone\.ts/, "install says which carried path this Mac does not have");
		assert.match(result.stderr + result.stdout, /not carried into ADDONS/, "and that the path was left out of ADDONS, as it loaded nothing before");

		assert.deepEqual(
			packagesOf(managerPiFolder(mac.home)),
			[
				...neededManagerPackages.filter((one) => one !== "git:github.com/bradley-mankoff/pi-links"),
				forms.pkgFolder,
				"git:github.com/example/pi-versioned@v1.2.3",
				"npm:@example/pi-scoped@2.0.0",
				"git:github.com/example/pi-shared",
				"git:github.com/bradley-mankoff/pi-links",
			],
			"the Managers load the Needed group, then the old PM_PACKAGES in their order, with pi-links after this Mac's own packages",
		);
		// The Runs load exactly the old RUN_PACKAGES set. Their order now follows ADDONS,
		// the one list, where a name both folders share stands at its first carried place
		// instead of at a separate place in each old line, so membership is the comparison
		// that can hold for both folders at once; the Managers' extras keep their old-line
		// order because the carry reads PM_PACKAGES first.
		assert.deepEqual(
			[...packagesOf(runPiFolder(mac.home))].sort(),
			[
				...neededRunPackages,
				"git:github.com/example/pi-run-extra",
				"git:github.com/example/pi-shared",
				"git:github.com/example/pi-versioned@v1.2.3",
			].sort(),
			"the Runs load the Needed group and every old RUN_PACKAGES package, no more and no fewer",
		);
		assert.deepEqual(
			outsideLinksOf(mac, managerPiFolder(mac.home)),
			{ "pm-config.json": forms.pmConfig, "pm-tool.ts": forms.pmTool },
			"the Managers link each PM_EXTENSIONS file this Mac has, the gone one loaded nothing before and loads nothing now",
		);
		assert.deepEqual(
			outsideLinksOf(mac, runPiFolder(mac.home)),
			{ "run-tool.ts": forms.runTool },
			"the Runs link the RUN_EXTENSIONS file",
		);
		assert.equal(
			readFileSync(join(mac.home, ".pi", "agent", "settings.json"), "utf8"),
			forms.personSettings,
			"the person's own pi is read to mark its add-ons and written nowhere",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("after that install ADDONS holds each source once, the old lines are comments, and a second install changes nothing", () => {
	const forms = formsMac();
	const { mac } = forms;

	try {
		const first = mac.install();
		assert.equal(first.status, 0, first.stderr || first.stdout);

		const lines = profileValue(mac.home, mac.profile, "ADDONS").split("\n");
		assert.deepEqual(lines, expectedAddonsLines(forms), "ADDONS carries each source once, with person marked where his pi loads it today");
		const profileAfterFirst = readFileSync(mac.profile, "utf8");

		for (const key of ["PM_PACKAGES", "RUN_PACKAGES", "PM_EXTENSIONS", "RUN_EXTENSIONS"]) {
			assert.ok(
				profileAfterFirst.split("\n").some((line) => line.startsWith(`#${key}=`)),
				`${key} is left as a comment`,
			);
			assert.ok(
				!profileAfterFirst.split("\n").some((line) => line.startsWith(`${key}=`)),
				`no live ${key} line remains for anything to read`,
			);
		}

		const managerPackages = packagesOf(managerPiFolder(mac.home));
		const runPackages = packagesOf(runPiFolder(mac.home));
		const managerLinks = outsideLinksOf(mac, managerPiFolder(mac.home));
		const runLinks = outsideLinksOf(mac, runPiFolder(mac.home));

		const second = mac.install();
		assert.equal(second.status, 0, second.stderr || second.stdout);
		assert.equal(readFileSync(mac.profile, "utf8"), profileAfterFirst, "the second install leaves the Profile byte for byte");
		assert.deepEqual(packagesOf(managerPiFolder(mac.home)), managerPackages, "and the Managers' package list as it was");
		assert.deepEqual(packagesOf(runPiFolder(mac.home)), runPackages, "and the Runs' package list as it was");
		assert.deepEqual(outsideLinksOf(mac, managerPiFolder(mac.home)), managerLinks, "and the Managers' extension links as they were");
		assert.deepEqual(outsideLinksOf(mac, runPiFolder(mac.home)), runLinks, "and the Runs' extension links as they were");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** A Mac installed once with one good ADDONS line, its folders holding that line's package
 * and extension link, ready for an install that must refuse a bad line and change neither
 * folder. */
const installedMacWithAddons = () => {
	const mac = preparedMac("addons-list", (template) => {
		const extension = join(template.home, "work", "extensions", "extra-tool.ts");
		mkdirSync(dirname(extension), { recursive: true });
		writeFileSync(extension, "// this Mac's own extension\n");
		writeFileSync(
			template.profile,
			squashProfile +
				"ADDONS='git:github.com/example/pi-extra managers runs\n" +
				"$HOME/work/extensions/extra-tool.ts managers runs'\n",
		);
		const result = template.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(packagesOf(managerPiFolder(template.home)).includes("git:github.com/example/pi-extra"), "setup: the good line loaded first");
	}, () => makeMac({ profile: squashProfile }));

	const extension = join(mac.home, "work", "extensions", "extra-tool.ts");

	return { mac, extension };
};

/** What the two folders hold, as a refusing install must leave it: each settings file's
 * bytes and each folder's outside extension links. */
const folderState = (mac: Mac) => ({
	managerSettings: readFileSync(join(managerPiFolder(mac.home), "settings.json"), "utf8"),
	runSettings: readFileSync(join(runPiFolder(mac.home), "settings.json"), "utf8"),
	managerLinks: JSON.stringify(outsideLinksOf(mac, managerPiFolder(mac.home))),
	runLinks: JSON.stringify(outsideLinksOf(mac, runPiFolder(mac.home))),
});

/** Rewrites the Mac's ADDONS value to the one line given. */
const rewriteAddons = (mac: Mac, line: string): void => {
	writeFileSync(mac.profile, `${squashProfile}ADDONS='${line}'\n`);
};

void test("a line whose source is neither a package source nor a path on this Mac stops install, names the line and leaves both folders as they were", () => {
	const { mac } = installedMacWithAddons();

	try {
		const before = folderState(mac);
		rewriteAddons(mac, ":::: managers");
		const result = mac.install();

		assert.notEqual(result.status, 0, "install stops");
		assert.match(result.stderr + result.stdout, /:::: managers/, "and names the line it refused");
		assert.deepEqual(folderState(mac), before, "both folders are as they were, settings and extension links");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a line with an unknown pi stops install, names the line and leaves both folders as they were", () => {
	const { mac } = installedMacWithAddons();

	try {
		const before = folderState(mac);
		rewriteAddons(mac, "git:github.com/example/pi-ok managers robots");
		const result = mac.install();

		assert.notEqual(result.status, 0, "install stops");
		assert.match(result.stderr + result.stdout, /git:github\.com\/example\/pi-ok managers robots/, "and names the line it refused");
		assert.deepEqual(folderState(mac), before, "both folders are as they were, settings and extension links");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("taking a line out of ADDONS stops both folders loading it at the next install", () => {
	const { mac } = installedMacWithAddons();

	try {
		assert.ok(packagesOf(runPiFolder(mac.home)).includes("git:github.com/example/pi-extra"), "setup: both folders load the package");
		assert.deepEqual(outsideLinksOf(mac, runPiFolder(mac.home)), {
			"extra-tool.ts": join(mac.home, "work", "extensions", "extra-tool.ts"),
		});

		writeFileSync(mac.profile, squashProfile);
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(packagesOf(managerPiFolder(mac.home)), neededManagerPackages, "the Managers load only the Needed group again");
		assert.deepEqual(packagesOf(runPiFolder(mac.home)), neededRunPackages, "the Runs load only the Needed group again");
		assert.deepEqual(outsideLinksOf(mac, managerPiFolder(mac.home)), {}, "the Managers' link to the dropped extension is gone");
		assert.deepEqual(outsideLinksOf(mac, runPiFolder(mac.home)), {}, "and the Runs' link is gone");
		assert.match(
			result.stderr + result.stdout,
			new RegExp(`removed ${join(managerPiFolder(mac.home), "extensions", "extra-tool.ts")} because ADDONS does not name it`),
			"install says in one line which Managers' link it removed because ADDONS does not name it",
		);
		assert.match(
			result.stderr + result.stdout,
			new RegExp(`removed ${join(runPiFolder(mac.home), "extensions", "extra-tool.ts")} because ADDONS does not name it`),
			"and in one line which Runs' link it removed",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("an old line quoted over two lines is carried whole and commented on both lines", () => {
	const mac = makeMac({ profile: squashProfile });
	const runTool = join(mac.home, "work", "extensions", "run-only.ts");
	mkdirSync(dirname(runTool), { recursive: true });
	writeFileSync(runTool, "// this Mac's own extension\n");
	writeFileSync(
		mac.profile,
		squashProfile +
			'PM_PACKAGES="git:github.com/example/pi-a \\\n' +
			'git:github.com/example/pi-b"\n' +
			"RUN_EXTENSIONS=$HOME/work/extensions/run-only.ts\n",
	);

	try {
		carried(mac);

		assert.deepEqual(profileValue(mac.home, mac.profile, "ADDONS").split("\n"), [
			"git:github.com/example/pi-a managers",
			"git:github.com/example/pi-b managers",
			`${runTool} runs`,
		], "both halves of the spanning line were carried");
		const lines = readFileSync(mac.profile, "utf8").split("\n");
		assert.ok(lines.some((line) => line.startsWith('#PM_PACKAGES="git:github.com/example/pi-a')), "the first line is a comment");
		assert.ok(lines.some((line) => line.startsWith("#git:github.com/example/pi-b")), "and so is the line its value runs onto, leaving nothing live behind");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a line naming a shipped add-on adds its pis without loading it twice in either folder", () => {
	const mac = makeMac({
		profile: squashProfile,
		profileExtra: "ADDONS='git:github.com/bradley-mankoff/pi-chains person'\n",
	});

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(packagesOf(managerPiFolder(mac.home)), neededManagerPackages, "the Managers load the Needed group once each");
		assert.deepEqual(packagesOf(runPiFolder(mac.home)), neededRunPackages, "the Runs load the Needed group once each");
		assert.equal(
			piCalls(logOf(mac.logs.pi)).filter(
				(call) => call.command === "install git:github.com/bradley-mankoff/pi-chains",
			).length,
			2,
			"pi is asked for the shipped package once in each folder it already shipped to, and no third time for the person's mark",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with the rewriting package in ADDONS the Managers list it before pi-links, and a second install leaves them so", () => {
	const mac = makeMac({
		profile: squashProfile,
		profileExtra: "ADDONS='git:github.com/bradley-mankoff/pi-plain-voice managers\ngit:github.com/example/pi-extra managers'\n",
	});

	try {
		const links = "git:github.com/bradley-mankoff/pi-links";
		const rewriting = "git:github.com/bradley-mankoff/pi-plain-voice";
		const extra = "git:github.com/example/pi-extra";
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const expected = [...neededManagerPackages.filter((one) => one !== links), rewriting, extra, links];
		assert.deepEqual(packagesOf(managerPiFolder(mac.home)), expected, "the rewriting package and every other of this Mac's own packages stand before pi-links, and every other package keeps its order");
		assert.ok(packagesOf(managerPiFolder(mac.home)).indexOf(rewriting) < packagesOf(managerPiFolder(mac.home)).indexOf(links), "pi lists the first package first, so the rewriting package changes the text before pi-links makes its links");

		const second = mac.install();
		assert.equal(second.status, 0, second.stderr || second.stdout);
		assert.deepEqual(packagesOf(managerPiFolder(mac.home)), expected, "a second install leaves the Managers' list so");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a bare package name and github:owner/repo in ADDONS each stop install, name the line and leave both folders as they were", () => {
	const { mac } = installedMacWithAddons();

	try {
		const before = folderState(mac);

		for (const line of ["pi-soft-delete managers", "github:example/x managers"]) {
			rewriteAddons(mac, line);
			const result = mac.install();

			assert.notEqual(result.status, 0, `install stops at '${line}'`);
			assert.ok((result.stderr + result.stdout).includes(line), "and names the line it refused");
			assert.deepEqual(folderState(mac), before, "both folders are as they were, settings and extension links");
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the carry-over keeps an https, ssh, ranges, scoped, two-version and same-named-extension forms exactly as the old install loaded them", () => {
	const mac = makeMac({ profile: squashProfile });
	const accountsA = join(mac.home, "work", "a", "accounts.ts");
	const accountsB = join(mac.home, "work", "b", "accounts.ts");
	mkdirSync(dirname(accountsA), { recursive: true });
	mkdirSync(dirname(accountsB), { recursive: true });
	writeFileSync(accountsA, "// the Managers' accounts extension\n");
	writeFileSync(accountsB, "// the Runs' accounts extension\n");
	writeFileSync(
		mac.profile,
		squashProfile +
			'PM_PACKAGES="https://github.com/example/pi-url ssh://git@github.com/example/pi-five npm:pi-range@^1.0.0 npm:@a/tools git:github.com/example/pi-v@v1"\n' +
			'RUN_PACKAGES="git:git@github.com:example/pi-two git:github.com/example/pi-four@feature/x npm:@b/tools git:github.com/example/pi-v"\n' +
			`PM_EXTENSIONS="$HOME/work/a/accounts.ts"\n` +
			`RUN_EXTENSIONS="$HOME/work/b/accounts.ts"\n`,
	);

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(
			packagesOf(managerPiFolder(mac.home)),
			[
				...neededManagerPackages.filter((one) => one !== "git:github.com/bradley-mankoff/pi-links"),
				"https://github.com/example/pi-url",
				"ssh://git@github.com/example/pi-five",
				"npm:pi-range@^1.0.0",
				"npm:@a/tools",
				"git:github.com/example/pi-v@v1",
				"git:github.com/bradley-mankoff/pi-links",
			],
			"the Managers load the Needed group, then the old PM_PACKAGES in their order, pi-links after them, in every form pi takes",
		);
		assert.deepEqual(
			[...packagesOf(runPiFolder(mac.home))].sort(),
			[
				...neededRunPackages,
				"git:git@github.com:example/pi-two",
				"git:github.com/example/pi-four@feature/x",
				"npm:@b/tools",
				"git:github.com/example/pi-v",
			].sort(),
			"the Runs load the Needed group and every old RUN_PACKAGES package in every form pi takes, the unversioned pi-v beside the Managers' v1",
		);
		assert.deepEqual(
			outsideLinksOf(mac, managerPiFolder(mac.home)),
			{ "accounts.ts": accountsA },
			"the Managers link their own accounts.ts",
		);
		assert.deepEqual(
			outsideLinksOf(mac, runPiFolder(mac.home)),
			{ "accounts.ts": accountsB },
			"and the Runs link their own accounts.ts of the same name in another folder",
		);
		assert.deepEqual(
			profileValue(mac.home, mac.profile, "ADDONS").split("\n"),
			[
				"https://github.com/example/pi-url managers",
				"ssh://git@github.com/example/pi-five managers",
				"npm:pi-range@^1.0.0 managers",
				"npm:@a/tools managers",
				"git:github.com/example/pi-v@v1 managers",
				"git:git@github.com:example/pi-two runs",
				"git:github.com/example/pi-four@feature/x runs",
				"npm:@b/tools runs",
				"git:github.com/example/pi-v runs",
				`${accountsA} managers`,
				`${accountsB} runs`,
			],
			"ADDONS holds each source once, two versions and two scopes and two same-named files staying separate lines",
		);

		const profileAfterFirst = readFileSync(mac.profile, "utf8");
		carried(mac);
		assert.equal(readFileSync(mac.profile, "utf8"), profileAfterFirst, "the next carry-over leaves the Profile byte for byte");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a Profile that is a symlink is still one after the carry-over, and the file it points at holds the change", () => {
	const forms = formsMac();
	const { mac } = forms;

	try {
		const target = join(mac.home, "work", "profile-real");
		mkdirSync(dirname(target), { recursive: true });
		writeFileSync(target, readFileSync(mac.profile, "utf8"));
		rmSync(mac.profile);
		symlinkSync(target, mac.profile);

		carried(mac);

		assert.ok(lstatSync(mac.profile).isSymbolicLink(), "the Profile is still a symlink after the carry-over");
		assert.equal(readlinkSync(mac.profile), target, "and it still points at the same file");
		assert.deepEqual(
			profileValue(mac.home, target, "ADDONS").split("\n"),
			expectedAddonsLines(forms),
			"the file it points at holds the carried ADDONS lines",
		);
		assert.equal(readFileSync(mac.profile, "utf8"), readFileSync(target, "utf8"), "reading the Profile through its link reads that file");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a line adding runs to the Gemini bridge installs the shipped bridge into the Runs' folder with its settings", () => {
	const bridgeSource = pinnedValue("GEMINI_BRIDGE");

	const mac = makeMac({
		profile: squashProfile,
		profileExtra: "ADDONS='npm:@estebanforge/pi-antigravity-bridge@9.9.9 runs'\n",
		agy: true,
	});

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.ok(
			piCalls(logOf(mac.logs.pi)).some(
				(call) => call.folder === runPiFolder(mac.home) && call.command === `install ${bridgeSource}`,
			),
			"install asks pi to install the shipped bridge, at its pin, into the Runs' folder",
		);
		assert.ok(
			packagesOf(runPiFolder(mac.home)).includes(bridgeSource),
			"the Runs' settings name the shipped bridge source once, not the line's version",
		);
		assert.equal(
			packagesOf(runPiFolder(mac.home)).filter((each) => each.includes("pi-antigravity-bridge")).length,
			1,
			"and named only once",
		);
		const settingsPath = join(runPiFolder(mac.home), "antigravity-bridge", "config.json");
		assert.ok(existsSync(settingsPath), "the Runs' folder gets the bridge's settings file");
		assert.equal(JSON.parse(readFileSync(settingsPath, "utf8")).engine, "acp", "with the pinned settings install writes for the Managers");
		assert.ok(
			packagesOf(managerPiFolder(mac.home)).includes(bridgeSource),
			"the Managers still load the bridge they always did",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the carry-over marks person on only the same-named extension file his extensions folder links to", () => {
	const mac = makeMac({ profile: squashProfile });
	const accountsA = join(mac.home, "work", "a", "accounts.ts");
	const accountsB = join(mac.home, "work", "b", "accounts.ts");
	mkdirSync(dirname(accountsA), { recursive: true });
	mkdirSync(dirname(accountsB), { recursive: true });
	writeFileSync(accountsA, "// the Managers' accounts extension\n");
	writeFileSync(accountsB, "// the Runs' accounts extension\n");
	mkdirSync(join(mac.home, ".pi", "agent", "extensions"), { recursive: true });
	symlinkSync(accountsB, join(mac.home, ".pi", "agent", "extensions", "accounts.ts"));
	const footer = join(mac.home, "work", "a", "pi-footer.json");
	writeFileSync(footer, "{}\n");
	symlinkSync(footer, join(mac.home, ".pi", "agent", "extensions", "pi-footer.json"));
	writeFileSync(
		mac.profile,
		squashProfile +
			`PM_EXTENSIONS="$HOME/work/a/accounts.ts $HOME/work/a/pi-footer.json"\n` +
			`RUN_EXTENSIONS="$HOME/work/b/accounts.ts"\n`,
	);

	try {
		carried(mac);

		assert.deepEqual(
			profileValue(mac.home, mac.profile, "ADDONS").split("\n"),
			[`${accountsA} managers`, `${footer} managers`, `${accountsB} runs person`],
			"only the file his extensions folder links to is marked person, not the other accounts.ts, nor a .json file there, which pi does not load",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the carry-over marks person on a package folder his extensions folder links to", () => {
	const mac = makeMac({ profile: squashProfile });
	const folder = join(mac.home, "work", "subagent");
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, "index.ts"), "// an extension folder\n");
	mkdirSync(join(mac.home, ".pi", "agent", "extensions"), { recursive: true });
	writeFileSync(join(mac.home, ".pi", "agent", "settings.json"), '{"packages": []}\n');
	symlinkSync(folder, join(mac.home, ".pi", "agent", "extensions", "subagent"));
	writeFileSync(mac.profile, squashProfile + 'PM_PACKAGES="$HOME/work/subagent"\n');

	try {
		carried(mac);
		assert.deepEqual(
			profileValue(mac.home, mac.profile, "ADDONS").split("\n"),
			[`${folder} managers person`],
			"the folder his extensions folder links to is marked person by the same comparison the settings list uses",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the carry-over marks person on each shipped add-on his pi loads, one from a checkout, as a line naming the package without a version, the list then shows no difference for either, and a second carry-over leaves the Profile as it was", () => {
	const mac = makeMac({ profile: squashProfile });
	const checkout = join(mac.home, "work", "checkout");
	mkdirSync(checkout, { recursive: true });
	writeFileSync(join(checkout, "package.json"), '{"name": "pi-chains"}\n');
	const personDir = join(mac.home, ".pi", "agent");
	mkdirSync(join(personDir, "extensions"), { recursive: true });
	writeFileSync(
		join(personDir, "settings.json"),
		`${JSON.stringify({ packages: [relative(personDir, checkout), "npm:pi-web-access@9.9.9", "npm:pi-extra@1.0.0"] }, null, 2)}\n`,
	);
	writeFileSync(mac.profile, squashProfile + 'PM_PACKAGES="git:github.com/example/pi-mine"\n');

	try {
		carried(mac);
		assert.deepEqual(
			profileValue(mac.home, mac.profile, "ADDONS").split("\n"),
			[
				"git:github.com/example/pi-mine managers",
				"git:github.com/bradley-mankoff/pi-chains person",
				"npm:pi-web-access person",
			],
			"each shipped add-on his pi loads gets a person line naming the package without a version, and what only his pi has is not carried over",
		);
		const profileAfterFirst = readFileSync(mac.profile, "utf8");

		carried(mac);
		assert.equal(readFileSync(mac.profile, "utf8"), profileAfterFirst, "a second carry-over leaves the Profile byte for byte");

		const shown = shownAddons(mac);

		assert.equal(shown.status, 0, shown.stderr || shown.stdout);
		assert.match(shown.stdout, /git:github\.com\/bradley-mankoff\/pi-chains \(managers, runs, person\) \(shipped\)/, "the shipped add-on his pi loads from a checkout stands marked for him");
		assert.match(shown.stdout, /npm:pi-web-access@0\.48\.0 \(managers, runs, person\) \(shipped\)/, "and so does the shipped add-on his pi loads from npm at another version");
		assert.doesNotMatch(shown.stdout, /The person's own pi (does not load|loads) (git:github\.com\/bradley-mankoff\/pi-chains|npm:pi-web-access)/, "the list says no difference for either shipped add-on");
		assert.match(shown.stdout, /The person's own pi loads npm:pi-extra@1\.0\.0, which this list does not mark for it\./, "what only his pi has still stands as one difference line");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a shipped add-on his pi loads only through a checkout linked into his extensions folder shows no difference after the carry-over", () => {
	const mac = makeMac({ profile: squashProfile });
	const checkout = join(mac.home, "work", "checkout");
	mkdirSync(checkout, { recursive: true });
	writeFileSync(join(checkout, "package.json"), '{"name": "pi-chains", "pi": {"extensions": ["./main.ts"]}}\n');
	writeFileSync(join(checkout, "main.ts"), "// the entry\n");
	const extensions = join(mac.home, ".pi", "agent", "extensions");
	mkdirSync(extensions, { recursive: true });
	symlinkSync(checkout, join(extensions, "chains"));
	// The one shipped add-on the list marks for his pi without a carry-over.
	writeFileSync(join(mac.home, ".pi", "agent", "settings.json"), '{"packages": ["git:github.com/bradley-mankoff/pi-tool-result-cap"]}\n');
	writeFileSync(mac.profile, squashProfile + 'PM_PACKAGES="git:github.com/example/pi-mine"\n');

	try {
		carried(mac);

		const shown = shownAddons(mac);

		assert.equal(shown.status, 0, shown.stderr || shown.stdout);
		assert.match(shown.stdout, /git:github\.com\/bradley-mankoff\/pi-chains \(managers, runs, person\) \(shipped\)/, "the carry-over marked the shipped add-on for him");
		assert.doesNotMatch(shown.stdout, /The person's own pi (does not load|loads) /, "and the list says no difference");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("an install with ADDONS=none loads only the shipped packages, as an empty value does", () => {
	const mac = makeMac({ profile: squashProfile, profileExtra: "ADDONS=none\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.deepEqual(packagesOf(managerPiFolder(mac.home)), neededManagerPackages, "the Managers load only the Needed group");
		assert.deepEqual(packagesOf(runPiFolder(mac.home)), neededRunPackages, "the Runs load only the Needed group");
		assert.deepEqual(outsideLinksOf(mac, managerPiFolder(mac.home)), {}, "and no Managers' extension links");
		assert.deepEqual(outsideLinksOf(mac, runPiFolder(mac.home)), {}, "and no Runs' extension links");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a relative path in ADDONS stops install, names the line and leaves both folders as they were", () => {
	const { mac } = installedMacWithAddons();

	try {
		const before = folderState(mac);
		rewriteAddons(mac, "work/extensions/extra-tool.ts managers");
		const result = mac.install();

		assert.notEqual(result.status, 0, "install stops");
		assert.ok((result.stderr + result.stdout).includes("work/extensions/extra-tool.ts managers"), "and names the line it refused");
		assert.deepEqual(folderState(mac), before, "both folders are as they were, settings and extension links");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
