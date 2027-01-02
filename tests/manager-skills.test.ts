/**
 * Which skills a Manager loads, decided by bin/manager-skills: the program is run for each role
 * on a scratch home holding the three of the person's skills an Epic Manager uses and two it
 * does not, in the person's shared skills folder and in an installed package alike, beside the
 * skills in the Managers' folder and the working folder's own. The seam is the list the program
 * prints, the list the launchers hand to pi with --skill.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { writeSkill } from "./fixtures/manager-skills.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const program = path.join(repoRoot, "bin", "manager-skills");

/** The person's skills an Epic Manager loads: plain-voice, and the two the planning skills call for. */
const epicManagerPersonSkills = ["domain-modeling", "plain-voice", "prototype"];

/** Two of the person's skills an Epic Manager never uses, in each place a package or the shared folder can hold one. */
const otherPersonSkills = ["resume-writing", "television"];

const personSkills = [...epicManagerPersonSkills, ...otherPersonSkills];

/** The person's five skills as the scratch package ships them: three as folders in its skills folder, and two as loose markdown files. */
const packageFolderSkills = ["domain-modeling", "plain-voice", "resume-writing"];
const packageLooseSkills = ["prototype", "television"];

/** Every skill a Factory role can load from the Managers' folder, so a start here shows which role a skill belongs to. */
const everyManagerSkill = [
	"archon-cli",
	"codebase-design",
	"gm-council",
	"grilling",
	"record-demo",
	"report-factory-fault",
	"setup",
	"tdd",
	"to-beads",
	"to-spec",
	"wayfinder",
	"write-workflow",
];

type Scratch = {
	home: string;
	agentDir: string;
	cwd: string;
	packageRoot: string;
	projectSkills: Array<string>;
};

/** One scratch home, the same for every role: every Factory skill and one of this Mac's in the
 * Managers' folder, the person's five skills in the shared folder and in one package, and the
 * working folder's own two. The working folder holds a .git folder, where the walk for
 * .agents/skills stops; nothing here runs git. */
const scratchHome = (): Scratch => {
	const root = scratchDir("factory-manager-skills-");
	const home = path.join(root, "home");
	const agentDir = path.join(root, "pm-agent");
	const cwd = path.join(root, "repo");
	fs.mkdirSync(path.join(cwd, ".git"), { recursive: true });

	for (const name of [...everyManagerSkill, "my-skill"]) {
		writeSkill(path.join(agentDir, "skills", name), name);
	}

	for (const name of personSkills) {
		writeSkill(path.join(home, ".agents", "skills", name), name);
	}

	const packageRoot = path.join(root, "person-pkg");

	for (const name of packageFolderSkills) {
		writeSkill(path.join(packageRoot, "skills", name), name);
	}

	for (const name of packageLooseSkills) {
		fs.writeFileSync(path.join(packageRoot, `${name}.md`), `---\nname: ${name}\ndescription: a test skill\n---\n`);
	}

	fs.writeFileSync(path.join(packageRoot, "package.json"), `${JSON.stringify({ name: "person-pkg", pi: { skills: ["./skills", ...packageLooseSkills.map((name) => `./${name}.md`)] } })}\n`);

	fs.writeFileSync(path.join(agentDir, "settings.json"), `${JSON.stringify({ packages: [packageRoot] })}\n`);

	const projectSkills = [
		writeSkill(path.join(cwd, ".agents", "skills", "project-skill"), "project-skill"),
		writeSkill(path.join(cwd, ".pi", "skills", "local-skill"), "local-skill"),
	];

	return { home, agentDir, cwd, packageRoot, projectSkills };
};

/** The skill paths the program prints for one role, as pi resolves them. */
const printedSkills = (scratch: Scratch, role: string): Array<string> => {
	const result = spawnSync(program, [scratch.agentDir, scratch.cwd, scratch.home, role], { encoding: "utf8" });
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stderr, "");

	return result.stdout.split("\n").filter(Boolean).map((skill) => fs.realpathSync(skill)).sort();
};

/** Every path the program should print for the role skills given, the person's named skills
 * from the shared folder, and the package's named folder and loose skills, beside this Mac's
 * skill in the Managers' folder and the working folder's own. */
const expectedSkills = (
	scratch: Scratch,
	roleSkills: Array<string>,
	fromPerson: Array<string>,
	packageFolders: Array<string>,
	packageLoose: Array<string>,
): Array<string> =>
	[
		...[...roleSkills, "my-skill"].map((name) => path.join(scratch.agentDir, "skills", name)),
		...fromPerson.map((name) => path.join(scratch.home, ".agents", "skills", name)),
		...packageFolders.map((name) => path.join(scratch.packageRoot, "skills", name, "SKILL.md")),
		...packageLoose.map((name) => path.join(scratch.packageRoot, `${name}.md`)),
		...scratch.projectSkills,
	].map((skill) => fs.realpathSync(skill)).sort();

void test("an Epic Manager loads only plain-voice, domain-modeling and prototype from the person's shared skills and packages", () => {
	const scratch = scratchHome();

	assert.deepEqual(
		printedSkills(scratch, "em"),
		expectedSkills(
			scratch,
			["archon-cli", "codebase-design", "grilling", "record-demo", "report-factory-fault", "tdd", "to-beads", "to-spec", "wayfinder", "write-workflow"],
			epicManagerPersonSkills,
			["domain-modeling", "plain-voice"],
			["prototype"],
		),
		"resume-writing and television load from neither the shared folder nor the package, and the Epic Manager's Factory skills, this Mac's my-skill and the project's own still load",
	);
});

void test("a Project Manager loads every skill from the person's shared folder and packages", () => {
	const scratch = scratchHome();

	assert.deepEqual(
		printedSkills(scratch, "pm"),
		expectedSkills(scratch, ["report-factory-fault"], personSkills, packageFolderSkills, packageLooseSkills),
		"resume-writing and television load from both the shared folder and the package, as before, beside the Project Manager's Factory skill and the project's own",
	);
});

void test("the GM loads every skill from the person's shared folder and packages", () => {
	const scratch = scratchHome();

	assert.deepEqual(
		printedSkills(scratch, "gm"),
		expectedSkills(scratch, ["gm-council", "report-factory-fault", "setup"], personSkills, packageFolderSkills, packageLooseSkills),
		"resume-writing and television load from both the shared folder and the package, as before, beside the GM's Factory skills and the project's own",
	);
});
