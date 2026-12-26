/** The Factory's skills as install leaves them: linked for its Managers, and nowhere in the person's own folders. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, test } from "node:test";
import { makeMac, repoRoot, squashProfile } from "./fixtures/install-mac.ts";

const skills = readdirSync(join(repoRoot, "skills"));

const mac = makeMac({ profile: squashProfile });

/** A skill the person has under a name the Factory uses too. */
const own = join(mac.home, ".agents", "skills", "tdd", "SKILL.md");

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
		const printed = execFileSync("bun", ["-e", String.raw`const { name, description } = Bun.YAML.parse(await Bun.stdin.text()); console.log(name + '\n' + String(description).length)`], { input: front, encoding: "utf8" });
		const [name, length] = printed.trim().split("\n");
		assert.equal(name, skill);
		assert.ok(Number(length) > 40, `${skill} says what it is for`);
	}
});
