/**
 * A blank Mac has no ~/Library/LaunchAgents folder and a terminal PATH without
 * ~/.local/bin, so the guided setup's second install failed at the login jobs and left
 * pm, factory and foreman unusable (fac-y6zb.10). The seam is installation:
 * scripts/install.sh runs on a temporary Mac, and the test reads back the login jobs,
 * ~/.zprofile and what install printed. Nothing here looks inside install.sh.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { makeMac, squashProfile } from "./fixtures/install-mac.ts";

/** squashProfile names both outside add-ons; this names only the ones the test lists. */
const addonsProfile = (addons: string): string => squashProfile.replace(/^FACTORY_ADDONS=.*$/m, `FACTORY_ADDONS="${addons}"`);

void test("on a Mac with no LaunchAgents folder install writes its login jobs and exits 0", () => {
	const mac = makeMac({ profile: squashProfile });

	rmSync(join(mac.home, "Library", "LaunchAgents"), { recursive: true, force: true });
	assert.equal(existsSync(join(mac.home, "Library", "LaunchAgents")), false);

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(existsSync(join(mac.home, "Library", "LaunchAgents", "factory.herdr.plist")), "the herdr login job is written");
		assert.ok(existsSync(join(mac.home, "Library", "LaunchAgents", "factory.bdui.plist")), "the board login job is written");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with commands ticked and ~/.local/bin off PATH install adds one marked line to ~/.zprofile", () => {
	const mac = makeMac({ profile: addonsProfile("commands") });

	try {
		// The stand-in Mac's PATH holds its own bin and Homebrew's, never the person's
		// ~/.local/bin, the way a blank Mac's terminal PATH reads.
		assert.ok(!(mac.env.PATH ?? "").split(":").includes(join(mac.home, ".local", "bin")));

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const zprofile = join(mac.home, ".zprofile");
		assert.ok(existsSync(zprofile), "~/.zprofile is written");
		const text = readFileSync(zprofile, "utf8");
		const marked = text.split("\n").filter((line) => line.includes(".local/bin") && line.includes("factory"));
		assert.equal(marked.length, 1, `one marked line puts ~/.local/bin on PATH: ${JSON.stringify(text)}`);
		assert.match(text, /\.local\/bin/, "the marked line names ~/.local/bin");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a second install adds no second marked line", () => {
	const mac = makeMac({ profile: addonsProfile("commands") });

	try {
		const first = mac.install();
		assert.equal(first.status, 0, first.stderr || first.stdout);

		const zprofile = join(mac.home, ".zprofile");
		const once = readFileSync(zprofile, "utf8");

		const second = mac.install();
		assert.equal(second.status, 0, second.stderr || second.stdout);

		assert.equal(readFileSync(zprofile, "utf8"), once, "a second install leaves ~/.zprofile as it was");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install's closing lines say to open a new terminal to use pm, factory and foreman", () => {
	const mac = makeMac({ profile: addonsProfile("commands") });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const output = `${result.stdout}\n${result.stderr}`;
		const tail = output.split("\n").slice(-15).join("\n");
		assert.match(tail, /open a new terminal/i, "the closing lines say to open a new terminal");
		for (const name of ["pm", "factory", "foreman"]) {
			assert.ok(tail.includes(name), `the closing lines name ${name}`);
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with ~/.local/bin already on PATH ~/.zprofile is left byte for byte unchanged", () => {
	const mac = makeMac({ profile: addonsProfile("commands") });
	mac.env.PATH = `${join(mac.home, ".local", "bin")}:${mac.env.PATH}`;

	const zprofile = join(mac.home, ".zprofile");

	try {
		const before = existsSync(zprofile) ? readFileSync(zprofile) : null;

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const after = existsSync(zprofile) ? readFileSync(zprofile) : null;
		assert.deepEqual(after, before, "~/.zprofile is byte for byte as it was");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with the commands add-on unticked ~/.zprofile is left byte for byte unchanged", () => {
	const mac = makeMac({ profile: addonsProfile("") });

	const zprofile = join(mac.home, ".zprofile");

	try {
		const before = existsSync(zprofile) ? readFileSync(zprofile) : null;

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const after = existsSync(zprofile) ? readFileSync(zprofile) : null;
		assert.deepEqual(after, before, "~/.zprofile is byte for byte as it was");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
