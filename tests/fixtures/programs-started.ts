/**
 * Which programs the Factory's own programs start, for a test that says how many a question may cost.
 * Python itself reports each one, so a program called by its full path counts as one found on PATH does.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scratchDir } from "./scratch.ts";

export type ProgramsStarted = {
	/** What a program needs in its environment to be watched, with every Python program it starts. */
	env: NodeJS.ProcessEnv;
	/** The names of the programs started since the last call, in order. */
	take: () => Array<string>;
};

export const programsStarted = (): ProgramsStarted => {
	const folder = scratchDir("programs-started-");
	const log = join(folder, "started.log");
	// Python loads a module of this name by itself at every start.
	writeFileSync(join(folder, "sitecustomize.py"), `import os, sys

def heard(event, details):
    if event == "subprocess.Popen":
        with open(${JSON.stringify(log)}, "a") as handle:
            handle.write(os.path.basename(os.fspath(details[0])) + "\\n")

sys.addaudithook(heard)
`);

	return {
		env: { PYTHONPATH: folder },
		take: () => {
			const names = existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : [];
			writeFileSync(log, "");

			return names;
		},
	};
};
