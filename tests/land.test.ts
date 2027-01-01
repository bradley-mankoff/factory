/**
 * bin/land is how a Run lands its commits, the way the Mac's Profile says (GLOSSARY.md,
 * `Profile`; fac-qpv.6.4). The seam is the command: a real git repo with the Run in a
 * worktree and origin a bare remote beside it, made-up files, a Profile file for the Mac, a
 * check command, and a stand-in `gh` at the GitHub edge that writes down how it was called;
 * a fork's upstream remote stands beside origin's address the way GitHub has it. An adopting
 * Run's Mac also has a stand-in Archon that fails every call, so a landing that asks Archon
 * about an earlier Run fails here (fac-as77.177.7).
 * Nothing here looks inside bin/land.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { archonAnsweringWorkflowLogs } from "./fixtures/archon-logs.ts";
import { copyOf } from "./fixtures/copy-template.ts";
import { shippedProfile, squashProfile } from "./fixtures/install-mac.ts";
import { scratchDir } from "./fixtures/scratch.ts";
import { installGitThatLosesThePushAnswer, realGit } from "./fixtures/lost-push.ts";

const root = join(import.meta.dirname, "..");

type Mac = {
	dir: string;
	home: string;
	main: string;
	run: string;
	remote: string;
	artifacts: string;
	ghLog: string;
	// The file the stand-in gh reads a stale pull request head from, when a test writes one
	// there: the head GitHub serves for the first few reads after a push (fac-mre8.21).
	ghStaleHead: string;
	// The environment every landing from this Mac gets, so a test can land from another
	// worktree of the same repo with the same Profile, check and remote, and a test that
	// starts bin/land itself to signal it mid-run runs it with this environment.
	env: NodeJS.ProcessEnv;
	land: (args?: Array<string>, envOverrides?: Record<string, string | null>) => { status: number | null; stdout: string; stderr: string };
};

/**
 * What every temporary Mac of one shape starts from: the main checkout, its bare remote, the
 * Run's worktree with its two commits, and the stand-ins for GitHub and Beads. Made once for each
 * shape and copied, because making it starts twenty-odd git processes (fac-as77.158.6).
 */
const buildRepos = (repo: string, base: string, epicBranch?: string): string => {
	const dir = scratchDir("factory-land-");
	const remote = join(dir, "remote.git");
	const main = join(dir, repo);
	const run = join(dir, `${repo}-run`);
	const bin = join(dir, "bin");
	mkdirSync(bin);

	// GitHub, at the edge: it records each command, opens a pull request with a made-up
	// address, answers `list` as GitHub does for the branch, base and state asked for, `view` for the
	// pull request's own address, its head commit the head of that branch on the remote, as GitHub reports
	// it, and lands a merge by moving the base branch on the remote, as a squash merge would.
	// It answers the calls the way gh 2.96.0 does: `view` needs a selector when `--repo` names
	// the repo, and a second pull request for a head that already has one is refused.
	writeFileSync(
		join(bin, "gh"),
		`#!/bin/sh
printf '%s\\n' "$*" >> "$GH_LOG"
command=$2
shift 2
repo= head= base= selector= field= state=open filter=.
while [ $# -gt 0 ]; do
	case $1 in
	--repo) repo=$2 && shift ;;
	--head) head=$2 && shift ;;
	--base) base=$2 && shift ;;
	--json) field=$2 && shift ;;
	--state) state=$2 && shift ;;
	-q | --jq) filter=$2 && shift ;;
	-*) ;;
	*) selector=$1 ;;
	esac
	shift
done
# The pull request's head: the head of its branch on the remote, where a push puts commits.
pr_head() {
	git -C "$REMOTE" rev-parse "refs/heads/$(cat "$GH_HEAD")"
}
case $command in
create)
	# Opening the pull request refused, when a test sets GH_CREATE_FAIL.
	if [ -n "\${GH_CREATE_FAIL:-}" ]; then
		echo 'gh: a pull request could not be opened (test refusal)' >&2
		exit 1
	fi
	# A line on standard error beside a successful opening, when a test sets
	# GH_CREATE_STDERR: a debug line gh writes there as it works.
	if [ -n "\${GH_CREATE_STDERR:-}" ]; then
		echo '* Request to https://api.github.com/graphql (test line)' >&2
	fi
	if [ -e "$GH_OPEN" ]; then
		printf 'a pull request for branch "%s" into branch "%s" already exists\\n' "$head" "$base" >&2
		exit 1
	fi
	[ -n "$repo" ] || repo=example/${repo}
	printf 'https://github.com/%s/pull/%s\\n' "$repo" "$((7 + $(cat "$GH_LOG.past" 2>/dev/null | wc -l)))" > "$GH_OPEN"
	printf '%s\\n' "$head" | sed 's/.*://' > "$GH_HEAD"
	printf '%s\\n' "$base" > "$GH_HEAD.base"
	cat "$GH_OPEN"
	;;
list)
	# GitHub cannot be asked after a merge whose answer was lost, when a test sets
	# GH_MERGE_UNREADABLE: the merged record stands, but reading it fails.
	if [ -n "\${GH_MERGE_UNREADABLE:-}" ] && [ -f "$GH_LOG.past" ]; then
		echo 'gh: GitHub could not be read (test refusal)' >&2
		exit 1
	fi
	# Every pull request this branch has had, one line each: its address, base, head commit and state.
	{
		cat "$GH_LOG.past" 2>/dev/null
		if [ -e "$GH_OPEN" ] && [ "$(cat "$GH_HEAD")" = "$head" ]; then printf '%s %s %s open\\n' "$(cat "$GH_OPEN")" "$(cat "$GH_HEAD.base" 2>/dev/null)" "$(pr_head)"; fi
	} | jq -Rn --arg base "$base" --arg state "$state" '[inputs | split(" ") | select(.[1] == $base and .[3] == $state) | { url: .[0], headRefOid: .[2], isCrossRepository: false }]' | jq -r "$filter"
	;;
view)
	if [ -z "$selector" ]; then
		if [ -n "$repo" ]; then
			echo 'argument required when using the --repo flag' >&2
			exit 1
		fi
		selector=$(git rev-parse --abbrev-ref HEAD)
	fi
	# One already merged is still read by its own address.
	past=$(grep -F "$selector " "$GH_LOG.past" 2>/dev/null | tail -n 1)
	if [ -n "$past" ]; then
		printf '%s\\n' "$past" | cut -d' ' -f3
		exit 0
	fi
	if [ ! -e "$GH_OPEN" ]; then
		printf 'no pull requests found for branch "%s"\\n' "$selector" >&2
		exit 1
	fi
	if [ "$selector" != "$(cat "$GH_HEAD")" ] && [ "$selector" != "$(cat "$GH_OPEN")" ]; then
		printf 'no pull requests found for branch "%s"\\n' "$selector" >&2
		exit 1
	fi
	case $field in
	url) cat "$GH_OPEN" ;;
	headRefOid)
		# A stale head, when a test wrote one and reads remain to serve it: GitHub naming
		# the previous head for a few reads after a force-push, then the pushed one.
		stale=
		if [ -e "$GH_STALE_HEAD" ]; then
			seen=0
			if [ -e "$GH_STALE_SEEN" ]; then seen=$(cat "$GH_STALE_SEEN"); fi
			seen=$((seen + 1))
			printf '%s\n' "$seen" > "$GH_STALE_SEEN"
			if [ "$seen" -le "\${GH_STALE_READS:-0}" ]; then stale=$(cat "$GH_STALE_HEAD"); fi
		fi
		if [ -n "$stale" ]; then printf '%s\n' "$stale"; else pr_head; fi
		;;
	*)
		printf 'unknown field "%s"\\n' "$field" >&2
		exit 1
		;;
	esac
	;;
merge)
	# The merge refused with the pull request still open, when a test sets GH_MERGE_REFUSED.
	if [ -n "\${GH_MERGE_REFUSED:-}" ]; then
		echo 'gh: pull request is not mergeable (test refusal)' >&2
		exit 1
	fi
	if grep -qF "$selector " "$GH_LOG.past" 2>/dev/null; then
		echo "! Pull request $selector was already merged" >&2
		exit 0
	fi
	if [ ! -e "$GH_OPEN" ]; then
		echo 'no pull requests found' >&2
		exit 1
	fi
	# A clash arriving while the merge runs, when a test sets GH_MERGE_CLASH: the base
	# moves on the remote to a commit adding the Run's file with other content, and
	# the merge is refused as GitHub refuses a conflicted pull request.
	if [ -n "\${GH_MERGE_CLASH:-}" ]; then
		blob=$(printf 'work that arrived while the merge was running\n' | git -C "$REMOTE" hash-object -w --stdin)
		idx=$(mktemp)
		GIT_INDEX_FILE=$idx git -C "$REMOTE" read-tree "refs/heads/$BASE_BRANCH"
		GIT_INDEX_FILE=$idx git -C "$REMOTE" update-index --add --cacheinfo "100644,$blob,squash.txt"
		tree=$(GIT_INDEX_FILE=$idx git -C "$REMOTE" write-tree)
		rm -f "$idx"
		clash=$(git -C "$REMOTE" -c user.name='Factory Test' -c user.email='factory-test@example.invalid' commit-tree "$tree" -p "refs/heads/$BASE_BRANCH" -m 'late destination work')
		git -C "$REMOTE" update-ref "refs/heads/$BASE_BRANCH" "$clash"
		echo 'gh: pull request is not mergeable: a conflict is preventing the merge' >&2
		exit 1
	fi
	git -C "$REMOTE" update-ref "refs/heads/$BASE_BRANCH" "$(pr_head)"
	printf '%s %s %s merged\\n' "$(cat "$GH_OPEN")" "$(cat "$GH_HEAD.base")" "$(pr_head)" >> "$GH_LOG.past"
	rm -f "$GH_OPEN" "$GH_HEAD" "$GH_HEAD.base"
	# The merge stood but its answer was lost, when a test sets GH_MERGE_LOSES_ANSWER:
	# the record above is what GitHub did, and this call reports failure.
	if [ -n "\${GH_MERGE_LOSES_ANSWER:-}" ]; then
		echo 'gh: the merge answer was lost (test refusal)' >&2
		exit 1
	fi
	;;
esac
exit 0
`,
		{ mode: 0o755 },
	);

	// Beads, at the edge: bd list answers with the one open Epic naming the Epic branch
	// in its epic-branch label, or with no Epic at all, which bin/land reads to tell an
	// Epic branch from any other base branch (fac-as77.1.2). A test that needs another bd
	// answer writes its own stand-in over this one, as the close-bead record test does.
	const epicAnswer = epicBranch
		? `[{"id":"fac-9","issue_type":"epic","status":"open","labels":["epic-branch:${epicBranch}"]}]`
		: "[]";

	writeFileSync(join(bin, "bd"), `#!/bin/sh\nprintf '%s\\n' '${epicAnswer}'\n`, { mode: 0o755 });

	execFileSync("git", ["init", "-q", "-b", "main", main]);
	writeFileSync(join(main, "README.md"), "the starting tree\n");
	execFileSync("git", ["-C", main, "add", "README.md"]);
	// install.sh gives every project repo its commit identity from the Profile's GIT_NAME
	// and GIT_EMAIL, so a Mac the Factory set up commits as the Human whatever the shell
	// brings; the double needs the same, or the squash landing's commits die in the
	// temporary HOME with git's no-identity refusal (fac-8rq). The identity is shared
	// with the Run worktree through the repo's config, as on a real Mac.
	execFileSync("git", ["-C", main, "config", "user.name", "Factory Test"]);
	execFileSync("git", ["-C", main, "config", "user.email", "factory-test@example.invalid"]);
	execFileSync("git", ["-C", main, "commit", "-qm", "start"]);
	execFileSync("git", ["init", "-q", "--bare", remote]);
	execFileSync("git", ["-C", main, "remote", "add", "origin", remote]);

	execFileSync("git", ["-C", main, "push", "-q", "origin", "main"]);

	// The other branches the Mac may land on, all from the starting commit.
	const branches = ["develop", "pm/branch", ...(epicBranch ? [epicBranch] : [])];

	for (const branch of branches) {
		execFileSync("git", ["-C", main, "branch", branch, "main"]);
		execFileSync("git", ["-C", main, "push", "-q", "origin", branch]);
	}

	// The Run works in its own worktree, on its own branch, and commits there.
	execFileSync("git", ["-C", main, "worktree", "add", "-q", "-b", "run-1", run, base]);
	writeFileSync(join(run, "squash.txt"), "landed by the Run\n");
	execFileSync("git", ["-C", run, "add", "squash.txt"]);
	execFileSync("git", ["-C", run, "commit", "-qm", "Add squash.txt"]);
	writeFileSync(join(run, "squash.txt"), "landed by the Run, refined\n");
	execFileSync("git", ["-C", run, "commit", "-qam", "Refine squash.txt"]);

	return dir;
};

/**
 * One temporary Mac: a repo whose folder carries the name the Profile knows, the Run's
 * worktree on its own branch beside it, a bare remote as origin with main, develop and the
 * Project Manager's branch, the Mac's Profile, and a stand-in `gh`. The stand-in does
 * what GitHub does with the commands bin/land gives it, so the remote shows whether a
 * landing reached the base branch. `origin` and `upstream` give the remotes addresses the
 * way GitHub has them, https or ssh; pushes still reach the bare remote beside the repo,
 * through origin's push address, and `gh` is told origin's address, as it would be.
 */
const makeMac = (options: {
	profile: string;
	repo: string;
	base: string;
	check?: string;
	origin?: string;
	upstream?: string;
	// The stand-in gh sits in the person's own folder, ~/.local/bin, which the bare PATH
	// launchd gives leaves out; without it the stand-in sits beside the other stand-ins, where
	// PATH carries it (fac-a0h).
	ghInOwnFolder?: boolean;
	// The bare PATH launchd hands a job, which holds no Homebrew folder: what the archon-bar
	// process had when its Runs failed to land (fac-a0h).
	barePath?: boolean;
	// The base Archon resolved for this Run, in $BASE_BRANCH, when it is not the one the
	// worktree was cut from.
	baseBranch?: string;
	// An adopting Run: its artifacts folder, in $ADOPTED_RUN_DIR. Its Archon fails every call.
	adopted?: { run: string };
	// The project's own landing, as its `.archon/.env` names it in the main checkout:
	// `factory new` writes squash for a local start and `factory publish` switches it to
	// pull-request, and bin/land reads it there, over the Mac's Profile (fac-amz.5). A
	// Run's shell also carries the same value, as Archon carries the file's keys into it;
	// a test that wants the stale copy a pane took at its start overrides it at the land.
	projectLanding?: string;
	// The branch an open Epic in this project names in its epic-branch label, when the Run
	// lands on one: the stand-in bd answers bd list with that Epic, and the branch exists
	// beside main, develop and the Project Manager's branch (fac-as77.1.2).
	epicBranch?: string;
	// How many reads serve the stale head written to ghStaleHead before the stand-in gh
	// serves the pushed head: GitHub serving the previous head for a short while after a
	// force-push, as an adopted Run that rebased found it (fac-mre8.21).
	staleHeadReads?: number;
	// The command the project's `.archon/.env` names as AFTER_LAND, written there as
	// install writes a project's keys, with the file kept out of git through
	// info/exclude the way install keeps it, so the main checkout stays clean
	// (fac-mre8.39).
	afterLand?: string;
}): Mac => {
	const { repo, base, epicBranch } = options;
	const { dir } = copyOf(JSON.stringify([repo, base, epicBranch]), () => buildRepos(repo, base, epicBranch));
	const home = join(dir, "home");
	const bin = join(dir, "bin");
	const remote = join(dir, "remote.git");
	const main = join(dir, options.repo);
	const run = join(dir, `${options.repo}-run`);
	const artifacts = join(dir, "artifacts");
	const adoptedDir = options.adopted ? join(dir, "adopted", options.adopted.run) : undefined;
	const archonLog = join(dir, "archon.log");
	const ghLog = join(dir, "gh.log");
	const ghOpen = join(dir, "gh-open");
	const ghHead = join(dir, "gh-head");
	const ghStaleHead = join(dir, "gh-stale-head");
	const ghStaleSeen = join(dir, "gh-stale-seen");
	const ghFolder = options.ghInOwnFolder ? join(home, ".local", "bin") : bin;
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	writeFileSync(join(home, ".config", "factory", "profile"), options.profile);
	mkdirSync(bin, { recursive: true });
	mkdirSync(ghFolder, { recursive: true });
	mkdirSync(artifacts, { recursive: true });

	if (adoptedDir) {mkdirSync(adoptedDir, { recursive: true });}

	if (options.adopted) {
		// An Archon that fails every call, logging each one it is asked: a landing that asks
		// it about an earlier Run fails, and the log stays empty where it never asked.
		writeFileSync(
			join(bin, "archon"),
			`#!/bin/sh
printf '%s\\n' "$*" >> "$ARCHON_LOG"
echo "archon: every call fails in this test" >&2
exit 1
`,
			{ mode: 0o755 },
		);
	}

	if (options.ghInOwnFolder) {renameSync(join(bin, "gh"), join(ghFolder, "gh"));}

	if (options.origin) {
		execFileSync("git", ["-C", main, "config", "remote.origin.url", options.origin]);
		execFileSync("git", ["-C", main, "config", "remote.origin.pushurl", remote]);
	}

	if (options.upstream) {execFileSync("git", ["-C", main, "remote", "add", "upstream", options.upstream]);}

	if (options.projectLanding !== undefined || options.afterLand !== undefined) {
		mkdirSync(join(main, ".archon"), { recursive: true });

		const lines = [
			...(options.projectLanding === undefined ? [] : [`FACTORY_LANDING=${options.projectLanding}`]),
			...(options.afterLand === undefined ? [] : [`AFTER_LAND=${JSON.stringify(options.afterLand)}`]),
		];

		writeFileSync(join(main, ".archon", ".env"), `${lines.join("\n")}\n`);
		writeFileSync(join(main, ".git", "info", "exclude"), ".archon/\n", { flag: "a" });
	}

	const env: NodeJS.ProcessEnv = {
		...process.env,
		HOME: home,
		PATH: options.barePath ? "/usr/bin:/bin:/usr/sbin:/sbin" : `${bin}:${process.env.PATH}`,
		BASE_BRANCH: options.baseBranch ?? options.base,
		// The check the Run's worktree already ran, run again on what lands. It passes only on
		// the squashed commit: the Run made two commits there, the squash is one over the base.
		FACTORY_CHECK: options.check ?? 'test "$(git rev-list --count HEAD)" = 2',
		ARTIFACTS_DIR: artifacts,
		WORKFLOW_ID: "run-123",
		ARGUMENTS: "pm-repo · fac-1",
		GH_LOG: ghLog,
		GH_OPEN: ghOpen,
		GH_HEAD: ghHead,
		GH_STALE_HEAD: ghStaleHead,
		GH_STALE_SEEN: ghStaleSeen,
		GH_STALE_READS: String(options.staleHeadReads ?? 0),
		// The poll between head reads waits on the clock, which a test stands in for: no
		// wait between reads, so a landing that waits out a stale head stays fast.
		FACTORY_LAND_HEAD_DELAY: "0",
		REMOTE: remote,
	};

	// An adopting Run names the earlier Run's artifacts folder in ADOPTED_RUN_DIR, and
	// its stand-in Archon logs each call it is asked to $ARCHON_LOG.
	if (adoptedDir) {
		env.ADOPTED_RUN_DIR = adoptedDir;
		env.ARCHON_LOG = archonLog;
	}

	// This Mac's Run does not inherit a node a Run that started these tests happened to
	// name: a landing node names its own for its squash check, and a test that names
	// none leaves it unset (fac-as77.73.2).
	delete env.FULL_CHECK_NODE;

	// A Run's shell carries the project's own landing from its `.archon/.env`, the way
	// Archon carries that file's keys; a test names it directly. An unset key stays unset,
	// so a Mac whose Profile chooses otherwise lands the Profile's way. bin/land reads the
	// file itself either way, so this copy alone never decides the landing.
	if (options.projectLanding === undefined) {
		delete env.FACTORY_LANDING;
	} else {
		env.FACTORY_LANDING = options.projectLanding;
	}

	const land = (args: Array<string> = [], envOverrides: Record<string, string | null> = {}) => {
		const childEnv: NodeJS.ProcessEnv = { ...env };

		for (const [key, value] of Object.entries(envOverrides)) {
			if (value === null) {delete childEnv[key];}
			else {childEnv[key] = value;}
		}

		return spawnSync(join(root, "bin", "land"), args, { cwd: run, encoding: "utf8", env: childEnv });
	};

	return { dir, home, main, run, remote, artifacts, ghLog, ghStaleHead, env, land };
};

/**
 * A fork's Mac: origin and an upstream remote both on GitHub, the way a project cloned from
 * a stranger's repo and pushed to the person's own has them. The landing runs on it, and a
 * test reads back how gh was called.
 */
const forkMac = (remotes: { origin: string; upstream: string }): Mac =>
	makeMac({ profile: shippedProfile(), repo: "habit_breaker", base: "main", ...remotes });

/** A branch's commit on the remote, as git sees it there. */
const ref = (mac: Mac, branch: string): string =>
	execFileSync("git", ["-C", mac.remote, "rev-parse", `refs/heads/${branch}`], { encoding: "utf8" }).trim();

/** A file's content at a branch on the remote. */
const fileAt = (mac: Mac, branch: string, path: string): string =>
	execFileSync("git", ["-C", mac.remote, "show", `${branch}:${path}`], { encoding: "utf8" });

/** The subject of a branch's tip commit on the remote. */
const subject = (mac: Mac, branch: string): string =>
	execFileSync("git", ["-C", mac.remote, "log", "-1", "--format=%s", branch], { encoding: "utf8" }).trim();

/**
 * The Run commits again in its worktree, as a Run adopting a withheld pull request does on the
 * branch that pull request already has, and gives back the head it made.
 */
const commitInRun = (mac: Mac, content: string): string => {
	writeFileSync(join(mac.run, "squash.txt"), content);
	execFileSync("git", ["-C", mac.run, "commit", "-qam", "Refine squash.txt again"]);

	return execFileSync("git", ["-C", mac.run, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
};

/** How the stand-in `gh` was called, one line per call. */
const ghCalls = (mac: Mac): string => (existsSync(mac.ghLog) ? readFileSync(mac.ghLog, "utf8") : "");

/** Each gh call the stand-in recorded, its arguments split apart. */
const ghArguments = (mac: Mac): Array<Array<string>> =>
	ghCalls(mac)
		.split("\n")
		.filter((call) => call !== "")
		.map((call) => call.split(" "));

/** The value one recorded gh call gave a flag, or undefined when it gave none. */
const flagValue = (call: Array<string>, flag: string): string | undefined => {
	const at = call.indexOf(flag);

	return at < 0 ? undefined : call[at + 1];
};

/** Every gh call the stand-in recorded named the repo behind origin, so none was left to gh's own default repo. */
const assertEveryGhCallNamesRepo = (mac: Mac, repo: string): void => {
	const calls = ghArguments(mac);
	assert.ok(calls.length > 0, "gh was asked about a pull request");

	for (const call of calls) {
		assert.equal(flagValue(call, "--repo"), repo, `gh ${call.join(" ")} names the repo behind origin`);
	}
};

/** The pull request the stand-in opened names the Run's branch under origin's owner, never a bare branch gh could resolve on upstream. */
const assertPullRequestHead = (mac: Mac, head: string): void => {
	const created = ghArguments(mac).find((call) => call[1] === "create") ?? [];
	assert.equal(flagValue(created, "--head"), head, "the pull request names the Run's branch on origin's owner");
};

/** The main checkout's branch head, as git sees it there. */
const mainHead = (mac: Mac): string =>
	execFileSync("git", ["-C", mac.main, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

/**
 * Waits until the file at the path holds every line given, then reads it: the background
 * AFTER_LAND command may still be writing after bin/land has printed, so a single read
 * could see the file before the words a test is checking for have landed in it — or,
 * for a file the command creates by writing to it, in the instant between its creation
 * and its first write.
 */
const waitForFileToHold = (path: string, lines: Array<string>): string => {
	for (let attempt = 0; attempt < 100; attempt++) {
		if (existsSync(path)) {
			const held = readFileSync(path, "utf8");

			if (lines.every((line) => held.includes(line))) {return held;}
		}

		execFileSync("sleep", ["0.05"]);
	}

	return readFileSync(path, "utf8");
};

/** The AFTER_LAND log file a landing's output names, the sentence's full stop taken off. */
const afterLandLog = (stdout: string): string => {
	const match = stdout.match(/logging to (\S+)\./);
	assert.ok(match, "the landing names the file AFTER_LAND logs to");

	return match[1];
};

/** A note bin/land leaves in the Run's artifacts, or an empty string. */
const noteIn = (mac: Mac, name: string): string => {
	const path = join(mac.artifacts, name);

	return existsSync(path) ? readFileSync(path, "utf8") : "";
};

const landingNote = (mac: Mac): string => noteIn(mac, "landing");

/**
 * bin/finish as a Run's last node runs it, on this Mac's own artifacts folder: the Notice it
 * prints is what the Manager reads. The stand-in `archon` answers `workflow logs` with no
 * resume, as a Run that was never resumed has none to name; no node-outcomes file rides along.
 */
const noticeOfFinish = (mac: Mac): string => {
	writeFileSync(join(mac.dir, "bin", "archon"), archonAnsweringWorkflowLogs, { mode: 0o755 });
	const env: NodeJS.ProcessEnv = { ...mac.env };
	delete env.NODE_OUTCOMES_FILE;
	const result = spawnSync(join(root, "bin", "finish"), ["factory-build"], { cwd: mac.run, encoding: "utf8", env });

	return result.stdout;
};

/** A git stand-in at the edge whose every push is refused with one reason, as a remote refusing a push reports it. */
const installPushRefusingGit = (mac: Mac): void => {
	writeFileSync(
		join(mac.dir, "bin", "git"),
		`#!/bin/sh
case " $* " in
*" push "*) echo 'remote: the test remote refused the push' >&2; exit 1 ;;
esac
exec '${realGit}' "$@"
`,
		{ mode: 0o755 },
	);
};

/**
 * The Run's recheck, as its Workflow node runs it: bin/full-check with the full check as its
 * command, in the Run's worktree, so a pass records the tree and command in the Run's artifacts
 * the way a real recheck does (fac-as77.44.3).
 */
const recheckPasses = (mac: Mac, check: string, env: Record<string, string>) => {
	const childEnv: NodeJS.ProcessEnv = {
		...process.env,
		HOME: mac.home,
		ARTIFACTS_DIR: mac.artifacts,
		WORKFLOW_ID: "run-123",
	};

	// Nor does this recheck inherit a node a Run that started these tests happened to
	// name, unless the caller env layered over this one names it (fac-as77.73.2).
	delete childEnv.FULL_CHECK_NODE;

	return spawnSync(join(root, "bin", "full-check"), ["recheck", check], {
		cwd: mac.run,
		encoding: "utf8",
		env: { ...childEnv, ...env },
	});
};

/** What a stub check command wrote to its log, or nothing when it never ran. */
const checkLog = (log: string): string => (existsSync(log) ? readFileSync(log, "utf8") : "");

/** Waits until a condition holds, then gives up loudly: a landing that never reaches it fails the test. */
const waitUntil = (condition: () => boolean, what: string): void => {
	for (let attempt = 0; attempt < 200; attempt++) {
		if (condition()) {return;}

		execFileSync("sleep", ["0.05"]);
	}

	throw new Error(`waited for ${what} and it never happened`);
};

/**
 * Starts bin/land from one worktree and gives back a promise of how it ended, so two
 * landings can run at once: spawnSync would run them one after the other and hide a race.
 */
const startLanding = (
	mac: Mac,
	worktree: string,
	envOverrides: Record<string, string> = {},
): Promise<{ status: number | null; stdout: string; stderr: string }> => {
	const child = spawn(join(root, "bin", "land"), [], { cwd: worktree, env: { ...mac.env, ...envOverrides } });
	let stdout = "";
	let stderr = "";
	child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
	child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });

	return new Promise((resolve) => {
		child.on("close", (status) => resolve({ status, stdout, stderr }));
	});
};

/** A second Run's worktree in the same repo, on its own branch cut from the base, with one commit. */
const secondRunWorktree = (mac: Mac, branch: string, base: string, file: string, content: string): string => {
	const worktree = join(mac.dir, branch);
	execFileSync("git", ["-C", mac.main, "worktree", "add", "-q", "-b", branch, worktree, base]);
	writeFileSync(join(worktree, file), content);
	execFileSync("git", ["-C", worktree, "add", file]);
	execFileSync("git", ["-C", worktree, "commit", "-qm", `Add ${file}`]);

	return worktree;
};

/** A clone beside the bare remote that a check can push a commit from, standing in for another writer. */
const concurrentWriter = (mac: Mac, branch: string): string => {
	const clone = join(mac.dir, `writer-${branch.replaceAll("/", "-")}`);
	execFileSync("git", ["clone", "-q", mac.remote, clone]);
	execFileSync("git", ["-C", clone, "checkout", "-q", branch]);

	return clone;
};

/**
 * Two landings started at once onto one branch of one repo, checked through the queue:
 * the first check holds the queue open until the test lets it go, the second landing is
 * started meanwhile, and both must land, the second on top of the first and checked on
 * that combination. Without the queue both would read the same tip and one push would
 * fail, so the test fails at the second landing's status. The second landing may be
 * given extra environment, for a test whose second landing arrives already marked
 * as queued.
 */
const assertTwoLandingsQueue = async (mac: Mac, base: string, secondLandingEnv: Record<string, string> = {}): Promise<void> => {
	const release = join(mac.dir, "release");
	const started = join(mac.dir, "started");
	const log = join(mac.dir, "check.log");
	const check = join(mac.dir, "check.sh");
	writeFileSync(
		check,
		`#!/bin/sh\ngit rev-parse HEAD >> "$CHECK_LOG"\nif [ ! -e "$RELEASE" ]; then\n\t: > "$STARTED"\n\twhile [ ! -e "$RELEASE" ]; do sleep 0.05; done\nfi\n`,
		{ mode: 0o755 },
	);
	const second = secondRunWorktree(mac, "run-2", base, "second.txt", "second landing\n");
	const secondArtifacts = join(mac.dir, "artifacts-2");
	mkdirSync(secondArtifacts, { recursive: true });
	const firstLanding = startLanding(mac, mac.run, { FACTORY_CHECK: check, CHECK_LOG: log, RELEASE: release, STARTED: started });
	waitUntil(() => existsSync(started), "the first landing's check to start");

	const secondLanding = startLanding(mac, second, {
		FACTORY_CHECK: check,
		CHECK_LOG: log,
		RELEASE: release,
		STARTED: started,
		ARTIFACTS_DIR: secondArtifacts,
		...secondLandingEnv,
	});

	execFileSync("sleep", ["0.2"]);
	writeFileSync(release, "");
	const [firstResult, secondResult] = await Promise.all([firstLanding, secondLanding]);
	assert.equal(firstResult.status, 0, firstResult.stderr || firstResult.stdout);
	assert.equal(secondResult.status, 0, secondResult.stderr || secondResult.stdout);
	const checked = checkLog(log).trim().split("\n");
	assert.equal(checked.length, 2, "each landing ran its check once");
	const [firstChecked, secondChecked] = checked;
	execFileSync("git", ["-C", mac.remote, "merge-base", "--is-ancestor", firstChecked, secondChecked]);
	assert.equal(ref(mac, base), secondChecked, "the second landing's checked commit is the destination's tip");
	assert.equal(fileAt(mac, base, "squash.txt"), "landed by the Run, refined\n", "the first landing's work is still there");
	assert.equal(fileAt(mac, base, "second.txt"), "second landing\n", "the second landing's work is there");
};

void test("under the squash landing a Run's commits are squashed onto the Project Manager's branch and pushed, with no pull request", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		const before = { main: ref(mac, "main"), develop: ref(mac, "develop"), branch: ref(mac, "pm/branch") };

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		// The Run's two commits reached the Project Manager's branch as one squashed commit.
		assert.notEqual(ref(mac, "pm/branch"), before.branch, "the Project Manager's branch moved");
		assert.equal(fileAt(mac, "pm/branch", "squash.txt"), "landed by the Run, refined\n");
		assert.equal(
			execFileSync("git", ["-C", mac.remote, "rev-list", "--count", "pm/branch"], { encoding: "utf8" }).trim(),
			"2",
			"the Run's commits are one commit over the base",
		);
		assert.equal(subject(mac, "pm/branch"), "Bead fac-1, landed by Archon Run run-123");

		assert.equal(ref(mac, "main"), before.main, "main never moves");
		assert.equal(ref(mac, "develop"), before.develop, "develop never moves");
		assert.equal(ghCalls(mac), "", "no gh pull request command runs");
		assert.equal(landingNote(mac), "squashed onto pm/branch and pushed it\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a squash landing builds on origin's tip when the main checkout's local base was left behind by a landing nobody pulled, so the push lands", () => {
	// The shape the rehearsal landed with: a local project landing by squash onto main, its
	// Profile naming the repo with no protected branch, as `factory new` with GitHub skipped
	// leaves it. Its check passes on any tree, so a landing that builds on the stale local
	// main fails here the way the rehearsal's did, at the push origin refuses.
	const mac = makeMac({
		profile: shippedProfile() + 'PROTECTED_TARGETS="myrepo"\n',
		repo: "myrepo",
		base: "main",
		projectLanding: "squash",
		check: "true",
	});

	try {
		const mainCheckout = join(mac.dir, "myrepo");
		const startingTip = ref(mac, "main");

		// A previous landing reached origin's main and nobody pulled in the main checkout since,
		// so its local main, and the remote-tracking ref beside it, still name the starting commit.
		execFileSync("git", ["-C", mainCheckout, "checkout", "-q", "main"]);
		writeFileSync(join(mainCheckout, "previous.txt"), "landed by the previous Run\n");
		execFileSync("git", ["-C", mainCheckout, "add", "previous.txt"]);
		execFileSync("git", ["-C", mainCheckout, "commit", "-qm", "Previous landing"]);
		execFileSync("git", ["-C", mainCheckout, "push", "-q", "origin", "main"]);
		const previousTip = ref(mac, "main");
		execFileSync("git", ["-C", mainCheckout, "reset", "-q", "--hard", startingTip]);
		execFileSync("git", ["-C", mainCheckout, "update-ref", "refs/remotes/origin/main", startingTip]);

		// The Run was cut from origin's main, as Archon cuts a Run's worktree, and carries its two
		// commits on top of the previous landing.
		execFileSync("git", ["-C", mac.run, "fetch", "-q", "origin"]);
		execFileSync("git", ["-C", mac.run, "rebase", "-q", "origin/main"]);
		execFileSync("git", ["-C", mac.run, "update-ref", "refs/remotes/origin/main", startingTip]);

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.notEqual(ref(mac, "main"), previousTip, "origin's main moved: the landing pushed");
		assert.equal(fileAt(mac, "main", "previous.txt"), "landed by the previous Run\n", "the squash was built on origin's tip, which carries the previous landing");
		assert.equal(fileAt(mac, "main", "squash.txt"), "landed by the Run, refined\n", "the Run's work reached main");
		assert.equal(
			execFileSync("git", ["-C", mac.remote, "rev-list", "--count", "main"], { encoding: "utf8" }).trim(),
			"3",
			"the Run's commits are one commit over origin's tip",
		);
		assert.equal(subject(mac, "main"), "Bead fac-1, landed by Archon Run run-123");
		assert.equal(landingNote(mac), "squashed onto main and pushed it\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a squash landing in a repo with no origin builds the squash on its local base", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		execFileSync("git", ["-C", mac.run, "remote", "remove", "origin"]);

		const held = mac.land(["--hold"]);
		assert.equal(held.status, 0, held.stderr || held.stdout);
		assert.equal(held.stdout.trim(), "the squash onto pm/branch, held for the gate", "the gate names what it holds");
		assert.equal(landingNote(mac), "squashed onto pm/branch and checked it, and holds it for the gate\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a project's own squash landing wins over a Profile that says pull-request, onto its local remote", () => {
	// The shape `factory new` leaves when GitHub is skipped: a bare remote folder on the
	// Mac as origin, the project's `.archon/.env` naming squash for the Run's shell, and
	// the Profile's PROTECTED_TARGETS naming the repo the way ensure_protected does, so the
	// squash landing reaches it (fac-amz.5).
	const mac = makeMac({
		profile: shippedProfile() + 'PROTECTED_TARGETS="myrepo"\n',
		repo: "myrepo",
		base: "main",
		projectLanding: "squash",
	});

	try {
		const before = ref(mac, "main");

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		// The Mac's Profile lands by pull-request; the project lands by squash.
		assert.notEqual(ref(mac, "main"), before, "the base branch on the Mac's remote moved");
		assert.equal(fileAt(mac, "main", "squash.txt"), "landed by the Run, refined\n", "the Run's work reached the base");
		assert.equal(
			execFileSync("git", ["-C", mac.remote, "rev-list", "--count", "main"], { encoding: "utf8" }).trim(),
			"2",
			"the Run's commits are one commit over the base",
		);
		assert.equal(ghCalls(mac), "", "no pull request is opened");
		assert.equal(landingNote(mac), "squashed onto main and pushed it\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a mistyped LANDING in the Profile lands by the last good value and warns once", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		assert.equal(mac.land(["--hold"]).status, 0, "the good landing holds for the gate");
		writeFileSync(join(mac.home, ".config", "factory", "profile"), squashProfile.replace("LANDING=squash", "LANDING=banana"));
		const before = ref(mac, "pm/branch");

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.notEqual(ref(mac, "pm/branch"), before, "the last good squash landing reached the branch");
		assert.equal(fileAt(mac, "pm/branch", "squash.txt"), "landed by the Run, refined\n", "the Run's work landed by squash, not by pull request");
		assert.equal(ghCalls(mac), "", "no pull request is opened");
		assert.match(result.stderr, /LANDING='banana'/, "the warning names what the Profile holds");
		assert.match(result.stderr, /the last good value 'squash' is in use meanwhile/, "the warning names the value in use");
		assert.equal(result.stderr.split("is in use meanwhile").length - 1, 1, "the warning is said once");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a Profile that cannot be read at all lands by the last good values and warns once that every setting stands on its last good value or its default", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		assert.equal(mac.land(["--hold"]).status, 0, "the good landing holds for the gate");
		// An unclosed quote mark: the shell cannot read the file at all, so the landing
		// and the protected branches alike stand on the values the good landing noted.
		const broken = squashProfile + 'GIT_NAME="Ann\n';

		writeFileSync(join(mac.home, ".config", "factory", "profile"), broken);
		const before = ref(mac, "pm/branch");

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.notEqual(ref(mac, "pm/branch"), before, "the last good squash landing reached the branch");
		assert.equal(fileAt(mac, "pm/branch", "squash.txt"), "landed by the Run, refined\n", "the Run's work landed by squash, not by pull request");
		assert.equal(ghCalls(mac), "", "no pull request is opened");
		assert.match(result.stderr, /the Profile at ~\/.config\/factory\/profile is not a shell file the shell can read/, "the warning names the file and the shell's own trouble");
		assert.match(result.stderr, /every setting stands on its last good value, or its default where none was noted, until the file is right/, "the one warning covers every setting, not the landing alone");
		assert.equal(result.stderr.split("every setting stands on its last good value").length - 1, 1, "the warning is said once");
		assert.doesNotMatch(result.stderr, /is in use meanwhile/, "no one setting's warning is printed in its place");
		assert.equal(readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8"), broken, "the landing leaves the broken Profile as it stands");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a mistyped FACTORY_LANDING in the project's file lands by its last good choice and warns naming the file", () => {
	const mac = makeMac({
		profile: shippedProfile() + 'PROTECTED_TARGETS="myrepo"\n',
		repo: "myrepo",
		base: "main",
		projectLanding: "squash",
	});

	try {
		assert.equal(mac.land(["--hold"]).status, 0, "the project's own squash landing holds for the gate");
		const envPath = join(mac.main, ".archon", ".env");

		writeFileSync(envPath, "FACTORY_LANDING=banana\n");
		const before = ref(mac, "main");

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.notEqual(ref(mac, "main"), before, "the branch moved by the project's last good choice");
		assert.equal(fileAt(mac, "main", "squash.txt"), "landed by the Run, refined\n", "the Run's work landed by squash, not by the Mac's pull request");
		assert.equal(ghCalls(mac), "", "no pull request is opened");
		assert.match(result.stderr, /FACTORY_LANDING='banana'/, "the warning names what the project's file holds");
		assert.match(result.stderr, /\.archon[/\\]\.env/, "the warning names the project's file");
		assert.match(result.stderr, /the last good value 'squash' is in use meanwhile/, "the warning names the value in use");
		assert.equal(result.stderr.split("is in use meanwhile").length - 1, 1, "the warning is said once");
		assert.equal(readFileSync(envPath, "utf8"), "FACTORY_LANDING=banana\n", "the project's file is unchanged");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a Run whose base is an open Epic's branch lands by squash onto that branch and pushes it, even when the project lands by pull request", () => {
	// The shipped Profile lands by pull request and names no repo in PROTECTED_TARGETS, so
	// only the Epic branch rule turns this landing into a squash (fac-as77.1.2).
	const mac = makeMac({
		profile: shippedProfile(),
		repo: "myrepo",
		base: "fac-9-three-tiers",
		epicBranch: "fac-9-three-tiers",
		projectLanding: "pull-request",
	});

	try {
		const before = { main: ref(mac, "main"), develop: ref(mac, "develop"), epic: ref(mac, "fac-9-three-tiers") };

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.notEqual(ref(mac, "fac-9-three-tiers"), before.epic, "the Epic branch moved");
		assert.equal(fileAt(mac, "fac-9-three-tiers", "squash.txt"), "landed by the Run, refined\n");
		assert.equal(
			execFileSync("git", ["-C", mac.remote, "rev-list", "--count", "fac-9-three-tiers"], { encoding: "utf8" }).trim(),
			"2",
			"the Run's commits are one commit over the Epic branch",
		);
		assert.equal(subject(mac, "fac-9-three-tiers"), "Bead fac-1, landed by Archon Run run-123");
		assert.equal(ref(mac, "main"), before.main, "main never moves");
		assert.equal(ref(mac, "develop"), before.develop, "develop never moves");
		assert.equal(ghCalls(mac), "", "no pull request is opened into the Epic branch");
		assert.equal(landingNote(mac), "squashed onto fac-9-three-tiers and pushed it\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an Epic branch the Profile protects is still refused, and nothing moves", () => {
	const mac = makeMac({
		profile: shippedProfile() + 'PROTECTED_TARGETS="myrepo:fac-9-three-tiers"\n',
		repo: "myrepo",
		base: "fac-9-three-tiers",
		epicBranch: "fac-9-three-tiers",
		projectLanding: "pull-request",
	});

	try {
		const before = ref(mac, "fac-9-three-tiers");

		const result = mac.land();
		assert.notEqual(result.status, 0, "the protected Epic branch is refused");
		assert.match(result.stderr, /fac-9-three-tiers/, "the refusal names the target");
		assert.match(result.stderr, /myrepo/, "the refusal names the repo");
		assert.match(result.stderr, /Profile/, "the refusal names where the protection is set");

		assert.equal(ref(mac, "fac-9-three-tiers"), before, "the Epic branch does not move");
		assert.equal(ghCalls(mac), "", "no gh pull request command runs");
		assert.match(landingNote(mac), /^refused to land: .*myrepo/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("two landings started at once onto one destination land one after the other, the second on the first and checked on that combination", async () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		await assertTwoLandingsQueue(mac, "pm/branch");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("Bead landings onto an Epic branch wait in the same queue, so two land one after the other", async () => {
	const mac = makeMac({
		profile: shippedProfile(),
		repo: "myrepo",
		base: "fac-9-three-tiers",
		epicBranch: "fac-9-three-tiers",
		projectLanding: "pull-request",
	});

	try {
		await assertTwoLandingsQueue(mac, "fac-9-three-tiers");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a destination rewound during the squash check is never overwritten: the push fails and the branch stays rewound", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		const ancestor = ref(mac, "pm/branch");
		writeFileSync(join(mac.main, "later.txt"), "later work\n");
		execFileSync("git", ["-C", mac.main, "add", "later.txt"]);
		execFileSync("git", ["-C", mac.main, "commit", "-qm", "Later work"]);
		execFileSync("git", ["-C", mac.main, "push", "-q", "origin", "main:pm/branch"]);
		const read = ref(mac, "pm/branch");
		const check = join(mac.dir, "check.sh");
		writeFileSync(check, `#!/bin/sh\ngit -C "$REMOTE" update-ref refs/heads/pm/branch "$REWIND_TO"\n`, { mode: 0o755 });

		const result = mac.land([], { FACTORY_CHECK: check, REWIND_TO: ancestor });

		assert.notEqual(result.status, 0, "the landing fails when the destination was rewound");
		assert.equal(ref(mac, "pm/branch"), ancestor, "the destination stays rewound");
		assert.match(result.stderr, /pm\/branch changed after it was fetched/);
		assert.match(result.stderr, /was rewound or rewritten/);
		assert.match(result.stderr, /not pushed/);
		assert.notEqual(read, ancestor, "the tip the landing read was a later commit than the rewind");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a destination moved by another push during the check is not overwritten: the landing goes back in once and lands on the newer tip", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		const writer = concurrentWriter(mac, "pm/branch");
		const moved = join(mac.dir, "moved");
		const log = join(mac.dir, "check.log");
		const check = join(mac.dir, "check.sh");
		writeFileSync(
			check,
			`#!/bin/sh\ngit rev-parse HEAD >> "$CHECK_LOG"\nif [ ! -e "$MOVED" ]; then\n\t: > "$MOVED"\n\techo moved >> "$WRITER/mover.txt"\n\tgit -C "$WRITER" add mover.txt\n\tgit -C "$WRITER" commit -q -m "Another push moved the destination"\n\tgit -C "$WRITER" push -q origin pm/branch\nfi\n`,
			{ mode: 0o755 },
		);

		const result = mac.land([], { FACTORY_CHECK: check, CHECK_LOG: log, MOVED: moved, WRITER: writer });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const checked = checkLog(log).trim().split("\n");
		assert.equal(checked.length, 2, "the landing checked twice: before the move and again on the newer tip");
		const [firstChecked, secondChecked] = checked;
		const writerTip = execFileSync("git", ["-C", writer, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
		assert.notEqual(firstChecked, secondChecked);
		execFileSync("git", ["-C", mac.remote, "merge-base", "--is-ancestor", writerTip, secondChecked]);
		assert.equal(ref(mac, "pm/branch"), secondChecked, "the newer tip carries the landing");
		assert.equal(fileAt(mac, "pm/branch", "squash.txt"), "landed by the Run, refined\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a push that keeps failing goes back in once, reports in one plain sentence, and releases the queue", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		const writer = concurrentWriter(mac, "pm/branch");
		const log = join(mac.dir, "check.log");
		const check = join(mac.dir, "check.sh");
		writeFileSync(
			check,
			`#!/bin/sh\ngit rev-parse HEAD >> "$CHECK_LOG"\ngit -C "$WRITER" pull -q --rebase origin pm/branch\necho moved >> "$WRITER/mover.txt"\ngit -C "$WRITER" add mover.txt\ngit -C "$WRITER" commit -q -m "Another push moved the destination"\ngit -C "$WRITER" push -q origin pm/branch\n`,
			{ mode: 0o755 },
		);

		const result = mac.land([], { FACTORY_CHECK: check, CHECK_LOG: log, WRITER: writer });

		assert.notEqual(result.status, 0, "the landing fails when the destination keeps moving");
		assert.match(result.stderr, /land: pm\/branch moved again while the landing was checked, so it was not pushed/);
		assert.equal(checkLog(log).trim().split("\n").length, 2, "it went back in exactly once");
		const writerTip = execFileSync("git", ["-C", writer, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
		assert.equal(ref(mac, "pm/branch"), writerTip, "the destination stays at the other writer's tip");
		const later = mac.land([], { FACTORY_CHECK: "true" });
		assert.equal(later.status, 0, later.stderr || later.stdout);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing that arrives already marked as queued still waits its turn in the queue", async () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		await assertTwoLandingsQueue(mac, "pm/branch", { FACTORY_LAND_QUEUED: "1" });
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a project's own pull-request landing wins over a Profile that says squash, after publish", () => {
	// The shape `factory publish` leaves: GitHub as origin, the project's `.archon/.env`
	// naming pull-request for the Run's shell, and a Mac Profile that still lands everything
	// else by squash; squashProfile names myrepo in PROTECTED_TARGETS as ensure_protected
	// does (fac-amz.5).
	const mac = makeMac({
		profile: squashProfile,
		repo: "myrepo",
		base: "pm/branch",
		origin: "https://github.com/test-newcomer/myrepo.git",
		projectLanding: "pull-request",
	});

	try {
		const before = ref(mac, "pm/branch");

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		// The Mac's Profile lands by squash; the published project lands by pull-request.
		assert.match(ghCalls(mac), /^pr create --base pm\/branch /m, "a pull request into the base is opened, not a squash");
		assert.notEqual(ref(mac, "pm/branch"), before, "the merge landed the Run's work");
		assert.equal(fileAt(mac, "pm/branch", "squash.txt"), "landed by the Run, refined\n");
		assert.equal(landingNote(mac), "merged pull request https://github.com/test-newcomer/myrepo/pull/7 into pm/branch\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing started with an old FACTORY_LANDING in its environment lands by the changed value in the project's file", () => {
	// The project's landing was changed to pull-request after the Run's shell took its
	// copy, squash, at its start; the landing goes by the file as it stands now.
	const mac = makeMac({
		profile: squashProfile,
		repo: "myrepo",
		base: "pm/branch",
		origin: "https://github.com/test-newcomer/myrepo.git",
		projectLanding: "pull-request",
	});

	try {
		writeFileSync(join(mac.main, ".archon", ".env"), "FACTORY_LANDING=pull-request # published\n");
		const before = ref(mac, "pm/branch");

		const result = mac.land([], { FACTORY_LANDING: "squash" });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(ghCalls(mac), /^pr create --base pm\/branch /m, "a pull request is opened, by the value in the project's file");
		assert.notEqual(ref(mac, "pm/branch"), before, "the merge landed the Run's work");
		assert.equal(fileAt(mac, "pm/branch", "squash.txt"), "landed by the Run, refined\n");
		assert.equal(landingNote(mac), "merged pull request https://github.com/test-newcomer/myrepo/pull/7 into pm/branch\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing started with an old FACTORY_LANDING in its environment lands by this Mac's value once the project's own is taken away", () => {
	// The project named pull-request when the Run's shell took its copy, and has since
	// taken that value away; the landing goes by this Mac's squash, not by the copy.
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		const before = ref(mac, "pm/branch");

		const result = mac.land([], { FACTORY_LANDING: "pull-request" });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(ghCalls(mac), "", "no pull request is opened, by this Mac's value");
		assert.notEqual(ref(mac, "pm/branch"), before, "the squash landed the Run's work");
		assert.equal(fileAt(mac, "pm/branch", "squash.txt"), "landed by the Run, refined\n");
		assert.equal(
			execFileSync("git", ["-C", mac.remote, "rev-list", "--count", "pm/branch"], { encoding: "utf8" }).trim(),
			"2",
			"the Run's commits are one commit over the base",
		);
		assert.equal(landingNote(mac), "squashed onto pm/branch and pushed it\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing whose project's file writes FACTORY_LANDING with export lands by that value, not by the environment's copy", () => {
	const mac = makeMac({
		profile: squashProfile,
		repo: "myrepo",
		base: "pm/branch",
		origin: "https://github.com/test-newcomer/myrepo.git",
		projectLanding: "squash",
	});

	try {
		writeFileSync(join(mac.main, ".archon", ".env"), "export FACTORY_LANDING=pull-request\n");
		const before = ref(mac, "pm/branch");

		const result = mac.land([], { FACTORY_LANDING: "squash" });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(ghCalls(mac), /^pr create --base pm\/branch /m, "a pull request is opened, by the export line in the project's file");
		assert.notEqual(ref(mac, "pm/branch"), before, "the merge landed the Run's work");
		assert.equal(landingNote(mac), "merged pull request https://github.com/test-newcomer/myrepo/pull/7 into pm/branch\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing whose project's file indents FACTORY_LANDING lands by that value, not by the environment's copy", () => {
	const mac = makeMac({
		profile: squashProfile,
		repo: "myrepo",
		base: "pm/branch",
		projectLanding: "pull-request",
	});

	try {
		writeFileSync(join(mac.main, ".archon", ".env"), "  FACTORY_LANDING=squash\n");
		const before = ref(mac, "pm/branch");

		const result = mac.land([], { FACTORY_LANDING: "pull-request" });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(ghCalls(mac), "", "no pull request is opened, by the indented line in the project's file");
		assert.notEqual(ref(mac, "pm/branch"), before, "the squash landed the Run's work");
		assert.equal(landingNote(mac), "squashed onto pm/branch and pushed it\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing whose project's file ends FACTORY_LANDING with a carriage return lands by that value", () => {
	const mac = makeMac({
		profile: squashProfile,
		repo: "myrepo",
		base: "pm/branch",
		origin: "https://github.com/test-newcomer/myrepo.git",
		projectLanding: "squash",
	});

	try {
		writeFileSync(join(mac.main, ".archon", ".env"), "FACTORY_LANDING=pull-request\r\n");
		const before = ref(mac, "pm/branch");

		const result = mac.land([], { FACTORY_LANDING: "squash" });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(ghCalls(mac), /^pr create --base pm\/branch /m, "a pull request is opened, by the CRLF line in the project's file");
		assert.notEqual(ref(mac, "pm/branch"), before, "the merge landed the Run's work");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a branch the Profile protects is refused before anything moves, and the refusal says why", () => {
	for (const base of ["main", "develop"]) {
		const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

		try {
			const before = { main: ref(mac, "main"), develop: ref(mac, "develop"), branch: ref(mac, "pm/branch") };

			const result = mac.land(["--base", base]);
			assert.notEqual(result.status, 0, `${base} is refused`);
			assert.match(result.stderr, new RegExp(`${base}`), "the refusal names the target");
			assert.match(result.stderr, /myrepo/, "the refusal names the repo");
			assert.match(result.stderr, /Profile/, "the refusal names where the protection is set");

			assert.deepEqual({ main: ref(mac, "main"), develop: ref(mac, "develop"), branch: ref(mac, "pm/branch") }, before, "no branch moves");
			assert.equal(ghCalls(mac), "", "no gh pull request command runs");
			assert.match(landingNote(mac), /^refused to land: .*myrepo/);
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	}
});

void test("under the squash landing a repo the Profile does not name is refused, and the refusal says why", () => {
	const mac = makeMac({ profile: squashProfile, repo: "unlisted", base: "pm/branch" });

	try {
		const before = { main: ref(mac, "main"), branch: ref(mac, "pm/branch") };

		const result = mac.land();
		assert.notEqual(result.status, 0, "the repo is refused");
		assert.match(result.stderr, /unlisted/, "the refusal names the repo");
		assert.match(result.stderr, /PROTECTED_TARGETS/, "the refusal names the setting that has to name the repo");

		assert.deepEqual({ main: ref(mac, "main"), branch: ref(mac, "pm/branch") }, before, "no branch moves");
		assert.equal(ghCalls(mac), "", "no gh pull request command runs");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("under the squash landing a failing check is reported and the base branch is not pushed", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch", check: 'echo "2 tests failed" >&2; exit 1' });

	try {
		const before = ref(mac, "pm/branch");

		const result = mac.land();
		assert.notEqual(result.status, 0, "a failing check stops the landing");
		assert.match(result.stderr, /2 tests failed/, "the check's output is shown");
		assert.match(result.stderr, /check failed/, "the refusal says the check failed");

		assert.equal(ref(mac, "pm/branch"), before, "the base branch does not move");
		assert.match(landingNote(mac), /^refused to land: the check failed/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** A stand-in check that fails early, on both streams, and then prints fifty more lines: the failing line stands long before the last forty. */
const failingCheck = `printf 'FAILURE the early failing test\\n'; printf 'FAILURE a stderr line\\n' >&2; i=1; while [ $i -le 50 ]; do printf 'output line %s\\n' "$i"; i=$((i+1)); done; exit 1`;

void test("under the squash landing a squash check stopped with SIGTERM refuses in stopped words, and the base branch is not pushed", async () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });
	const started = join(mac.dir, "squash-check-started");
	const release = join(mac.dir, "release-squash-check");
	const before = ref(mac, "pm/branch");

	try {
		const check = `printf 'partial output before the stop\\n'; touch '${started}'; while [ ! -f '${release}' ]; do sleep 0.05; done`;

		const child = spawn(join(root, "bin", "land"), [], {
			cwd: mac.run,
			detached: true,
			env: { ...mac.env, FACTORY_CHECK: check },
		});

		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
		child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });

		const done = new Promise<number | null>((resolve, reject) => {
			child.on("error", reject);
			child.on("close", (status) => resolve(status));
		});

		for (let waited = 0; waited < 10_000 && !existsSync(started); waited += 25) {
			await new Promise((resolve) => { setTimeout(resolve, 25); });
		}

		assert.equal(existsSync(started), true, "the squash check started");

		process.kill(-child.pid!, "SIGTERM");
		const settled = await Promise.race([done.then(() => true), new Promise<boolean>((resolve) => { setTimeout(() => resolve(false), 10_000); })]);
		assert.equal(settled, true, "the landing ends once its squash check is stopped");
		const status = await done;

		assert.notEqual(status, 0, "a stopped squash check stops the landing");
		assert.match(stderr, /the check was stopped before it finished/, "the refusal says the check was stopped");
		assert.doesNotMatch(stderr, /the check failed on the squashed tree/, "the refusal does not say the check failed");
		assert.equal(ref(mac, "pm/branch"), before, "the base branch does not move");
	} finally {
		writeFileSync(release, "");
		macRemoveTmpWorktree(mac);
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** Remove one temporary Mac's Run worktree before its folder goes, as the other landing tests' cleanup does by the worktree's own removal. */
const macRemoveTmpWorktree = (mac: Mac): void => {
	execFileSync("git", ["-C", mac.main, "worktree", "remove", "--force", mac.run], { stdio: "ignore" });
};

void test("a landing keeps the signals a person's Ctrl-C gives it outside the squash check: a SIGTERM during its pull-request head poll ends it", async () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main", staleHeadReads: 1000 });
	const before = ref(mac, "main");
	let child: ReturnType<typeof spawn> | undefined;

	try {
		// A stale head keeps the poll looping, a second per read, so a signal has seconds to land in.
		writeFileSync(mac.ghStaleHead, `${"0".repeat(40)}\n`);

		child = spawn(join(root, "bin", "land"), [], { cwd: mac.run, detached: true, env: { ...mac.env, FACTORY_LAND_HEAD_DELAY: "1" } });

		const done = new Promise<number | null>((resolve, reject) => {
			child?.on("error", reject);
			child?.on("close", (status) => resolve(status));
		});

		let polling = false;

		for (let waited = 0; waited < 10_000 && !polling; waited += 25) {
			polling = ghCalls(mac).includes("pr view");
			await new Promise((resolve) => { setTimeout(resolve, 25); });
		}

		assert.equal(polling, true, "the landing polls the pull request's head");

		process.kill(-child.pid!, "SIGTERM");
		let settled = false;

		void done.then(() => { settled = true; });

		for (let waited = 0; waited < 8000 && !settled; waited += 25) {
			await new Promise((resolve) => { setTimeout(resolve, 25); });
		}

		assert.equal(settled, true, "a SIGTERM a person sends ends the landing, rather than being ignored until the poll runs out");
		assert.doesNotMatch(ghCalls(mac), /^pr merge/m, "the landing does not go on to merge");
		assert.equal(ref(mac, "main"), before, "main has not moved");
	} finally {
		if (child?.pid !== undefined && child.exitCode === null && child.signalCode === null) {
			try {
				process.kill(-child.pid, "SIGKILL");
			} catch {
				// The landing ended between the check above and the kill: nothing is left to kill.
			}

			await new Promise((resolve) => { child?.once("close", resolve); });
		}

		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("under the squash landing a failing check saves its whole output in the Run's artifacts, and the refusal names the saved file", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch", check: failingCheck });

	try {
		const before = ref(mac, "pm/branch");

		const result = mac.land();
		assert.notEqual(result.status, 0, "a failing check stops the landing");
		assert.match(result.stderr, /check failed on the squashed tree/, "the refusal says the check failed");
		assert.doesNotMatch(result.stderr, /early failing test/, "the refusal shows only the squash check's last lines");
		assert.match(result.stderr, /output line 50/, "the refusal shows the last line the check printed");
		assert.ok(result.stderr.includes(`whole output is saved at ${join(mac.artifacts, "squash-check-output")}`), "the refusal names the file holding the whole output");

		const saved = readFileSync(join(mac.artifacts, "squash-check-output"), "utf8");
		assert.match(saved, /FAILURE the early failing test/, "the saved file holds the failure the check printed first");
		assert.match(saved, /FAILURE a stderr line/, "the saved file holds the check's error output too");
		assert.match(saved, /output line 50\n/, "the saved file holds the last line the check printed");
		assert.equal(ref(mac, "pm/branch"), before, "the base branch does not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("bin/land refuses to land with an empty check even when the Run carries a scoped check_command, naming the missing FACTORY_CHECK instead of running true", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch", check: "" });

	try {
		const before = ref(mac, "pm/branch");

		// A scoped check_command in the Run's environment fills no FACTORY_CHECK here: bin/land
		// runs the full check, so an empty one refuses however the Run was scoped.
		const result = mac.land([], { INPUTS_CHECK_COMMAND: "printf scoped" });
		assert.notEqual(result.status, 0, "an empty check stops the landing");
		assert.match(result.stderr, /no FACTORY_CHECK in \.archon\/\.env/, "the refusal names the missing FACTORY_CHECK");
		assert.doesNotMatch(result.stderr, /check_command/, "the refusal does not say a scoped check_command could fill the full check");
		assert.match(landingNote(mac), /^refused to land: .*no FACTORY_CHECK/, "the landing note names the cause");
		assert.equal(ref(mac, "pm/branch"), before, "the base branch does not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("bin/land runs FACTORY_CHECK on the squash even when the Run's environment carries a scoped check_command", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch", check: "printf '%s' ambient >> \"$CHECK_LOG\"" });

	try {
		const log = join(mac.dir, "check.log");
		const result = mac.land([], { CHECK_LOG: log, INPUTS_CHECK_COMMAND: "printf '%s' scoped >> \"$CHECK_LOG\"" });
		assert.equal(result.status, 0, result.stderr);
		assert.equal(readFileSync(log, "utf8"), "ambient", "the squash ran FACTORY_CHECK, never the scoped check_command");
		assert.match(landingNote(mac), /^squashed onto pm\/branch and pushed it/, "the landing happened on the full check");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("bin/land skips the full check when the squash tree and check command are exactly the tree and command the Run's recheck passed, and its landing note says so", () => {
	const check = 'printf ran >> "$CHECK_LOG"';
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch", check });

	try {
		const log = join(mac.dir, "check.log");
		const recheck = recheckPasses(mac, check, { CHECK_LOG: log });
		assert.equal(recheck.status, 0, recheck.stderr || recheck.stdout);
		assert.equal(checkLog(log), "ran", "the recheck ran the full check once");
		writeFileSync(log, "");

		const result = mac.land([], { CHECK_LOG: log });
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(checkLog(log), "", "the landing did not run the full check again on the tree the recheck passed");
		assert.equal(fileAt(mac, "pm/branch", "squash.txt"), "landed by the Run, refined\n", "the squash still lands");
		assert.equal(
			landingNote(mac),
			"squashed onto pm/branch and pushed it, skipping the full check because this tree and check command already passed in this Run\n",
			"the landing note says the check was skipped for that reason",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a Bead's landing on its Epic branch that fails its check runs no further check", () => {
	const mac = makeMac({
		profile: shippedProfile(),
		repo: "myrepo",
		base: "fac-9-three-tiers",
		epicBranch: "fac-9-three-tiers",
		projectLanding: "pull-request",
		check: 'printf ran >> "$CHECK_LOG"; false',
	});

	try {
		const before = ref(mac, "fac-9-three-tiers");
		const log = join(mac.dir, "check.log");

		const result = mac.land([], { CHECK_LOG: log });

		assert.notEqual(result.status, 0, "a failed check is a failed landing");
		assert.equal(checkLog(log), "ran", "the squash was checked once, and nothing after it");
		assert.equal(ref(mac, "fac-9-three-tiers"), before, "the Epic branch did not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("under the pull-request landing a joined tree this Run already checked with the same command is not checked again", () => {
	const check = 'printf ran >> "$CHECK_LOG"';
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main", check });

	try {
		const log = join(mac.dir, "check.log");
		const recheck = recheckPasses(mac, check, { CHECK_LOG: log });
		assert.equal(recheck.status, 0, recheck.stderr || recheck.stdout);

		const result = mac.land([], { CHECK_LOG: log });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(checkLog(log), "ran", "the recheck's one run answered for the landing");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("under the pull-request landing a base that moves while its join is checked is joined and checked again, and a failure there merges nothing", () => {
	// The first check moves main on the remote, as another landing would, to a commit whose
	// file fails this check beside the Run's own.
	const check = [
		'printf ran >> "$CHECK_LOG"',
		"[ ! -e late.txt ] || exit 1",
		"git clone -q \"$REMOTE\" \"$CHECK_LOG.writer\" && cd \"$CHECK_LOG.writer\" && git checkout -q main && echo late > late.txt && git add late.txt",
		"git -c user.name='Factory Test' -c user.email='factory-test@example.invalid' commit -qm late && git push -q origin main",
	].join("\n");

	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main", check });

	try {
		const log = join(mac.dir, "check.log");

		const result = mac.land([], { CHECK_LOG: log });

		assert.equal(result.status, 77, "the refusal says the joined tree failed its check");
		assert.equal(checkLog(log), "ranran", "the join with the newer main was checked too");
		assert.doesNotMatch(ghCalls(mac), /^pr merge /m, "nothing was merged");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("bin/land runs the full check when the check command differs from the one the Run's recheck passed, even on the same tree", () => {
	const checked = 'printf ran >> "$CHECK_LOG"';
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch", check: checked });

	try {
		const log = join(mac.dir, "check.log");
		const recheck = recheckPasses(mac, checked, { CHECK_LOG: log });
		assert.equal(recheck.status, 0, recheck.stderr || recheck.stdout);
		writeFileSync(log, "");

		// The landing's check is a different command from the one that passed, on the same tree:
		// only a tree and command that match exactly may skip.
		const result = mac.land([], { CHECK_LOG: log, FACTORY_CHECK: 'printf other >> "$CHECK_LOG"' });
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(checkLog(log), "other", "the landing ran its own check command, not the recheck's");
		assert.equal(landingNote(mac), "squashed onto pm/branch and pushed it\n", "nothing was skipped, so the note says so by its usual words");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("bin/land runs the full check when the squash tree differs from the rechecked tree because the base moved, and refuses on failure", () => {
	// The same command passes at the recheck and fails on the squash, so the landing can only
	// refuse by running it on the new tree: a check it skipped would have pushed.
	const check = 'printf ran >> "$CHECK_LOG"; if [ "$(cat "$CHECK_LOG")" = "ranran" ]; then echo "the moved base fails the check" >&2; exit 1; fi';
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch", check });

	try {
		const log = join(mac.dir, "check.log");
		const recheck = recheckPasses(mac, check, { CHECK_LOG: log });
		assert.equal(recheck.status, 0, recheck.stderr || recheck.stdout);
		assert.equal(checkLog(log), "ran", "the recheck passed the tree then standing");

		// The base moves after the recheck, as another landing onto it would move it: the squash
		// bin/land builds on its new tip is a different tree from the one that passed.
		const mainCheckout = join(mac.dir, "myrepo");
		execFileSync("git", ["-C", mainCheckout, "checkout", "-q", "pm/branch"]);
		writeFileSync(join(mainCheckout, "base-moved.txt"), "the base moved after the recheck\n");
		execFileSync("git", ["-C", mainCheckout, "add", "base-moved.txt"]);
		execFileSync("git", ["-C", mainCheckout, "commit", "-qm", "Move the base"]);
		execFileSync("git", ["-C", mainCheckout, "push", "-q", "origin", "pm/branch"]);
		const movedTip = ref(mac, "pm/branch");

		const result = mac.land([], { CHECK_LOG: log });
		assert.notEqual(result.status, 0, "a failing check on the new tree stops the landing");
		assert.match(result.stderr, /the moved base fails the check/, "the check's output is shown");
		assert.match(result.stderr, /check failed on the squashed tree/, "the refusal says the check failed as today");
		assert.equal(checkLog(log), "ranran", "the landing ran the full check on the squash tree that differs");
		assert.equal(ref(mac, "pm/branch"), movedTip, "the base branch is not pushed");
		assert.match(landingNote(mac), /^refused to land: the check failed on the squashed tree/, "the landing note refuses as today");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("bin/land still checks the squash when the Run's recheck passed only with an untracked file standing in its worktree", () => {
	// The check needs helper.sh, which stands untracked in the Run's worktree and is in no
	// commit: the recheck passes on the working folder, but HEAD's tree — the squash tree —
	// does not contain it, so no pass may be recorded for that tree and the landing must
	// check the clean squash, where the check fails (fac-as77.44.3).
	const check = 'printf ran >> "$CHECK_LOG"; test -f helper.sh';
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch", check });

	try {
		const log = join(mac.dir, "check.log");
		writeFileSync(join(mac.run, "helper.sh"), "printf helper\n");
		const recheck = recheckPasses(mac, check, { CHECK_LOG: log });
		assert.equal(recheck.status, 0, recheck.stderr || recheck.stdout);
		assert.equal(checkLog(log), "ran", "the recheck passed with the untracked helper standing");
		const before = ref(mac, "pm/branch");

		const result = mac.land([], { CHECK_LOG: log });
		assert.notEqual(result.status, 0, "the squash is checked in its clean tree, where the check fails without helper.sh");
		assert.match(result.stderr, /check failed on the squashed tree/, "the refusal says the check failed as today");
		assert.equal(checkLog(log), "ranran", "the landing ran the full check on the squash instead of trusting the recheck");
		assert.equal(ref(mac, "pm/branch"), before, "the base branch is not pushed");
		assert.match(landingNote(mac), /^refused to land: the check failed on the squashed tree/, "the landing note refuses as today");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a check whose command is not on PATH is reported as a check that could not run, naming the command", () => {
	// The check never ran, so saying the change failed its check misreads the landing
	// (fac-mre8.40): the landing note, and so the Notice that carries it, must say the
	// check could not run because the command is not on PATH.
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch", check: "npm ci" });

	try {
		const before = ref(mac, "pm/branch");

		// The bare PATH a launchd screen carries leaves Homebrew's bin folder out, where npm
		// sits; the standard folders stay, so the landing's own tools are found and only the
		// check's command goes missing.
		const result = mac.land([], { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" });

		assert.notEqual(result.status, 0, "a check that cannot run stops the landing");
		assert.match(result.stderr, /npm: command not found/, "the check's own words are shown");
		assert.match(landingNote(mac), /^refused to land: the check could not run because npm is not on PATH/, "the landing note says the check could not run for want of npm on PATH");
		assert.doesNotMatch(landingNote(mac), /the check failed/, "the note does not say the change failed its check");
		assert.equal(ref(mac, "pm/branch"), before, "the base branch does not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a multi-line check whose command is not on PATH is reported as a check that could not run, naming the command", () => {
	// A check with more than one line makes sh name the missing command with its line
	// number (`sh: line 2: npm: command not found`); the landing note must still name npm
	// rather than fall back to "a command the check needs" (fac-mre8.40).
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch", check: "true\nnpm ci" });

	try {
		const before = ref(mac, "pm/branch");
		const result = mac.land([], { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" });

		assert.notEqual(result.status, 0, "a check that cannot run stops the landing");
		assert.match(landingNote(mac), /^refused to land: the check could not run because npm is not on PATH/, "the landing note names npm for a multi-line check");
		assert.equal(ref(mac, "pm/branch"), before, "the base branch does not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a Run whose shell has launchd's bare PATH still lands its pull request, finding gh in the person's own folder", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main", ghInOwnFolder: true, barePath: true });

	try {
		const before = ref(mac, "main");

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.match(ghCalls(mac), /^pr create --base main /m, "the gh the bare PATH leaves out opened the pull request");
		assert.notEqual(ref(mac, "main"), before, "main moved: the merge landed the Run's work");
		assert.equal(fileAt(mac, "main", "squash.txt"), "landed by the Run, refined\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a Run that already finds gh on its PATH lands with that gh, not one in the person's own folder", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		// A second gh in the person's own folder fails loudly, so a landing that reached it fails.
		mkdirSync(join(mac.home, ".local", "bin"), { recursive: true });
		writeFileSync(
			join(mac.home, ".local", "bin", "gh"),
			"#!/bin/sh\necho \"the gh in the person's own folder ran\" >&2\nexit 1\n",
			{ mode: 0o755 },
		);

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.match(ghCalls(mac), /^pr create --base main /m, "the gh on PATH opened the pull request");
		assert.doesNotMatch(result.stderr, /the gh in the person's own folder ran/, "the gh in the person's own folder was left alone");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("under the pull-request landing a Run's work lands on main through a pull request, so the work rule cannot leak here", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		const before = { main: ref(mac, "main"), develop: ref(mac, "develop") };

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.match(ghCalls(mac), /^pr create --base main /m, "a pull request into main is opened");
		assert.match(ghCalls(mac), /^pr merge --squash https:\/\/github.com\/example\/calc\/pull\/7$/m, "it is squash-merged");
		assert.notEqual(ref(mac, "main"), before.main, "main moved: the merge landed the Run's work");
		assert.equal(fileAt(mac, "main", "squash.txt"), "landed by the Run, refined\n");
		assert.equal(ref(mac, "develop"), before.develop, "develop is untouched");
		assert.equal(landingNote(mac), "merged pull request https://github.com/example/calc/pull/7 into main\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("under the pull-request landing a clash that arrives while GitHub merges is refused in the same words as a clash found first, and nothing merges", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		const before = ref(mac, "main");

		const result = mac.land([], { GH_MERGE_CLASH: "1" });

		assert.equal(result.status, 76, "the merge is refused with the clash status, so factory land starts the resolver on it");
		assert.match(result.stderr, /do not apply cleanly to main/, "the refusal uses the squash landing's words for a clash");
		assert.match(landingNote(mac), /^refused to land: .*do not apply cleanly to main/, "the landing note carries the same refusal");
		assert.match(ghCalls(mac), /^pr create --base main /m, "the pull request was opened: the clash arrived after the test before the push passed");
		assert.match(ghCalls(mac), /^pr merge --squash /m, "the merge was attempted and GitHub refused it");
		assert.notEqual(ref(mac, "main"), before, "main moved only by the destination work that arrived");
		assert.equal(fileAt(mac, "main", "squash.txt"), "work that arrived while the merge was running\n", "the Run's work did not merge onto main");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a pull-request merge whose answer was lost ends as landed, with the landed note written", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		const before = ref(mac, "main");

		// The stand-in merges the pull request on the remote, records it merged, and then
		// reports failure: GitHub carried the merge out and only its answer was lost.
		const result = mac.land([], { GH_MERGE_LOSES_ANSWER: "1" });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(ghCalls(mac), /^pr merge --squash /m, "the merge was attempted and its answer was lost");
		assert.notEqual(ref(mac, "main"), before, "main moved: GitHub merged the pull request");
		assert.equal(fileAt(mac, "main", "squash.txt"), "landed by the Run, refined\n", "the Run's work landed");
		assert.equal(landingNote(mac), "merged pull request https://github.com/example/calc/pull/7 into main\n");
		assert.equal(noteIn(mac, "landed"), "yes\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a pull-request merge whose answer was lost, where GitHub then cannot say whether it merged, refuses saying it could not be checked and never that nothing landed", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		const before = ref(mac, "main");

		// The merge stands on GitHub and its answer was lost, and every later reading of
		// GitHub fails too, as while the connection is still down.
		const result = mac.land([], { GH_MERGE_LOSES_ANSWER: "1", GH_MERGE_UNREADABLE: "1" });

		assert.equal(result.status, 78, "the refusal leaves with the could-not-be-checked status, as a push whose destination could not be read back does");
		assert.notEqual(ref(mac, "main"), before, "GitHub did merge it: only the later asking failed");
		assert.match(`${result.stdout}${result.stderr}`, /could not be checked/, "the refusal says whether the pull request merged could not be checked");
		assert.doesNotMatch(`${result.stdout}${result.stderr}`, /nothing was landed/, "the refusal never says nothing was landed");
		assert.match(landingNote(mac), /^refused to land: .*could not be checked/, "the landing note carries the same refusal");
		assert.doesNotMatch(landingNote(mac), /nothing was landed/, "the landing note never says nothing was landed");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a merge GitHub refuses with the pull request still open still refuses saying nothing was landed", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		const before = ref(mac, "main");

		const result = mac.land([], { GH_MERGE_REFUSED: "1" });

		assert.notEqual(result.status, 0, "the landing is refused");
		assert.match(result.stderr, /could not be merged, so nothing was landed/, "the refusal keeps the words for a merge GitHub refused");
		assert.match(landingNote(mac), /^refused to land: the pull request .* could not be merged, so nothing was landed/, "the landing note carries the same refusal");
		assert.equal(ref(mac, "main"), before, "main does not move");
		assert.equal(existsSync(join(mac.dir, "gh-open")), true, "the pull request stands open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a failed push of the Run's branch leaves a landing note refusing to land and carrying git's reason", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		const before = ref(mac, "main");
		installPushRefusingGit(mac);

		const result = mac.land();

		assert.notEqual(result.status, 0, "the landing is refused where its push failed");
		assert.match(landingNote(mac), /^refused to land: .*was not pushed to origin: remote: the test remote refused the push/, "the landing note begins refused to land and carries git's reason");
		assert.equal(ref(mac, "main"), before, "main does not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a pull request that cannot be opened leaves a landing note refusing to land and carrying gh's reason", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		const before = ref(mac, "main");

		const result = mac.land([], { GH_CREATE_FAIL: "1" });

		assert.notEqual(result.status, 0, "the landing is refused where its pull request could not be opened");
		assert.match(landingNote(mac), /^refused to land: the pull request into main could not be opened: gh: a pull request could not be opened \(test refusal\)/, "the landing note begins refused to land and carries gh's reason");
		assert.equal(ref(mac, "main"), before, "main does not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a pull request opened while gh writes a line to standard error lands at the address gh printed", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		const before = ref(mac, "main");

		// The stand-in opens the pull request and no call fails, but it writes a debug
		// line to standard error as it works, as gh does with GH_DEBUG set: the address
		// is what gh printed on standard output, never that line.
		const result = mac.land([], { GH_CREATE_STDERR: "1" });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "main"), before, "main moved: the pull request merged");
		assert.equal(landingNote(mac), "merged pull request https://github.com/example/calc/pull/7 into main\n", "the landing note names the clean address");
		assert.equal(noteIn(mac, "landed"), "yes\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("after a hold and the Human's yes, a landing whose push fails gives a Notice naming the failure and no longer saying the gate decides", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		const held = mac.land(["--hold"]);
		assert.equal(held.status, 0, held.stderr || held.stdout);
		assert.match(landingNote(mac), /which the gate decides/, "the hold's note stands before the gate");

		// The Human has said yes, and this landing's push of the branch is refused.
		installPushRefusingGit(mac);
		const landed = mac.land();
		assert.notEqual(landed.status, 0, "the landing is refused where its push failed");
		assert.match(landingNote(mac), /^refused to land: .*test remote refused the push/, "the landing note is this landing's refusal, not the hold's");

		const notice = noticeOfFinish(mac);
		assert.match(notice, /refused to land: .*test remote refused the push/, "the Notice names the failure and its reason");
		assert.doesNotMatch(notice, /which the gate decides/, "the Notice no longer says the gate decides");
		assert.doesNotMatch(notice, /opened the pull request/, "the Notice does not report the hold as its ending");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("after a hold, a landing killed before it writes a note gives a Notice that says it did not land", async () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main", staleHeadReads: 1000 });
	let child: ReturnType<typeof spawn> | undefined;

	try {
		const held = mac.land(["--hold"]);
		assert.equal(held.status, 0, held.stderr || held.stdout);
		assert.match(landingNote(mac), /which the gate decides/, "the hold's note stands before the gate");

		// The Human has said yes. A stale head keeps this landing polling the pull
		// request's head, a second per read, so a signal has seconds to land in: the
		// landing is killed there, before it writes any note of its own.
		writeFileSync(mac.ghStaleHead, `${"0".repeat(40)}\n`);
		child = spawn(join(root, "bin", "land"), [], { cwd: mac.run, detached: true, env: { ...mac.env, FACTORY_LAND_HEAD_DELAY: "1" } });

		const done = new Promise<number | null>((resolve, reject) => {
			child?.on("error", reject);
			child?.on("close", (status) => resolve(status));
		});

		let polling = false;

		for (let waited = 0; waited < 10_000 && !polling; waited += 25) {
			polling = ghCalls(mac).includes("pr view");
			await new Promise((resolve) => { setTimeout(resolve, 25); });
		}

		assert.equal(polling, true, "the landing is polling the pull request's head");
		assert.equal(landingNote(mac), "", "the landing took the hold's note away when it started, and has written none of its own");

		process.kill(-child.pid!, "SIGTERM");
		const settled = await Promise.race([done.then(() => true), new Promise<boolean>((resolve) => { setTimeout(() => resolve(false), 10_000); })]);
		assert.equal(settled, true, "the killed landing ends");
		assert.equal(landingNote(mac), "", "the killed landing wrote no note");

		const notice = noticeOfFinish(mac);
		assert.match(notice, /did not land/, "the Notice says the landing did not land");
		assert.doesNotMatch(notice, /which the gate decides/, "the Notice never says the gate still decides");
	} finally {
		if (child?.pid !== undefined && child.exitCode === null && child.signalCode === null) {
			try {
				process.kill(-child.pid, "SIGKILL");
			} catch {
				// The landing ended between the check above and the kill: nothing is left to kill.
			}

			await new Promise((resolve) => { child?.once("close", resolve); });
		}

		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a merged pull request still lands when origin refuses to delete its branch: the landing note stands, one sentence names the branch left on origin, and the checkout standing on the base still fast-forwards", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		// The remote at the edge refuses a branch deletion, as a brief network loss to GitHub did
		// on 2026-12-18: a pre-receive hook that turns away any update deleting a branch, while
		// ordinary pushes and the stand-in gh's merge on the bare remote go through.
		writeFileSync(
			join(mac.remote, "hooks", "pre-receive"),
			`#!/bin/sh
while read -r old new ref; do
	case $new in
	0000000000000000000000000000000000000000) echo "branch deletion refused by the test remote" >&2; exit 1 ;;
	esac
done
exit 0
`,
			{ mode: 0o755 },
		);
		const before = mainHead(mac);

		const result = mac.land();

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(landingNote(mac), "merged pull request https://github.com/example/calc/pull/7 into main\n", "the landing note was written before the branch deletion was tried");
		assert.match(result.stdout, /The merged branch run-1 was left on origin because deleting it failed: remote: branch deletion refused by the test remote\./, "one plain sentence names the branch left on origin and carries git's own reason for refusing the deletion");
		assert.equal(
			ref(mac, "run-1"),
			execFileSync("git", ["-C", mac.run, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
			"the merged branch still stands on origin",
		);
		assert.notEqual(ref(mac, "main"), before, "main moved: the merge landed the Run's work");
		assert.equal(mainHead(mac), ref(mac, "main"), "the main checkout standing on the base still fast-forwarded to the landed target");
		assert.equal(readFileSync(join(mac.main, "squash.txt"), "utf8"), "landed by the Run, refined\n", "the landed work is in the main checkout");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a Run with no WORKFLOW_ID is refused a pull-request landing, naming the Run its body needs", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		const before = ref(mac, "main");

		const result = mac.land([], { WORKFLOW_ID: null });

		assert.notEqual(result.status, 0, "a Run with no workflow id opens no pull request");
		assert.match(result.stderr, /names the Bead and the Run/);
		assert.doesNotMatch(ghCalls(mac), /pr create/, "no pull request is opened");
		assert.equal(ref(mac, "main"), before, "main does not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land's --factory-land flag lands by pull request with no WORKFLOW_ID, naming factory land", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		const result = mac.land(["--factory-land"], { WORKFLOW_ID: null });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(ghCalls(mac), /landed by factory land/, "the pull request body names factory land");
		assert.match(ghCalls(mac), /--fill-first/, "with no title named, the pull request keeps its first-commit title, as a Bead's landing does");
		assert.doesNotMatch(ghCalls(mac), /--title /, "no --title is passed for a landing that names none");
		assert.equal(fileAt(mac, "main", "squash.txt"), "landed by the Run, refined\n", "the work reached main");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a fork whose origin is an https address lands its pull request on origin's repo, naming it on every gh call", () => {
	const mac = forkMac({
		origin: "https://github.com/bradley-mankoff/habit_breaker.git",
		upstream: "https://github.com/Szalikko/NailGuard.git",
	});

	try {
		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assertEveryGhCallNamesRepo(mac, "bradley-mankoff/habit_breaker");
		assertPullRequestHead(mac, "bradley-mankoff:run-1");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a fork whose origin is an ssh address lands its pull request on origin's repo, naming it on every gh call", () => {
	const mac = forkMac({
		origin: "git@github.com:bradley-mankoff/habit_breaker.git",
		upstream: "git@github.com:Szalikko/NailGuard.git",
	});

	try {
		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assertEveryGhCallNamesRepo(mac, "bradley-mankoff/habit_breaker");
		assertPullRequestHead(mac, "bradley-mankoff:run-1");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a fork's gated landing finds the pull request it held and merges that one, instead of opening a second", () => {
	const mac = forkMac({
		origin: "https://github.com/bradley-mankoff/habit_breaker.git",
		upstream: "https://github.com/Szalikko/NailGuard.git",
	});

	try {
		const before = ref(mac, "main");

		const held = mac.land(["--hold"]);
		assert.equal(held.status, 0, held.stderr || held.stdout);
		assert.equal(ghCalls(mac).match(/^pr create /gm)?.length, 1, "the gate holds one pull request");
		assert.equal(ref(mac, "main"), before, "main has not moved");

		const landed = mac.land();
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.equal(ghCalls(mac).match(/^pr create /gm)?.length, 1, "the gate's pull request is the one that merges");
		assert.notEqual(ref(mac, "main"), before, "the merge landed the Run's work");
		assert.equal(fileAt(mac, "main", "squash.txt"), "landed by the Run, refined\n");
		assert.equal(
			landingNote(mac),
			"merged pull request https://github.com/bradley-mankoff/habit_breaker/pull/7 into main\n",
		);
		assertEveryGhCallNamesRepo(mac, "bradley-mankoff/habit_breaker");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("the pull-request landing holds the merge for a Human gate, then merges the one pull request it opened", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		const before = ref(mac, "main");

		const held = mac.land(["--hold"]);
		assert.equal(held.status, 0, held.stderr || held.stdout);
		assert.equal(held.stdout.trim(), "the pull request https://github.com/example/calc/pull/7 into main", "the gate quotes what it holds");
		assert.equal(noteIn(mac, "held"), "the pull request https://github.com/example/calc/pull/7 into main\n");
		assert.match(ghCalls(mac), /^pr create --base main /m, "the pull request is opened");
		assert.doesNotMatch(ghCalls(mac), /^pr merge/m, "nothing merges before the gate is answered");
		assert.equal(ref(mac, "main"), before, "main has not moved");
		assert.equal(landingNote(mac), "opened the pull request https://github.com/example/calc/pull/7 into main, which the gate decides\n");

		const landed = mac.land();
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.equal(ghCalls(mac).match(/^pr create /gm)?.length, 1, "the pull request is opened once");
		assert.match(ghCalls(mac), /^pr merge --squash https:\/\/github.com\/example\/calc\/pull\/7$/m);
		assert.equal(fileAt(mac, "main", "squash.txt"), "landed by the Run, refined\n");
		assert.equal(landingNote(mac), "merged pull request https://github.com/example/calc/pull/7 into main\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** The pull requests the stand-in GitHub was asked to open and to merge, by the end of their address. */
const pullRequests = (mac: Mac) => ({
	opened: (ghCalls(mac).match(/^pr create /gm) ?? []).length,
	merged: [...ghCalls(mac).matchAll(/^pr merge .*\/(\d+)$/gm)].map(([, number]) => number),
});

void test("a branch that lands a second time gets a pull request of its own, also after a gate", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main", check: "test -e squash.txt" });
	assert.equal(mac.land().status, 0);
	commitInRun(mac, "the second landing\n");
	assert.equal(mac.land(["--hold"]).status, 0);
	const again = mac.land();
	assert.equal(again.status, 0, again.stderr || again.stdout);
	assert.deepEqual(pullRequests(mac), { opened: 2, merged: ["7", "8"] });
	assert.equal(fileAt(mac, "main", "squash.txt"), "the second landing\n");
	assert.equal(landingNote(mac), "merged pull request https://github.com/example/calc/pull/8 into main\n");
});

void test("a pull request that was closed, or that goes into another base, is not the landing's own", () => {
	for (const past of ["https://github.com/example/calc/pull/7 main HEAD closed", "https://github.com/example/calc/pull/7 develop HEAD merged"]) {
		const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });
		writeFileSync(`${mac.ghLog}.past`, `${past.replace("HEAD", execFileSync("git", ["-C", mac.run, "rev-parse", "HEAD"], { encoding: "utf8" }).trim())}\n`);
		const landed = mac.land();
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.deepEqual(pullRequests(mac), { opened: 1, merged: ["8"] }, past);
	}
});

void test("a landing run again after its merge went through ends as landed, with nothing opened or merged twice", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });
	assert.equal(mac.land().status, 0);
	const landed = ref(mac, "main");
	assert.equal(noteIn(mac, "landed"), "yes\n");
	rmSync(join(mac.artifacts, "landed"));
	const again = mac.land();
	assert.equal(again.status, 0, again.stderr || again.stdout);
	assert.deepEqual([pullRequests(mac).opened, ref(mac, "main"), noteIn(mac, "landed")], [1, landed, "yes\n"]);
});

void test("under the pull-request landing an adopting Run's new commits reach the pull request the gate already holds", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		const held = mac.land(["--hold"]);
		assert.equal(held.status, 0, held.stderr || held.stdout);
		const rejectedHead = ref(mac, "run-1");
		const before = ref(mac, "main");

		// The adopting Run works on the branch its earlier, withheld Run already pushed, and its
		// commits are the pass the gate has to decide this time.
		const adoptedHead = commitInRun(mac, "landed by the adopting Run\n");
		assert.notEqual(adoptedHead, rejectedHead, "the adopting Run made its own commits");

		const again = mac.land(["--hold"]);
		assert.equal(again.status, 0, again.stderr || again.stdout);

		assert.equal(ghCalls(mac).match(/^pr create /gm)?.length, 1, "the gate still holds one pull request");
		assert.equal(ref(mac, "run-1"), adoptedHead, "the pull request's branch reaches the adopting Run's head");
		assert.equal(fileAt(mac, "run-1", "squash.txt"), "landed by the adopting Run\n", "the held pull request shows the adopting Run's work");
		assert.equal(ref(mac, "main"), before, "the gate still has not moved main");

		// With the gate answered, the merge lands that same pass, not the rejected one.
		const landed = mac.land();
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.equal(fileAt(mac, "main", "squash.txt"), "landed by the adopting Run\n", "main gets the adopting Run's pass");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an adopting Run lands on the branch $BASE_BRANCH names while Archon answers no question about earlier Runs", () => {
	// Archon gives an adopting Run the branch the Run it continues lands on in
	// $BASE_BRANCH (fac-as77.177.7). Its stand-in here fails every call, so a landing
	// that asked Archon about an earlier Run would fail.
	const mac = makeMac({
		profile: squashProfile,
		repo: "myrepo",
		base: "pm/branch",
		baseBranch: "pm/branch",
		adopted: { run: "adopting-run" },
	});

	try {
		const before = { main: ref(mac, "main"), develop: ref(mac, "develop"), branch: ref(mac, "pm/branch") };

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(fileAt(mac, "pm/branch", "squash.txt"), "landed by the Run, refined\n", "the Run's work reached the branch $BASE_BRANCH names");
		assert.equal(ref(mac, "main"), before.main, "main never moves");
		assert.equal(ref(mac, "develop"), before.develop, "develop never moves");
		assert.equal(existsSync(join(mac.dir, "archon.log")), false, "the landing asked Archon nothing");
		assert.equal(landingNote(mac), "squashed onto pm/branch and pushed it\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing with an empty $BASE_BRANCH and no --base is refused, saying how to name the branch", () => {
	// The Profile protects no branch, so a landing on some default branch would go through;
	// the refusal has to come from the missing branch itself, not the Profile.
	const profile = ["LANDING=squash", 'PROTECTED_TARGETS="myrepo"', "ARCHON_HOME=$HOME/factory-local/.archon"].join("\n") + "\n";

	const mac = makeMac({
		profile,
		repo: "myrepo",
		base: "pm/branch",
		baseBranch: "",
		adopted: { run: "adopting-run" },
	});

	try {
		const before = { main: ref(mac, "main"), branch: ref(mac, "pm/branch") };

		const result = mac.land();
		assert.notEqual(result.status, 0, "the landing is refused");
		assert.match(result.stderr, /pass .*--base <branch>|set \$BASE_BRANCH/, "the refusal says how to name the branch");
		assert.equal(existsSync(join(mac.dir, "archon.log")), false, "the landing asked Archon nothing");

		assert.deepEqual({ main: ref(mac, "main"), branch: ref(mac, "pm/branch") }, before, "no branch moves");
		assert.match(landingNote(mac), /^refused to land: .*--base <branch>/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("under the pull-request landing a pull request whose head is not the worktree's HEAD is refused at merge, and nothing merges", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		const held = mac.land(["--hold"]);
		assert.equal(held.status, 0, held.stderr || held.stdout);
		const gateHead = ref(mac, "run-1");
		const before = ref(mac, "main");

		// The adopting Run's commits do not reach the branch the pull request tracks, the way
		// the bug's Run found the branch's remote gone while the pull request stayed at the
		// rejected pass: origin's push goes to another remote.
		const elsewhere = join(mac.dir, "elsewhere.git");
		execFileSync("git", ["init", "-q", "--bare", elsewhere]);
		execFileSync("git", ["-C", mac.run, "push", "-q", elsewhere, "HEAD:refs/heads/run-1"]);
		const movedHead = commitInRun(mac, "a pass the pull request never got\n");
		execFileSync("git", ["-C", mac.run, "config", "remote.origin.pushurl", elsewhere]);

		const result = mac.land();
		assert.notEqual(result.status, 0, "the merge is refused");
		assert.match(result.stderr, /not the worktree's HEAD/, "the refusal says the pull request's head differs from the worktree's");
		assert.ok(result.stderr.includes(gateHead), "the refusal names the pull request's head");
		assert.ok(result.stderr.includes(movedHead), "the refusal names the worktree's HEAD");

		assert.equal(ref(mac, "main"), before, "main does not move");
		assert.equal(ref(mac, "run-1"), gateHead, "the pull request stays at the head the gate saw");
		assert.doesNotMatch(ghCalls(mac), /^pr merge/m, "nothing merges");
		assert.match(landingNote(mac), /^refused to land: .*not the worktree's HEAD/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a pull request whose head lags the push by a few reads still merges once the heads agree", () => {
	// GitHub serves the previous head for a short while after a force-push, so an adopted
	// Run that rebased refused at land on a stale read even though its commits were all
	// there; the landing now polls the pull request's head until it names the worktree's
	// HEAD, and only a timeout with the heads still apart refuses (fac-mre8.21).
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main", staleHeadReads: 2 });

	try {
		const held = mac.land(["--hold"]);
		assert.equal(held.status, 0, held.stderr || held.stdout);
		const gateHead = ref(mac, "run-1");
		const before = ref(mac, "main");

		// The adopting Run commits on the branch the held pull request has, and gh serves
		// the gate's head for the first reads after the push, then the pushed head.
		const adoptedHead = commitInRun(mac, "landed by the adopting Run\n");
		assert.notEqual(adoptedHead, gateHead, "the adopting Run made its own commits");
		writeFileSync(mac.ghStaleHead, `${gateHead}\n`);

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.notEqual(ref(mac, "main"), before, "main moved: the lagging pull request still merged");
		assert.equal(fileAt(mac, "main", "squash.txt"), "landed by the adopting Run\n", "main gets the adopting Run's pass");
		assert.match(ghCalls(mac), /^pr merge --squash https:\/\/github.com\/example\/calc\/pull\/7$/m, "the pull request is squash-merged once the heads agree");
		assert.equal((ghCalls(mac).match(/--json headRefOid/g) ?? []).length, 3, "the pull request's head was read once for each stale read and once for the pushed head");
		assert.equal(landingNote(mac), "merged pull request https://github.com/example/calc/pull/7 into main\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("the squash landing holds for a Human gate, and no branch moves until the gate is answered", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		const before = { main: ref(mac, "main"), develop: ref(mac, "develop"), branch: ref(mac, "pm/branch") };

		const held = mac.land(["--hold"]);
		assert.equal(held.status, 0, held.stderr || held.stdout);
		assert.equal(held.stdout.trim(), "the squash onto pm/branch, held for the gate", "the gate names what it holds");
		assert.equal(noteIn(mac, "held"), "the squash onto pm/branch, held for the gate\n");
		assert.deepEqual({ main: ref(mac, "main"), develop: ref(mac, "develop"), branch: ref(mac, "pm/branch") }, before, "no branch moves");
		assert.equal(ghCalls(mac), "", "no gh pull request command runs");
		assert.match(landingNote(mac), /holds it for the gate/);

		const landed = mac.land();
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.equal(fileAt(mac, "pm/branch", "squash.txt"), "landed by the Run, refined\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("under the squash landing a Run whose work is already on the base is refused with a reason, and nothing moves", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		// The base already carries what the Run did, as a re-run after a landing would find it.
		const main = join(mac.dir, "myrepo");
		execFileSync("git", ["-C", main, "checkout", "-q", "pm/branch"]);
		writeFileSync(join(main, "squash.txt"), "landed by the Run, refined\n");
		execFileSync("git", ["-C", main, "add", "squash.txt"]);
		execFileSync("git", ["-C", main, "commit", "-qm", "Same work on the base"]);
		execFileSync("git", ["-C", main, "push", "-q", "origin", "pm/branch"]);
		const before = { main: ref(mac, "main"), develop: ref(mac, "develop"), branch: ref(mac, "pm/branch") };

		const result = mac.land();
		assert.notEqual(result.status, 0, "an empty squash is refused");
		assert.match(result.stderr, /add nothing to pm\/branch/, "the refusal says the work is already there");

		assert.deepEqual({ main: ref(mac, "main"), develop: ref(mac, "develop"), branch: ref(mac, "pm/branch") }, before, "no branch moves");
		assert.equal(ghCalls(mac), "", "no gh pull request command runs");
		assert.match(landingNote(mac), /^refused to land: .*add nothing/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an adopted Run whose branch was rebased past main lands its rebased history on the pull request", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main", check: "test -e squash.txt" });

	try {
		const held = mac.land(["--hold"]);
		assert.equal(held.status, 0, held.stderr || held.stdout);
		const mainCheckout = join(mac.dir, "calc");
		execFileSync("git", ["-C", mainCheckout, "checkout", "-q", "main"]);
		writeFileSync(join(mainCheckout, "main-advance.txt"), "main moved while the Run worked\n");
		execFileSync("git", ["-C", mainCheckout, "add", "main-advance.txt"]);
		execFileSync("git", ["-C", mainCheckout, "commit", "-qm", "Advance main"]);
		execFileSync("git", ["-C", mainCheckout, "push", "-q", "origin", "main"]);
		execFileSync("git", ["-C", mac.run, "fetch", "-q", "origin"]);
		execFileSync("git", ["-C", mac.run, "rebase", "-q", "origin/main"]);
		const rebasedHead = execFileSync("git", ["-C", mac.run, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

		const pushed = mac.land(["--hold"]);
		assert.equal(pushed.status, 0, pushed.stderr || pushed.stdout);
		assert.equal(ref(mac, "run-1"), rebasedHead, "the pull request branch carries the rebased head");

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(fileAt(mac, "main", "squash.txt"), "landed by the Run, refined\n");
		assert.equal(fileAt(mac, "main", "main-advance.txt"), "main moved while the Run worked\n");
		assert.match(landingNote(mac), /merged pull request .* into main/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("the push is still refused when the remote branch moved under the Run, so a concurrent writer is never overwritten", () => {
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main" });

	try {
		const held = mac.land(["--hold"]);
		assert.equal(held.status, 0, held.stderr || held.stdout);
		const other = scratchDir("factory-land-other-");

		try {
			execFileSync("git", ["clone", "-q", mac.remote, other]);
			execFileSync("git", ["-C", other, "checkout", "-q", "run-1"]);
			writeFileSync(join(other, "squash.txt"), "a concurrent writer moved the branch\n");
			execFileSync("git", ["-C", other, "commit", "-qam", "Concurrent work"]);
			execFileSync("git", ["-C", other, "push", "-q", "origin", "run-1"]);
		} finally {
			rmSync(other, { recursive: true, force: true });
		}

		const concurrentHead = ref(mac, "run-1");
		commitInRun(mac, "the Run's own pass after the concurrent push\n");

		const result = mac.land(["--hold"]);
		assert.notEqual(result.status, 0, "the landing is refused when the remote moved");
		assert.equal(ref(mac, "run-1"), concurrentHead, "the remote branch keeps the concurrent writer's head");
		assert.equal(fileAt(mac, "run-1", "squash.txt"), "a concurrent writer moved the branch\n");
		assert.doesNotMatch(ghCalls(mac), /^pr merge/m, "nothing merges");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landed Run's record on its Bead carries its Archon web UI address after the Run id", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		const landed = mac.land();
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);

		// The node after the landing writes the Run's record on the Bead; a stand-in bd at
		// the edge records every call it was given, one argument per line as in
		// tests/close-bead.test.ts, so the record's words stay one argument.
		const bdLog = join(mac.dir, "bd.log");
		rmSync(join(mac.dir, "bin", "bd"));
		writeFileSync(
			join(mac.dir, "bin", "bd"),
			[
				"#!/bin/sh",
				String.raw`for arg in "$@"; do printf '%s\n' "$arg"; done >> "$BD_LOG"`,
				String.raw`printf -- '---\n' >> "$BD_LOG"`,
				String.raw`if [ "$1" = show ]; then printf '%s\n' '[{"id":"fac-1"}]'; fi`,
				"",
			].join("\n"),
			{ mode: 0o755 },
		);

		const env: NodeJS.ProcessEnv = {
			...process.env,
			HOME: mac.home,
			PATH: `${join(mac.dir, "bin")}:${process.env.PATH ?? ""}`,
			ARTIFACTS_DIR: mac.artifacts,
			WORKFLOW_ID: "run-123",
			BD_LOG: bdLog,
		};

		delete env.FULL_CHECK_NODE;

		const closed = spawnSync(join(root, "bin", "close-bead"), ["fac-1", "factory-build"], { cwd: mac.run, encoding: "utf8", env });
		assert.equal(closed.status, 0, closed.stderr || closed.stdout);

		const calls = readFileSync(bdLog, "utf8")
			.split("---\n")
			.filter((record) => record !== "")
			.map((record) => record.split("\n").slice(0, -1));

		assert.deepEqual(calls, [
			["show", "fac-1", "--json"],
			["comments", "add", "fac-1", "Run run-123 http://127.0.0.1:3090/console/r/run-123, Workflow factory-build: squashed onto pm/branch and pushed it"],
			["close", "fac-1", "--reason", "squashed onto pm/branch and pushed it"],
		]);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing fast-forwards the main checkout when it stands clean on the target branch", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		execFileSync("git", ["-C", mac.main, "checkout", "-q", "pm/branch"]);
		const before = mainHead(mac);

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.notEqual(ref(mac, "pm/branch"), before, "the target branch moved on the remote");
		assert.equal(mainHead(mac), ref(mac, "pm/branch"), "the main checkout fast-forwarded to the landed target");
		assert.equal(readFileSync(join(mac.main, "squash.txt"), "utf8"), "landed by the Run, refined\n", "the landed work is in the main checkout");
		assert.match(result.stdout, /Updated the main checkout/, "the landing says the main checkout was updated");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a pull-request landing fast-forwards the main checkout to the landed branch, fetching from origin's push address", () => {
	// Every Run landing updates the worktree standing on the target branch, the pull-request one included:
	// origin names a GitHub address the fetch cannot reach, so the update fetches
	// from origin's push address, beside the repo, as the landing itself pushed there
	// (fac-mre8.39).
	const mac = makeMac({ profile: shippedProfile(), repo: "calc", base: "main", origin: "https://github.com/example/calc.git" });

	try {
		const before = mainHead(mac);

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.match(ghCalls(mac), /^pr merge --squash /m, "the pull request merged");
		assert.notEqual(ref(mac, "main"), before, "the target branch moved on the remote");
		assert.equal(mainHead(mac), ref(mac, "main"), "the main checkout fast-forwarded to the landed target");
		assert.equal(readFileSync(join(mac.main, "squash.txt"), "utf8"), "landed by the Run, refined\n", "the landed work is in the main checkout");
		assert.match(result.stdout, /Updated the main checkout/, "the landing says the main checkout was updated");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing leaves a dirty main checkout alone and prints one plain sentence saying why", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		execFileSync("git", ["-C", mac.main, "checkout", "-q", "pm/branch"]);
		writeFileSync(join(mac.main, "README.md"), "uncommitted work in the main checkout\n");
		const before = mainHead(mac);

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.notEqual(ref(mac, "pm/branch"), before, "the landing still reached the target branch");
		assert.equal(mainHead(mac), before, "the dirty main checkout did not move");
		assert.equal(readFileSync(join(mac.main, "README.md"), "utf8"), "uncommitted work in the main checkout\n", "the uncommitted work stands");
		assert.match(result.stdout, /was not updated because it has uncommitted changes\./, "one plain sentence says why the main checkout was not updated");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing leaves a main checkout on another branch alone and prints one plain sentence saying why", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		const before = mainHead(mac);

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.notEqual(ref(mac, "pm/branch"), before, "the landing still reached the target branch");
		assert.equal(mainHead(mac), before, "the main checkout on another branch did not move");
		assert.match(result.stdout, /was not updated because it is on main, not pm\/branch\./, "one plain sentence says why the main checkout was not updated");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing fast-forwards a second worktree standing on the target branch when it is clean, not only the main checkout", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		// A second worktree of the same repo stands on the branch the Run lands on, as an
		// Epic Manager's worktree stands on its Epic branch while the main checkout stands
		// on main (fac-as77.75): the landing must move that worktree, not only the main one.
		const second = join(mac.dir, "myrepo-second");
		execFileSync("git", ["-C", mac.main, "worktree", "add", "-q", second, "pm/branch"]);
		const before = execFileSync("git", ["-C", second, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.notEqual(ref(mac, "pm/branch"), before, "the target branch moved on the remote");
		assert.equal(
			execFileSync("git", ["-C", second, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
			ref(mac, "pm/branch"),
			"the second worktree fast-forwarded to the landed target",
		);
		assert.equal(readFileSync(join(second, "squash.txt"), "utf8"), "landed by the Run, refined\n", "the landed work is in the second worktree");
		assert.match(result.stdout, /Updated the worktree at \S*myrepo-second /, "the landing says the second worktree was updated");
		assert.doesNotMatch(result.stdout, /Updated the main checkout/, "the main checkout, standing on main, was not the one updated");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

// Git lists both until they are pruned, and marks only the one that is not locked as prunable.
for (const [kind, flags] of [["a", []], ["a locked", ["--lock"]]] as const) {
	void test(`a landing passes over ${kind} second worktree on the target branch whose folder is gone, and does not say it has no origin`, () => {
		const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

		try {
			const second = join(mac.dir, "myrepo-second");
			execFileSync("git", ["-C", mac.main, "worktree", "add", "-q", ...flags, second, "pm/branch"]);
			rmSync(second, { recursive: true });

			const result = mac.land();

			assert.equal(result.status, 0, result.stderr || result.stdout);
			assert.match(result.stdout, /The main checkout at \S*myrepo was not updated because it is on main, not pm\/branch\./);
			assert.doesNotMatch(result.stdout, /myrepo-second|no origin/);
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	});
}

void test("a landing fast-forwards the worktree the target branch stands in now, past an older one whose folder is gone", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		const [gone, second] = [join(mac.dir, "a-gone"), join(mac.dir, "b-second")];
		execFileSync("git", ["-C", mac.main, "worktree", "add", "-q", "--lock", gone, "pm/branch"]);
		rmSync(gone, { recursive: true });
		execFileSync("git", ["-C", mac.main, "worktree", "add", "-q", "--force", second, "pm/branch"]);

		const result = mac.land();

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /Updated the worktree at \S*b-second to origin's pm\/branch\./);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing leaves a dirty second worktree standing on the target branch alone and prints one plain sentence saying why", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		const second = join(mac.dir, "myrepo-second");
		execFileSync("git", ["-C", mac.main, "worktree", "add", "-q", second, "pm/branch"]);
		writeFileSync(join(second, "README.md"), "uncommitted work in the second worktree\n");
		const before = execFileSync("git", ["-C", second, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.notEqual(ref(mac, "pm/branch"), before, "the landing still reached the target branch");
		assert.equal(
			execFileSync("git", ["-C", second, "rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
			before,
			"the dirty second worktree did not move",
		);
		assert.equal(readFileSync(join(second, "README.md"), "utf8"), "uncommitted work in the second worktree\n", "the uncommitted work stands");
		assert.match(
			result.stdout,
			/The worktree at \S*myrepo-second was not updated because it has uncommitted changes\./,
			"one plain sentence says why the second worktree was not updated",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing runs the project's AFTER_LAND command in the updated main checkout, in the background, logging to the file its output names", () => {
	const mac = makeMac({
		profile: squashProfile,
		repo: "myrepo",
		base: "pm/branch",
		afterLand: "echo out; echo err >&2; echo ran > after-land-ran.txt",
	});

	try {
		execFileSync("git", ["-C", mac.main, "checkout", "-q", "pm/branch"]);

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(waitForFileToHold(join(mac.main, "after-land-ran.txt"), ["ran\n"]), "ran\n", "AFTER_LAND ran in the main checkout");
		// The log is where a person looks for what AFTER_LAND did, so it holds what the
		// command wrote to standard output as well as what it wrote to standard error:
		// an install's normal output is its standard output, and a log that drops it
		// reads as an empty, successful run (fac-mre8.39).
		const log = waitForFileToHold(afterLandLog(result.stdout), ["out\n", "err\n"]);
		assert.ok(log.includes("out\n"), "the log holds what AFTER_LAND wrote to standard output");
		assert.ok(log.includes("err\n"), "the log holds what AFTER_LAND wrote to standard error");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a failing AFTER_LAND command never turns a landing into a failure", () => {
	const mac = makeMac({
		profile: squashProfile,
		repo: "myrepo",
		base: "pm/branch",
		afterLand: "echo out-before-failure; echo 'after-land failed' >&2; echo ran > after-land-ran.txt; exit 3",
	});

	try {
		execFileSync("git", ["-C", mac.main, "checkout", "-q", "pm/branch"]);
		const before = ref(mac, "pm/branch");

		const result = mac.land();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.notEqual(ref(mac, "pm/branch"), before, "the landing reached the target branch");
		assert.equal(waitForFileToHold(join(mac.main, "after-land-ran.txt"), ["ran\n"]), "ran\n", "AFTER_LAND ran");

		// A failing command's own words, on either stream, are in the log its output
		// named, so the failure can be read back after the landing has succeeded.
		const log = waitForFileToHold(afterLandLog(result.stdout), ["out-before-failure\n", "after-land failed\n"]);
		assert.ok(log.includes("out-before-failure\n"), "the log holds what the failing command wrote to standard output");
		assert.ok(log.includes("after-land failed\n"), "the log holds the failing command's message from standard error");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing runs no AFTER_LAND command when the project's .archon/.env names none, even when the shell carries one", () => {
	// AFTER_LAND belongs to the project and its main checkout, read out of that
	// checkout's `.archon/.env`: a value the Run's shell happens to carry names no
	// command for this project, and a project that names none runs nothing
	// (fac-mre8.39).
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		execFileSync("git", ["-C", mac.main, "checkout", "-q", "pm/branch"]);

		const result = mac.land([], { AFTER_LAND: "echo shell-ran > shell-after-land.txt" });
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.match(result.stdout, /Updated the main checkout/, "the main checkout was still updated");
		assert.doesNotMatch(result.stdout, /Running AFTER_LAND/, "no AFTER_LAND command runs");
		execFileSync("sleep", ["0.5"]);
		assert.equal(existsSync(join(mac.main, "shell-after-land.txt")), false, "the shell's AFTER_LAND wrote nothing in the main checkout");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** Advances pm/branch on origin, merges it into the Run's branch there, and gives back the merge commit. */
const mergeCommitInRun = (mac: Mac): string => {
	const writer = concurrentWriter(mac, "pm/branch");
	execFileSync("git", ["-C", writer, "config", "user.name", "Factory Test"]);
	execFileSync("git", ["-C", writer, "config", "user.email", "factory-test@example.invalid"]);
	writeFileSync(join(writer, "advance.txt"), "the destination moved on\n");
	execFileSync("git", ["-C", writer, "add", "advance.txt"]);
	execFileSync("git", ["-C", writer, "commit", "-qm", "Advance pm/branch"]);
	execFileSync("git", ["-C", writer, "push", "-q", "origin", "pm/branch"]);
	execFileSync("git", ["-C", mac.run, "fetch", "-q", "origin"]);
	execFileSync("git", ["-C", mac.run, "merge", "-q", "--no-edit", "origin/pm/branch"]);

	return execFileSync("git", ["-C", mac.run, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
};

void test("a --merge landing whose push arrives and whose answer is lost ends as landed", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		const head = mergeCommitInRun(mac);
		assert.equal(
			execFileSync("git", ["-C", mac.run, "rev-list", "--parents", "-n", "1", "HEAD"], { encoding: "utf8" }).trim().split(" ").length,
			3,
			"the Run's head is a merge commit",
		);
		installGitThatLosesThePushAnswer(mac.dir);

		const result = mac.land(["--merge"], { FACTORY_CHECK: "true" });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(existsSync(join(mac.dir, "pushed")), "the stand-in pushed and then failed, so only the answer was lost");
		assert.equal(ref(mac, "pm/branch"), head, "the merge commit stands at the destination's tip");
		assert.equal(fileAt(mac, "pm/branch", "advance.txt"), "the destination moved on\n");
		assert.equal(fileAt(mac, "pm/branch", "squash.txt"), "landed by the Run, refined\n");
		assert.equal(landingNote(mac), "merged onto pm/branch and pushed it\n");
		assert.equal(noteIn(mac, "landed"), "yes\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a --merge landing where origin cannot be read back refuses saying it could not be checked", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		const head = mergeCommitInRun(mac);
		// The push really lands, then fails; every read-back of the destination
		// after that fails too, as while the connection is still down.
		installGitThatLosesThePushAnswer(
			mac.dir,
			`if [ -e '${join(mac.dir, "pushed")}' ]; then
case "$*" in
*"refs/heads/pm/branch:refs/remotes/origin/pm/branch"*) exit 1 ;;
esac
fi`,
		);

		const result = mac.land(["--merge"], { FACTORY_CHECK: "true" });

		assert.notEqual(result.status, 0, "the merge landing is refused while origin cannot be read back");
		assert.ok(existsSync(join(mac.dir, "pushed")), "the stand-in pushed and then failed");
		assert.equal(ref(mac, "pm/branch"), head, "origin did take the push");
		assert.match(`${result.stdout}${result.stderr}`, /whether the work reached pm\/branch could not be checked/, "the refusal says whether the work reached the branch could not be checked");
		assert.doesNotMatch(`${result.stdout}${result.stderr}`, /nothing was landed|nothing landed|not pushed/, "the refusal never says nothing landed or was not pushed");
		assert.match(landingNote(mac), /^refused to land: .*could not be checked/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("under the squash landing a Run whose work stands on the base under another Bead's commit is still refused as adding nothing", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		// The base already carries what the Run did, but under a landing naming
		// another Bead (fac-2, where this Run lands fac-1): not this landing's own
		// earlier landing, so the empty squash refuses as it always did.
		const main = join(mac.dir, "myrepo");
		execFileSync("git", ["-C", main, "checkout", "-q", "pm/branch"]);
		writeFileSync(join(main, "squash.txt"), "landed by the Run, refined\n");
		execFileSync("git", ["-C", main, "add", "squash.txt"]);
		execFileSync("git", ["-C", main, "commit", "-qm", "Bead fac-2, landed by Archon Run run-999"]);
		execFileSync("git", ["-C", main, "push", "-q", "origin", "pm/branch"]);
		const before = ref(mac, "pm/branch");

		const result = mac.land();

		assert.notEqual(result.status, 0, "an empty squash under another Bead's commit is refused");
		assert.match(result.stderr, /add nothing to pm\/branch/, "the refusal says the work is already there");
		assert.equal(ref(mac, "pm/branch"), before, "the destination does not move");
		assert.match(landingNote(mac), /^refused to land: .*add nothing/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a squash landing retried after its push's answer was lost and origin could not be read back goes on as landed on its earlier landing", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		// The push really lands, then fails; every read-back of the destination
		// after that fails too, as while the connection is still down.
		installGitThatLosesThePushAnswer(
			mac.dir,
			`if [ -e '${join(mac.dir, "pushed")}' ]; then
case "$*" in
*"refs/heads/pm/branch:refs/remotes/origin/pm/branch"*) exit 1 ;;
esac
fi`,
		);

		const refused = mac.land();
		assert.notEqual(refused.status, 0, "the landing is refused while origin cannot be read back");
		assert.match(`${refused.stdout}${refused.stderr}`, /whether the work reached pm\/branch could not be checked/);
		assert.doesNotMatch(`${refused.stdout}${refused.stderr}`, /nothing was landed|nothing landed|not pushed/);
		const landed = ref(mac, "pm/branch");
		assert.equal(subject(mac, "pm/branch"), "Bead fac-1, landed by Archon Run run-123", "the earlier landing naming this Run's Bead stands on the destination");

		// The connection is back: the retry adds nothing, recognises that earlier
		// landing as its own, and goes on as landed without a second commit.
		rmSync(join(mac.dir, "bin", "git"), { force: true });
		const retried = mac.land();

		assert.equal(retried.status, 0, retried.stderr || retried.stdout);
		assert.equal(ref(mac, "pm/branch"), landed, "the destination does not move again");
		assert.equal(
			execFileSync("git", ["-C", mac.remote, "rev-list", "--count", "pm/branch"], { encoding: "utf8" }).trim(),
			"2",
			"the destination still holds the one squash commit over its starting commit",
		);
		assert.equal(landingNote(mac), "squashed onto pm/branch and pushed it\n");
		assert.equal(noteIn(mac, "landed"), "yes\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("under the squash landing a landing whose title names no Bead or Epic does not count an identically titled commit on the base as its own earlier landing", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		// The base already carries what the Run did, pushed by somebody else under
		// the one title every unnamed landing shares. This landing's title names no
		// Bead or Epic, so that commit is not its own earlier landing, however
		// identical the subject: the empty squash refuses as it always did.
		const main = join(mac.dir, "myrepo");
		execFileSync("git", ["-C", main, "checkout", "-q", "pm/branch"]);
		writeFileSync(join(main, "squash.txt"), "landed by the Run, refined\n");
		execFileSync("git", ["-C", main, "add", "squash.txt"]);
		execFileSync("git", ["-C", main, "commit", "-qm", "landed by an unnamed Run"]);
		execFileSync("git", ["-C", main, "push", "-q", "origin", "pm/branch"]);
		const before = ref(mac, "pm/branch");

		const result = mac.land([], { WORKFLOW_ID: null, ARGUMENTS: null });

		assert.notEqual(result.status, 0, "an empty squash whose title names no Bead or Epic is refused");
		assert.match(result.stderr, /add nothing to pm\/branch/, "the refusal says the work is already there");
		assert.equal(ref(mac, "pm/branch"), before, "the destination does not move");
		assert.equal(noteIn(mac, "landed"), "", "no landed note is written");
		assert.match(landingNote(mac), /^refused to land: .*add nothing/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a --merge landing retried after its push's answer was lost and origin could not be read back goes on as landed where its merge commit stands below the tip", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		const head = mergeCommitInRun(mac);
		// The push really lands, then fails; every read-back of the destination
		// after that fails too, as while the connection is still down.
		installGitThatLosesThePushAnswer(
			mac.dir,
			`if [ -e '${join(mac.dir, "pushed")}' ]; then
case "$*" in
*"refs/heads/pm/branch:refs/remotes/origin/pm/branch"*) exit 1 ;;
esac
fi`,
		);

		const refused = mac.land(["--merge"], { FACTORY_CHECK: "true" });
		assert.notEqual(refused.status, 0, "the merge landing is refused while origin cannot be read back");
		assert.match(`${refused.stdout}${refused.stderr}`, /whether the work reached pm\/branch could not be checked/);
		assert.equal(ref(mac, "pm/branch"), head, "origin did take the push");

		// Another landing stands on top of the merge commit, and the connection is
		// back: the retry finds its own merge commit below the fetched tip, which
		// proves the first try landed, and goes on as landed without pushing again
		// or saying that this landing pushed it.
		const writer = join(mac.dir, "top-writer");
		execFileSync("git", ["clone", "-q", mac.remote, writer]);
		execFileSync("git", ["-C", writer, "config", "user.name", "Factory Test"]);
		execFileSync("git", ["-C", writer, "config", "user.email", "factory-test@example.invalid"]);
		execFileSync("git", ["-C", writer, "checkout", "-q", "pm/branch"]);
		writeFileSync(join(writer, "top.txt"), "another landing on top\n");
		execFileSync("git", ["-C", writer, "add", "top.txt"]);
		execFileSync("git", ["-C", writer, "commit", "-qm", "Another landing on top"]);
		execFileSync("git", ["-C", writer, "push", "-q", "origin", "pm/branch"]);
		const topped = ref(mac, "pm/branch");
		rmSync(join(mac.dir, "bin", "git"), { force: true });

		const retried = mac.land(["--merge"], { FACTORY_CHECK: "true" });

		assert.equal(retried.status, 0, retried.stderr || retried.stdout);
		assert.equal(ref(mac, "pm/branch"), topped, "the destination does not move again");
		assert.equal(
			execFileSync("git", ["-C", mac.remote, "merge-base", "--is-ancestor", head, "pm/branch"], { encoding: "utf8" }),
			"",
			"the merge commit stands below the tip",
		);
		assert.equal(landingNote(mac), "the merge already stands on pm/branch\n", "the note says the merge already stands there and never that this landing pushed it");
		assert.equal(noteIn(mac, "landed"), "yes\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a --merge landing whose merge commit already stands at the destination's tip ends as landed saying the merge already stands there", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		const head = mergeCommitInRun(mac);
		// The merge commit reached the destination without this landing ever
		// pushing it: standing at the tip is proof that it landed already.
		execFileSync("git", ["-C", mac.run, "push", "-q", "origin", "HEAD:refs/heads/pm/branch"]);
		assert.equal(ref(mac, "pm/branch"), head, "the merge commit stands at the destination's tip");

		const result = mac.land(["--merge"], { FACTORY_CHECK: "true" });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(ref(mac, "pm/branch"), head, "the destination does not move");
		assert.equal(landingNote(mac), "the merge already stands on pm/branch\n", "the note says the merge already stands there and never that this landing pushed it");
		assert.equal(noteIn(mac, "landed"), "yes\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a --merge landing that pushes its merge commit says it did", () => {
	const mac = makeMac({ profile: squashProfile, repo: "myrepo", base: "pm/branch" });

	try {
		const head = mergeCommitInRun(mac);
		assert.notEqual(ref(mac, "pm/branch"), head, "the merge commit does not stand on the destination yet");

		const result = mac.land(["--merge"], { FACTORY_CHECK: "true" });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(ref(mac, "pm/branch"), head, "this landing pushed the merge commit to the destination's tip");
		assert.equal(landingNote(mac), "merged onto pm/branch and pushed it\n");
		assert.equal(noteIn(mac, "landed"), "yes\n");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});
