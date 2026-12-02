/**
 * The Factory's TypeScript is linted with Cloudflare's Oxlint config plus only the
 * anti-slop rules that preset lacks (Bead fac-edy). The seam is the lint setup as
 * npm and Oxlint read it: the test reads package.json the way npm does and the
 * config text the way Oxlint loads it. This catches a script that drifts off the
 * linter or a rule the preset already runs; it misses what each rule reports, which
 * the linter's own run proves.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..");

/** The two package.json fields this test reads, through a guard rather than a cast. */
type PackageFile = { scripts?: unknown; devDependencies?: Record<string, string> };

/** A parsed JSON object with the fields above, narrowed without asserting. */
const isPackageFile = (value: unknown): value is PackageFile =>
	typeof value === "object" && value !== null;

/** The scripts object, narrowed without asserting. */
const isScripts = (value: unknown): value is { lint?: unknown } =>
	typeof value === "object" && value !== null;

/** A string, narrowed without asserting. */
const isString = (value: unknown): value is string => typeof value === "string";

/** package.json as an object, or undefined when it holds no object. */
const packageFile = (): PackageFile | undefined => {
	const parsed: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

	return isPackageFile(parsed) ? parsed : undefined;
};

/** The exact version one dependency is pinned to, or undefined when it is absent. */
const pinned = (name: string): string | undefined => packageFile()?.devDependencies?.[name];

/** The lint config as Oxlint loads it, read as text. */
const configText = (): string => readFileSync(join(root, "oxlint.config.ts"), "utf8");

void test("npm run lint runs the linter", () => {
	const scripts = packageFile()?.scripts;

	assert.equal(
		isScripts(scripts) && isString(scripts.lint) && scripts.lint.includes("oxlint"),
		true,
		"the lint script runs oxlint",
	);
});

void test("the linter's versions are pinned exact", () => {
	assert.equal(pinned("@cloudflare/oxlint-config"), "0.2.0", "the Cloudflare preset is pinned");
	assert.equal(pinned("oxlint"), "1.96.0", "oxlint is pinned");
	assert.equal(pinned("tsrs"), "7.1.0-beta.tsrs8", "oxlint's type-aware backend is pinned");
	assert.equal(pinned("@types/node"), "26.6.11", "the node types the type-aware rules resolve are pinned");
	assert.equal(
		pinned("@oxlint/plugins"),
		pinned("oxlint"),
		"the vendored rules' plugin matches oxlint exactly, so upgrades move them together",
	);
});

void test("the config extends the Cloudflare preset with its env and ignore patterns", () => {
	const config = configText();

	assert.match(
		config,
		/from ["']@cloudflare\/oxlint-config["']/,
		"the config imports the Cloudflare preset",
	);
	assert.match(config, /extends:\s*\[cloudflare\]/, "the preset is extended, so its rules survive upgrades");
	assert.match(config, /env:\s*cloudflare\.env/, "the preset's environments are kept");
	assert.match(
		config,
		/ignorePatterns:\s*\[[^\]]*cloudflare\.ignorePatterns/s,
		"the preset's ignore patterns are kept",
	);
});

void test("the config runs only the anti-slop rules the preset lacks", () => {
	const config = configText();

	assert.match(
		config,
		/jsPlugins:\s*\[[^\]]*anti-slop[^\]]*tools\/oxlint\/anti-slop\/index\.ts/s,
		"the vendored plugin is registered",
	);

	for (const rule of [
		"no-module-mocking",
		"no-runtime-typeof",
		"no-shape-in-symbol-names",
		"no-unknown-parameters",
		"require-readable-spacing",
		"require-safety-comment-for-type-assertion",
	]) {
		assert.match(config, new RegExp(String.raw`"anti-slop/${rule}"`), `${rule} is on`);
	}

	for (const rule of ["no-array-filter-map", "no-widen-then-assert", "no-unknown-returns"]) {
		assert.doesNotMatch(
			config,
			new RegExp(String.raw`"anti-slop/${rule}"`),
			`${rule} stays off here: the preset already runs it as quality/${rule}`,
		);
	}
});

void test("the vendored rules name their upstream revision", () => {
	const provenance = readFileSync(join(root, "tools/oxlint/anti-slop/UPSTREAM.md"), "utf8");

	assert.match(provenance, /dmmulroy\/anti-slop/, "the source repository is named");
	assert.match(provenance, /commit `[0-9a-f]{7,40}`/, "the source commit is pinned");

	const plugin = readFileSync(join(root, "tools/oxlint/anti-slop/index.ts"), "utf8");

	assert.match(plugin, /no-module-mocking/, "the vendored entry point registers the missing rules");
});
