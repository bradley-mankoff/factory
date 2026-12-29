/**
 * The core Workflows ship with the Factory core (fac-qpv.6.2). The seam is installation:
 * scripts/install-workflows runs against a temporary Archon home, and the test reads the
 * result from the files there and through `archon workflow test`, never from the copy's
 * own code. A group beside the core group stands in for the person's own Workflows.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";
import { commitHome } from "./fixtures/workflow.ts";

const root = join(import.meta.dirname, "..");
const coreGroup = join(root, "workflows", "factory");

// This Mac's Archon, which install.sh puts in the Factory's root: its binary and the
// provider plugins that `archon workflow test` needs.
const macArchon = process.env.ARCHON_HOME ?? join(homedir(), ".local", "share", "factory", "archon");

/** A temporary Archon home: links to this Mac's Archon, and an empty Workflow library. */
const makeArchonHome = (): string => {
	const home = scratchDir("factory-workflows-");
	mkdirSync(join(home, "bin"));
	mkdirSync(join(home, "workflows"));
	symlinkSync(join(macArchon, "bin", "archon"), join(home, "bin", "archon"));
	symlinkSync(join(macArchon, "plugins"), join(home, "plugins"));
	commitHome(home);

	return home;
};

const install = (home: string) =>
	spawnSync(join(root, "scripts", "install-workflows"), [join(home, "workflows")], { encoding: "utf8" });

/** Every file under a folder, as paths relative to it. */
const tree = (dir: string): Array<string> => {
	const out: Array<string> = [];

	const walk = (at: string) => {
		for (const entry of readdirSync(at).sort()) {
			const path = join(at, entry);

			if (statSync(path).isDirectory()) {walk(path);}
			else {out.push(relative(dir, path));}
		}
	};

	walk(dir);

	return out;
};

const runArchon = (home: string, args: Array<string>, cwd: string = home) =>
	spawnSync(join(home, "bin", "archon"), args, {
		cwd,
		encoding: "utf8",
		env: { ...process.env, ARCHON_HOME: home, ARCHON_TELEMETRY_DISABLED: "1", DO_NOT_TRACK: "1", PI_SKIP_VERSION_CHECK: "1" },
	});

/** The core Workflows, each named as the folder and the YAML file that hold it. */
const coreWorkflows = ["factory-build", "factory-epic-review", "factory-register", "factory-research", "factory-resolver", "factory-task"];

/** One core Workflow's YAML text, from the folder and file that hold it. */
const readWorkflow = (name: string): string => readFileSync(join(coreGroup, name, `${name}.yaml`), "utf8");

/**
 * Asserts that `archon workflow test` printed a passing line for every core Workflow and that
 * no fixture failed. A Workflow's line ends with its name, and so does the match:
 * `/→ factory-build\b/` is also satisfied by factory-build's line.
 */
const assertCoreWorkflowsLoad = (stdout: string) => {
	for (const name of coreWorkflows) {assert.match(stdout, new RegExp(`→ ${name}$`, "m"), `${name} loaded`);}

	assert.match(stdout, /, 0 failed$/m, "no fixture failed");
};

void test("install replaces the core Workflows and leaves the person's own group alone", () => {
	const home = makeArchonHome();

	try {
		// The Mac's own Workflows, which install never writes to, and a stale copy of the
		// core group such as a Workflow removed from this repo leaves behind.
		const own = join(home, "workflows", "other", "mine", "mine.yaml");
		mkdirSync(dirname(own), { recursive: true });
		writeFileSync(own, "name: mine\n");
		const stale = join(home, "workflows", "factory", "retired", "retired.yaml");
		mkdirSync(dirname(stale), { recursive: true });
		writeFileSync(stale, "name: factory-retired\n");

		const result = install(home);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		// The whole core group is this repo's copy, as real files Archon can read.
		assert.ok(tree(coreGroup).length > 0, "this repo holds the core Workflows");

		for (const name of coreWorkflows) {
			assert.equal(existsSync(join(home, "workflows", "factory", name, `${name}.yaml`)), true, `${name} is installed`);
			assert.ok(readdirSync(join(home, "workflows", "factory", name, "fixtures")).length > 0, `${name} has its fixtures`);
		}

		for (const flow of [
			"factory-build/flows/mend",
			"factory-build/flows/work",
			"factory-research/flows/look-a",
			"factory-research/flows/look-b",
			"factory-research/flows/combine",
			"factory-task/flows/task",
			"factory-epic-review/flows/mend",
			"factory-epic-review/flows/repair",
		]) {
			assert.equal(existsSync(join(home, "workflows", "factory", flow)), true, `${flow} is installed`);
		}

		for (const file of tree(coreGroup)) {
			const at = join(home, "workflows", "factory", file);
			assert.equal(lstatSync(at).isFile(), true, `${file} is a real file, not a link`);
			assert.equal(readFileSync(at, "utf8"), readFileSync(join(coreGroup, file), "utf8"), file);
		}

		assert.deepEqual(tree(join(home, "workflows", "factory")), tree(coreGroup), "the installed group holds this repo's files only");
		assert.equal(existsSync(stale), false, "the stale core file is gone");

		// The person's own group is untouched, file for file.
		assert.deepEqual(tree(join(home, "workflows", "other")), ["mine/mine.yaml"]);
		assert.equal(readFileSync(own, "utf8"), "name: mine\n");
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

void test("the landing Workflows land with bin/land, so this Mac's Profile decides how a Run's work lands", () => {
	const home = makeArchonHome();

	try {
		assert.equal(install(home).status, 0);

		for (const name of ["factory-build", "factory-task"]) {
			const yaml = readFileSync(join(home, "workflows", "factory", name, `${name}.yaml`), "utf8");
			assert.match(yaml, /"\$HOME\/\.local\/share\/factory\/bin\/land"/, `${name} lands with bin/land`);
			assert.doesNotMatch(yaml, /gh pr /, `${name} runs no gh pull request command of its own`);
		}
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

void test("the resolver settles a clash on the landing role", () => {
	const resolver = readWorkflow("factory-resolver");
	const resolve = resolver.slice(resolver.indexOf("  - id: resolve\n"), resolver.indexOf("  - id: opposite\n"));
	assert.match(resolve, /model: \["@landing", medium\]/, "the resolve step runs on the landing role");
});

void test("every review step runs on the review role: the build's reviewer, the final reviewer and the clash's reviewer", () => {
	const resolver = readWorkflow("factory-resolver");
	const clashReview = resolver.slice(resolver.indexOf("  - id: review\n"), resolver.indexOf("  - id: review-withheld\n"));
	assert.match(clashReview, /model: \["@review", large\]/, "the settled clash's reviewer runs on the review role");
	assert.match(readWorkflow("factory-build"), /model: \["@review", large\]/, "the build's reviewer runs on the review role");
	const epicReview = readWorkflow("factory-epic-review");
	assert.equal(epicReview.match(/model: \["@review", large\]/g)?.length, 1, "the one reviewer of an Epic's final review runs on the review role");

	for (const name of ["factory-build", "factory-epic-review", "factory-resolver"]) {
		assert.doesNotMatch(readWorkflow(name), /@(spec-review|standards-review)\b/, `${name} names neither old review role`);
	}
});

void test("the library loads when a person's own group holds build.yaml beside the core", () => {
	const home = makeArchonHome();

	try {
		// A Workflow of the person's own, named the way a person names one: its file is
		// build.yaml, the name Archon refuses when another group's Workflow has it too. The
		// core's Workflow names are factory-prefixed, so its files must be as well (fac-8jx).
		const own = join(home, "workflows", "work", "build", "build.yaml");
		mkdirSync(dirname(own), { recursive: true });
		writeFileSync(
			own,
			[
				"name: work-build",
				"description: A Workflow of the person's own, called build.",
				"provider: pi",
				"nodes:",
				"  - id: do",
				'    bash: echo hi',
				"",
			].join("\n"),
		);
		mkdirSync(join(dirname(own), "fixtures"));
		writeFileSync(join(dirname(own), "fixtures", "answered.stubs.yaml"), 'do: "hi"\n');
		assert.equal(install(home).status, 0);

		const result = runArchon(home, ["workflow", "test"]);
		assert.equal(result.status, 0, result.stdout + result.stderr);
		assertCoreWorkflowsLoad(result.stdout);
		assert.match(result.stdout, /→ work-build$/m, "the person's own build Workflow loads too");
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

void test("no core Workflow uses the removed outcome_field or returns.final, which fail to load since Archon 0.15/0.16", () => {
	const offenders: Array<string> = [];

	for (const file of tree(coreGroup)) {
		if (!file.endsWith(".yaml")) {continue;}

		const text = readFileSync(join(coreGroup, file), "utf8");

		if (/^\s*outcome_field:/m.test(text) || /returns:\s*\{[^}]*final/m.test(text) || /^\s*final:/m.test(text)) {offenders.push(file);}
	}

	assert.deepEqual(offenders, [], "every core Workflow loads under the pinned Archon");
});

void test("archon validate workflows is clean for every core Workflow after install", () => {
	const home = makeArchonHome();

	try {
		assert.equal(install(home).status, 0);
		// The tiers an install sets through bin/archon-roles, all on the work Chain: a core
		// Workflow's model is a preference list that keeps its role first and ends in one of
		// these tiers, which is the form `archon validate workflows` accepts for a global
		// Workflow (a bare @alias is not portable). No alias is defined here, so the tier is
		// what resolves, exactly as a Mac without the Factory roles would resolve it.
		writeFileSync(
			join(home, "config.yaml"),
			"tiers:\n  small: {provider: pi, model: chain/work}\n  medium: {provider: pi, model: chain/work}\n  large: {provider: pi, model: chain/work}\n",
		);
		const project = scratchDir("factory-validate-project-");
		execFileSync("git", ["init", "-q", "-b", "main", project]);

		for (const name of coreWorkflows) {
			const result = runArchon(home, ["validate", "workflows", name], project);
			assert.equal(result.status, 0, `${name}: ${result.stdout}${result.stderr}`);
			assert.match(result.stdout, new RegExp(`^\\s*${name}\\s+ok$`, "m"), `${name} validated clean`);
		}
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});

void test("archon workflow test passes on every core Workflow after install", () => {
	const home = makeArchonHome();

	try {
		assert.equal(install(home).status, 0);
		const result = runArchon(home, ["workflow", "test"]);
		assert.equal(result.status, 0, result.stdout + result.stderr);
		assertCoreWorkflowsLoad(result.stdout);
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
});
