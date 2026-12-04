/**
 * Sourcing scripts/install.sh must not install (fac-a6c). On 2026-12-03 a work agent
 * sourced the script to load one function and ran the whole install against the live
 * Mac, because sourcing fell through to the steps at the file's bottom. The seam is the
 * script itself: sourced in a temporary HOME whose Profile names a temporary Archon home,
 * it defines its functions and returns without running any step or writing anything;
 * run as a command it still installs. This catches a guard that never returns on source;
 * it misses what the installed Factory does, which the other install tests cover.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, repoRoot, squashProfile } from "./fixtures/install-mac.ts";

/** Every file under a folder, as paths relative to it, so a write shows up as a new entry. */
const tree = (dir: string): string[] => {
	const out: string[] = [];

	const walk = (at: string) => {
		for (const entry of readdirSync(at).sort()) {
			const path = join(at, entry);

			if (statSync(path).isDirectory()) walk(path);
			else out.push(relative(dir, path));
		}
	};

	try {
		walk(dir);
	} catch {
		// A HOME with no files yet has no tree.
	}

	return out;
};

/** Source the script in a shell whose HOME is the temporary Mac's, then report what held. */
const sourceScript = (macHome: string, env: NodeJS.ProcessEnv, args: string): string =>
	spawnSync("bash", ["-c", `source "${join(repoRoot, "scripts", "install.sh")}" ${args} 2>&1; printf '\\nSOURCED_MARKER functions=%s archon_home=%s\\n' "$(type -t install_factory)" "\${ARCHON_HOME-}"`], {
		cwd: macHome,
		encoding: "utf8",
		env,
	}).stdout;

void test("sourcing defines its functions and runs no install step", () => {
	const mac = makeMac({ profile: squashProfile });
	const sentinel = join(dirname(mac.home), "sentinel-archon");

	try {
		const before = tree(mac.home);
		const env = { ...mac.env, ARCHON_HOME: sentinel };
		const result = spawnSync(
			"bash",
			["-c", `source "${join(repoRoot, "scripts", "install.sh")}"; printf 'functions=%s\\narchon_home=%s\\n' "$(type -t install_factory)" "$ARCHON_HOME"`],
			{ cwd: mac.home, encoding: "utf8", env },
		);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /functions=function/, "install_factory is defined for the caller");
		assert.ok(result.stdout.includes(`archon_home=${sentinel}`), "read_profile never ran, so the caller's ARCHON_HOME is untouched");
		assert.equal(logOf(mac.logs.archon), "", "Archon was never called");
		assert.equal(logOf(mac.logs.curl), "", "the release was never downloaded");
		assert.equal(logOf(mac.logs.pi), "", "pi never installed a package");
		assert.equal(logOf(mac.logs.npm), "", "npm never installed the Factory pi");
		assert.equal(logOf(mac.logs.openclaw), "", "OpenClaw was never called");
		assert.equal(logOf(mac.logs.launchctl), "", "no login job was written");
		assert.equal(logOf(mac.logs.bdui), "", "the board never started");
		assert.deepEqual(tree(mac.home), before, "no file in the temporary HOME changed");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("sourcing with arguments still runs no install step", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const before = tree(mac.home);
		const outVersions = sourceScript(mac.home, mac.env, "--versions");
		assert.ok(outVersions.includes("functions=function"), "sourcing with --versions still only defines functions");

		const outRepo = sourceScript(mac.home, mac.env, "/does/not/exist");
		assert.ok(outRepo.includes("functions=function"), "sourcing with a repo argument still only defines functions");

		assert.equal(logOf(mac.logs.archon), "", "Archon was never called");
		assert.equal(logOf(mac.logs.curl), "", "the release was never downloaded");
		assert.equal(logOf(mac.logs.pi), "", "pi never installed a package");
		assert.deepEqual(tree(mac.home), before, "no file in the temporary HOME changed");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("running as a command still installs the Factory on a temporary HOME", () => {
	const mac = makeMac({ profile: squashProfile });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(tree(mac.home).some((path) => path === ".local/share/factory/bin/factory"), "the Factory's commands are installed");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
