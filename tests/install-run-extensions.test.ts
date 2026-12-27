/**
 * A Profile may name extra pi extensions the Factory's pi folder loads (fac-pbg). The work
 * Mac's Chains reach GPT through two ChatGPT logins, registered by an extension that names
 * work accounts and so cannot ship here; the Profile's RUN_EXTENSIONS is how that Mac gets
 * the extension into every Run without a hand step no install repeats. The seam is
 * installation: scripts/install.sh runs with a temporary HOME, and the test reads back the
 * links install leaves in the Factory's pi folder. Nothing here looks inside install.sh.
 */
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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

/** Asserts install left the extensions folder as that Mac had it. */
const assertExtensionsAsTheyWere = (before: ExtensionsBefore): void => {
	assert.equal(readFileSync(before.own, "utf8"), "// this Mac's own copy\n", "a file in the folder is left as it is");
	assert.equal(lstatSync(before.link).isSymbolicLink(), true, "the folder's link is still a link");
	assert.equal(readlinkSync(before.link), before.target, "the folder's link still points where it did");
};

void test("install loads the tool-result cap in the Runs' pi folder", () => {
	// The cap is generic and loads in every Run node like the activity recorder
	// (fac-as77.130.2): linked into the Runs' folder's extensions/,
	// which pi discovers at start, needing no Profile key.
	const mac = installedMac({ profile: squashProfile });

	try {
		const installed = join(extensionsFolder(mac), "tool-result-cap.ts");
		assert.equal(
			readFileSync(installed, "utf8"),
			readFileSync(join(import.meta.dirname, "..", "project-manager", "tool-result-cap.ts"), "utf8"),
			"the Runs' pi folder holds the tool-result cap this repo ships",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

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
const extensionsStep = 'link_factory_extensions "$pi_dir" record; link_profile_extensions "$pi_dir" "${RUN_EXTENSIONS-}" RUN_EXTENSIONS';

void test("a Profile that names an extra pi extension links it into the Factory's pi folder", () => {
	const mac = makeMac({ profile: squashProfile, profileExtra: "RUN_EXTENSIONS=$HOME/work/extensions/chatgpt-seats.ts\n" });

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

void test("a link in the Factory's pi folder to a path dropped from RUN_EXTENSIONS is removed", () => {
	const mac = installedMac({ profile: squashProfile });
	const kept = extensionFile(mac, "chatgpt-seats.ts");
	const dropped = extensionFile(mac, "old-seats.ts");
	writeFileSync(mac.profile, `${squashProfile}RUN_EXTENSIONS="${kept} ${dropped}"\n`);
	assert.equal(mac.step(extensionsStep).status, 0);

	try {
		assert.equal(readlinkSync(join(extensionsFolder(mac), "old-seats.ts")), dropped, "both listed extensions are linked first");

		// The Mac's Profile stops naming one of them.
		writeFileSync(mac.profile, squashProfile + "RUN_EXTENSIONS=$HOME/work/extensions/chatgpt-seats.ts\n");
		const second = mac.step(extensionsStep);
		assert.equal(second.status, 0, second.stderr || second.stdout);

		assert.equal(existsSync(join(extensionsFolder(mac), "old-seats.ts")), false, "the dropped extension's link is gone");
		assert.equal(readlinkSync(join(extensionsFolder(mac), "chatgpt-seats.ts")), kept, "the kept extension stays linked");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with RUN_EXTENSIONS unset, install leaves the extensions folder as it is", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const before = extensionsBefore(mac);

		const result = mac.step(extensionsStep);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assertExtensionsAsTheyWere(before);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with RUN_EXTENSIONS empty, install leaves the extensions folder as it is", () => {
	const mac = makeMac({ profile: squashProfile, profileExtra: "RUN_EXTENSIONS=\n" });

	try {
		const before = extensionsBefore(mac);

		const result = mac.step(extensionsStep);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assertExtensionsAsTheyWere(before);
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
