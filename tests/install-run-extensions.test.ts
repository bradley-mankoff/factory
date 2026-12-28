/**
 * The Profile's one ADDONS setting may name extra pi extensions the Factory's pi folder
 * loads (fac-pbg). The work Mac's Chains reach GPT through two ChatGPT logins, registered
 * by an extension that names work accounts and so cannot ship here; an ADDONS line naming
 * the file for the Runs is how that Mac gets the extension into every Run without a hand
 * step no install repeats. The seam is
 * installation: scripts/install.sh runs with a temporary HOME, and the test reads back the
 * links install leaves in the Factory's pi folder. Nothing here looks inside install.sh.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { installedMac, makeMac, squashProfile, treeContents } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** A pi extension file on the Mac, outside the Factory, as a Mac's own extension is. */
const extensionFile = (mac: Mac, name: string): string => {
	const path = join(mac.home, "work", "extensions", name);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, "// this Mac's own extension\n");

	return path;
};

/** The extensions folder in the Factory's pi folder, where a Run's nodes load an extension from. */
const extensionsFolder = (mac: Mac): string =>
	join(mac.home, ".local", "share", "factory", "pi-agent", "extensions");

/** A Mac's extensions folder before install runs: a file of its own and a link it already had. */
type ExtensionsBefore = { own: string; target: string; link: string };

/**
 * The extensions folder as a Mac might already have it: a file of its own and a link an
 * earlier hand step made. Returns the file and the link's target, so a test can say both
 * are still there.
 */
const extensionsBefore = (mac: Mac): ExtensionsBefore => {
	const extensions = extensionsFolder(mac);
	mkdirSync(extensions, { recursive: true });
	const own = join(extensions, "hide-tool-calls.ts");
	writeFileSync(own, "// this Mac's own copy\n");
	const target = extensionFile(mac, "chatgpt-seats.ts");
	const link = join(extensions, "chatgpt-seats.ts");
	symlinkSync(target, link);

	return { own, target, link };
};

void test("install loads the tool-less Ember placeholder in the Runs' pi folder", () => {
	// The placeholder declaration is generic to a tool-less muse-sdk Ember request,
	// direct or routed through a Chain to Ember (fac-as77.132.4, fac-as77.132.6): a real
	// file install copies into the Runs' folder's
	// extensions/, which pi discovers at start, replaced on every install and
	// needing no Profile key, as a Manager's session loads its linked copy.
	const mac = installedMac({ profile: squashProfile });

	try {
		const installed = join(extensionsFolder(mac), "tool-less-ember.ts");
		assert.equal(
			readFileSync(installed, "utf8"),
			readFileSync(join(import.meta.dirname, "..", "project-manager", "tool-less-ember.ts"), "utf8"),
			"the Runs' pi folder holds the tool-less Ember placeholder this repo ships",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** The steps of install.sh that write the Runs' extensions folder. */
const extensionsStep = 'link_factory_extensions "$pi_dir" record; link_addons_extensions "$pi_dir" runs';

void test("ADDONS naming an extra pi extension for the Runs links it into the Factory's pi folder", () => {
	const mac = makeMac({ profile: squashProfile, profileExtra: "ADDONS='$HOME/work/extensions/chatgpt-seats.ts runs'\n" });

	try {
		const extension = extensionFile(mac, "chatgpt-seats.ts");

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			readlinkSync(join(extensionsFolder(mac), "chatgpt-seats.ts")),
			extension,
			"the named extension is linked into the Factory's pi folder",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a link in the Factory's pi folder to a path whose ADDONS line was taken out is removed", () => {
	const mac = installedMac({ profile: squashProfile });
	const kept = extensionFile(mac, "chatgpt-seats.ts");
	const dropped = extensionFile(mac, "old-seats.ts");
	writeFileSync(mac.profile, `${squashProfile}ADDONS='${kept} runs\n${dropped} runs'\n`);
	assert.equal(mac.step(extensionsStep).status, 0);

	try {
		assert.equal(readlinkSync(join(extensionsFolder(mac), "old-seats.ts")), dropped, "both listed extensions are linked first");

		// The Mac's Profile stops naming one of them.
		writeFileSync(mac.profile, `${squashProfile}ADDONS='${kept} runs'\n`);
		const second = mac.step(extensionsStep);
		assert.equal(second.status, 0, second.stderr || second.stdout);

		assert.equal(existsSync(join(extensionsFolder(mac), "old-seats.ts")), false, "the dropped extension's link is gone");
		assert.equal(readlinkSync(join(extensionsFolder(mac), "chatgpt-seats.ts")), kept, "the kept extension stays linked");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with no ADDONS line for the Runs, an outside link in the folder is removed and a file of its own stays", () => {
	// The Factory's pi folders are install's: a link into them from outside that ADDONS
	// does not name is a line taken out (or never written), so the next install removes
	// it, while a real file of the folder's own is never touched (fac-as77.30.1).
	const mac = makeMac({ profile: squashProfile });

	try {
		const before = extensionsBefore(mac);

		const result = mac.step(extensionsStep);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(readFileSync(before.own, "utf8"), "// this Mac's own copy\n", "a file in the folder is left as it is");
		assert.equal(existsSync(before.link), false, "the unnamed outside link is gone");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with ADDONS empty, an outside link in the folder is removed and a file of its own stays", () => {
	const mac = makeMac({ profile: squashProfile, profileExtra: "ADDONS=\n" });

	try {
		const before = extensionsBefore(mac);

		const result = mac.step(extensionsStep);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(readFileSync(before.own, "utf8"), "// this Mac's own copy\n", "a file in the folder is left as it is");
		assert.equal(existsSync(before.link), false, "the unnamed outside link is gone");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** Each kind of Mac, with the package files that stand in plain folders there before the install. */
const macsBefore = [
	{ kind: "a Mac whose packages stand in plain folders", bare: false, had: ["npm/node_modules/one/index.js", "git/github.com/someone/two/index.ts"] },
	{ kind: "a new Mac", bare: true, had: [] },
];

for (const { kind, bare, had } of macsBefore) {
	void test(`install puts the Runs' packages in a set of their own on ${kind}, and a second install changes nothing there`, () => {
		const mac = makeMac({ profile: squashProfile, bare });
		const runsFolder = dirname(extensionsFolder(mac));

		try {
			for (const file of had) {
				mkdirSync(dirname(join(runsFolder, file)), { recursive: true });
				writeFileSync(join(runsFolder, file), file);
			}

			/** Where the two folders lead, and all they hold. */
			const packages = () => ["npm", "git"].map((folder) => ({ leadsTo: realpathSync(join(runsFolder, folder)), holds: treeContents(realpathSync(join(runsFolder, folder))) }));

			const first = mac.install();
			assert.equal(first.status, 0, first.stderr || first.stdout);

			const installed = packages();
			const [npm, git] = installed;
			assert.equal(dirname(npm.leadsTo), dirname(git.leadsTo), "both folders lead into one set");
			assert.ok(!npm.leadsTo.startsWith(realpathSync(runsFolder)), "the set stands outside the pi folder");
			assert.ok(git.holds.some((path) => path.startsWith("github.com/bradley-mankoff/pi-chains:")), "the packages install adds are in the set");

			for (const file of had) {assert.equal(readFileSync(join(runsFolder, file), "utf8"), file, "what the plain folder held is in the set");}

			const second = mac.install();
			assert.equal(second.status, 0, second.stderr || second.stdout);
			assert.deepEqual(packages(), installed);
		} finally {
			rmSync(dirname(mac.home), { recursive: true, force: true });
		}
	});
}

/** The set of packages the Runs' pi folder leads to. */
const setInUse = (mac: Mac): string => dirname(realpathSync(join(dirname(extensionsFolder(mac)), "npm")));

void test("an install beside a Run leaves the set of packages its steps loaded as it was, and puts what it brings into another", () => {
	const mac = installedMac({ profile: squashProfile });
	// One Run going, as the criterion names: the stand-in Archon answers with it.
	mac.env.ARCHON_STUB_RUNS_JSON = JSON.stringify({ runs: [{ id: "run-1", status: "running" }] });
	const before = setInUse(mac);
	const held = treeContents(before);
	writeFileSync(mac.profile, `${squashProfile}ADDONS='npm:pi-one-more runs'\n`);

	const result = mac.install();
	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.deepEqual(treeContents(before), held);
	assert.ok(existsSync(join(setInUse(mac), "npm", "node_modules", "pi-one-more")), "the next step finds the new package");
	assert.match(readFileSync(join(dirname(extensionsFolder(mac)), "settings.json"), "utf8"), /npm:pi-one-more/, "and is told to load it");
});

void test("while installs put the Factory's extension links in the Runs' pi folder in place, none is ever missing", async () => {
	const mac = installedMac({ profile: squashProfile });
	const names = ["record", "flow-check-heartbeat", "end-leftovers", "tool-less-ember"];
	const links = names.map((name) => join(extensionsFolder(mac), `${name}.ts`));
	const stop = join(mac.home, "stop");

	const looks = spawn("python3", ["-c", `
import os, sys
stop, *links = sys.argv[1:]
missing = looks = 0
while not os.path.exists(stop):
    for _look in range(1000):
        looks += 1
        missing += not all(map(os.path.lexists, links))
print(looks > 1000, missing)
`, stop, ...links], { stdio: ["ignore", "pipe", "inherit"] });

	let said = "";
	looks.stdout.on("data", (chunk) => {said += String(chunk);});
	const ended = new Promise((resolve) => {looks.on("close", resolve);});

	for (let install = 0; install < 8; install += 1) {
		// Every other time one leads elsewhere, as when a release has moved the file.
		if (install % 2 === 1) {
			symlinkSync(join(mac.home, "elsewhere.ts"), `${links[0]}.moved`);
			renameSync(`${links[0]}.moved`, links[0]);
		}

		const done = mac.step(`link_factory_extensions "$pi_dir" ${names.join(" ")}`);
		assert.equal(done.status, 0, done.stderr);
		assert.match(readlinkSync(links[0]), /project-manager\/record\.ts$/);
	}

	writeFileSync(stop, "");
	await ended;
	assert.equal(said, "True 0\n");
});

void test("the Factory's own extension that a release dropped loses its link", () => {
	const mac = installedMac({ profile: squashProfile });
	assert.equal(mac.step('link_factory_extensions "$pi_dir" record').status, 0);
	assert.deepEqual(["record", "end-leftovers"].map((name) => existsSync(join(extensionsFolder(mac), `${name}.ts`))), [true, false]);
});
