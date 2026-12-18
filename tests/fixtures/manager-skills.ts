/**
 * The one helper for the Manager start tests (pm, gm and em): reading back the
 * skills a launcher named with --skill, writing a skill a test's scratch folders
 * hold, and writing a package that ships one. The seam stays each launcher
 * command; this only saves the test files writing the same three functions each.
 */
import fs from "node:fs";
import path from "node:path";

/** The paths pi is started with a --skill for, as the launcher names them. */
export const loadedSkillPaths = (args: Array<string>): Array<string> =>
	args.flatMap((arg, i) => (arg === "--skill" && args[i + 1] ? [args[i + 1]] : []));

/**
 * Write one skill named `name` in `folder`, its SKILL.md carrying that name, and
 * return the folder: a folder skill is named to pi by its folder, and a package
 * skill by the SKILL.md in it, which the caller joins onto the folder.
 */
export const writeSkill = (folder: string, name: string): string => {
	const skillFile = path.join(folder, "SKILL.md");
	fs.mkdirSync(folder, { recursive: true });
	fs.writeFileSync(skillFile, `---\nname: ${name}\ndescription: a test skill\n---\n`);

	return folder;
};

/**
 * Write one package at `root` shipping one skill named `name` through a ./skills
 * manifest, and return its SKILL.md: a package's skills are named to pi by their
 * SKILL.md files, where a folder skill loaded from a skills folder is named by
 * its folder.
 */
export const writePackage = (root: string, name: string): string => {
	fs.mkdirSync(path.join(root, "skills"), { recursive: true });
	fs.writeFileSync(path.join(root, "package.json"), `${JSON.stringify({ name, pi: { skills: ["./skills"] } })}\n`);

	return path.join(writeSkill(path.join(root, "skills", name), name), "SKILL.md");
};
