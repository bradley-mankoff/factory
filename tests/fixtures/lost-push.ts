/**
 * A git stand-in at the edge for a push whose answer was lost: the push really
 * pushes, then reports failure, as a connection dropping before git hears the
 * answer does. `afterwards` is shell run before every other git call, which
 * then passes through to the real git; a test uses it to stand in for a
 * connection still down (blocking the read-back once the pushed file stands)
 * or to push another commit on top before that read-back. The real git's path
 * is exported so such shell can push without recursing into this stand-in.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export const realGit = execFileSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();

export const installGitThatLosesThePushAnswer = (dir: string, afterwards = ""): void => {
	writeFileSync(
		join(dir, "bin", "git"),
		`#!/bin/sh
case " $* " in
*" push "*)
'${realGit}' "$@"
: > '${join(dir, "pushed")}'
exit 1
;;
esac
${afterwards}
exec '${realGit}' "$@"
`,
		{ mode: 0o755 },
	);
};
