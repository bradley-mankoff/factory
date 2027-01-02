/** The Factory's skills as install leaves them: linked for its Managers, and nowhere in the person's own folders. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { accessSync, constants, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { before, test } from "node:test";
import { makeMac, repoRoot, squashProfile } from "./fixtures/install-mac.ts";

const skills = readdirSync(join(repoRoot, "skills"));

const mac = makeMac({ profile: squashProfile });

/** A skill the person has under a name the Factory uses too. */
const own = join(mac.home, ".agents", "skills", "tdd", "SKILL.md");

/** Whether `file` stands there and can be run. */
const runnable = (file: string): boolean => {
	try {
		accessSync(file, constants.X_OK);

		return true;
	} catch {
		return false;
	}
};

/**
 * Bun where this Mac holds it: on PATH first, as factory_core.runs.find_archon asks for Archon, then where the Bun
 * installer puts it. A check run by Archon or launchd does not inherit a login shell's PATH, and the login shell is
 * what put ~/.bun/bin on it, so asking for a bare `bun` there fails with ENOENT on a Mac that has Bun installed.
 */
const bunCommand = (): string => {
	const installed = join(homedir(), ".bun", "bin", "bun");
	const folders = [...(process.env.PATH ?? "").split(delimiter).filter(Boolean), join(homedir(), ".bun", "bin")];
	const found = folders.map((folder) => join(folder, "bun")).find(runnable);

	assert.ok(found, `no bun to read a skill's YAML with; looked for bun on PATH (${process.env.PATH ?? "empty"}) and at ${installed}`);

	return found;
};

before(() => {
	mkdirSync(join(own, ".."), { recursive: true });
	writeFileSync(own, "---\nname: tdd\ndescription: the person's own\n---\n");
	const result = mac.install();
	assert.equal(result.status, 0, result.stderr || result.stdout);
});

void test("install links each skill into the Managers' pi folder, at the Factory's own copy", () => {
	const factory = join(mac.home, ".local", "share", "factory");

	for (const skill of skills) {
		assert.equal(realpathSync(join(factory, "pm-agent", "skills", skill)), realpathSync(join(factory, "skills", skill)));
	}
});

void test("install puts no skill in the person's shared folder and leaves one of the same name alone", () => {
	assert.deepEqual(readdirSync(join(mac.home, ".agents", "skills")), ["tdd"]);
	assert.match(readFileSync(own, "utf8"), /the person's own/);
});

void test("each skill's opening lines are the YAML pi reads its name and purpose from", () => {
	for (const skill of skills) {
		const front = /^---\n([\s\S]*?)\n---\n/.exec(readFileSync(join(repoRoot, "skills", skill, "SKILL.md"), "utf8"))?.[1] ?? "";
		// Bun, which Archon needs anyway, has the YAML parser that Node lacks.
		const printed = execFileSync(bunCommand(), ["-e", String.raw`const { name, description } = Bun.YAML.parse(await Bun.stdin.text()); console.log(name + '\n' + String(description).length)`], { input: front, encoding: "utf8" });
		const [name, length] = printed.trim().split("\n");
		assert.equal(name, skill);
		assert.ok(Number(length) > 40, `${skill} says what it is for`);
	}
});
