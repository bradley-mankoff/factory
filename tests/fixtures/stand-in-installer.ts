/**
 * The installed release's own installer as a stand-in, for tests of the upkeep turn and the
 * Settings page's Apply posts: it says why it needs the Mac to itself where it does, counts
 * its calls in the installer log, and otherwise does the script it was given. It stands in
 * only for the installer program outside the turn; what the real installer captures and
 * notes is tested with the real one in tests/profile.test.ts, never through this stand-in.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Home } from "./factory-home.ts";

/** Makes the installed release's own installer do `script`, count its calls, and say `whyAlone` of itself. */
export const installerDoes = (mac: Home, script: string, whyAlone = ""): void => {
	const folder = join(mac.factory, "release", "scripts");
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, "install.sh"), `#!/bin/sh\n[ "$1" != --beside-runs ] || { echo "${whyAlone}"; exit 0; }\necho ran >> "$STAND_INS/installer.log"\n${script}\n`, { mode: 0o755 });
};
