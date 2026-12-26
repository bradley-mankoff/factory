/**
 * A prepared folder, copied for each test that needs one of its shape instead of made anew:
 * a repo with its branches, remote and worktree, or a Mac with the Factory installed.
 *
 * Making one takes twenty-odd git processes or a whole install, and a copy takes one `cp -c`,
 * which clones the files on this disk. The files and links of the folder that name its own path
 * — a worktree's gitdir, a remote's address, an installed command — name the copy's in the copy.
 *
 * Every other program in the folder is one file shared by all copies, because macOS assesses a new
 * program file the first time it starts, at 50 ms each. It is read-only, so a test that wants its own
 * in the place of one removes it first.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, linkSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { scratchDir } from "./scratch.ts";

type Template = { dir: string; files: Array<string>; links: Array<string>; programs: Array<string> };

/** The folders made in this test file, by key. */
const templates = new Map<string, Template>();

/**
 * Puts Python itself first on a prepared PATH folder, for the programs a test starts by the dozen.
 * A framework Python, as Homebrew's is, is a launcher that starts the real one, at a quarter of what
 * a short program costs.
 */
export const putPython = (bin: string): void => {
	const python = execFileSync("python3", ["-c", "import os, sys; real = sys.base_prefix + '/Resources/Python.app/Contents/MacOS/Python'; print(real if os.path.exists(real) else sys.executable)"], { encoding: "utf8" }).trim();
	symlinkSync(python, join(bin, "python3"));
};

/** Puts the stand-in bd in a prepared PATH folder, compiled, so that no call reads its source again. */
export const putStandInBd = (bin: string): void => {
	const module = join(bin, "stand_in_bd.py");
	copyFileSync(join(import.meta.dirname, "stand-in-bd.py"), module);
	execFileSync("python3", ["-m", "py_compile", module]);
	writeFileSync(join(bin, "bd"), `#!/usr/bin/env -S python3 -E -S\nimport ${basename(module, ".py")}\n`);
	chmodSync(join(bin, "bd"), 0o755);
};

/** The files and links under a folder that name it, and its other programs, as paths inside it. */
const namingItself = (dir: string): Template => {
	const files: Array<string> = [];
	const links: Array<string> = [];
	const programs: Array<string> = [];

	for (const entry of readdirSync(dir, { recursive: true, withFileTypes: true })) {
		const path = join(entry.parentPath, entry.name);
		const inside = path.slice(dir.length + 1);

		if (entry.isSymbolicLink()) {
			if (readlinkSync(path).includes(dir)) {links.push(inside);}
		} else if (entry.isFile() && entry.name.endsWith(".sample")) {
			// The hooks git writes as examples, fourteen to a repo, that no test reads.
			rmSync(path);
		} else if (entry.isFile()) {
			const held = readFileSync(path);

			// A file with a NUL byte is a binary one, such as git's index, and no path in it is read back.
			if (held.includes(dir) && !held.includes(0)) {
				files.push(inside);
			} else if (statSync(path).mode & 0o100) {
				programs.push(inside);
				chmodSync(path, 0o555);
			}
		}
	}

	return { dir, files, links, programs };
};

/**
 * A copy of the folder `make` gives back, at a scratch path of its own. `make` runs once in a test
 * file for each key. `made` is the folder copied from, for a caller that holds paths into it.
 */
export const copyOf = (key: string, make: () => string) => {
	const template = templates.get(key) ?? namingItself(make());
	templates.set(key, template);
	const dir = scratchDir("factory-copy-");
	execFileSync("cp", ["-a", "-c", `${template.dir}/.`, dir]);

	for (const file of template.files) {
		const path = join(dir, file);
		writeFileSync(path, readFileSync(path, "utf8").replaceAll(template.dir, dir));
	}

	for (const link of template.links) {
		const path = join(dir, link);
		const target = readlinkSync(path).replaceAll(template.dir, dir);
		rmSync(path);
		symlinkSync(target, path);
	}

	for (const program of template.programs) {
		rmSync(join(dir, program));
		linkSync(join(template.dir, program), join(dir, program));
	}

	return { dir, made: template.dir };
};
