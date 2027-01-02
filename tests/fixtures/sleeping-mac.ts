/**
 * A clock that says the Mac slept, which no test can make it do: Python loads this at its start, and
 * CLOCK_MONOTONIC, which counts sleep, then runs ahead by the seconds a check wrote into a file.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

/** `env` goes to the program under test; `sleeps` is the shell command by which a check has the Mac sleep. */
export const sleepingMac = (folder: string) => {
	const slept = join(folder, "slept");
	writeFileSync(join(folder, "sitecustomize.py"), `import time

real = time.clock_gettime

def clock_gettime(clock):
    try:
        with open(${JSON.stringify(slept)}) as handle:
            seconds = sum(float(line) for line in handle)
    except OSError:
        seconds = 0
    return real(clock) + (seconds if clock == time.CLOCK_MONOTONIC else 0)

time.clock_gettime = clock_gettime
`);

	return { env: { PYTHONPATH: folder }, sleeps: (seconds: number) => `echo ${seconds} >> '${slept}'` };
};
