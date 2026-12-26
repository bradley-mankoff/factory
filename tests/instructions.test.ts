/**
 * What the instructions name exists: every command, program, path, skill and Workflow that the text
 * an agent or a person follows sends them to. An instruction that names something gone is a fault
 * that no other test sees. Nothing here compares wording, so a sentence can be made better freely.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { promised } from "./fixtures/factory-home.ts";

const root = join(import.meta.dirname, "..");

const tracked = execFileSync("git", ["-C", root, "ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
	.split("\n")
	.filter((path) => path !== "" && existsSync(join(root, path)));

/** Everything written to be followed. Decision records tell what was once decided, so they may name what is gone. */
const instructions = tracked.filter(
	(path) => path.endsWith(".md") && !/^(?:docs\/adr|reference|tests|\.agents|\.beads)\//.test(path),
);

const text = (path: string): string => readFileSync(join(root, path), "utf8");

/** Each match of a pattern in the instructions, as "<file>: <what it names>", for the names that do not hold. */
const wrong = (pattern: RegExp, holds: (name: string, match: RegExpMatchArray) => boolean): Array<string> =>
	instructions.flatMap((path) => [...text(path).matchAll(pattern)].flatMap((match) => (holds(match[1] ?? "", match) ? [] : [`${path}: ${match[0]}`])));

const verbs = new Map(
	execFileSync(join(root, "bin", "factory"), ["--help"], { encoding: "utf8" })
		.split("\n")
		.flatMap((line) => {
			const verb = /^ {2}factory (\S+)(.*)$/.exec(line);

			return verb ? [[verb[1] ?? "", verb[2] ?? ""]] : [];
		}),
);

const workflows = readdirSync(join(root, "workflows", "factory"));

/** Skills an agent can load that this repo does not hold: Archon's own, and those in the person's shared folder. */
const otherSkills = new Set(["archon-cli", "domain-modeling", "plain-voice", "prototype"]);

void test("every factory command the instructions name is one", () => {
	assert.ok(verbs.size > 20, "factory --help lists its verbs");
	assert.deepEqual(wrong(/(?:`|^|\$\()factory ([a-z][a-z-]+)\b/gm, (verb) => verbs.has(verb)), []);
});

void test("every option the instructions give a factory command is one it takes", () => {
	assert.deepEqual(
		wrong(/`factory ([a-z][a-z-]+)([^`]*)`/g, (verb, match) => {
			const options = [...(match[2] ?? "").matchAll(/ (--[a-z-]+)/g)].map((option) => option[1] ?? "");

			return options.every((option) => option === "--help" || (verbs.get(verb) ?? "").includes(option));
		}),
		[],
	);
});

void test("every installed program and file the instructions name is one install puts there", () => {
	assert.deepEqual(
		wrong(/~\/\.local\/share\/factory\/((?:bin|prompts|project-manager|skills|demo|release|commands)\/[A-Za-z0-9_./-]*[A-Za-z0-9_])/g, (path) => {
			// release/ is this whole repo, commands/ is written by install, and demo/ also holds what install fetches.
			const here = path.replace(/^release\//, "");

			return existsSync(join(root, here)) || path.startsWith("commands/") || path === "demo/node_modules";
		}),
		[],
	);
	assert.deepEqual(wrong(/`(bin\/[a-z_./-]+[a-z])`/g, (path) => existsSync(join(root, path))), []);
});

void test("every file of this repo the instructions name is here", () => {
	assert.deepEqual(
		wrong(/`((?:docs|scripts|tests|project-manager|workflows|config|pi-agent|prompts)\/[A-Za-z0-9_./-]*[A-Za-z0-9_/])`/g, (path) => existsSync(join(root, path))),
		[],
	);
});

/** Whether an agent finds a skill by this name. */
const known = (name: string): boolean => existsSync(join(root, "skills", name, "SKILL.md")) || otherSkills.has(name);

void test("every skill the instructions send an agent to is one it can load", () => {
	assert.deepEqual(wrong(/`([a-z][a-z-]+)` skill\b/g, known), []);
	assert.deepEqual(wrong(/`([a-z][a-z-]+)` and `[a-z-]+` skills\b/g, known), []);
});

void test("every Workflow the instructions name is in the library", () => {
	assert.deepEqual(
		wrong(/\b(factory-(?:build|task|research|epic|resolver|register)[a-z-]*)\b/g, (name) => workflows.includes(name)),
		[],
	);
});

void test("every convention and marker a Workflow's prompt starts from is one node-prompts gives", () => {
	for (const workflow of workflows.filter((name) => name.startsWith("factory-"))) {
		const folder = join(root, "workflows", "factory", workflow);
		const wanted = [...readFileSync(join(folder, `${workflow}.yaml`), "utf8").matchAll(/\$prompts\.output\.(\w+)/g)].map((match) => match[1] ?? "");

		if (wanted.length === 0) {continue;}

		const given = promised<Record<string, string>>(
			execFileSync(join(root, "bin", "node-prompts"), [folder], { encoding: "utf8", env: { ...process.env, ARTIFACTS_DIR: "/tmp/a-run", FACTORY_CHECK: "true" } }),
		);

		assert.deepEqual(wanted.filter((name) => !(name in given)), [], workflow);
	}
});

void test("no file carries the marks of an unfinished merge", () => {
	const marked = tracked.filter((path) => !/\.(?:png|mp4|webm|db|gz|zip)$/.test(path) && /^(?:<{7} |>{7} |={7}$)/m.test(text(path)));
	assert.deepEqual(marked, []);
});
