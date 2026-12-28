/**
 * A prepared folder, copied for each test that needs one of its shape instead of made anew:
 * a repo with its branches, remote and worktree, or a Mac with the Factory installed.
 *
 * Making one takes twenty-odd git processes or a whole install, and a copy takes one
 * clone. The files and links of the folder that name its own path
 * — a worktree's gitdir, a remote's address, an installed command — name the copy's in the copy.
 *
 * Every other program in the folder is one file shared by all copies, because macOS assesses a new
 * program file the first time it starts, at 50 ms each. It is read-only, so a test that wants its own
 * in the place of one writes it with `putProgram`.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, cpSync, linkSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { scratchDir } from "./scratch.ts";

/** The files and links of a folder that name it, as paths inside it. */
export type Naming = { files: Array<string>; links: Array<string> };

type Template = Naming & { dir: string; programs: Array<string> };

/** The programs written with `putProgram` in this test file, by their text. */
const programFiles = new Map<string, string>();

/**
 * Writes a program at `path`, in the place of what stands there. Programs of one text are one read-only
 * file with several names, because macOS makes a new program file wait 50 ms the first time it starts.
 */
export const putProgram = (path: string, text: string): void => {
	const file = programFiles.get(text) ?? join(scratchDir("factory-program-"), "program");

	if (!programFiles.has(text)) {
		writeFileSync(file, text, { mode: 0o555 });
		programFiles.set(text, file);
	}

	mkdirSync(dirname(path), { recursive: true });
	rmSync(path, { force: true });
	linkSync(file, path);
};

/** Makes the programs of a template read-only, so that `linkPrograms` can share them. */
export const sharePrograms = (dir: string, programs: Array<string>): void => {
	for (const program of programs) {chmodSync(join(dir, program), 0o555);}
};

/** Has a copy's programs be the very files of the template it was copied from, for the reason `putProgram` gives. */
export const linkPrograms = (from: string, to: string, programs: Array<string>): void => {
	for (const program of programs) {
		rmSync(join(to, program));
		linkSync(join(from, program), join(to, program));
	}
};

/** The folders made in this test file, by key. */
const templates = new Map<string, Template>();

/** Copies the folder `from` to `to`, which does not exist yet, times and modes with it. This disk (APFS)
 * clones a whole folder in one call, where `cp -c` clones file by file at five times the cost; another
 * disk gets the plain copy. */
export const cloneFolder = (from: string, to: string): void => {
	// clonefileat(AT_FDCWD, from, AT_FDCWD, to, 0), which Node offers for single files only. Perl starts in 4 ms.
	const cloned = spawnSync("/usr/bin/perl", ["-e", "exit(syscall(462, -2, $ARGV[0], -2, $ARGV[1], 0) != 0)", from, to]);

	if (cloned.status !== 0) {
		rmSync(to, { recursive: true, force: true });
		execFileSync("cp", ["-p", "-R", "-P", from, to], { stdio: "pipe" });
	}
};

/** The stand-in bd as this test file's process compiled it, so that no call reads its source again. */
let compiledBd: string | undefined;

/** Puts the stand-in bd in a prepared PATH folder. */
export const putStandInBd = (bin: string): void => {
	if (compiledBd === undefined) {
		compiledBd = scratchDir("factory-stand-in-bd-");
		const module = join(compiledBd, "stand_in_bd.py");
		copyFileSync(join(import.meta.dirname, "stand-in-bd.py"), module);
		execFileSync("python3", ["-m", "py_compile", module]);
	}

	// The times come along, by which Python knows that a compiled module still fits its source.
	cpSync(compiledBd, bin, { recursive: true, preserveTimestamps: true });
	putProgram(join(bin, "bd"), "#!/usr/bin/env -S python3 -E -S\nimport stand_in_bd\n");
};

/**
 * The files and links under a folder that name it, and its other files, as paths inside it. Found once
 * for a template, because reading a whole folder costs more than copying it. A folder in `skip` is not
 * looked into, and neither is one a link leads to: what stands there is not the folder's own.
 */
export const namingItself = (dir: string, skip: Array<string> = []): Naming & { others: Array<string> } => {
	const files: Array<string> = [];
	const links: Array<string> = [];
	const others: Array<string> = [];

	const walk = (folder: string): void => {
		for (const entry of readdirSync(join(dir, folder), { withFileTypes: true })) {
			const inside = join(folder, entry.name);
			const path = join(dir, inside);

			if (entry.isSymbolicLink()) {
				if (readlinkSync(path).includes(dir)) {links.push(inside);}
			} else if (entry.isDirectory()) {
				if (!skip.includes(inside)) {walk(inside);}
			} else if (entry.isFile()) {
				const held = readFileSync(path);

				// A file with a NUL byte is a binary one, such as git's index or a compiled Python module, and no path in it is read back.
				(held.includes(dir) && !held.includes(0) ? files : others).push(inside);
			}
		}
	};

	walk("");

	return { files, links, others };
};

/** Has the files and links of a copy that name the folder it was copied from name the copy. */
export const nameCopy = (from: string, to: string, { files, links }: Naming): void => {
	for (const file of files) {
		const text = readFileSync(join(to, file), "utf8").replaceAll(from, to);
		const { mode } = statSync(join(to, file));
		// Made anew, because a program may be read-only.
		rmSync(join(to, file));
		writeFileSync(join(to, file), text, { mode: mode | 0o200 });
	}

	for (const link of links) {
		const target = readlinkSync(join(to, link)).replaceAll(from, to);
		rmSync(join(to, link));
		symlinkSync(target, join(to, link));
	}
};

/** A folder made for `copyOf`, with its programs told from its other files and the hooks git writes as examples, fourteen to a repo, gone. */
const template = (dir: string): Template => {
	const { files, links, others } = namingItself(dir);

	const programs = others.filter((inside) => {
		const path = join(dir, inside);

		if (inside.endsWith(".sample")) {
			rmSync(path);

			return false;
		}

		return statSync(path).mode & 0o100;
	});

	sharePrograms(dir, programs);

	return { dir, files, links, programs };
};

/**
 * A copy of the folder `make` gives back, at a scratch path of its own. `make` runs once in a test
 * file for each key. `made` is the folder copied from, for a caller that holds paths into it.
 */
export const copyOf = (key: string, make: () => string) => {
	const made = templates.get(key) ?? template(make());
	templates.set(key, made);
	const dir = scratchDir("factory-copy-");
	rmSync(dir, { recursive: true });
	cloneFolder(made.dir, dir);
	nameCopy(made.dir, dir, made);

	linkPrograms(made.dir, dir, made.programs);

	return { dir, made: made.dir };
};
