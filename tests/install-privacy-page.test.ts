/**
 * The page that tells a newcomer what the Factory runs, contacts and records before
 * saying yes (fac-as77.218.3): one Markdown file at the repo root, named by the
 * installer, the README and the setup guide. The seam is installation, as for the
 * other install tests: scripts/install.sh runs on a stand-in Mac with every part
 * on, and the test reads the login jobs it leaves behind, the ports install pins
 * and the assistant door's job label, and holds each one against the page. It
 * checks that what exists is named, never how the page words it.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { installedMac, pinnedValue, profileValue, profileWithParts, repoRoot } from "./fixtures/install-mac.ts";

/** The disclosure page at the repo root. */
const pagePath = join(repoRoot, "PRIVACY.md");

/** The page's words, once read. */
const page = (): string => {
	assert.ok(existsSync(pagePath), "PRIVACY.md stands at the repo root");

	return readFileSync(pagePath, "utf8");
};

/** One pin from the assistant door's control module, read where it pins it. */
const doorPin = (name: string): string => {
	const line = readFileSync(join(repoRoot, "bin", "factory_core", "door", "control.py"), "utf8")
		.split("\n")
		.find((each) => each.startsWith(`${name} = `));

	assert.ok(line, `the door module pins ${name}`);

	return line.slice(name.length + 4).replaceAll(/^"|"$/g, "");
};

void test("every login job install leaves with every part on is named on the page, with the assistant door's job and each pinned port", () => {
	const mac = installedMac({
		profile: profileWithParts("commands login-jobs archon-web hub usage-app usage-page memory-app memory-page"),
		profileExtra: "DEMOS_SERVE=tailscale\n",
	});

	try {
		const text = page();
		const agentsDir = join(mac.home, "Library", "LaunchAgents");

		const labels = readdirSync(agentsDir)
			.filter((each) => each.startsWith("factory.") && each.endsWith(".plist"))
			.map((each) => each.slice(0, -".plist".length))
			.sort();

		assert.ok(labels.length > 0, "install left login jobs on the stand-in Mac");

		for (const label of labels) {
			assert.ok(text.includes(label), `the page names the login job ${label}`);
		}

		assert.ok(text.includes(doorPin("LABEL")), "the page names the assistant door's login job");

		const pinNames = readFileSync(join(repoRoot, "scripts", "install.sh"), "utf8")
			.split("\n")
			.filter((line) => /^[a-z_]+_port=/.test(line))
			.map((line) => line.split("=")[0]);

		assert.ok(pinNames.length > 0, "install.sh pins at least one port at its top");

		for (const name of pinNames) {
			assert.ok(text.includes(pinnedValue(name)), `the page names the pinned port ${name} carries`);
		}

		assert.ok(text.includes(profileValue(mac.home, mac.profile, "BOARD_PORT")), "the page names the Beads board's port");

		for (const name of ["PUBLIC_PORT", "DEFAULT_LOCAL_PORT"]) {
			assert.ok(text.includes(doorPin(name)), `the page names the assistant door's port ${name} carries`);
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** Every Markdown link in `file` that leads to the page, as written. */
const pageLinksIn = (file: string): Array<string> =>
	[...readFileSync(join(repoRoot, file), "utf8").matchAll(/\]\(([^)]*PRIVACY\.md[^)]*)\)/g)].map((match) => match[1]);

void test("the README's install part and the setup guide's add-ons step link to the page, and the file it leads to exists", () => {
	page();

	for (const file of ["README.md", "SETUP.md"]) {
		const links = pageLinksIn(file);
		assert.ok(links.length >= 1, `${file} links to the page`);

		for (const link of links) {
			const local = link.startsWith("http") ? pagePath : join(repoRoot, dirname(file), link);

			assert.ok(existsSync(local), `${file}'s link ${link} leads to a file that exists`);
		}
	}

	const setup = readFileSync(join(repoRoot, "SETUP.md"), "utf8");
	assert.ok(setup.indexOf("PRIVACY.md") > setup.indexOf("## 5. Add-ons"), "the setup guide's link stands in its add-ons step");
	assert.ok(setup.indexOf("PRIVACY.md") < setup.indexOf("## 6. The phone"), "the setup guide's link stands in its add-ons step, before the phone step");

	const readme = readFileSync(join(repoRoot, "README.md"), "utf8");
	assert.ok(readme.indexOf("PRIVACY.md") > readme.indexOf("## Install"), "the README's link stands in its install part");
	assert.ok(readme.indexOf("PRIVACY.md") < readme.indexOf("## Set up a project"), "the README's link stands in its install part, before setting up a project");
});
