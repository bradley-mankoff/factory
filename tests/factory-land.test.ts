/**
 * `factory land` (fac-as77.1.5, fac-mre8.28): an Epic lands on develop or main only after
 * the epic review approves its current branch head, recorded as the
 * `epic-review-approved:<head>` label the factory-epic-review Workflow's approval node
 * writes; no landing Ask is put to the Human for an Epic. A promotion
 * (`factory land --promote`) keeps its landing Ask on the root Bead. The seam is the
 * command, run as a PM would run it: a scratch repo with a local bare remote, the EM's
 * worktree on the Epic's branch under a temporary HOME, a stateful stand-in `bd` at the
 * Beads edge, a stand-in `herdr` that writes down each call, and the real `bin/land`
 * doing the landing by squash onto the bare remote. A promotion's landing Ask is put in
 * with the real `factory ask` and answered with the real `factory answer`, so a test
 * reads the gate back through the same state those commands wrote. Nothing here looks
 * inside bin/factory.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { copyOf, putStandInBd } from "./fixtures/copy-template.ts";
import { recordManager } from "./fixtures/factory-home.ts";
import { scratchDir } from "./fixtures/scratch.ts";

const root = join(import.meta.dirname, "..");
const factoryCommand = join(root, "bin", "factory");
const epic = "fac-9";
const epicBranch = "fac-9-epic-work";
const rootBead = "fac-0";

type BeadState = {
	id: string;
	issue_type: string;
	title: string;
	status: string;
	close_reason?: string;
	parent?: string;
	labels: Array<string>;
	comments: Array<{ text: string }>;
};

type ShownBead = Pick<BeadState, "status" | "close_reason" | "labels">;

type BeadsState = {
	beads: Array<BeadState>;
	unreadable?: Array<string>;
	waitingExtras?: Array<JsonValue>;
};

/** The JSON values a stand-in bd state file can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A guard that checks a parsed JSON object before the test reads its fields. */
function isRecord(value: unknown): value is Record<string, JsonValue> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks the stand-in bd's state file before a test edits it. */
function isBeadsState(value: unknown): value is BeadsState {
	return isRecord(value) && Array.isArray(value.beads);
}

type Mac = {
	dir: string;
	home: string;
	repo: string;
	remote: string;
	epicWorktree: string;
	herdrLog: string;
	run: (args: Array<string>, options?: { pmAgent?: string | null; env?: Record<string, string>; input?: string }) => { status: number | null; stdout: string; stderr: string };
	/** Adds a Bead under the Epic, as to-beads makes one: a task whose parent is the Epic, or another parent where one is named, carrying the labels named where given, at the status named where given. */
	addBead: (id: string, parent?: string, options?: { labels?: Array<string>; status?: string; type?: string }) => void;
	/** Closes a Bead through the stand-in bd, as a Manager settling it would. */
	closeBead: (id: string) => void;
	/** Makes bd fail to answer for one Bead's record, as a broken Beads read would. */
	makeBeadUnreadable: (id: string) => void;
	/** Adds one raw entry bd's waiting-on-human list answers, malformed ones included. */
	addWaitingExtra: (entry: JsonValue) => void;
	approveEpicReview: (head?: string, base?: string) => void;
	herdrCalls: () => Array<string>;
	/** The calls the stand-in archon received, one per line as it was handed them. */
	archonCalls: () => Array<string>;
	bead: (id: string) => ShownBead;
	/** The comments bd holds on a Bead, as texts. */
	comments: (id: string) => Array<string>;
	ghCalls: () => string;
	notice: (pane: string) => string;
	/** What the Factory's news feed holds, or "" while nothing has happened. */
	news: () => string;
	/** Adds one line to the Profile makeMac wrote, so a test names only the key it changes. */
	addProfileLine: (line: string) => void;
};

const git = (repo: string, ...args: Array<string>): string =>
	execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();

const ref = (mac: Mac, branch: string): string =>
	execFileSync("git", ["-C", mac.remote, "rev-parse", `refs/heads/${branch}`], { encoding: "utf8" }).trim();

const fileAt = (mac: Mac, branch: string, path: string): string =>
	execFileSync("git", ["-C", mac.remote, "show", `${branch}:${path}`], { encoding: "utf8" });

/**
 * The last line of `factory land`'s output, without its `factory:` prefix: the line the
 * epic review's land-epic node keeps as the landing note bin/finish reads (`tail -1`),
 * so the Notice a Project Manager gets carries only what this line carries.
 */
const lastLandingLine = (stdout: string): string => {
	const lines = stdout.split("\n").filter((line) => line.length > 0);

	return (lines.at(-1) ?? "").replace(/^factory: /, "");
};

/** The subject of a branch's tip commit on the remote. */
const subjectAt = (mac: Mac, branch: string): string =>
	execFileSync("git", ["-C", mac.remote, "log", "-1", "--format=%s", branch], { encoding: "utf8" }).trim();

/** A full-check stand-in that records each run, so a test can count the checks a move ran. */
const countingCheck = (mac: Mac) => {
	const count = join(mac.dir, "check-count.txt");
	const check = join(mac.dir, "counting-check.sh");
	writeFileSync(check, `#!/bin/sh\nprintf 'ran\\n' >> "$CHECK_COUNT"\n`, { mode: 0o755 });

	return { check, count };
};

/** How many times a counting check ran, or 0 while its file was never written. */
const checkRuns = (count: string): number =>
	(existsSync(count) ? readFileSync(count, "utf8").trim().split("\n").filter(Boolean) : []).length;

/** A clone beside the bare remote that a check can push a commit from, standing in for another writer. */
const concurrentWriter = (mac: Mac, branch: string): string => {
	const writer = join(mac.dir, `writer-${branch.replaceAll("/", "-")}`);
	execFileSync("git", ["clone", "-q", mac.remote, writer]);
	git(writer, "config", "user.name", "Factory Test");
	git(writer, "config", "user.email", "factory-test@example.invalid");
	git(writer, "checkout", "-q", branch);

	return writer;
};

/**
 * Waits until the file at the path holds every line given, then reads it: the background
 * AFTER_LAND command may still be writing after the landing has printed, so a single
 * read could see the file before the words a test is checking for have landed in it —
 * or, for a file the command creates by writing to it, in the instant between its
 * creation and its first write.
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

/** Runs the stand-in bd on a test Mac, as a Manager at the Beads edge would, failing the test on its error. */
const runBd = (mac: Mac, ...args: Array<string>): void => {
	const result = spawnSync(join(mac.dir, "bin", "bd"), args, {
		cwd: mac.repo, encoding: "utf8", env: { ...process.env, HOME: mac.home, BD_STATE: join(mac.dir, "beads.json") },
	});

	assert.equal(result.status, 0, result.stderr || result.stdout);
};

/** The date one answer comment carries, the person's or the GM's, or undefined when it is no answer comment. */
const answerDateOf = (text: string): string | undefined =>
	/^(?:The Human|The GM)'s answer, (\d{4}-\d{2}-\d{2} \d{2}:\d{2})/.exec(text)?.[1];

/** The choices one temporary Mac is made with. */
type MacOptions = { develop?: boolean; pullRequest?: boolean; strayRootLabel?: boolean; landingBranch?: string; noHerdr?: boolean; ownerPane?: boolean };

/**
 * One temporary Mac, and its folder: a repo on main (and develop, where asked), an Epic
 * branch with two commits (one per Bead, as a built Epic's branch carries) pushed to a bare
 * remote, the EM's worktree on that branch, and stand-ins for bd, herdr and archon on PATH.
 * The Profile lands by squash and names the repo, so bin/land reaches the bare remote.
 * Made once for each set of choices, and copied by `makeMac` (fac-as77.158.6).
 */
const buildMac = (options: MacOptions): string => {
	const dir = scratchDir("factory-land-epic-");
	const home = join(dir, "home");
	const bin = join(dir, "bin");
	const repo = join(dir, "repo");
	const remote = join(dir, "remote.git");
	const stateFile = join(dir, "beads.json");
	const epicWorktree = join(home, ".local", "share", "factory", "epics", "repo", epic);
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	writeFileSync(join(home, ".config", "factory", "projects"), `${repo}\n`);
	mkdirSync(bin, { recursive: true });
	mkdirSync(repo, { recursive: true });
	writeFileSync(
		join(home, ".config", "factory", "profile"),
		options.pullRequest ? `LANDING=pull-request\n` : `LANDING=squash\nPROTECTED_TARGETS="repo"\n`,
	);

	const epicBead: BeadState = {
		id: epic,
		issue_type: "epic",
		title: "Build the Epic work",
		status: "open",
		// A hand-made child of the root inherits its project-root label (fac-mre8.31):
		// the label alone does not make it the root Bead.
		labels: options.strayRootLabel ? ["project-root", `epic-branch:${epicBranch}`] : [`epic-branch:${epicBranch}`],
		comments: [],
	};

	if (options.strayRootLabel) {
		epicBead.parent = rootBead;
	}

	const rootBeadRecord: BeadState = {
		id: rootBead,
		issue_type: "epic",
		title: "repo",
		status: "open",
		labels: ["project-root"],
		comments: [],
	};

	writeFileSync(stateFile, JSON.stringify({ beads: [rootBeadRecord, epicBead] }) + "\n");

	// Beads, at the edge: the one stand-in bd the fixtures share (stand-in-bd.py), holding
	// its state in this Mac's own file, so a test reads back what factory ask, factory
	// answer and factory land wrote through it.
	putStandInBd(bin);

	// An Epic Owner pane for this Epic, in the Epic's tab, where a test asks
	// for one: the tab an Epic opened with an Owner holds both panes (fac-as77.81.6).
	const ownerPaneNoTab = options.ownerPane ? `,{"label":"eo-repo-${epic}","agent":"pi","pane_id":"w1:p8","workspace_id":"w1"}` : "";
	const ownerPaneWithTab = options.ownerPane ? `,{"label":"eo-repo-${epic}","agent":"pi","pane_id":"w1:p8","workspace_id":"w1","tab_id":"w1:t9"}` : "";

	// With noHerdr, no stand-in herdr stands in bin and the PATH below names none either,
	// and the scratch HOME holds no ~/.local/bin/herdr for bin/factory's fallback to find.
	if (!options.noHerdr) {
		writeFileSync(
			join(bin, "herdr"),
			`#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_LOG"
if [ "$1 $2" = "tab close" ] && [ "$HERDR_FAIL_TAB_CLOSE" = "1" ]; then
	printf 'herdr: tab close refused\\n' >&2
	exit 1
fi
if [ "$1 $2" = "pane close" ] && [ "$HERDR_FAIL_PANE_CLOSE" = "1" ]; then
	printf 'herdr: pane close refused\\n' >&2
	exit 1
fi
if [ "$1 $2" = "pane list" ] && [ "$HERDR_FAIL_PANE_LIST" = "1" ]; then
	printf 'herdr: pane list refused\\n' >&2
	exit 1
fi
if [ "$1 $2" = "pane list" ]; then
	if [ "$HERDR_NO_TAB_ID" = "1" ]; then
		printf '{"result":{"panes":[{"label":"pm-repo","agent":"pi","pane_id":"w1:p1","workspace_id":"w1","tab_id":"w1:t1"}${ownerPaneNoTab},{"label":"em-repo-${epic}","agent":"pi","pane_id":"w1:p9","workspace_id":"w1"}]}}\\n'
	else
		printf '{"result":{"panes":[{"label":"pm-repo","agent":"pi","pane_id":"w1:p1","workspace_id":"w1","tab_id":"w1:t1"}${ownerPaneWithTab},{"label":"em-repo-${epic}","agent":"pi","pane_id":"w1:p9","workspace_id":"w1","tab_id":"w1:t9"}]}}\\n'
	fi
fi
exit 0
`,
			{ mode: 0o755 },
		);
	}

	writeFileSync(join(bin, "archon"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "$ARCHON_LOG"\nif [ "$1 $2" = "workflow attention" ] && [ "$3" = "--json" ]; then printf '{"items":[]}\\n'; exit 0; fi\nif [ "$1 $2" = "workflow run" ]; then printf 'started\\n'; exit 0; fi\nprintf '{"ok":false}\\n'\nexit 1\n`, { mode: 0o755 });

	// GitHub, at the edge, for a pull-request landing: it records each call, opens one
	// pull request naming the branch and base it was given, answers its head from the
	// bare remote, and merges by moving the base branch there, as a squash merge would.
	writeFileSync(
		join(bin, "gh"),
		`#!/bin/sh
printf '%s\\n' "$*" >> "$GH_LOG"
command=$2
head= base= json=
while [ $# -gt 0 ]; do
	case $1 in
	--head) head=$2 && shift ;;
	--base) base=$2 && shift ;;
	--json) json=$2 && shift ;;
	esac
	shift
done
url="https://github.com/example/repo/pull/7"
branch_head() { git -C "$REMOTE" rev-parse "refs/heads/$(cat "$GH_HEAD")"; }
case $command in
create)
	printf '%s\\n' "$url" > "$GH_OPEN"
	printf '%s' "\${head##*:}" > "$GH_HEAD"
	printf '%s' "$base" > "$GH_BASE"
	printf '%s\\n' "$url"
	;;
view)
	case $json in
	url) cat "$GH_OPEN" ;;
	headRefOid) branch_head ;;
	*) exit 1 ;;
	esac
	;;
merge)
	git -C "$REMOTE" update-ref "refs/heads/$(cat "$GH_BASE")" "$(branch_head)"
	rm -f "$GH_OPEN" "$GH_HEAD" "$GH_BASE"
	;;
*) exit 1 ;;
esac
`,
		{ mode: 0o755 },
	);

	execFileSync("git", ["init", "-q", "-b", "main", repo]);
	// The scratch repo stands for a Factory project, so it carries a .beads folder as a
	// real project does: without one, `factory asks --project` treats the folder as no
	// project at all and prints nothing (fac-as77.78). The stand-in bd above holds the
	// Beads state in its own file, so the folder itself stays empty.
	mkdirSync(join(repo, ".beads"), { recursive: true });
	git(repo, "config", "user.name", "Factory Test");
	git(repo, "config", "user.email", "factory-test@example.invalid");
	writeFileSync(join(repo, "README.md"), "the starting tree\n");
	git(repo, "add", "README.md");
	git(repo, "commit", "-qm", "start");

	if (options.develop ?? true) {
		git(repo, "checkout", "-q", "-b", "develop");
		writeFileSync(join(repo, "dev.txt"), "from develop\n");
		git(repo, "add", "dev.txt");
		git(repo, "commit", "-qm", "develop work");
		git(repo, "checkout", "-q", "main");
	}

	if (options.landingBranch) {
		// The project's named landing branch: its own work on main's history, pushed
		// to the remote, named in .archon/.env below the way a project names it.
		git(repo, "checkout", "-q", "-b", options.landingBranch, "main");
		writeFileSync(join(repo, "landing.txt"), "from the landing branch\n");
		git(repo, "add", "landing.txt");
		git(repo, "commit", "-qm", "landing branch work");
		git(repo, "checkout", "-q", "main");
	}

	const base = options.develop ?? true ? "develop" : "main";
	git(repo, "checkout", "-q", "-b", epicBranch, base);
	writeFileSync(join(repo, "epic.txt"), "the Epic's work\n");
	git(repo, "add", "epic.txt");
	git(repo, "commit", "-qm", "Epic work");
	writeFileSync(join(repo, "epic-more.txt"), "the Epic's second Bead work\n");
	git(repo, "add", "epic-more.txt");
	git(repo, "commit", "-qm", "Epic work, second Bead");
	git(repo, "checkout", "-q", "main");
	execFileSync("git", ["init", "-q", "--bare", remote]);
	// A pull-request project still pushes to the bare remote beside the repo: the
	// stand-in gh owns the GitHub address (tests/land.test.ts covers gh's naming).
	git(repo, "remote", "add", "origin", remote);
	git(repo, "push", "-q", "origin", "main", epicBranch);

	if (options.develop ?? true) {git(repo, "push", "-q", "origin", "develop");}

	if (options.landingBranch) {git(repo, "push", "-q", "origin", options.landingBranch);}

	mkdirSync(join(repo, ".archon"), { recursive: true });
	writeFileSync(
		join(repo, ".archon", ".env"),
		(options.pullRequest ? "FACTORY_PM_AGENT=pm-repo\n" : "FACTORY_PM_AGENT=pm-repo\nFACTORY_LANDING=squash\n") +
			(options.landingBranch ? `FACTORY_LANDING_BRANCH=${options.landingBranch}\n` : ""),
	);

	mkdirSync(join(epicWorktree, ".."), { recursive: true });
	git(repo, "worktree", "add", "-q", epicWorktree, epicBranch);

	// The login shell a gate answer asks for its PATH (fac-mre8.40), stood in at the edge:
	// it runs the -c question factory asks with the caller's PATH unchanged, so adopting
	// the person's PATH is a no-op. Without this every answer test would depend on the real
	// login shell of the Mac the tests run on, whose startup files rewrite PATH.
	writeFileSync(join(bin, "login-shell"), `#!/bin/sh\nfor last; do :; done\nexec /bin/sh -c "$last"\n`, { mode: 0o755 });

	return dir;
};

/** What a test asks of the Mac in one folder. */
const finishMac = (dir: string, options: MacOptions): Mac => {
	const home = join(dir, "home");
	const bin = join(dir, "bin");
	const repo = join(dir, "repo");
	const remote = join(dir, "remote.git");
	const herdrLog = join(dir, "herdr.log");
	const stateFile = join(dir, "beads.json");
	const epicWorktree = join(home, ".local", "share", "factory", "epics", "repo", epic);
	const inherited: NodeJS.ProcessEnv = { ...process.env };

	for (const key of Object.keys(inherited)) {
		if (key.startsWith("HERDR_")) {delete inherited[key];}
	}

	delete inherited.WORKFLOW_ID;
	delete inherited.ARGUMENTS;
	delete inherited.ARTIFACTS_DIR;
	delete inherited.ADOPTED_RUN_DIR;
	delete inherited.FACTORY_LANDING;

	const env: NodeJS.ProcessEnv = {
		...inherited,
		HOME: home,
		// A Mac with no herdr: only the stand-in bin, node's own folder (so a stand-in
		// still runs) and the system folders, none of which holds a herdr.
		PATH: options.noHerdr ? `${bin}:${dirname(process.execPath)}:/usr/bin:/bin` : `${bin}:${process.env.PATH ?? ""}`,
		SHELL: join(bin, "login-shell"),
		BD_STATE: stateFile,
		HERDR_LOG: herdrLog,
		ARCHON_LOG: join(dir, "archon.log"),
		FACTORY_PM_AGENT: "pm-repo",
		FACTORY_CHECK: "true",
		GH_LOG: join(dir, "gh.log"),
		GH_OPEN: join(dir, "gh-open"),
		GH_HEAD: join(dir, "gh-head"),
		GH_BASE: join(dir, "gh-base"),
		REMOTE: remote,
		FACTORY_LAND_HEAD_DELAY: "0",
		TZ: "UTC",
	};

	const run = (args: Array<string>, runOptions: { pmAgent?: string | null; env?: Record<string, string>; input?: string } = {}) => {
		const childEnv = { ...env };

		if (runOptions.pmAgent === null) {delete childEnv.FACTORY_PM_AGENT;}
		else if (runOptions.pmAgent) {childEnv.FACTORY_PM_AGENT = runOptions.pmAgent;}

		if (runOptions.env) {Object.assign(childEnv, runOptions.env);}

		const result = spawnSync(factoryCommand, args, { cwd: repo, encoding: "utf8", env: childEnv, input: runOptions.input });

		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	};

	// The epic review's approval, as its Workflow's approval node writes it: a label
	// naming the Epic branch head both reviews approved, and the landing-used mark
	// of an earlier landing taken off, as a fresh landing Ask takes it off. Where a
	// base is named, the second label naming the head and base branch together
	// (`epic-review-approved-on:<base>:<head>`) stands beside it, as approve-epic
	// writes both in one ending.
	const approveEpicReview = (head?: string, base?: string): void => {
		const approvedHead = head ?? execFileSync("git", ["-C", epicWorktree, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();

		editState((state) => {
			const bead = state.beads.find((each) => each.id === epic);
			assert.ok(bead, "the Epic stands in the stand-in bd");
			bead.labels = bead.labels.filter((label) => label !== "landing-used");

			for (const label of [`epic-review-approved:${approvedHead}`, ...(base === undefined ? [] : [`epic-review-approved-on:${base}:${approvedHead}`])]) {
				if (!bead.labels.includes(label)) {bead.labels.push(label);}
			}
		});
	};

	// What the stand-in bd holds, read from its store file as `editState` below writes
	// it: a cheaper read than asking the stand-in per assertion (fac-as77.158.6), and the
	// same store the production commands wrote through the stand-in.
	const readState = (): BeadsState => {
		const parsed: unknown = JSON.parse(readFileSync(stateFile, "utf8"));

		if (!isBeadsState(parsed)) {
			throw new Error("the stand-in bd holds no readable state");
		}

		return parsed;
	};

	const comments = (id: string): Array<string> => {
		const found = readState().beads.find((each) => each.id === id);
		assert.ok(found, `bd comments ${id} answers with the Bead standing`);

		return found.comments.map((row) => row.text);
	};

	const bead = (id: string): ShownBead => {
		const found = readState().beads.find((each) => each.id === id);
		assert.ok(found, `bd show ${id} answers one Bead`);

		return { status: found.status, close_reason: found.close_reason, labels: found.labels };
	};

	const editState = (mutate: (state: BeadsState) => void): void => {
		const state = readState();

		mutate(state);
		writeFileSync(stateFile, `${JSON.stringify(state)}\n`);
	};

	const addBead = (id: string, parent: string = epic, options: { labels?: Array<string>; status?: string; type?: string } = {}): void => {
		editState((state) => {
			const bead: BeadState = { id, issue_type: options.type ?? "task", title: `${id} work`, status: options.status ?? "open", parent, labels: options.labels ?? [], comments: [] };
			const at = state.beads.findIndex((each) => each.id === id);

			if (at >= 0) {state.beads[at] = bead;}
			else {state.beads.push(bead);}
		});
	};

	const closeBead = (id: string): void => {
		const closed = spawnSync(join(bin, "bd"), ["close", id], { encoding: "utf8", env });
		assert.equal(closed.status, 0, closed.stderr);
	};

	const makeBeadUnreadable = (id: string): void => {
		editState((state) => {
			state.unreadable = [...new Set([...(state.unreadable ?? []), id])];
		});
	};

	const addWaitingExtra = (entry: JsonValue): void => {
		editState((state) => {
			state.waitingExtras = [...(state.waitingExtras ?? []), entry];
		});
	};

	const archonCalls = (): Array<string> =>
		(existsSync(join(dir, "archon.log")) ? readFileSync(join(dir, "archon.log"), "utf8") : "").split("\n").filter(Boolean);

	const herdrCalls = (): Array<string> =>
		(existsSync(herdrLog) ? readFileSync(herdrLog, "utf8") : "").split("\n").filter(Boolean);

	const ghCalls = (): string => {
		const file = join(dir, "gh.log");

		return existsSync(file) ? readFileSync(file, "utf8") : "";
	};

	const noticesFileText = (name: string): string => {
		const file = join(home, ".local", "share", "factory", "notices", name);

		return existsSync(file) ? readFileSync(file, "utf8") : "";
	};

	const notice = (pane: string): string => noticesFileText(`${pane}.md`);

	const news = (): string => {
		const feed = join(home, ".local", "share", "factory", "news.jsonl");

		return existsSync(feed) ? readFileSync(feed, "utf8") : "";
	};

	const addProfileLine = (line: string): void => {
		appendFileSync(join(home, ".config", "factory", "profile"), `${line}\n`);
	};

	return { dir, home, repo, remote, epicWorktree, herdrLog, run, approveEpicReview, herdrCalls, archonCalls, bead, ghCalls, notice, news, addProfileLine, comments, closeBead, addBead, makeBeadUnreadable, addWaitingExtra };

};

/** One temporary Mac for a test: a copy of the one these choices give. */
const makeMac = (options: MacOptions = {}): Mac => finishMac(copyOf(JSON.stringify(options), () => buildMac(options)).dir, options);

/** Where the destinations stood before a landing, and what the landing said. */
type Landing = { before: { develop: string; main: string }; result: { status: number | null; stdout: string; stderr: string } };

/** The one landing of each landed Mac this file's copies are made of, by the folder it ran in. */
const landings = new Map<string, Landing>();

/**
 * A Mac whose approved Epic `factory land` has landed, and that landing: a copy of one that ran for
 * real, because many tests read what a plain landing left or go on from it (fac-as77.158.6).
 */
const landedMac = (options: MacOptions = {}): Landing & { mac: Mac } => {
	const { dir, made } = copyOf(`landed ${JSON.stringify(options)}`, () => {
		const mac = makeMac(options);
		mac.approveEpicReview();
		const before = { develop: options.develop === false ? "" : ref(mac, "develop"), main: ref(mac, "main") };
		landings.set(mac.dir, { before, result: mac.run(["land", epic]) });

		return mac.dir;
	});

	const landing = landings.get(made);
	assert.ok(landing, "the landing this Mac is a copy of is known");
	const here = (text: string): string => text.replaceAll(made, dir);

	return { mac: finishMac(dir, options), before: landing.before, result: { ...landing.result, stdout: here(landing.result.stdout), stderr: here(landing.result.stderr) } };
};

/**
 * A copy of a Mac whose Bead fac-9.1 carries one or two answered questions, put with the real
 * `factory ask` and answered with the real `factory answer`: "the short one", then "the long one".
 */
const answeredMac = (answers: 1 | 2): Mac => finishMac(copyOf(`answered ${answers}`, () => {
	const bead = "fac-9.1";
	const mac = answers === 1 ? makeMac() : answeredMac(1);

	if (answers === 1) {mac.addBead(bead);}

	const [question, answer] = answers === 1 ? ["Which headline?", "the short one"] : ["And which lede?", "the long one"];
	assert.equal(mac.run(["ask", bead, "decision", question]).status, 0);
	assert.equal(mac.run(["answer", bead, answer], { pmAgent: null }).status, 0);

	return mac.dir;
}).dir, {});

/** Puts the landing Ask and takes the Human's answer, the way a PM and the Human do. */
const askLanding = (mac: Mac, bead: string, answer?: string, mark?: "yes" | "no"): void => {
	const asked = mac.run(["ask", bead, "landing", "Land this on the next branch?"]);
	assert.equal(asked.status, 0, asked.stderr);

	if (answer !== undefined) {
		const answered = mac.run(["answer", ...(mark ? [`--${mark}`] : []), bead, ...answer.split(" ")], { pmAgent: null });
		assert.equal(answered.status, 0, answered.stderr);
	}
};

void test("factory ask accepts the landing kind for a promotion and labels the root Bead waiting on the Human", () => {
	const mac = makeMac();

	try {
		const result = mac.run(["ask", rootBead, "landing", "Promote develop onto main?"]);

		assert.equal(result.status, 0, result.stderr);
		const asks = mac.run(["asks", "--project", mac.repo]);
		assert.equal(asks.status, 0, asks.stderr);
		assert.match(asks.stdout, new RegExp(`Ask: landing|${rootBead}.*landing`));
		assert.match(asks.stdout, /Promote develop onto main\?/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land refuses an Epic with an open Ask on itself, naming the Bead and its Ask kind, and leaves the approval unused", () => {
	// bar-kit-ssb.2 landed while a decision Ask was open on the Epic, and closing the Epic
	// took the question off every screen (2026-12-13): the landing refuses first.
	const mac = makeMac();

	try {
		assert.equal(mac.run(["ask", epic, "decision", "Which headline?"]).status, 0);
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "an Epic with an open Ask is refused");
		assert.match(result.stderr, new RegExp(epic), "the refusal names the Epic Bead");
		assert.match(result.stderr, /decision/, "the refusal names the Ask kind");
		assert.match(result.stderr, /open Ask/, "the refusal says an Ask is open");
		assert.equal(ref(mac, "develop"), before, "develop does not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");

		// The approval was left unused: once the Human answers, the same approval lands it.
		assert.equal(mac.run(["answer", epic, "the short one"], { pmAgent: null }).status, 0);
		const landed = mac.run(["land", epic]);
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.notEqual(ref(mac, "develop"), before, "the unused approval lands the Epic once the Ask is answered");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land refuses an Epic with an open Ask on a child Bead, naming the child and its Ask kind, and leaves the approval unused", () => {
	const mac = makeMac();

	try {
		mac.addBead("fac-10");
		assert.equal(mac.run(["ask", "fac-10", "grilling", "--round"], { input: JSON.stringify({ questions: [{ number: 1, title: "Which feed?", recommended: "The mirror" }] }) }).status, 0);
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "an Epic with an open Ask on a child is refused");
		assert.match(result.stderr, /fac-10/, "the refusal names the child Bead");
		assert.match(result.stderr, /grilling/, "the refusal names the Ask kind");
		assert.match(result.stderr, /open Ask/, "the refusal says an Ask is open");
		assert.equal(ref(mac, "develop"), before, "develop does not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");

		assert.equal(mac.run(["answer", "fac-10", "the mirror"], { pmAgent: null }).status, 0);
		// The answered child itself still stands open, which blocks the Epic's close:
		// settle it, and the same approval lands the Epic (fac-as77.70.1).
		mac.closeBead("fac-10");
		const landed = mac.run(["land", epic]);
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.notEqual(ref(mac, "develop"), before, "the unused approval lands the Epic once the Ask is answered");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land refuses when a waiting Bead's parent chain cannot be read, naming the Bead, and leaves the approval unused", () => {
	const mac = makeMac();

	try {
		mac.addBead("fac-10");
		assert.equal(mac.run(["ask", "fac-10", "decision", "Which feed?"]).status, 0);
		mac.approveEpicReview();
		mac.makeBeadUnreadable("fac-10");
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "an Epic whose waiting Bead's chain cannot be read is refused");
		assert.match(result.stderr, /fac-10 carries an open Ask/, "the refusal names the waiting Bead and its open Ask");
		assert.match(result.stderr, /could not be read/, "the refusal says the chain could not be read");
		assert.equal(ref(mac, "develop"), before, "develop does not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
		assert.equal(mac.bead(epic).labels.includes("landing-used"), false, "the approval is left unused");
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land refuses when a waiting-list entry names no Bead, and leaves the approval unused", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		mac.addWaitingExtra({ title: "mystery entry" });
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "an Epic whose waiting list holds a malformed entry is refused");
		assert.match(result.stderr, /mystery entry/, "the refusal names the malformed entry");
		assert.match(result.stderr, /could not be read/, "the refusal says the waiting list could not be read");
		assert.equal(ref(mac, "develop"), before, "develop does not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
		assert.equal(mac.bead(epic).labels.includes("landing-used"), false, "the approval is left unused");
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land lands when a waiting Bead's parent names no Bead, so the Bead is not under the Epic", () => {
	const mac = makeMac();

	try {
		mac.addBead("fac-11", "fac-ghost");
		assert.equal(mac.run(["ask", "fac-11", "decision", "Which feed?"]).status, 0);
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "develop"), before, "develop moved: bd answered naming no Bead for the parent, so the waiting Bead is not under the Epic");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land refuses an Epic the epic review has not approved, and nothing moves", () => {
	const mac = makeMac();

	try {
		const before = { develop: ref(mac, "develop"), main: ref(mac, "main") };

		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "an Epic with no epic-review approval is refused");
		assert.match(result.stderr, /review has not approved this head/);
		assert.match(result.stderr, new RegExp(epic));
		assert.equal(ref(mac, "develop"), before.develop, "develop does not move");
		assert.equal(ref(mac, "main"), before.main, "main does not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open when the gate refuses");
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");
		assert.doesNotMatch(mac.herdrCalls().join("\n"), /tab close/, "the Epic's tab is not closed");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land refuses an Epic whose only approval is an earlier head, and nothing moves", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview("0000000000000000000000000000000000000001");
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "an approval of another head is refused");
		assert.match(result.stderr, /review has not approved this head/);
		assert.equal(ref(mac, "develop"), before, "develop does not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open when the gate refuses");
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --onto lands the Epic branch on the named branch, not on develop where the project has one", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview(undefined, "main");
		const before = { develop: ref(mac, "develop"), main: ref(mac, "main") };

		const result = mac.run(["land", epic, "--onto", "main"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "main"), before.main, "main moved: the named branch is the landing target");
		assert.equal(fileAt(mac, "main", "epic.txt"), "the Epic's work\n", "the Epic's work reached main");
		assert.equal(ref(mac, "develop"), before.develop, "develop does not move");
		assert.equal(mac.bead(epic).status, "closed", "the Epic Bead is closed by the landing");
		assert.ok(!existsSync(mac.epicWorktree), "the EM's worktree is removed");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --onto refuses a branch the recorded approval did not compare against, moves nothing and leaves the approval unused", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview(undefined, "develop");
		const before = { develop: ref(mac, "develop"), main: ref(mac, "main") };

		const result = mac.run(["land", epic, "--onto", "main"]);

		assert.notEqual(result.status, 0, "an approval against develop does not land on main");
		assert.match(result.stderr, /approved fac-9 against develop, not main/, "the refusal names the compared branch and the named one");
		assert.match(result.stderr, /nothing was landed/, "the refusal says nothing was landed");
		assert.equal(ref(mac, "develop"), before.develop, "develop does not move");
		assert.equal(ref(mac, "main"), before.main, "main does not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
		assert.equal(mac.bead(epic).labels.includes("landing-used"), false, "the approval is left unused");
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --onto refuses a head the recorded approval did not review, moves nothing and leaves the approval unused", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview("0000000000000000000000000000000000000001", "develop");
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic, "--onto", "develop"]);

		assert.notEqual(result.status, 0, "an approval of another head does not land through --onto");
		assert.match(result.stderr, /against develop at head 0000000000000000000000000000000000000001, not this head/, "the refusal names the reviewed head and this one");
		assert.match(result.stderr, /nothing was landed/, "the refusal says nothing was landed");
		assert.equal(ref(mac, "develop"), before, "develop does not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
		assert.equal(mac.bead(epic).labels.includes("landing-used"), false, "the approval is left unused");
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --onto refuses a branch the Profile protects, moves nothing and leaves the approval unused", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview(undefined, "develop");
		writeFileSync(join(mac.home, ".config", "factory", "profile"), `LANDING=squash\nPROTECTED_TARGETS="repo:develop"\n`);
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic, "--onto", "develop"]);

		assert.notEqual(result.status, 0, "a protected destination is refused");
		assert.match(result.stderr, /Profile protects repo's develop/, "the refusal names the protection");
		assert.match(result.stderr, /nothing was landed/, "the refusal says nothing was landed");
		assert.equal(ref(mac, "develop"), before, "develop does not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
		assert.equal(mac.bead(epic).labels.includes("landing-used"), false, "the approval is left unused");
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land with no --onto lands on the project's landing branch when it names one", () => {
	const mac = makeMac({ landingBranch: "owner/poc" });

	try {
		mac.approveEpicReview();
		const before = { landing: ref(mac, "owner/poc"), develop: ref(mac, "develop"), main: ref(mac, "main") };

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "owner/poc"), before.landing, "the landing branch moved: it is the landing target");
		assert.equal(fileAt(mac, "owner/poc", "epic.txt"), "the Epic's work\n", "the Epic's work reached the landing branch");
		assert.equal(ref(mac, "develop"), before.develop, "develop does not move");
		assert.equal(ref(mac, "main"), before.main, "main does not move");
		assert.equal(mac.bead(epic).status, "closed", "the Epic Bead is closed by the landing");
		assert.ok(!existsSync(mac.epicWorktree), "the EM's worktree is removed");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land with no --onto refuses a landing branch the Profile protects, by name, moves nothing, and lands on it on the same approval once the Profile no longer protects it", () => {
	const mac = makeMac({ landingBranch: "owner/poc" });

	try {
		mac.approveEpicReview();
		writeFileSync(join(mac.home, ".config", "factory", "profile"), `LANDING=squash\nPROTECTED_TARGETS="repo:owner/poc"\n`);
		const before = { landing: ref(mac, "owner/poc"), develop: ref(mac, "develop"), main: ref(mac, "main") };

		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "a protected landing branch is refused");
		assert.match(result.stderr, /owner\/poc/, "the refusal names the landing branch");
		assert.match(result.stderr, /PROTECTED_TARGETS/, "the refusal names the setting that protects it");
		assert.equal(ref(mac, "owner/poc"), before.landing, "the landing branch does not move");
		assert.equal(ref(mac, "develop"), before.develop, "develop does not move");
		assert.equal(ref(mac, "main"), before.main, "main does not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
		assert.equal(mac.bead(epic).labels.includes("landing-used"), false, "the approval is left unused");
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");

		writeFileSync(join(mac.home, ".config", "factory", "profile"), `LANDING=squash\nPROTECTED_TARGETS="repo"\n`);
		const landed = mac.run(["land", epic]);
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.equal(fileAt(mac, "owner/poc", "epic.txt"), "the Epic's work\n", "the unused approval lands the Epic on the landing branch once it is unprotected");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --onto reads a recorded base branch carrying a slash whole", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview(undefined, "team/review-base");
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic, "--onto", "develop"]);

		assert.notEqual(result.status, 0, "an approval against team/review-base does not land on develop");
		assert.match(result.stderr, /approved fac-9 against team\/review-base, not develop/, "the refusal names the whole slash branch the approval compared against");
		assert.equal(ref(mac, "develop"), before, "develop does not move");
		assert.equal(mac.bead(epic).labels.includes("landing-used"), false, "the approval is left unused");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --onto refuses an Epic with no recorded approval at all, and nothing moves", () => {
	const mac = makeMac();

	try {
		const before = { develop: ref(mac, "develop"), main: ref(mac, "main") };

		const result = mac.run(["land", epic, "--onto", "main"]);

		assert.notEqual(result.status, 0, "an Epic no review approved is refused through --onto");
		assert.match(result.stderr, /review has not approved this head/);
		assert.equal(ref(mac, "develop"), before.develop, "develop does not move");
		assert.equal(ref(mac, "main"), before.main, "main does not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land ignores a landing Ask answered yes on the Epic when the epic review has not approved", () => {
	const mac = makeMac();

	try {
		askLanding(mac, epic, "yes please");
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "a landing Ask no longer lands an Epic");
		assert.match(result.stderr, /review has not approved this head/);
		assert.equal(ref(mac, "develop"), before, "develop does not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open when the gate refuses");
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a rejected promotion landing reaches the PM who asked it, not the EM", () => {
	const mac = makeMac();

	try {
		recordManager(mac.home, "pm-repo", { role: "pm", folder: mac.repo });
		askLanding(mac, rootBead, "no, the heading is wrong");

		assert.match(mac.notice("pm-repo"), /no, the heading is wrong/, "the PM's Notice file carries the Human's words");
		assert.doesNotMatch(mac.notice(`em-repo-${epic}`), /no, the heading is wrong/, "the rejection is not sent to the EM");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a yes to a later decision Ask on the root Bead does not approve a promotion whose landing Ask was answered no", () => {
	const mac = makeMac();

	try {
		askLanding(mac, rootBead, "no", "no");
		assert.equal(mac.run(["ask", rootBead, "decision", "Which heading should the page carry?"]).status, 0);
		assert.equal(mac.run(["answer", "--yes", rootBead, "yes, the short heading"], { pmAgent: null }).status, 0);
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"]);

		assert.notEqual(result.status, 0, "the promotion is refused");
		assert.match(result.stderr, /rejected/, "the refusal reads the landing Ask's own no, not the decision's yes");
		assert.equal(ref(mac, "main"), before, "main does not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing Ask covered by a later decision Ask, answered and acted on, still gives a promotion no yes", () => {
	const mac = makeMac();

	try {
		askLanding(mac, rootBead);
		assert.equal(mac.run(["ask", rootBead, "decision", "--replace", "Which heading should the page carry?"]).status, 0);
		assert.equal(mac.run(["answer", "--yes", rootBead, "yes, the short heading"], { pmAgent: null }).status, 0);
		assert.equal(mac.run(["acted", rootBead]).status, 0);
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"]);

		assert.notEqual(result.status, 0, "the promotion is refused");
		assert.match(result.stderr, /still open/, "the refusal reads the landing Ask as still open, not the decision's yes");
		assert.equal(ref(mac, "main"), before, "main does not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** What the person said about a promotion, the mark it was passed on with, and what follows. */
const promotionAnswers = [
	{ words: "yes", then: "moves" },
	{ words: "No.", then: "rejected" },
	{ words: "sounds good, ship it", mark: "yes", then: "moves" },
	{ words: "yes, but rework the heading first", mark: "no", then: "rejected" },
	{ words: "sounds good, ship it", then: "asked again" },
] as const;

for (const { words, then, ...given } of promotionAnswers) {
	const mark = "mark" in given ? given.mark : undefined;
	void test(`a promotion answered '${words}', marked ${mark ?? "neither"}: ${then}`, () => {
		const { mac, result: landed } = landedMac();

		try {
			assert.equal(landed.status, 0, landed.stderr || landed.stdout);
			askLanding(mac, rootBead, words, mark);
			const before = ref(mac, "main");

			const result = mac.run(["land", "--promote"]);

			if (then === "moves") {
				assert.equal(result.status, 0, result.stderr);
				assert.equal(fileAt(mac, "main", "epic.txt"), "the Epic's work\n", "the Epic's work reached main");
			} else {
				assert.notEqual(result.status, 0);
				assert.match(result.stderr, then === "rejected" ? /rejected/ : /neither a yes nor a no.*ask again/s);
				assert.equal(ref(mac, "main"), before, "main does not move");
			}
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	});
}

void test("an epic-review approval is used once: landing again on the same approval is refused", () => {
	const { mac, result: landed } = landedMac();

	try {
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "the same approval does not land twice");
		assert.match(result.stderr, /already used/);
		assert.equal(ref(mac, "develop"), before, "develop does not move again");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a fresh epic review approving a new head lands an Epic again after its first landing", () => {
	const { mac, result: landed } = landedMac();

	try {
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);

		// The Epic branch gains a new commit after the landing: its worktree stands on
		// the branch again, reset onto the develop the landing moved to, with one more
		// commit on top, and a fresh epic review approves that new head.
		git(mac.repo, "worktree", "add", "-q", mac.epicWorktree, epicBranch);
		git(mac.epicWorktree, "fetch", "-q", "origin");
		git(mac.epicWorktree, "reset", "--hard", "-q", "origin/develop");
		writeFileSync(join(mac.epicWorktree, "epic-again.txt"), "more Epic work\n");
		git(mac.epicWorktree, "add", "epic-again.txt");
		git(mac.epicWorktree, "commit", "-qm", "more Epic work");
		// Pushed, as a reviewed Epic's branch is: bin/epic-ready now refuses a landing
		// whose Epic branch tips differ, unpushed commits included (fac-as77.75). The
		// branch was reset onto the develop the first landing moved to above, so the
		// push force-updates origin's copy of this scratch branch to that new head.
		git(mac.epicWorktree, "push", "-qf", "origin", epicBranch);
		mac.approveEpicReview();

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(fileAt(mac, "develop", "epic-again.txt"), "more Epic work\n", "the new head's work reached develop");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("with the epic review's approval of its head, factory land lands the Epic branch on develop, closes the Epic tab and removes its worktree", () => {
	const { mac, before, result } = landedMac();

	try {
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "develop"), before.develop, "develop moved");
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n", "the Epic's work reached develop");
		assert.equal(ref(mac, "main"), before.main, "main does not move");
		assert.ok(
			mac.herdrCalls().some((call) => call.startsWith("tab close")),
			"herdr is asked to close the Epic's tab",
		);
		assert.ok(!existsSync(mac.epicWorktree), "the EM's worktree is removed");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/**
 * What every kept-worktree landing shares, whatever the worktree held: develop moved, the
 * output names the worktree it kept, the Epic Bead is closed with the landing as its reason,
 * and herdr is still asked to close the Epic's tab. Each kept-worktree test then checks only
 * what its own worktree held and that the output names it.
 */
function assertKeptWorktreeLanding(mac: Mac, result: ReturnType<Mac["run"]>, developBefore: string): void {
	assert.equal(result.status, 0, result.stderr || result.stdout);
	assert.notEqual(ref(mac, "develop"), developBefore, "develop moved: the Epic branch landed");
	assert.ok(result.stdout.includes(mac.epicWorktree), "the output names the worktree it kept");
	assert.equal(mac.bead(epic).status, "closed", "the Epic Bead is still closed by the landing");
	assert.match(mac.bead(epic).close_reason ?? "", /squashed onto develop and pushed it/, "the Epic is closed with the landing as its reason");
	assert.ok(
		mac.herdrCalls().some((call) => call.startsWith("tab close")),
		"herdr is still asked to close the Epic's tab",
	);
}

void test("a destination rewound during the squash check fails the landing and leaves the Epic's approval unused", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		const ancestor = git(mac.repo, "rev-parse", "develop~1");
		const check = join(mac.dir, "check.sh");
		writeFileSync(check, `#!/bin/sh\ngit -C "$REMOTE" update-ref refs/heads/develop "$REWIND_TO"\n`, { mode: 0o755 });

		const result = mac.run(["land", epic], { env: { FACTORY_CHECK: check, REWIND_TO: ancestor } });

		assert.notEqual(result.status, 0, "the landing is refused when develop was rewound");
		assert.equal(ref(mac, "develop"), ancestor, "develop stays rewound");
		assert.ok(!mac.bead(epic).labels.includes("landing-used"), "the approval stays unused");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an approved Epic whose destination moved on during the check lands on the newer tip and marks its approval used", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		const writer = concurrentWriter(mac, "develop");
		const moved = join(mac.dir, "moved");
		const check = join(mac.dir, "check.sh");
		writeFileSync(
			check,
			`#!/bin/sh\nif [ ! -e "$MOVED" ]; then\n\t: > "$MOVED"\n\techo moved >> "$WRITER/mover.txt"\n\tgit -C "$WRITER" add mover.txt\n\tgit -C "$WRITER" commit -q -m "Another push moved the destination"\n\tgit -C "$WRITER" push -q origin develop\nfi\n`,
			{ mode: 0o755 },
		);

		const result = mac.run(["land", epic], { env: { FACTORY_CHECK: check, MOVED: moved, WRITER: writer } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(mac.bead(epic).labels.includes("landing-used"), "the approval is marked used after the push succeeded");
		assert.equal(fileAt(mac, "develop", "mover.txt"), "moved\n", "the newer tip's work is still there");
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n", "the Epic landed on top of it");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an approved Epic whose destination keeps moving during the check fails the landing and leaves the Epic's approval unused", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		const writer = concurrentWriter(mac, "develop");
		const check = join(mac.dir, "check.sh");
		writeFileSync(
			check,
			`#!/bin/sh\ngit -C "$WRITER" pull -q --rebase origin develop\necho moved >> "$WRITER/mover.txt"\ngit -C "$WRITER" add mover.txt\ngit -C "$WRITER" commit -q -m "Another push moved the destination"\ngit -C "$WRITER" push -q origin develop\n`,
			{ mode: 0o755 },
		);

		const result = mac.run(["land", epic], { env: { FACTORY_CHECK: check, WRITER: writer } });

		assert.notEqual(result.status, 0, "the landing fails when develop keeps moving");
		const writerTip = git(writer, "rev-parse", "HEAD");
		assert.equal(ref(mac, "develop"), writerTip, "develop stays at the other writer's tip");
		assert.ok(!mac.bead(epic).labels.includes("landing-used"), "the approval stays unused");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land keeps the EM's worktree when it holds an untracked file, names it, and still closes the Epic and its tab", () => {
	const mac = makeMac();

	try {
		writeFileSync(join(mac.epicWorktree, "notes.txt"), "the EM's notes\n");
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assertKeptWorktreeLanding(mac, result, before);
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n", "the Epic's work reached develop");
		assert.ok(existsSync(join(mac.epicWorktree, "notes.txt")), "the untracked file still stands in the kept worktree");
		assert.match(result.stdout, /untracked file notes\.txt/, "the output names the untracked file the worktree holds");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land refuses an Epic branch holding a commit origin does not have, and the EM's worktree stands with its commit", () => {
	// The kept-worktree landing this test used to prove is now stopped earlier, at
	// the gate that reads before any branch moves: bin/epic-ready fails when the
	// Epic branch's local and origin tips differ (fac-as77.75), so an unpushed
	// commit is pushed first and reviewed, never landed holding work origin lacks.
	const mac = makeMac();

	try {
		writeFileSync(join(mac.epicWorktree, "epic-extra.txt"), "the unpushed commit's work\n");
		git(mac.epicWorktree, "add", "epic-extra.txt");
		git(mac.epicWorktree, "commit", "-qm", "Epic work, unpushed");
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "the unpushed Epic branch does not land");
		assert.match(result.stderr, /push or pull/, "the refusal says to make the Epic branch's two tips match");
		assert.equal(ref(mac, "develop"), before, "develop does not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
		assert.ok(existsSync(join(mac.epicWorktree, "epic-extra.txt")), "the EM's worktree is kept with its commit");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land keeps the EM's worktree when it holds an uncommitted change, names it, and still closes the Epic and its tab", () => {
	const mac = makeMac();

	try {
		writeFileSync(join(mac.epicWorktree, "epic.txt"), "the EM's unsaved edit\n");
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assertKeptWorktreeLanding(mac, result, before);
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n", "the landed work reached develop without the unsaved edit");
		assert.equal(readFileSync(join(mac.epicWorktree, "epic.txt"), "utf8"), "the EM's unsaved edit\n", "the unsaved edit still stands in the kept worktree");
		assert.match(result.stdout, /uncommitted change to epic\.txt/, "the output names the uncommitted change the worktree holds");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("with the epic review's approval on a project with no develop, factory land lands the Epic branch on main", () => {
	const { mac, before: { main: before }, result } = landedMac({ develop: false });

	try {
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "main"), before, "main moved");
		assert.equal(fileAt(mac, "main", "epic.txt"), "the Epic's work\n", "the Epic's work reached main");
		assert.ok(!existsSync(mac.epicWorktree), "the EM's worktree is removed");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("with the epic review's approval, factory land lands the Epic branch by pull request where the project lands that way", () => {
	const { mac, before: { develop: before }, result } = landedMac({ pullRequest: true });

	try {
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(mac.ghCalls(), /pr create --base develop /, "a pull request into develop is opened");
		assert.match(mac.ghCalls(), /pr merge --squash --subject Epic fac-9: Build the Epic work, landed by factory land https:\/\/github\.com\/example\/repo\/pull\/7/, "it is squash-merged, with the Epic's title as the merge subject");
		assert.notEqual(ref(mac, "develop"), before, "develop moved");
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n", "the Epic's work reached develop");
		assert.ok(!existsSync(mac.epicWorktree), "the EM's worktree is removed");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land lands on the last landing branch the project's file names, whatever form its hand-written line has", () => {
	const mac = makeMac({ landingBranch: "owner/poc" });

	try {
		writeFileSync(
			join(mac.repo, ".archon", ".env"),
			"FACTORY_PM_AGENT=pm-repo\nFACTORY_LANDING_BRANCH=main\n  export FACTORY_LANDING_BRANCH=owner/poc # until the proof is done\n",
		);
		mac.approveEpicReview();
		const [main, before] = [ref(mac, "main"), ref(mac, "owner/poc")];

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "owner/poc"), before, "the branch the last line names moved");
		assert.equal(ref(mac, "main"), main, "the branch the earlier line names did not");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land started with an old FACTORY_LANDING in its environment lands by the changed value in the project's file", () => {
	const mac = makeMac();

	try {
		// This Mac lands by squash, and the shell carries squash from when the pane
		// started; the project has since changed its own landing to pull-request.
		writeFileSync(join(mac.repo, ".archon", ".env"), "FACTORY_PM_AGENT=pm-repo\nFACTORY_LANDING=pull-request\n");
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic], { env: { FACTORY_LANDING: "squash" } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(mac.ghCalls(), /pr create --base develop /, "a pull request into develop is opened, by the value in the project's file");
		assert.notEqual(ref(mac, "develop"), before, "develop moved");
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n", "the Epic's work reached develop");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land started with an old FACTORY_LANDING in its environment lands by this Mac's value once the project's own is taken away", () => {
	const mac = makeMac();

	try {
		// The project named pull-request when the shell took its copy, and has since
		// taken that value away; this Mac lands by squash.
		writeFileSync(join(mac.repo, ".archon", ".env"), "FACTORY_PM_AGENT=pm-repo\n");
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic], { env: { FACTORY_LANDING: "pull-request" } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(mac.ghCalls(), "", "no pull request is opened, by this Mac's value");
		assert.notEqual(ref(mac, "develop"), before, "develop moved");
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n", "the Epic's work reached develop");
		assert.equal(subjectAt(mac, "develop"), "Epic fac-9: Build the Epic work, landed by factory land", "the squash commit titles the landing");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land still closes the Epic and marks its approval used when origin refuses to delete the merged Epic branch", () => {
	// The merge already happened when the branch delete is refused: the Epic is closed with
	// the landing as its reason and the approval is marked used, as a landing that deleted
	// its branch cleanly would leave them (fac-as77.77).
	const mac = makeMac({ pullRequest: true });

	try {
		// The remote at the edge refuses a branch deletion, while ordinary pushes and the
		// stand-in gh's merge on the bare remote go through.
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
		mac.approveEpicReview();
		const before = ref(mac, "develop");
		const branchHead = ref(mac, epicBranch);

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "develop"), before, "develop moved: the Epic branch landed by pull request");
		assert.equal(mac.bead(epic).status, "closed", "the Epic Bead is closed by the landing");
		assert.match(mac.bead(epic).close_reason ?? "", /merged pull request https:\/\/github\.com\/example\/repo\/pull\/7 into develop/, "the Epic is closed with the landing as its reason");
		assert.ok(mac.bead(epic).labels.includes("landing-used"), "the approval is marked used");
		assert.match(result.stdout, /The merged branch fac-9-epic-work was left on origin because deleting it failed: remote: branch deletion refused by the test remote\./, "the landing names the branch left on origin and git's own reason");
		const lastLine = lastLandingLine(result.stdout);
		assert.match(lastLine, /merged pull request https:\/\/github\.com\/example\/repo\/pull\/7 into develop/, "the last line names the landing's reason, the pull request");
		assert.match(lastLine, /closed the Epic Bead/, "the last line names the outcome");
		assert.match(lastLine, /the merged branch fac-9-epic-work was left on origin because deleting it failed: remote: branch deletion refused by the test remote/, "the last line carries the branch left on origin and git's reason, as the Notice will");
		assert.match(lastLine, /left for the Manager that started the review/, "the last line names the branch delete as left for the Manager that started the review");
		assert.equal(ref(mac, epicBranch), branchHead, "the merged branch still stands on origin");
		assert.ok(!existsSync(mac.epicWorktree), "the EM's worktree is removed");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land still closes the Epic tab, removes its clean worktree and marks the approval used when closing the Epic Bead fails, naming the close as left", () => {
	// The landing happened, so a failed Epic close is a step left for the Manager that started the review,
	// never a reason to skip the tab, the worktree or the approval's used mark (fac-as77.77).
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic], { env: { BD_FAIL_CLOSE: epic } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "develop"), before, "develop moved: the Epic branch landed");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stands open because bd refused its close");
		assert.ok(mac.bead(epic).labels.includes("landing-used"), "the approval is marked used");
		assert.ok(mac.herdrCalls().some((call) => call.startsWith("tab close")), "herdr is asked to close the Epic's tab");
		assert.ok(!existsSync(mac.epicWorktree), "the clean EM worktree is removed");
		assert.match(result.stdout, /closing the Epic Bead fac-9 failed/, "the output names the close as the step that failed");
		assert.match(result.stdout, /left for the Manager that started the review/, "the output names the failed close as left for the Manager that started the review");
		const lastLine = lastLandingLine(result.stdout);
		assert.match(lastLine, /squashed onto develop and pushed it/, "the last line names the landing's reason");
		assert.match(lastLine, /left the Epic Bead fac-9 open/, "the last line names the outcome");
		assert.match(lastLine, /closing the Epic Bead fac-9 failed/, "the last line names the close as left");
		assert.match(lastLine, /left for the Manager that started the review/, "the last line names the failed close as left for the Manager that started the review");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land's last line names every step bd refused together, the approval's used mark and the Epic close, with the landing's reason", () => {
	// bd down after the landing refuses both the approval's used mark and the Epic close:
	// the one last line the land-epic node keeps must name both left steps, not only the
	// last one it happened to print, or the Notice hides that the approval stands unused.
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic], { env: { BD_FAIL_LABEL: "landing-used", BD_FAIL_CLOSE: epic } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "develop"), before, "develop moved: the Epic branch landed");
		assert.equal(mac.bead(epic).labels.includes("landing-used"), false, "the approval was never marked used");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stands open because bd refused its close");
		assert.ok(mac.herdrCalls().some((call) => call.startsWith("tab close")), "herdr is asked to close the Epic's tab");
		assert.ok(!existsSync(mac.epicWorktree), "the clean EM worktree is removed");
		const lastLine = lastLandingLine(result.stdout);
		assert.match(lastLine, /squashed onto develop and pushed it/, "the last line names the landing's reason");
		assert.match(lastLine, /left the Epic Bead fac-9 open/, "the last line names the outcome");
		assert.match(lastLine, /marking fac-9's epic review approval used failed/, "the last line names the approval's used mark as left");
		assert.match(lastLine, /closing the Epic Bead fac-9 failed/, "the last line names the close as left");
		assert.match(lastLine, /left for the Manager that started the review/, "the last line names both steps as left for the Manager that started the review");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land names a failed Epic tab close in its last line as a step left for the Manager that started the review", () => {
	// herdr refuses the tab close after a landing that happened: the tab stands open, so
	// closing it is a step left, named in the last line the land-epic node keeps for the
	// Notice, and the landing still ends well (fac-as77.77.2).
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic], { env: { HERDR_FAIL_TAB_CLOSE: "1" } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "develop"), before, "develop moved: the Epic branch landed");
		assert.equal(mac.bead(epic).status, "closed", "the Epic Bead is closed by the landing");
		assert.ok(mac.bead(epic).labels.includes("landing-used"), "the approval is marked used");
		assert.ok(mac.herdrCalls().some((call) => call.startsWith("tab close w1:t9")), "herdr is asked to close the Epic's tab");
		assert.ok(!existsSync(mac.epicWorktree), "the clean EM worktree is removed");
		assert.doesNotMatch(result.stdout, /closed the Epic's tab/, "the output never claims the refused tab close closed the tab");
		const lastLine = lastLandingLine(result.stdout);
		assert.match(lastLine, /squashed onto develop and pushed it/, "the last line names the landing's reason");
		assert.match(lastLine, /closed the Epic Bead/, "the last line names the outcome");
		assert.match(lastLine, /closing the Epic's tab failed/, "the last line names the tab close as left");
		assert.match(lastLine, /left for the Manager that started the review/, "the last line names the tab close as left for the Manager that started the review");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land names a failed Epic pane close in its last line as a step left for the Manager that started the review", () => {
	// The EM's pane carries no tab id in herdr's list, so herdr is asked to close the
	// pane itself; when that close is refused the pane stands open and closing it is a
	// step left, named in the last line, as a refused tab close is (fac-as77.77.2).
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic], { env: { HERDR_NO_TAB_ID: "1", HERDR_FAIL_PANE_CLOSE: "1" } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "develop"), before, "develop moved: the Epic branch landed");
		assert.equal(mac.bead(epic).status, "closed", "the Epic Bead is closed by the landing");
		assert.ok(mac.herdrCalls().some((call) => call.startsWith("pane close w1:p9")), "herdr is asked to close the Epic's pane");
		assert.ok(!existsSync(mac.epicWorktree), "the clean EM worktree is removed");
		assert.doesNotMatch(result.stdout, /closed the Epic's pane/, "the output never claims the refused pane close closed the pane");
		const lastLine = lastLandingLine(result.stdout);
		assert.match(lastLine, /closing the Epic's tab failed/, "the last line names the pane close as left");
		assert.match(lastLine, /left for the Manager that started the review/, "the last line names the pane close as left for the Manager that started the review");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** Lands the Epic from a Mac whose one tab holds an Epic Owner and an Epic Manager, asserts the landing itself (it ends well, develop moves, the Epic closes), then hands the Mac and the result to `check` for what each test is about. */
function landEpicHeldByOwnerAndManager(env: Record<string, string>, check: (mac: Mac, result: { stdout: string }) => void): void {
	const mac = makeMac({ ownerPane: true });

	try {
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic], { env });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "develop"), before, "develop moved: the Epic branch landed");
		assert.equal(mac.bead(epic).status, "closed", "the Epic Bead is closed by the landing");
		check(mac, result);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
}

void test("factory land on an Epic whose tab holds an Epic Owner and an Epic Manager closes the tab once, both panes with it", () => {
	// An Epic opened with an Owner holds the Owner in the top pane and the Epic Manager
	// below it in one tab: landing closes that whole tab, not the Epic Manager's pane
	// alone, so no idle Owner is left behind (fac-as77.81.6).
	landEpicHeldByOwnerAndManager({}, (mac, result) => {
		assert.deepEqual(
			mac.herdrCalls().filter((call) => call.startsWith("tab close") || call.startsWith("pane close")),
			["tab close w1:t9"],
			"herdr is asked once to close the tab holding both panes, and no pane alone",
		);
		assert.match(result.stdout, /closed the Epic's tab w1:t9/, "the output names the closed tab");
		assert.ok(!existsSync(mac.epicWorktree), "the clean worktree is removed");
	});
});

void test("factory land closes both the Epic Owner's pane and the Epic Manager's pane when herdr names no tab for them", () => {
	// Neither pane carries a tab id in herdr's list, so there is no tab to close by id:
	// both panes standing in the Epic's tab are closed themselves, where closing only
	// the Epic Manager's pane would leave its Epic Owner standing (fac-as77.81.6).
	landEpicHeldByOwnerAndManager({ HERDR_NO_TAB_ID: "1" }, (mac, result) => {
		assert.deepEqual(
			new Set(mac.herdrCalls().filter((call) => call.startsWith("tab close") || call.startsWith("pane close"))),
			new Set(["pane close w1:p8", "pane close w1:p9"]),
			"herdr is asked to close the Epic Owner's pane and the Epic Manager's pane, and no tab by an id herdr never named",
		);
		assert.match(result.stdout, /closed the Epic's pane w1:p8 \(eo-repo-fac-9\)/, "the output names the Epic Owner's closed pane");
		assert.match(result.stdout, /closed the Epic's pane w1:p9 \(em-repo-fac-9\)/, "the output names the Epic Manager's closed pane");
	});
});

void test("factory land names a missing herdr in its last line as a step left for the Manager that started the review", () => {
	// No herdr stands on PATH or in the scratch HOME's bin folder: the Epic's tab
	// cannot be closed, so that step is named in the last line the land-epic node keeps
	// for the Notice, rather than in a line before it that the Notice never carries
	// (fac-as77.77.2).
	const mac = makeMac({ noHerdr: true });

	try {
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "develop"), before, "develop moved: the Epic branch landed");
		assert.equal(mac.bead(epic).status, "closed", "the Epic Bead is closed by the landing");
		assert.ok(mac.bead(epic).labels.includes("landing-used"), "the approval is marked used");
		assert.deepEqual(mac.herdrCalls(), [], "no herdr is called, because none was found");
		assert.ok(!existsSync(mac.epicWorktree), "the clean EM worktree is removed");
		assert.match(result.stdout, /no herdr was found/, "the output says no herdr was found");
		const lastLine = lastLandingLine(result.stdout);
		assert.match(lastLine, /squashed onto develop and pushed it/, "the last line names the landing's reason");
		assert.match(lastLine, /closed the Epic Bead/, "the last line names the outcome");
		assert.match(lastLine, /closing the Epic's tab failed/, "the last line names the unclosed tab as left");
		assert.match(lastLine, /left for the Manager that started the review/, "the last line names the unclosed tab as left for the Manager that started the review");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land names an unreadable herdr pane list in its last line as a step left for the Manager that started the review", () => {
	// herdr is found but its pane list cannot be read: that is not a tab already gone,
	// because herdr may hold the Epic's tab open still, so closing it is a step
	// left, named in the last line (fac-as77.77.2).
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic], { env: { HERDR_FAIL_PANE_LIST: "1" } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "develop"), before, "develop moved: the Epic branch landed");
		assert.equal(mac.bead(epic).status, "closed", "the Epic Bead is closed by the landing");
		assert.ok(mac.herdrCalls().some((call) => call.startsWith("pane list")), "herdr is asked for its panes");
		assert.ok(!existsSync(mac.epicWorktree), "the clean EM worktree is removed");
		assert.match(result.stdout, /herdr's pane list could not be read/, "the output says herdr's pane list could not be read");
		assert.doesNotMatch(result.stdout, /closed the Epic's tab/, "the output never claims a tab was closed");
		const lastLine = lastLandingLine(result.stdout);
		assert.match(lastLine, /closing the Epic's tab failed/, "the last line names the unclosed tab as left");
		assert.match(lastLine, /left for the Manager that started the review/, "the last line names the unclosed tab as left for the Manager that started the review");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land onto main still leaves its work-reached-main line when it keeps the EM worktree for unsaved work, and its last line names the kept worktree and what it holds", () => {
	// The work reached main even though the EM's worktree is kept for its untracked file:
	// that is news either way, and the last line names the kept worktree with what it holds.
	const mac = makeMac({ develop: false });

	try {
		writeFileSync(join(mac.epicWorktree, "notes.txt"), "the EM's notes\n");
		mac.approveEpicReview();
		const before = ref(mac, "main");

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "main"), before, "main moved: the Epic branch landed");
		assert.equal(mac.bead(epic).status, "closed", "the Epic Bead is closed by the landing");
		assert.ok(existsSync(join(mac.epicWorktree, "notes.txt")), "the untracked file still stands in the kept worktree");
		assert.match(mac.news(), /fac-9 landed on main/, "the work is news even though the worktree stands");
		const lastLine = lastLandingLine(result.stdout);
		assert.match(lastLine, /squashed onto main and pushed it/, "the last line names the landing's reason");
		assert.match(lastLine, /closed the Epic Bead/, "the last line names the outcome");
		assert.match(lastLine, /kept its worktree at .+, which holds untracked file notes\.txt/, "the last line names the kept worktree and what it holds");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing that happened closes the Epic Bead with the squash in its reason", () => {
	const { mac, result } = landedMac();

	try {
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const bead = mac.bead(epic);
		assert.equal(bead.status, "closed", "the Epic Bead is closed by the landing");
		assert.match(bead.close_reason ?? "", /squashed onto develop and pushed it/, "the close reason names the squash landing");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land skips the squash check when the caller names a pass record for exactly the squash tree and check command", () => {
	// The epic review's land-epic node names the pass its checks node recorded in the
	// Run's artifacts. This call names no artifacts folder, so `factory land` gives
	// bin/land an artifacts folder of its own for the landing note, and the record
	// must be handed through to that call or the joined tree is checked again there
	// (fac-as77.44.3).
	const mac = makeMac();

	try {
		const check = 'printf ran >> "$CHECK_LOG"';
		const log = join(mac.dir, "check.log");
		const runArtifacts = join(mac.dir, "run-artifacts");
		mkdirSync(runArtifacts, { recursive: true });
		const record = join(runArtifacts, "full-check-passed");

		// The record this test hands to factory land is the one bin/full-check writes,
		// produced the way a checks node produces it in the Epic worktree: the test does
		// not write the record's format itself, so it cannot pass on a record the
		// recorder never wrote (fac-as77.44.3).
		const checks = spawnSync(join(root, "bin", "full-check"), ["checks", check], {
			cwd: mac.epicWorktree,
			encoding: "utf8",
			env: { ...process.env, HOME: mac.home, ARTIFACTS_DIR: runArtifacts, CHECK_LOG: log },
		});

		assert.equal(checks.status, 0, checks.stderr || checks.stdout);
		assert.equal(existsSync(record), true, "the checks node's pass recorded the tree and command it passed");
		writeFileSync(log, "");
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic], { env: { FACTORY_CHECK: check, CHECK_LOG: log, FULL_CHECK_PASSED_FILE: record } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(existsSync(log) ? readFileSync(log, "utf8") : "", "", "the squash check did not run again on the tree the record names");
		assert.notEqual(ref(mac, "develop"), before, "develop moved: the Epic still lands");
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n");
		assert.match(mac.bead(epic).close_reason ?? "", /skipping the full check because this tree and check command already passed in this Run/, "the landing note carried to the close reason says the check was skipped for that reason");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land runs the full check on an Epic, though the project names a Bead check and the Epic lands on another Epic's branch", () => {
	const mac = makeMac({ landingBranch: "fac-99-larger" });

	try {
		const log = join(mac.dir, "check.log");
		mac.approveEpicReview(undefined, "fac-99-larger");
		mac.addBead("fac-99", "", { type: "epic", labels: ["epic-branch:fac-99-larger"] });

		const result = mac.run(["land", epic], { env: { CHECK_LOG: log, FACTORY_CHECK: 'printf full >> "$CHECK_LOG"', FACTORY_BEAD_CHECK: 'printf bead >> "$CHECK_LOG"' } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(readFileSync(log, "utf8"), "full");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land lands a base that moved forward before its fetch, checking the new joined tree", () => {
	// A base that moved before the landing fetched it is no race: the squash is built on
	// the fetched tip, so it is checked as a new joined tree and landed. The lease the push
	// carries names that fetched tip, so it passes here and refuses only a base that
	// changes after the fetch (fac-as77.118).
	const mac = makeMac();

	try {
		const base = ref(mac, "develop");
		const head = ref(mac, epicBranch);
		const reviewedTree = git(mac.epicWorktree, "rev-parse", "HEAD^{tree}");
		const check = 'git rev-parse "HEAD^{tree}" >> "$CHECK_LOG"';
		const log = join(mac.dir, "checked-tree");
		const artifacts = join(mac.dir, "artifacts");
		mkdirSync(artifacts);

		const checked = spawnSync(join(root, "bin", "full-check"), ["checks", check], {
			cwd: mac.epicWorktree,
			encoding: "utf8",
			env: { ...process.env, HOME: mac.home, ARTIFACTS_DIR: artifacts, CHECK_LOG: log },
		});

		assert.equal(checked.status, 0, checked.stderr || checked.stdout);
		assert.equal(readFileSync(log, "utf8").trim(), reviewedTree);
		mac.approveEpicReview(head, "develop");
		git(mac.repo, "checkout", "-qb", "other-writer", base);
		writeFileSync(join(mac.repo, "other.txt"), "another writer's work\n");
		git(mac.repo, "add", "other.txt");
		git(mac.repo, "commit", "-qm", "Another writer's change");
		git(mac.repo, "push", "-q", "origin", "HEAD:refs/heads/develop");
		const changed = ref(mac, "develop");
		assert.notEqual(changed, base);

		const result = mac.run(["land", epic, "--onto", "develop"], { env: {
			FACTORY_CHECK: check,
			CHECK_LOG: log,
			FULL_CHECK_PASSED_FILE: join(artifacts, "full-check-passed"),
		} });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const pushed = ref(mac, "develop");
		assert.equal(git(mac.remote, "rev-parse", `${pushed}^`), changed, "the squash sits on the base as the other writer left it");
		const pushedTree = git(mac.remote, "rev-parse", `${pushed}^{tree}`);
		assert.notEqual(pushedTree, reviewedTree, "the moved base makes a tree the review never saw");
		assert.deepEqual(readFileSync(log, "utf8").trim().split("\n"), [reviewedTree, pushedTree], "the new joined tree was checked before it was pushed");
		assert.equal(ref(mac, epicBranch), head, "the Epic branch does not move");
		assert.ok(mac.bead(epic).labels.includes("landing-used"), "the approval landed once");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land refuses a destination rewound during the check before the squash push, keeps the rewind and leaves the approval unused", () => {
	// Another writer moves the destination after the landing fetched its tip and before
	// the push: a rewind to an ancestor is a fast-forward for a plain push, which would
	// undo the rewind. The push names the fetched tip as its expected old value, so it is
	// refused instead, and the refusal comes before the approval is marked used.
	const mac = makeMac();

	try {
		const base = ref(mac, "develop");
		const older = ref(mac, "main");
		assert.notEqual(older, base);
		git(mac.remote, "merge-base", "--is-ancestor", older, base);
		mac.approveEpicReview(ref(mac, epicBranch), "develop");
		// The disposable remote models a different writer changing the destination after
		// the landing made its squash commit and before the push reads the remote ref.
		const check = 'git -C "$REMOTE" update-ref refs/heads/develop "$REWIND" "$EXPECTED_OLD"';

		const result = mac.run(["land", epic, "--onto", "develop"], { env: {
			FACTORY_CHECK: check,
			REWIND: older,
			EXPECTED_OLD: base,
		} });

		assert.notEqual(result.status, 0, "the landing is refused rather than undoing the rewind");
		assert.match(result.stderr, /develop changed after it was fetched/, "the refusal is one plain sentence naming the moved branch");
		assert.equal(ref(mac, "develop"), older, "the rewound destination stays where the other writer put it");
		assert.ok(!mac.bead(epic).labels.includes("landing-used"), "the approval is left unused");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land refused by a remote hook carries the hook's reason, not a moved base, and leaves the approval unused", () => {
	// A push origin refuses for a reason other than a moved base — here a pre-receive hook
	// declining it — is not a base that changed after its fetch: the refusal carries git's
	// own reason (the hook's remote: line) rather than blaming a branch that never moved
	// (fac-as77.118).
	const mac = makeMac();

	try {
		const base = ref(mac, "develop");
		mac.approveEpicReview(ref(mac, epicBranch), "develop");
		writeFileSync(
			join(mac.remote, "hooks", "pre-receive"),
			`#!/bin/sh
while read -r old new ref; do
	case $ref in
	refs/heads/develop) echo "squash push refused by the test remote" >&2; exit 1 ;;
	esac
done
exit 0
`,
			{ mode: 0o755 },
		);

		const result = mac.run(["land", epic, "--onto", "develop"]);

		assert.notEqual(result.status, 0, "the landing is refused when origin declines the push");
		assert.doesNotMatch(result.stderr, /changed after it was fetched/, "the refusal does not blame a base that never moved");
		assert.match(result.stderr, /squash push refused by the test remote/, "the refusal carries the remote's own reason");
		assert.equal(ref(mac, "develop"), base, "the destination stays where it stood");
		assert.ok(!mac.bead(epic).labels.includes("landing-used"), "the approval is left unused");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land refused when origin cannot be reached at the squash push carries git's reason, not a moved base, and leaves the approval unused", () => {
	// A push that cannot reach origin at all — here origin is repointed at a folder
	// that is not there after the landing fetched its tip, which the check stands in
	// for — is not a base that changed after its fetch. Git ends that output with
	// its help text ("Please make sure you have the correct access rights / and the
	// repository exists"), so the refusal carries git's first fatal line as its
	// reason, never the help text's last line and never a moved base (fac-as77.118).
	const mac = makeMac();

	try {
		const base = ref(mac, "develop");
		mac.approveEpicReview(ref(mac, epicBranch), "develop");
		const check = 'git remote set-url origin "$MISSING_ORIGIN"';

		const result = mac.run(["land", epic, "--onto", "develop"], { env: {
			FACTORY_CHECK: check,
			MISSING_ORIGIN: join(mac.dir, "no-such-remote.git"),
		} });

		assert.notEqual(result.status, 0, "the landing is refused when origin cannot be reached at the push");
		assert.doesNotMatch(result.stderr, /changed after it was fetched/, "the refusal does not blame a base that never moved");
		assert.match(result.stderr, /the squash was not pushed to develop: [^\n]*does not appear to be a git repository/, "the refusal carries git's first fatal line as its reason");
		assert.doesNotMatch(result.stderr, /the squash was not pushed to develop: and the repository exists/, "the refusal does not quote the end of git's help text");
		assert.equal(ref(mac, "develop"), base, "the destination stays where it stood");
		assert.ok(!mac.bead(epic).labels.includes("landing-used"), "the approval is left unused");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** A stand-in check that fails early, on both streams, and then prints fifty more lines: the failing line stands long before the last forty. */
const failingSquashCheck = `printf 'FAILURE the early failing test\\n'; printf 'FAILURE a stderr line\\n' >&2; i=1; while [ $i -le 50 ]; do printf 'output line %s\\n' "$i"; i=$((i+1)); done; exit 1`;

/** The path a refusal names as holding a check's whole output, read out of what the caller was shown. */
const namedSavedOutput = (shown: string): string => {
	const named = /whole output is saved at (\S+)/.exec(shown);
	assert.ok(named, "the refusal names the file holding the whole output");

	return named[1];
};

/** What the file holding a failing check's whole output must hold, for either caller. */
const assertWholeOutputKept = (path: string): void => {
	assert.ok(existsSync(path), "the file named in the refusal still exists after factory land returns");
	const saved = readFileSync(path, "utf8");
	assert.match(saved, /FAILURE the early failing test/, "the saved file holds the failure the check printed first");
	assert.match(saved, /FAILURE a stderr line/, "the saved file holds the check's error output too");
	assert.match(saved, /output line 50\n/, "the saved file holds the last line the check printed");
};

void test("factory land leaves a failing squash check's whole output in the caller's artifacts, at the path its refusal names", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		const runArtifacts = join(mac.dir, "run-artifacts");
		mkdirSync(runArtifacts, { recursive: true });
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic], { env: { FACTORY_CHECK: failingSquashCheck, ARTIFACTS_DIR: runArtifacts } });

		assert.notEqual(result.status, 0, "a failing squash check refuses the landing");
		const shown = result.stdout + result.stderr;
		assert.match(shown, /check failed on the squashed tree/, "the refusal says the check failed");
		assert.doesNotMatch(shown, /early failing test/, "the refusal shows only the squash check's last lines");
		const named = namedSavedOutput(shown);
		assert.equal(named, join(runArtifacts, "squash-check-output"), "the refusal names the file in the caller's artifacts folder, the Run's folder");
		assertWholeOutputKept(named);
		assert.equal(ref(mac, "develop"), before, "develop does not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land run by hand keeps a failing squash check's whole output at the path its refusal names", () => {
	const mac = makeMac();

	// The folder factory land keeps standing outside this test's own folder, when the
	// refusal names a file in it: the finally below removes it even when an assert fails.
	let keptFolder = "";

	try {
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		// No artifacts folder rides along on a hand run, so the folder factory land
		// gives its bin/land call is one of its own: the file its refusal names must
		// still stand there after it returns, not be removed with that folder.
		const result = mac.run(["land", epic], { env: { FACTORY_CHECK: failingSquashCheck } });

		assert.notEqual(result.status, 0, "a failing squash check refuses the landing");
		const named = namedSavedOutput(result.stdout + result.stderr);
		keptFolder = dirname(named);
		assertWholeOutputKept(named);
		assert.equal(ref(mac, "develop"), before, "develop does not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
	} finally {
		if (keptFolder) {rmSync(keptFolder, { recursive: true, force: true });}

		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land run by hand reports a failing squash check whose output is not UTF-8 and keeps the folder holding its whole output", () => {
	// A failing check can print bytes that are not UTF-8. Decoding bin/land's output
	// strictly would crash factory land on those bytes and, with the refusal never
	// recorded, delete the folder holding squash-check-output that a refused landing
	// keeps standing at the path its refusal names (fac-as77.77.2).
	const mac = makeMac();

	let keptFolder = "";

	try {
		mac.approveEpicReview();
		const before = ref(mac, "develop");
		// \377 and \376 are bytes no UTF-8 decoding accepts; printf writes them as-is.
		const invalidUtf8Check = String.raw`printf 'FAILURE \377\376 invalid bytes\n'; exit 1`;

		// No artifacts folder rides along on a hand run, so the folder holding the
		// output is one of factory land's own, removed once the landing ends unless
		// the refusal keeps it standing.
		const result = mac.run(["land", epic], { env: { FACTORY_CHECK: invalidUtf8Check } });

		assert.notEqual(result.status, 0, "a failing squash check refuses the landing");
		const shown = result.stdout + result.stderr;
		assert.match(shown, /check failed on the squashed tree/, "the refusal says the check failed, with the undecodable bytes replaced rather than crashing factory land");
		assert.doesNotMatch(shown, /UnicodeDecodeError|Traceback/, "no decoding crash is reported");
		const named = namedSavedOutput(shown);
		keptFolder = dirname(named);
		assert.ok(existsSync(named), "the file named in the refusal still exists after factory land returns, in the folder factory land kept standing");
		const saved = readFileSync(named, "utf8");
		assert.match(saved, /FAILURE/, "the saved file holds the failure the check printed");
		assert.match(saved, /invalid bytes/, "the saved file holds the words after the undecodable bytes");
		assert.equal(ref(mac, "develop"), before, "develop does not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
	} finally {
		if (keptFolder) {rmSync(keptFolder, { recursive: true, force: true });}

		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing that happened by pull request closes the Epic Bead with the pull request in its reason", () => {
	const { mac, result } = landedMac({ pullRequest: true });

	try {
		assert.equal(result.status, 0, result.stderr || result.stdout);
		const bead = mac.bead(epic);
		assert.equal(bead.status, "closed", "the Epic Bead is closed by the landing");
		assert.match(
			bead.close_reason ?? "",
			/merged pull request https:\/\/github\.com\/example\/repo\/pull\/7 into develop/,
			"the close reason names the pull request and where it merged",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land leaves an Epic open for its after-landing children, comments naming them, and still closes the Epic tab and removes its worktree", () => {
	// fac-as77.22 landed by pull request on 2026-12-12 and then stopped at bd's refusal
	// to close a parent with an open child, because the child's steps follow the landing:
	// the tab and worktree were left for the PM to remove by hand (fac-mre8.49).
	const mac = makeMac();

	try {
		mac.addBead("fac-10", epic, { labels: ["after-landing"] });
		mac.addBead("fac-11", epic, { labels: ["after-landing"] });
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "develop"), before, "develop moved: the Epic branch landed");
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n", "the Epic's work reached develop");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open for its after-landing children");
		const epicComments = mac.comments(epic).join("\n");
		assert.match(epicComments, /fac-10/, "the comment on the Epic names the first child it waits on");
		assert.match(epicComments, /fac-11/, "the comment on the Epic names the second child it waits on");
		assert.match(epicComments, /after-landing/, "the comment says the children are waited on for their after-landing steps");
		assert.ok(
			mac.herdrCalls().some((call) => call.startsWith("tab close")),
			"herdr is asked to close the Epic's tab",
		);
		assert.ok(!existsSync(mac.epicWorktree), "the EM's worktree is removed");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land refuses an Epic with a deferred child before any push or pull request, naming the child and leaving the approval unused", () => {
	// fac-mre8 landed most of its Epic in 2026-12-17 and only then failed to close
	// it over two deferred children: the ready check refuses first, by name, so no
	// branch moves and no pull request opens (fac-as77.70.1).
	const mac = makeMac({ pullRequest: true });

	try {
		mac.addBead("fac-10", epic, { status: "deferred" });
		mac.approveEpicReview();
		const before = { develop: ref(mac, "develop"), epicBranch: ref(mac, epicBranch) };

		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "an Epic with a deferred child is refused");
		assert.match(result.stderr, /fac-10/, "the refusal names the deferred child by id");
		assert.match(result.stderr, /fac-10 work/, "the refusal names the deferred child by title");
		assert.match(result.stderr, /deferred/, "the refusal names the child's status");
		assert.equal(ref(mac, "develop"), before.develop, "the landing target does not move");
		assert.equal(ref(mac, epicBranch), before.epicBranch, "the Epic branch is not pushed");
		assert.equal(mac.ghCalls(), "", "no pull request is opened");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
		assert.equal(mac.bead(epic).labels.includes("landing-used"), false, "the approval is left unused");
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an Epic's squash landing commit is titled after the Epic and the Run that landed it", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();

		const result = mac.run(["land", epic], { env: { WORKFLOW_ID: "run-999" } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(
			subjectAt(mac, "develop"),
			"Epic fac-9: Build the Epic work, landed by Archon Run run-999",
			"the squash commit names the Epic, not its first Bead",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an Epic's landing pull request and its squash merge are titled after the Epic and the Run that landed it", () => {
	const mac = makeMac({ pullRequest: true });

	try {
		mac.approveEpicReview();

		const result = mac.run(["land", epic], { env: { WORKFLOW_ID: "run-999" } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(
			mac.ghCalls(),
			/--title Epic fac-9: Build the Epic work, landed by Archon Run run-999/,
			"the pull request title names the Epic, not its first commit",
		);
		assert.match(
			mac.ghCalls(),
			/pr merge --squash --subject Epic fac-9: Build the Epic work, landed by Archon Run run-999 https:\/\/github\.com\/example\/repo\/pull\/7/,
			"the squash merge is given the Epic's title as its subject, so GitHub does not title the squash commit after the first Bead commit",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a refused landing leaves the Epic Bead open", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		// The landing itself refuses: the Profile now protects develop, which is this
		// project's landing branch, so bin/landing-branch refuses it by name and
		// nothing lands (bin/land's own protected check stands behind that).
		writeFileSync(join(mac.home, ".config", "factory", "profile"), `LANDING=squash\nPROTECTED_TARGETS="repo:develop"\n`);
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "the protected target refuses the landing");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open when the landing is refused");
		assert.equal(ref(mac, "develop"), before, "develop does not move");
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote uses its approval once: a fresh approved landing Ask promotes the next develop work", () => {
	const { mac, result } = landedMac();

	try {
		assert.equal(result.status, 0, result.stderr || result.stdout);
		askLanding(mac, rootBead, "approve", "yes");
		assert.equal(mac.run(["land", "--promote"]).status, 0);

		// develop gains new work after the promotion.
		git(mac.repo, "checkout", "-q", "develop");
		writeFileSync(join(mac.repo, "more-dev.txt"), "the next develop work\n");
		git(mac.repo, "add", "more-dev.txt");
		git(mac.repo, "commit", "-qm", "more develop work");
		git(mac.repo, "push", "-q", "origin", "develop");
		git(mac.repo, "checkout", "-q", "main");
		git(mac.repo, "pull", "-q", "origin", "main");
		const before = ref(mac, "main");

		const refused = mac.run(["land", "--promote"]);

		assert.notEqual(refused.status, 0, "the old promotion approval does not move main again");
		assert.match(refused.stderr, /already used/);
		assert.equal(ref(mac, "main"), before, "main does not move on the old approval");

		askLanding(mac, rootBead, "approve", "yes");
		const promoted = mac.run(["land", "--promote"]);

		assert.equal(promoted.status, 0, promoted.stderr || promoted.stdout);
		assert.equal(fileAt(mac, "main", "more-dev.txt"), "the next develop work\n", "the new approval promotes the new work");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote by pull request moves develop onto main and keeps develop standing", () => {
	const { mac, result: landed } = landedMac({ pullRequest: true });

	try {
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		askLanding(mac, rootBead, "approve", "yes");
		const beforeMain = ref(mac, "main");
		const beforeDevelop = ref(mac, "develop");

		const result = mac.run(["land", "--promote"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, new RegExp(epic), "the promotion names the Epic it carries");
		assert.notEqual(ref(mac, "main"), beforeMain, "main moved");
		assert.equal(fileAt(mac, "main", "epic.txt"), "the Epic's work\n", "develop's work reached main");
		assert.equal(ref(mac, "develop"), beforeDevelop, "develop still stands where the promotion left it");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote refuses without an approved landing Ask on the root Bead", () => {
	const mac = makeMac();

	try {
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"]);

		assert.notEqual(result.status, 0, "promoting without approval is refused");
		assert.match(result.stderr, /landing Ask/);
		assert.equal(ref(mac, "main"), before, "main does not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote refuses on a project with no develop, even with approval", () => {
	const mac = makeMac({ develop: false });

	try {
		askLanding(mac, rootBead, "approve", "yes");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"]);

		assert.notEqual(result.status, 0, "a project with no develop cannot promote");
		assert.match(result.stderr, /no develop/);
		assert.equal(ref(mac, "main"), before, "main does not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land lands an Epic that inherited the root Bead's project-root label", () => {
	const { mac, before: { develop: before }, result } = landedMac({ strayRootLabel: true });

	try {
		// An Epic lands on its epic review's approval now, not a landing Ask (fac-mre8.28);
		// the inherited label must still not take it for the root Bead (fac-mre8.31).
		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "develop"), before, "develop moved");
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n", "the Epic's work reached develop");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote takes its approval from the root Bead when a child Epic inherited the root Bead's label", () => {
	const { mac, result: landed } = landedMac({ strayRootLabel: true });

	try {
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		askLanding(mac, rootBead, "approve", "yes");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "main"), before, "main moved");
		assert.equal(fileAt(mac, "main", "epic.txt"), "the Epic's work\n", "develop's work reached main");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("work that reaches main is news, by a landing and by a promotion, and wakes no agent", () => {
	const { mac: direct } = landedMac({ develop: false });
	const { mac: promoted } = landedMac();

	try {
		assert.match(direct.news(), /"kind": "landed".*fac-9 landed on main \(squashed onto main and pushed it\)/);

		assert.equal(promoted.news(), "", "develop is not main");
		askLanding(promoted, rootBead, "approve", "yes");
		assert.equal(promoted.run(["land", "--promote"]).status, 0);
		assert.match(promoted.news(), /"kind": "landed".*develop/);

		for (const mac of [direct, promoted]) {assert.doesNotMatch(mac.notice("gm"), /./);}
	} finally {
		for (const mac of [direct, promoted]) {rmSync(mac.dir, { recursive: true, force: true });}
	}
});

void test("a landing whose news cannot be kept warns and has landed all the same", () => {
	const mac = makeMac({ develop: false });

	try {
		mac.approveEpicReview();
		mkdirSync(join(mac.home, ".local", "share", "factory", "news.jsonl"), { recursive: true });

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(fileAt(mac, "main", "epic.txt"), "the Epic's work\n");
		assert.match(result.stderr, /could not be kept for the catch-up/);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote ends with one last line naming the promotion's reason and a step bd refused as left", () => {
	// The promotion happened, so the approval's used mark failing is a step left, never a
	// failed promotion: the last line names the reason main moved, the outcome and that step.
	const { mac, result: landed } = landedMac();

	try {
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		askLanding(mac, rootBead, "approve", "yes");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"], { env: { BD_FAIL_LABEL: "landing-used" } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "main"), before, "main moved: develop promoted onto it");
		const lastLine = lastLandingLine(result.stdout);
		assert.match(lastLine, /promoted develop onto main for repo/, "the last line names the outcome");
		assert.match(lastLine, /moved main to develop's own commit and pushed it/, "the last line names the landing's reason");
		assert.match(lastLine, /carrying fac-9/, "the last line names the Epic the promotion carried");
		assert.match(lastLine, /marking fac-0's promotion approval used failed/, "the last line names the approval's used mark as left");
		assert.match(lastLine, /left for the Manager that started the review/, "the last line names the step as left for the Manager that started the review");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a refused landing is no news", () => {
	const mac = makeMac({ develop: false });

	try {
		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "an Epic with no epic-review approval is refused");
		assert.equal(mac.news(), "");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote moves develop onto main after its approved landing Ask, listing the Epics it carries", () => {
	const { mac, result: landed } = landedMac();

	try {
		// The Epic lands on develop first, so develop carries it.
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n");

		askLanding(mac, rootBead, "approve", "yes");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, new RegExp(epic), "the promotion names the Epic it carries");
		assert.notEqual(ref(mac, "main"), before, "main moved");
		assert.equal(fileAt(mac, "main", "epic.txt"), "the Epic's work\n", "develop's work reached main");
		assert.equal(fileAt(mac, "main", "dev.txt"), "from develop\n", "develop's own work reached main");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** Writes a script at `path` that, the first time it runs, pushes a commit to `branch` from another writer's clone, which it returns. */
const writeRivalPush = (mac: Mac, branch: string, path: string): string => {
	const writer = concurrentWriter(mac, branch);
	const moved = join(mac.dir, "rival-pushed");
	writeFileSync(
		path,
		`#!/bin/sh\n[ -e "${moved}" ] && exit 0\n: > "${moved}"\nunset $(git rev-parse --local-env-vars)\necho moved > "${writer}/mover.txt"\ngit -C "${writer}" add mover.txt\ngit -C "${writer}" commit -q -m "Another push moved ${branch}"\ngit -C "${writer}" push -q origin ${branch}\n`,
		{ mode: 0o755 },
	);

	return writer;
};

/** A Mac where main holds one commit develop lacks, as a direct push to main leaves it: the Epic landed on develop, then main gained its own commit. */
const macWithMainAheadOfDevelop = (options: { pullRequest?: boolean } = {}): Mac => {
	const mac = makeMac(options);

	mac.approveEpicReview();
	assert.equal(mac.run(["land", epic]).status, 0);
	git(mac.repo, "checkout", "-q", "main");
	writeFileSync(join(mac.repo, "main-only.txt"), "from main only\n");
	git(mac.repo, "add", "main-only.txt");
	git(mac.repo, "commit", "-qm", "main only work");
	git(mac.repo, "push", "-q", "origin", "main");
	git(mac.repo, "checkout", "-q", "develop");
	git(mac.repo, "pull", "-q", "origin", "develop");

	return mac;
};

void test("factory land --promote twice: the second move succeeds after changing a line the first changed, and main and develop name the same commit after each", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		assert.equal(mac.run(["land", epic]).status, 0);
		askLanding(mac, rootBead, "approve", "yes");

		const first = mac.run(["land", "--promote"]);

		assert.equal(first.status, 0, first.stderr || first.stdout);
		assert.equal(ref(mac, "main"), ref(mac, "develop"), "after the first move main and develop name the same commit");

		// Develop changes a line the first move carried to main.
		git(mac.repo, "checkout", "-q", "develop");
		git(mac.repo, "pull", "-q", "origin", "develop");
		writeFileSync(join(mac.repo, "epic.txt"), "the Epic's work, changed after the first move\n");
		git(mac.repo, "add", "epic.txt");
		git(mac.repo, "commit", "-qm", "change a line the first move carried");
		git(mac.repo, "push", "-q", "origin", "develop");
		git(mac.repo, "checkout", "-q", "main");
		git(mac.repo, "pull", "-q", "origin", "main");
		askLanding(mac, rootBead, "approve", "yes");

		const second = mac.run(["land", "--promote"]);

		assert.equal(second.status, 0, second.stderr || second.stdout);
		assert.equal(ref(mac, "main"), ref(mac, "develop"), "after the second move main and develop name the same commit");
		assert.equal(fileAt(mac, "main", "epic.txt"), "the Epic's work, changed after the first move\n", "the changed line reached main");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote where main holds a commit develop lacks merges main into develop, runs the full check on the merge, and moves both branches to it", () => {
	const mac = macWithMainAheadOfDevelop();

	try {
		const beforeMain = ref(mac, "main");
		const beforeDevelop = ref(mac, "develop");
		const checkedHead = join(mac.dir, "checked-head.txt");
		const check = join(mac.dir, "check.sh");
		writeFileSync(check, `#!/bin/sh\ngit rev-parse HEAD > "$CHECKED_HEAD"\n`, { mode: 0o755 });
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote"], { env: { FACTORY_CHECK: check, CHECKED_HEAD: checkedHead } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(ref(mac, "main"), ref(mac, "develop"), "main and develop name the merge together");
		const parents = git(mac.remote, "rev-list", "--parents", "-n", "1", ref(mac, "main")).split(" ").slice(1).sort();
		assert.deepEqual(parents, [beforeDevelop, beforeMain].sort(), "the merge joins the two tips it read");
		assert.equal(readFileSync(checkedHead, "utf8").trim(), ref(mac, "main"), "the full check ran on the merge");
		assert.ok(mac.bead(rootBead).labels.includes("landing-used"), "the yes is spent on the move that happened");
		assert.equal(fileAt(mac, "main", "main-only.txt"), "from main only\n", "main's own work is in the merge");
		assert.equal(fileAt(mac, "main", "epic.txt"), "the Epic's work\n", "develop's work is in the merge");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote holds the landing queues of both main and develop while it runs", () => {
	const mac = macWithMainAheadOfDevelop();

	try {
		const queues = join(mac.dir, "queues.txt");
		const check = join(mac.dir, "check.sh");
		// The check tries each branch's landing queue without waiting.
		writeFileSync(check, `#!/bin/sh\nif lockf -kt 0 "$HOME/.local/share/factory/land-queues/repo/main.lock" true 2>/dev/null; then echo main-free >> "$QUEUES"; else echo main-held >> "$QUEUES"; fi\nif lockf -kt 0 "$HOME/.local/share/factory/land-queues/repo/develop.lock" true 2>/dev/null; then echo develop-free >> "$QUEUES"; else echo develop-held >> "$QUEUES"; fi\n`, { mode: 0o755 });
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote"], { env: { FACTORY_CHECK: check, QUEUES: queues } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(readFileSync(queues, "utf8").trim().split("\n"), ["main-held", "develop-held"]);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote where the full check fails on the merge moves neither branch and leaves the yes unused", () => {
	const mac = macWithMainAheadOfDevelop();

	// The folder factory-land keeps standing outside this test's own folder, when the
	// refusal names a saved check output in it: the finally below removes it.
	let keptFolder = "";

	try {
		const beforeMain = ref(mac, "main");
		const beforeDevelop = ref(mac, "develop");
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote"], { env: { FACTORY_CHECK: "false" } });

		assert.notEqual(result.status, 0, "the promotion is refused when the check fails on the merge");
		assert.match(result.stdout + result.stderr, /check failed on the tree this promotion would push/, "the refusal names the checked tree");
		assert.equal(ref(mac, "main"), beforeMain, "main does not move");
		assert.equal(ref(mac, "develop"), beforeDevelop, "develop does not move");
		assert.ok(!mac.bead(rootBead).labels.includes("landing-used"), "the yes stays unused");

		keptFolder = dirname(namedSavedOutput(result.stdout + result.stderr));
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });

		if (keptFolder) {rmSync(keptFolder, { recursive: true, force: true });}
	}
});

void test("factory land --promote where merging main into develop conflicts moves neither branch, leaves the yes unused, and one sentence names the files", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		assert.equal(mac.run(["land", epic]).status, 0);
		git(mac.repo, "checkout", "-q", "main");
		writeFileSync(join(mac.repo, "README.md"), "from main\n");
		git(mac.repo, "add", "README.md");
		git(mac.repo, "commit", "-qm", "main changes the first line");
		git(mac.repo, "push", "-q", "origin", "main");
		git(mac.repo, "checkout", "-q", "develop");
		git(mac.repo, "pull", "-q", "origin", "develop");
		writeFileSync(join(mac.repo, "README.md"), "from develop\n");
		git(mac.repo, "add", "README.md");
		git(mac.repo, "commit", "-qm", "develop changes the first line");
		git(mac.repo, "push", "-q", "origin", "develop");
		const beforeMain = ref(mac, "main");
		const beforeDevelop = ref(mac, "develop");
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote"]);

		assert.notEqual(result.status, 0, "the promotion is refused when the merge conflicts");
		const shown = result.stdout + result.stderr;
		assert.match(shown, /conflicted in README\.md/, "one sentence names the file the merge conflicted in");
		const conflictLines = shown.split("\n").filter((line) => line.includes("conflicted in"));
		assert.equal(conflictLines.length, 1, "the files are named in one sentence");
		assert.doesNotMatch(conflictLines[0], /\w\.\s+\w/, "that line is one sentence");
		assert.equal(ref(mac, "main"), beforeMain, "main does not move");
		assert.equal(ref(mac, "develop"), beforeDevelop, "develop does not move");
		assert.ok(!mac.bead(rootBead).labels.includes("landing-used"), "the yes stays unused");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote where main moves on origin between the read and the push overwrites nothing and moves neither branch", () => {
	const mac = macWithMainAheadOfDevelop();

	try {
		const beforeDevelop = ref(mac, "develop");
		const check = join(mac.dir, "check.sh");
		const writer = writeRivalPush(mac, "main", check);
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote"], { env: { FACTORY_CHECK: check } });

		assert.notEqual(result.status, 0, "the promotion is refused when main moved meanwhile");
		assert.match(result.stdout + result.stderr, /main moved on origin/, "the refusal names the branch that moved");
		assert.equal(ref(mac, "main"), git(writer, "rev-parse", "HEAD"), "main stays where the other writer put it");
		assert.equal(ref(mac, "develop"), beforeDevelop, "develop does not move either");
		assert.ok(!mac.bead(rootBead).labels.includes("landing-used"), "the yes stays unused");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote where develop moves on origin between the read and the push overwrites nothing and moves neither branch", () => {
	const mac = macWithMainAheadOfDevelop();

	try {
		const beforeMain = ref(mac, "main");
		const check = join(mac.dir, "check.sh");
		const writer = writeRivalPush(mac, "develop", check);
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote"], { env: { FACTORY_CHECK: check } });

		assert.notEqual(result.status, 0, "the promotion is refused when develop moved meanwhile");
		assert.match(result.stdout + result.stderr, /develop moved on origin/, "the refusal names the branch that moved");
		assert.equal(ref(mac, "develop"), git(writer, "rev-parse", "HEAD"), "develop stays where the other writer put it");
		assert.equal(ref(mac, "main"), beforeMain, "main does not move either");
		assert.ok(!mac.bead(rootBead).labels.includes("landing-used"), "the yes stays unused");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote where main already holds everything develop has says there is nothing to move and leaves the yes unused", () => {
	const mac = makeMac();

	try {
		git(mac.repo, "push", "-q", "origin", "develop:main");
		const before = ref(mac, "main");
		assert.equal(before, ref(mac, "develop"), "both branches name the one commit");
		const { check, count } = countingCheck(mac);
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote"], { env: { FACTORY_CHECK: check, CHECK_COUNT: count } });

		assert.notEqual(result.status, 0, "there is nothing to move");
		assert.match(result.stdout + result.stderr, /nothing to move/, "the promotion says there is nothing to move");
		assert.equal(checkRuns(count), 0, "no check runs where the move would change no file");
		assert.equal(ref(mac, "main"), before, "main does not move");
		assert.equal(ref(mac, "develop"), before, "develop does not move");
		assert.ok(!mac.bead(rootBead).labels.includes("landing-used"), "the yes stays unused");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote where main is ahead of develop says there is nothing to move, runs no check, and leaves the yes unused", () => {
	const mac = makeMac();

	try {
		git(mac.repo, "push", "-q", "origin", "develop:main");
		git(mac.repo, "checkout", "-q", "main");
		git(mac.repo, "pull", "-q", "origin", "main");
		writeFileSync(join(mac.repo, "main-only.txt"), "from main only\n");
		git(mac.repo, "add", "main-only.txt");
		git(mac.repo, "commit", "-qm", "main only work");
		git(mac.repo, "push", "-q", "origin", "main");
		git(mac.remote, "merge-base", "--is-ancestor", "develop", "main");
		const beforeMain = ref(mac, "main");
		const beforeDevelop = ref(mac, "develop");
		const { check, count } = countingCheck(mac);
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote"], { env: { FACTORY_CHECK: check, CHECK_COUNT: count } });

		assert.notEqual(result.status, 0, "there is nothing to move");
		assert.match(result.stdout + result.stderr, /nothing to move/, "the promotion says there is nothing to move");
		assert.equal(checkRuns(count), 0, "no check runs where the move would change no file on main");
		assert.equal(ref(mac, "main"), beforeMain, "main does not move");
		assert.equal(ref(mac, "develop"), beforeDevelop, "develop does not move");
		assert.ok(!mac.bead(rootBead).labels.includes("landing-used"), "the yes stays unused");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote where main holds develop's files in a squashed commit of its own says there is nothing to move, runs no check, and leaves the yes unused", () => {
	const mac = makeMac();

	try {
		// The state an old squash promotion leaves: develop squashed onto main, so the
		// files are the same on both branches but no commit is shared.
		git(mac.repo, "checkout", "-q", "main");
		git(mac.repo, "merge", "-q", "--squash", "develop");
		git(mac.repo, "commit", "-qm", "promoted by the old squash");
		git(mac.repo, "push", "-q", "origin", "main");
		assert.notEqual(ref(mac, "main"), ref(mac, "develop"), "the branches name different commits");
		assert.equal(git(mac.remote, "rev-parse", "main^{tree}"), git(mac.remote, "rev-parse", "develop^{tree}"), "the branches hold the same files");
		const beforeMain = ref(mac, "main");
		const beforeDevelop = ref(mac, "develop");
		const { check, count } = countingCheck(mac);
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote"], { env: { FACTORY_CHECK: check, CHECK_COUNT: count } });

		assert.notEqual(result.status, 0, "there is nothing to move");
		assert.match(result.stdout + result.stderr, /nothing to move/, "the promotion says there is nothing to move");
		assert.equal(checkRuns(count), 0, "no check runs where the move would change no file on main");
		assert.equal(ref(mac, "main"), beforeMain, "main does not move");
		assert.equal(ref(mac, "develop"), beforeDevelop, "develop does not move");
		assert.ok(!mac.bead(rootBead).labels.includes("landing-used"), "the yes stays unused");
		assert.doesNotMatch(mac.news(), /Work reached main/, "no news says work reached main");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote where main simply moves to develop's own commit runs no check", () => {
	const mac = makeMac();

	try {
		const beforeDevelop = ref(mac, "develop");
		assert.notEqual(ref(mac, "main"), beforeDevelop, "main lacks what develop holds");
		const { check, count } = countingCheck(mac);
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote"], { env: { FACTORY_CHECK: check, CHECK_COUNT: count } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(checkRuns(count), 0, "no check runs where main gets the very files develop already has");
		assert.equal(ref(mac, "main"), beforeDevelop, "main moves to develop's own commit");
		assert.equal(ref(mac, "develop"), beforeDevelop, "develop does not move");
		assert.ok(mac.bead(rootBead).labels.includes("landing-used"), "the yes is spent on the move that happened");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote where main moves on origin between the read and the simple move to develop's commit overwrites nothing and moves neither branch", () => {
	const mac = makeMac();

	try {
		const beforeDevelop = ref(mac, "develop");
		// No check runs on this move, so the other writer pushes from git's pre-push hook.
		const writer = writeRivalPush(mac, "main", join(mac.repo, ".git", "hooks", "pre-push"));
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote"]);

		assert.notEqual(result.status, 0, "the promotion is refused when main moved meanwhile");
		assert.match(result.stdout + result.stderr, /main moved on origin/, "the refusal names the branch that moved");
		assert.equal(ref(mac, "main"), git(writer, "rev-parse", "HEAD"), "main stays where the other writer put it");
		assert.equal(ref(mac, "develop"), beforeDevelop, "develop does not move either");
		assert.ok(!mac.bead(rootBead).labels.includes("landing-used"), "the yes stays unused");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote refuses where the Profile protects develop, and leaves the yes unused", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		assert.equal(mac.run(["land", epic]).status, 0);
		mac.addProfileLine('PROTECTED_TARGETS="repo:develop"');
		const beforeMain = ref(mac, "main");
		const beforeDevelop = ref(mac, "develop");
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote"]);

		assert.notEqual(result.status, 0, "the protected branch refuses the promotion");
		assert.match(result.stdout + result.stderr, /protects repo's develop/, "the refusal names the protected branch");
		assert.equal(ref(mac, "main"), beforeMain, "main does not move");
		assert.equal(ref(mac, "develop"), beforeDevelop, "develop does not move");
		assert.ok(!mac.bead(rootBead).labels.includes("landing-used"), "the yes stays unused");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote in a project that lands by pull request merges and moves both branches the same way, and opens no pull request", () => {
	const mac = macWithMainAheadOfDevelop({ pullRequest: true });

	try {
		const beforeMain = ref(mac, "main");
		const beforeDevelop = ref(mac, "develop");
		const ghBefore = mac.ghCalls();
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(mac.ghCalls(), ghBefore, "the promotion opens no pull request");
		assert.equal(ref(mac, "main"), ref(mac, "develop"), "main and develop name the merge together");
		const parents = git(mac.remote, "rev-list", "--parents", "-n", "1", ref(mac, "main")).split(" ").slice(1).sort();
		assert.deepEqual(parents, [beforeDevelop, beforeMain].sort(), "the merge joins the two tips it read");
		assert.equal(fileAt(mac, "main", "main-only.txt"), "from main only\n", "main's own work is in the merge");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote fast-forwards a clean checkout standing on develop to the merge both branches moved to", () => {
	const mac = macWithMainAheadOfDevelop();

	try {
		// The main checkout stands clean on develop: the project's `.archon/.env` is
		// kept out of git the way install keeps it, so it does not dirty the checkout.
		writeFileSync(join(mac.repo, ".git", "info", "exclude"), ".archon/\n", { flag: "a" });
		assert.equal(git(mac.repo, "status", "--porcelain"), "", "the checkout standing on develop is clean");
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(ref(mac, "main"), ref(mac, "develop"), "both branches moved to the merge");
		assert.equal(git(mac.repo, "rev-parse", "HEAD"), ref(mac, "develop"), "the clean checkout on develop followed develop to the merge");
		assert.equal(readFileSync(join(mac.repo, "main-only.txt"), "utf8"), "from main only\n", "main's own work is in the checkout");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/**
 * A stand-in `scripts/release` committed on develop and pushed there, as the Factory's own
 * release script stands on both branches, so a promotion that moves main carries it onto main.
 * It writes each call, the commit and branch it ran on, the main tip on the remote at that
 * moment and any notes file it was given to the order log, and fails where RELEASE_FAIL is 1.
 * As the real script does, it refuses a branch with no upstream, so a release worktree
 * standing on a bare commit instead of origin's main is caught here as it is in life.
 */
const installReleaseScript = (mac: Mac): void => {
	git(mac.repo, "fetch", "-q", "origin");
	git(mac.repo, "checkout", "-q", "-B", "develop", "refs/remotes/origin/develop");
	mkdirSync(join(mac.repo, "scripts"), { recursive: true });
	writeFileSync(
		join(mac.repo, "scripts", "release"),
		`#!/bin/sh
printf 'release %s\\n' "$*" >> "$ORDER_LOG"
printf 'release-head %s\\n' "$(git rev-parse HEAD)" >> "$ORDER_LOG"
printf 'release-branch %s\\n' "$(git rev-parse --abbrev-ref HEAD)" >> "$ORDER_LOG"
printf 'release-main %s\\n' "$(git -C "$REMOTE" rev-parse refs/heads/main)" >> "$ORDER_LOG"
branch=$(git rev-parse --abbrev-ref HEAD)
upstream=$(git rev-parse --abbrev-ref --symbolic-full-name '@{u}' 2>/dev/null) || { printf 'release: %s has no upstream, so no release was cut\\n' "$branch" >&2; exit 1; }
if [ -n "$2" ] && [ -f "$2" ]; then printf 'release-notes-begin\\n' >> "$ORDER_LOG"; cat "$2" >> "$ORDER_LOG"; printf 'release-notes-end\\n' >> "$ORDER_LOG"; fi
if [ "$RELEASE_FAIL" = "1" ]; then printf 'release: stand-in failure\\n' >&2; exit 1; fi
printf 'released %s\\n' "$1"
`,
		{ mode: 0o755 },
	);
	git(mac.repo, "add", "scripts/release");
	git(mac.repo, "commit", "-qm", "stand-in release script");
	git(mac.repo, "push", "-q", "origin", "develop");
	git(mac.repo, "checkout", "-q", "main");
};

/** The other Mac a promotion under test brings to a release: its home and the release folder its install names. */
type Peer = { home: string; source: string };

/**
 * The other Mac, stood in at the ssh edge: a home holding an install whose version record
 * names a local release folder as its source, a `latest` file there naming the release it
 * runs, and a stand-in `factory` that writes down being told to update. The stand-in `ssh`
 * on this Mac's PATH logs each call and runs the remote command in that home over a bare
 * PATH, as a non-interactive ssh shell has, failing the update call where SSH_FAIL_UPDATE
 * is 1 and cutting a release-file send short at SSH_CUT_BYTES bytes then failing, as a
 * connection dropping mid-send does. The Profile gains the peer, as a Mac with one names it.
 */
const installPeer = (mac: Mac): Peer => {
	const home = join(mac.dir, "peer-home");
	const source = join(home, "releases");
	const factoryBin = join(home, ".local", "share", "factory", "bin");
	mkdirSync(factoryBin, { recursive: true });
	mkdirSync(source, { recursive: true });
	writeFileSync(join(home, ".local", "share", "factory", "version.json"), `${JSON.stringify({ version: "0.15.0", source })}\n`);
	writeFileSync(join(source, "latest"), "0.15.0\n");
	writeFileSync(
		join(factoryBin, "factory"),
		`#!/bin/sh
printf 'peer-update %s\\n' "$*" >> "$ORDER_LOG"
printf 'peer-update-source %s\\n' "$(ls "$PEER_SOURCE" | tr '\\n' ' ')" >> "$ORDER_LOG"
`,
		{ mode: 0o755 },
	);
	writeFileSync(
		join(mac.dir, "bin", "ssh"),
		`#!/bin/sh
printf 'ssh %s\\n' "$*" >> "$ORDER_LOG"
for last; do :; done
printf '%s\\n' "$last" >> "$SSH_LOG"
case "$last" in
*bin/factory*update*)
if [ "$SSH_FAIL_UPDATE" = "1" ]; then printf 'ssh: peer update refused\\n' >&2; exit 1; fi
;;
*".tar.gz.uploading"*)
if [ -n "$SSH_CUT_BYTES" ]; then head -c "$SSH_CUT_BYTES" | /usr/bin/env HOME="$PEER_HOME" PATH=/usr/bin:/bin /bin/sh -c "$last"; exit 255; fi
;;
esac
exec /usr/bin/env HOME="$PEER_HOME" PATH=/usr/bin:/bin /bin/sh -c "$last"
`,
		{ mode: 0o755 },
	);
	mac.addProfileLine("GM_PEER=peer-mac");

	return { home, source };
};

/** Tags `version` on the remote's main, as the newest release stands tagged there. */
const tagRelease = (mac: Mac, version = "0.15.0"): void => {
	git(mac.repo, "tag", version, ref(mac, "main"));
	git(mac.repo, "push", "-q", "origin", version);
};

/** The lines a stand-in log holds, or none where it was never written. */
const logLines = (path: string): Array<string> =>
	(existsSync(path) ? readFileSync(path, "utf8") : "").split("\n").filter(Boolean);

/** What the first line of an order log under this name says after the name, or "" where none does. */
const loggedAs = (order: Array<string>, name: string): string =>
	order.find((line) => line.startsWith(`${name} `))?.slice(name.length + 1) ?? "";

/**
 * A git stand-in at the edge: the promotion's atomic push really pushes, then reports failure, as a
 * connection dropping before git hears the answer does. `afterwards` is shell run before every other
 * call, which then passes through to the real git.
 */
const installGitThatLosesThePushAnswer = (mac: Mac, afterwards = ""): void => {
	const realGit = execFileSync("/bin/sh", ["-c", "command -v git"], { encoding: "utf8" }).trim();
	writeFileSync(
		join(mac.dir, "bin", "git"),
		`#!/bin/sh
case " $* " in
*" --atomic "*)
'${realGit}' "$@"
: > '${join(mac.dir, "pushed")}'
exit 1
;;
esac
${afterwards}
exec '${realGit}' "$@"
`,
		{ mode: 0o755 },
	);
};

/** The environment a promotion under a stand-in release script and peer runs with. */
type ReleaseEnvironment = Record<string, string>;

const releaseEnv = (mac: Mac, peer?: Peer, extra: ReleaseEnvironment = {}) => {
	const base = { ORDER_LOG: join(mac.dir, "order.log"), SSH_LOG: join(mac.dir, "ssh.log") };
	const withPeer = peer ? { ...base, PEER_HOME: peer.home, PEER_SOURCE: peer.source } : base;

	return { ...withPeer, ...extra };
};

void test("factory land --promote cuts the release from main and brings the other Mac to it, in that order", () => {
	const { mac } = landedMac();

	try {
		installReleaseScript(mac);
		const peer = installPeer(mac);
		tagRelease(mac);
		askLanding(mac, rootBead, "approve", "yes");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"], { env: releaseEnv(mac, peer) });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "main"), before, "main moved");
		const order = logLines(join(mac.dir, "order.log"));
		const releaseAt = order.findIndex((line) => line.startsWith("release "));
		const sendAt = order.findIndex((line) => line.startsWith("ssh ") && line.includes(".tar.gz.uploading"));
		const updateAt = order.findIndex((line) => line.startsWith("peer-update "));
		assert.ok(releaseAt >= 0, "the release script ran");
		assert.ok(sendAt > releaseAt, "the file was sent after the release was cut");
		assert.ok(updateAt > sendAt, "the other Mac was told to update after the file arrived");
		assert.ok(order[releaseAt].startsWith("release 0.16.0 "), "the version is the next minor after 0.15.0, and a notes file followed it");
		assert.equal(loggedAs(order, "release-main"), ref(mac, "main"), "main had already moved when the release was cut");
		assert.equal(loggedAs(order, "release-head"), ref(mac, "main"), "the release was cut from main's commit");
		const notes = order.slice(order.indexOf("release-notes-begin") + 1, order.indexOf("release-notes-end")).join("\n");
		assert.match(notes, /Build the Epic work/, "the release text lists the title of the Epic it carries");
		const archive = join(peer.source, "0.16.0.tar.gz");
		assert.ok(existsSync(archive), "the whole release file stands in the folder the other Mac's install names as its source");
		const held = execFileSync("tar", ["-tzf", archive], { encoding: "utf8" });
		assert.match(held, /epic\.txt/, "the file holds the promoted work");
		assert.match(held, /dev\.txt/, "the file holds develop's own work");
		assert.equal(readFileSync(join(peer.source, "latest"), "utf8"), "0.16.0\n", "the latest file moved to the new release");
		assert.match(lastLandingLine(result.stdout), /cut release 0\.16\.0/, "the last line names the release cut");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote --release names the release version instead of the next minor one", () => {
	const { mac } = landedMac();

	try {
		installReleaseScript(mac);
		const peer = installPeer(mac);
		tagRelease(mac);
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote", "--release", "0.20.0"], { env: releaseEnv(mac, peer) });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const order = logLines(join(mac.dir, "order.log"));
		assert.ok(order.some((line) => line.startsWith("release 0.20.0 ")), "the release script received the version the Manager named");
		assert.ok(existsSync(join(peer.source, "0.20.0.tar.gz")), "the named version's file stands on the other Mac");
		assert.equal(readFileSync(join(peer.source, "latest"), "utf8"), "0.20.0\n", "the latest file names the version that was named");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote --release refuses a version starting with a dash before anything moves", () => {
	const { mac } = landedMac();

	try {
		installReleaseScript(mac);
		tagRelease(mac);
		askLanding(mac, rootBead, "approve", "yes");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote", "--release", "-h"]);

		assert.notEqual(result.status, 0, "a dash-led version is refused");
		assert.equal(ref(mac, "main"), before, "main did not move");
		assert.ok(!mac.bead(rootBead).labels.includes("landing-used"), "the yes is unused");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote --release refuses a version whose tag already stands before main moves", () => {
	const { mac } = landedMac();

	try {
		installReleaseScript(mac);
		tagRelease(mac);
		tagRelease(mac, "0.20.0");
		askLanding(mac, rootBead, "approve", "yes");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote", "--release", "0.20.0"], { env: releaseEnv(mac) });

		assert.notEqual(result.status, 0, "an already-tagged version is refused");
		assert.match(`${result.stdout}${result.stderr}`, /already tagged/, "the refusal names the standing tag");
		assert.equal(ref(mac, "main"), before, "main did not move");
		assert.ok(!mac.bead(rootBead).labels.includes("landing-used"), "the yes is unused, so another version can be named on the same yes");
		assert.ok(!logLines(join(mac.dir, "order.log")).some((line) => line.startsWith("release ")), "no release was cut");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote refuses before main moves where no released tag gives a version to count from", () => {
	const { mac } = landedMac();

	try {
		installReleaseScript(mac);
		askLanding(mac, rootBead, "approve", "yes");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"], { env: releaseEnv(mac) });

		assert.notEqual(result.status, 0, "a release with no version is refused");
		assert.match(result.stderr, /factory land --promote --release <version>/, "the refusal names the command that gives one");
		assert.equal(ref(mac, "main"), before, "main did not move");
		assert.ok(!mac.bead(rootBead).labels.includes("landing-used"), "the yes is unused");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory release cuts nothing where origin cannot be read, whatever main and tags the repo still holds", () => {
	const { mac } = landedMac();

	try {
		installReleaseScript(mac);
		git(mac.repo, "push", "-q", "origin", "develop:main");
		git(mac.repo, "fetch", "-q", "origin");
		git(mac.repo, "remote", "set-url", "origin", join(mac.dir, "gone.git"));

		const result = mac.run(["release", "0.16.0"], { env: releaseEnv(mac) });

		assert.notEqual(result.status, 0, "the release is refused");
		assert.match(result.stderr, /origin could not be read.*run factory release 0\.16\.0 in /, "the refusal says origin was not read and names the command to run again");
		assert.deepEqual(logLines(join(mac.dir, "order.log")), [], "the release script did not run");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote cuts the release from main while the main checkout stands on develop", () => {
	const { mac } = landedMac();

	try {
		installReleaseScript(mac);
		const peer = installPeer(mac);
		tagRelease(mac);
		// The main checkout stands on develop, clean, as a Mac running develop keeps it.
		git(mac.repo, "fetch", "-q", "origin");
		git(mac.repo, "checkout", "-q", "-B", "develop", "refs/remotes/origin/develop");
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote"], { env: releaseEnv(mac, peer) });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const order = logLines(join(mac.dir, "order.log"));
		assert.equal(loggedAs(order, "release-head"), ref(mac, "main"), "the release was cut from main's commit, not from the checkout's develop");
		assert.notEqual(loggedAs(order, "release-branch"), "develop", "the release script did not run on the checkout's branch");
		assert.equal(git(mac.repo, "rev-parse", "--abbrev-ref", "HEAD"), "develop", "the main checkout still stands on develop");
		assert.ok(existsSync(join(peer.source, "0.16.0.tar.gz")), "the other Mac has the release file");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote where cutting the release fails leaves main moved and names the command that finishes the release and its delivery", () => {
	const { mac } = landedMac();

	try {
		installReleaseScript(mac);
		const peer = installPeer(mac);
		tagRelease(mac);
		askLanding(mac, rootBead, "approve", "yes");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"], { env: releaseEnv(mac, peer, { RELEASE_FAIL: "1" }) });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "main"), before, "main moved and stays moved");
		assert.equal(fileAt(mac, "main", "epic.txt"), "the Epic's work\n", "develop's work reached main");
		assert.ok(mac.bead(rootBead).labels.includes("landing-used"), "the yes is used, because the promotion happened");
		assert.ok(!mac.bead(epic).labels.includes("carried-on-develop"), "the carried Epic lost its mark");
		assert.equal(existsSync(join(peer.source, "0.16.0.tar.gz")), false, "no release file reached the other Mac");
		const lastLine = lastLandingLine(result.stdout);
		assert.match(lastLine, /cutting release 0\.16\.0 failed/, "the last line names what failed");
		assert.ok(lastLine.includes("left to do: run factory release 0.16.0 in ") && lastLine.includes("/repo, so"), "the last line names the one command that cuts the release and delivers it");

		// The command the last line names, run as the Manager runs it in the project, finishes both.
		const redone = mac.run(["release", "0.16.0"], { env: releaseEnv(mac, peer) });
		assert.equal(redone.status, 0, redone.stderr || redone.stdout);
		assert.ok(existsSync(join(peer.source, "0.16.0.tar.gz")), "the redo delivered the release file to the other Mac");
		const order = logLines(join(mac.dir, "order.log"));
		assert.ok(order.filter((line) => line.startsWith("release 0.16.0 ")).length >= 2, "the redo cut the release again");
		assert.ok(order.some((line) => line.startsWith("peer-update ")), "the redo told the other Mac to update");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote where the send to the other Mac is cut short leaves no file in its folder and names the command that finishes it", () => {
	const { mac } = landedMac();

	try {
		installReleaseScript(mac);
		const peer = installPeer(mac);
		tagRelease(mac);
		askLanding(mac, rootBead, "approve", "yes");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"], { env: releaseEnv(mac, peer, { SSH_CUT_BYTES: "200" }) });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "main"), before, "main moved and stays moved");
		assert.equal(existsSync(join(peer.source, "0.16.0.tar.gz")), false, "the cut-off file never appears in the folder under its release name, where an update there would take it whole");
		assert.equal(readFileSync(join(peer.source, "latest"), "utf8"), "0.15.0\n", "latest still names the release the other Mac runs");
		const lastLine = lastLandingLine(result.stdout);
		assert.match(lastLine, /sending release 0\.16\.0 to the other Mac at peer-mac failed/, "the last line names the failed send");
		assert.ok(lastLine.includes("left to do: run factory release 0.16.0 in ") && lastLine.includes("/repo, so"), "the last line names the one command that redoes the delivery");

		// The command the last line names, with the connection whole again, delivers the file.
		const redone = mac.run(["release", "0.16.0"], { env: releaseEnv(mac, peer) });
		assert.equal(redone.status, 0, redone.stderr || redone.stdout);
		const archive = join(peer.source, "0.16.0.tar.gz");
		assert.match(execFileSync("tar", ["-tzf", archive], { encoding: "utf8" }), /epic\.txt/, "the redone delivery is whole");
		assert.equal(readFileSync(join(peer.source, "latest"), "utf8"), "0.16.0\n", "latest moved only once the whole file stood there");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory release under another version after a failed promotion names the Epics that promotion carried", () => {
	const { mac } = landedMac();

	try {
		installReleaseScript(mac);
		const peer = installPeer(mac);
		tagRelease(mac);
		askLanding(mac, rootBead, "approve", "yes");

		const failed = mac.run(["land", "--promote"], { env: releaseEnv(mac, peer, { RELEASE_FAIL: "1" }) });
		assert.equal(failed.status, 0, failed.stderr || failed.stdout);

		// The Manager finishes the job under a different version than the one that failed:
		// the release cut from main now contains the first promotion's Epics, so its text
		// must name them even though their carried marks were taken off by that promotion.
		const redone = mac.run(["release", "0.17.0"], { env: releaseEnv(mac, peer) });

		assert.equal(redone.status, 0, redone.stderr || redone.stdout);
		const order = logLines(join(mac.dir, "order.log"));
		const releaseAt = order.findIndex((line) => line.startsWith("release 0.17.0 "));
		assert.ok(releaseAt >= 0, "the redo cut the named version");
		const notes = order.slice(order.indexOf("release-notes-begin", releaseAt) + 1, order.indexOf("release-notes-end", releaseAt)).join("\n");
		assert.match(notes, /Build the Epic work/, "the redo's release text names the first promotion's Epic");
		assert.ok(existsSync(join(peer.source, "0.17.0.tar.gz")), "the other Mac has the redone release file");
		assert.equal(readFileSync(join(peer.source, "latest"), "utf8"), "0.17.0\n", "latest names the version that was delivered");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote where the other Mac fails leaves main moved, the file whole there, and names the command left to run", () => {
	const { mac } = landedMac();

	try {
		installReleaseScript(mac);
		const peer = installPeer(mac);
		tagRelease(mac);
		askLanding(mac, rootBead, "approve", "yes");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"], { env: releaseEnv(mac, peer, { SSH_FAIL_UPDATE: "1" }) });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "main"), before, "main moved and stays moved");
		const archive = join(peer.source, "0.16.0.tar.gz");
		assert.ok(existsSync(archive), "the release file arrived whole before the telling failed");
		assert.match(execFileSync("tar", ["-tzf", archive], { encoding: "utf8" }), /epic\.txt/, "the file that arrived is the promoted tree");
		assert.ok(!logLines(join(mac.dir, "order.log")).some((line) => line.startsWith("peer-update ")), "the other Mac was never told to update");
		const lastLine = lastLandingLine(result.stdout);
		assert.match(lastLine, /telling the other Mac at peer-mac to update failed/, "the last line names what failed");
		assert.ok(lastLine.includes("left to do: run factory release 0.16.0 in ") && lastLine.includes("/repo, so"), "the last line names the one command that redoes the delivery and tells the other Mac to update");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote on a Mac with no peer cuts the release and stops", () => {
	const { mac } = landedMac();

	try {
		installReleaseScript(mac);
		tagRelease(mac);
		askLanding(mac, rootBead, "approve", "yes");

		const result = mac.run(["land", "--promote"], { env: releaseEnv(mac) });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const order = logLines(join(mac.dir, "order.log"));
		assert.ok(order.some((line) => line.startsWith("release 0.16.0 ")), "the release was cut");
		assert.ok(!order.some((line) => line.startsWith("ssh ")), "no other Mac was called");
		assert.match(lastLandingLine(result.stdout), /promoted develop onto main.*cut release 0\.16\.0/, "the last line names the release cut and stops there");
		assert.doesNotMatch(lastLandingLine(result.stdout), /left for the Manager/, "nothing is left to do");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote in a project with no release script only moves main", () => {
	const { mac } = landedMac();

	try {
		assert.equal(existsSync(join(mac.repo, "scripts", "release")), false, "the project has no release script");
		askLanding(mac, rootBead, "approve", "yes");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "main"), before, "main moved");
		assert.doesNotMatch(result.stdout, /cut release/, "no release was cut");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote where origin took the push and its answer was lost counts as done and cuts the release", () => {
	const { mac } = landedMac();

	try {
		installReleaseScript(mac);
		tagRelease(mac);
		installGitThatLosesThePushAnswer(mac);
		askLanding(mac, rootBead, "approve", "yes");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"], { env: releaseEnv(mac) });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "main"), before, "main moved");
		assert.equal(ref(mac, "main"), ref(mac, "develop"), "both branches stand at the pushed commit");
		assert.ok(existsSync(join(mac.dir, "pushed")), "the stand-in pushed and then failed");
		assert.ok(mac.bead(rootBead).labels.includes("landing-used"), "the yes is used");
		assert.ok(!mac.bead(epic).labels.includes("carried-on-develop"), "the carried Epic lost its mark");
		assert.ok(logLines(join(mac.dir, "order.log")).some((line) => line.startsWith("release 0.16.0 ")), "the release was cut");
		assert.match(lastLandingLine(result.stdout), /promoted develop onto main.*cut release 0\.16\.0/, "the last line names the promotion and the release as done");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote where the push's answer was lost and origin still cannot be read says so instead of claiming neither branch moved", () => {
	const { mac } = landedMac();

	try {
		installReleaseScript(mac);
		tagRelease(mac);
		// The read-back of both branches fails too, as while the connection is still down.
		installGitThatLosesThePushAnswer(mac, `if [ -e '${join(mac.dir, "pushed")}' ]; then
case "$*" in
*"refs/heads/main:refs/remotes/origin/main"*"refs/heads/develop:refs/remotes/origin/develop"*) exit 1 ;;
esac
fi`);
		askLanding(mac, rootBead, "approve", "yes");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"], { env: releaseEnv(mac) });

		assert.notEqual(result.status, 0, "the promotion is refused while origin cannot be read back");
		assert.match(`${result.stdout}${result.stderr}`, /could not be read again/, "the sentence says origin could not be read again, rather than claiming neither branch moved");
		assert.match(`${result.stdout}${result.stderr}`, /factory release <version>/, "the sentence names the command that still cuts the release where the push did stand");
		assert.notEqual(ref(mac, "main"), before, "origin did take the push");
		assert.equal(ref(mac, "main"), ref(mac, "develop"), "both branches stand at the pushed commit on origin");
		assert.ok(!mac.bead(rootBead).labels.includes("landing-used"), "the yes is unused, because no move could be proven");
		assert.ok(!logLines(join(mac.dir, "order.log")).some((line) => line.startsWith("release ")), "no release was cut on an unproven move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land fast-forwards the main checkout and runs the project's AFTER_LAND command there", () => {
	const mac = makeMac();

	try {
		// The main checkout stands clean on develop, the Epic's landing target: the
		// project's `.archon/.env` is kept out of git the way install keeps it, so the
		// AFTER_LAND line it carries does not dirty the checkout.
		git(mac.repo, "checkout", "-q", "develop");
		writeFileSync(join(mac.repo, ".git", "info", "exclude"), ".archon/\n", { flag: "a" });
		writeFileSync(join(mac.repo, ".archon", ".env"), `AFTER_LAND=${JSON.stringify("echo ran > after-land-ran.txt")}\n`, { flag: "a" });
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.notEqual(ref(mac, "develop"), before, "develop moved on the remote");
		assert.equal(git(mac.repo, "rev-parse", "HEAD"), ref(mac, "develop"), "the main checkout fast-forwarded to the landed develop");
		assert.equal(readFileSync(join(mac.repo, "epic.txt"), "utf8"), "the Epic's work\n", "the Epic's work is in the main checkout");

		assert.equal(waitForFileToHold(join(mac.repo, "after-land-ran.txt"), ["ran\n"]), "ran\n", "AFTER_LAND ran in the main checkout");
		assert.match(result.stdout, /logging to \S+after-land\.log/, "the landing names the file AFTER_LAND logs to");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("answered Ask survives Bead closure until the Manager acknowledges it with factory acted", () => {
	// The reporter's synthetic test (2026-12-21), carried in and adapted to clear
	// the acted-on Ask with factory acted instead of the raw label removal.
	const mac = makeMac();
	const actedOnBead = "fac-9.1";
	const unactedBead = "fac-9.2";

	const runFactory = (...args: Array<string>): string => {
		const result = mac.run(args);

		assert.equal(result.status, 0, result.stderr || result.stdout);

		return result.stdout;
	};

	const answeredBeads = (): Array<string> => {
		const list: Array<{ bead: string; status: string }> = JSON.parse(runFactory("asks", "--project", mac.repo, "--json"));

		return list.flatMap((entry) => entry.status === "answered" ? [entry.bead] : []).sort();
	};

	try {
		for (const bead of [actedOnBead, unactedBead]) {
			mac.addBead(bead);
			runFactory("ask", bead, "decision", "Publish the fictional sample report?");
			runFactory("answer", bead, "Yes.");
			assert.ok(mac.bead(bead).labels.includes("answered"));
			assert.ok(!mac.bead(bead).labels.includes("waiting-on-human"));
		}

		runBd(mac, "comments", "add", actedOnBead, "Published the fictional sample report as requested.");

		for (const bead of [actedOnBead, unactedBead]) {
			mac.closeBead(bead);
			assert.equal(mac.bead(bead).status, "closed");
		}

		assert.deepEqual(answeredBeads(), [actedOnBead, unactedBead], "closure and a follow-through comment do not acknowledge the answer");

		runFactory("acted", actedOnBead);
		assert.deepEqual(answeredBeads(), [unactedBead], "only the acknowledged answer falls off the list; the unacted answer stays visible even on a closed Bead");
		assert.ok(mac.comments(actedOnBead).some((text) => text.includes("Published the fictional sample report")));
		assert.ok(mac.comments(actedOnBead).some((text) => text.includes("Yes.")), "acknowledgement preserves the answer history");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory acted --close writes one dated comment naming the answer and the acting pane, removes the answered label, and closes the Bead", () => {
	const mac = makeMac();
	const bead = "fac-9.1";

	try {
		mac.addBead(bead);
		assert.equal(mac.run(["ask", bead, "decision", "Publish the report?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "Yes, publish it."], { pmAgent: null }).status, 0);
		const before = mac.comments(bead);
		const answerDate = answerDateOf(before.find((text) => text.includes("answer, ")) ?? "");
		assert.ok(answerDate, "the answer comment carries its date");

		const result = mac.run(["acted", bead, "--close", "Published the report"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(result.stdout.trim().split("\n").length, 1, "the command prints one line saying what it did");
		assert.match(result.stdout, /acted on/, "the line says which answer it marked acted on");
		assert.match(result.stdout, /closed/, "the line says it closed the Bead");
		assert.equal(mac.bead(bead).status, "closed", "--close closes the Bead");
		assert.equal(mac.bead(bead).close_reason, "Published the report", "the Bead closes with the reason given");
		assert.ok(!mac.bead(bead).labels.includes("answered"), "the answered label is removed");
		const after = mac.comments(bead);
		assert.equal(after.length, before.length + 1, "exactly one comment is written");
		assert.ok(after.at(-1)?.includes(`Acted on ${answerDate}'s answer`), "the comment names the answer acted on, by its date");
		assert.ok(after.at(-1)?.includes("pm-repo"), "the comment names the acting pane the caller named");
		assert.match(after.at(-1) ?? "", /, \d{4}-\d{2}-\d{2} \d{2}:\d{2}/, "the comment is dated");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory acted refuses a Bead with no answered label and writes nothing, not even with --close", () => {
	const mac = makeMac();
	const bead = "fac-9.1";

	try {
		mac.addBead(bead);
		assert.equal(mac.run(["ask", bead, "decision", "Which headline?"]).status, 0);
		const before = mac.comments(bead);

		const result = mac.run(["acted", bead, "--close", "Done"]);

		assert.notEqual(result.status, 0, "a Bead with no answered label is refused");
		assert.match(result.stderr, new RegExp(bead), "the refusal names the Bead");
		assert.match(result.stderr, /answered/, "the refusal names the missing answered label");
		assert.equal(mac.bead(bead).status, "open", "--close did not close the Bead");
		assert.deepEqual(mac.comments(bead), before, "nothing was written");
		assert.ok(mac.bead(bead).labels.includes("waiting-on-human"), "the open Ask is untouched");
		assert.ok(!mac.bead(bead).labels.includes("answered"), "no answered label appeared");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory acted refuses two answers not yet acted on, naming each with its date and words and writing nothing", () => {
	const mac = answeredMac(2);
	const bead = "fac-9.1";

	try {
		const before = mac.comments(bead);

		const result = mac.run(["acted", bead, "--close", "Done both"]);

		assert.notEqual(result.status, 0, "two answers not yet acted on are refused rather than guessed between");
		assert.match(result.stderr, /the short one/, "the refusal names the older answer in its words");
		assert.match(result.stderr, /the long one/, "the refusal names the newer answer in its words");
		assert.match(result.stderr, /\d{4}-\d{2}-\d{2} \d{2}:\d{2}/, "the refusal names each answer with its date");
		assert.match(result.stderr, /--all/, "the refusal tells the Manager to act on each, then pass --all");
		assert.deepEqual(mac.comments(bead), before, "nothing was written");
		assert.ok(mac.bead(bead).labels.includes("answered"), "the answered label stands");
		assert.equal(mac.bead(bead).status, "open", "--close did not close the Bead");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory acted --all marks every answer not yet acted on and clears the Ask", () => {
	const mac = answeredMac(2);
	const bead = "fac-9.1";

	try {
		const before = mac.comments(bead);

		const answerDates = before
			.map(answerDateOf)
			.filter((date): date is string => date !== undefined);

		assert.equal(answerDates.length, 2, "two dated answers stand on the Bead");

		const result = mac.run(["acted", "--all", bead, "--close", "Done both"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(result.stdout, /2 answers/, "the line says both answers were marked acted on");
		assert.equal(mac.bead(bead).status, "closed", "--close closes the Bead");
		assert.ok(!mac.bead(bead).labels.includes("answered"), "the answered label is removed");
		const after = mac.comments(bead);
		assert.equal(after.length, before.length + 1, "one comment marks them all");

		for (const date of answerDates) {
			assert.ok(after.at(-1)?.includes(`${date}'s answer`), "the comment names each answer acted on, by its date");
		}

		const asks = mac.run(["asks", "--project", mac.repo, "--json"]);

		assert.equal(asks.status, 0, asks.stderr);
		const listed: Array<{ bead: string; status: string }> = JSON.parse(asks.stdout);
		assert.ok(!listed.some((entry) => entry.bead === bead), "the Ask leaves factory asks");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an answer that follows an earlier acted-on comment counts alone in factory acted", () => {
	const mac = answeredMac(1);
	const bead = "fac-9.1";

	try {
		assert.equal(mac.run(["acted", bead]).status, 0);
		assert.ok(!mac.bead(bead).labels.includes("answered"), "the first answer is marked acted on");

		assert.equal(mac.run(["ask", bead, "decision", "And which lede?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "the long one"], { pmAgent: null }).status, 0);

		const secondDate = answerDateOf(
			mac.comments(bead).filter((text) => text.startsWith("The Human's answer")).at(-1) ?? "",
		);

		assert.ok(secondDate, "the second answer carries its date");

		const result = mac.run(["acted", bead]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(!mac.bead(bead).labels.includes("answered"), "the second answer is marked acted on without --all");
		assert.ok(mac.comments(bead).at(-1)?.includes(`Acted on ${secondDate}'s answer`), "the comment names the second answer alone");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory acted on an older answer leaves a newer open Ask waiting and listed as open", () => {
	const mac = answeredMac(1);
	const bead = "fac-9.1";

	try {
		assert.equal(mac.run(["ask", bead, "decision", "And which lede?"]).status, 0);
		assert.ok(mac.bead(bead).labels.includes("waiting-on-human"), "the newer Ask is open");
		assert.ok(mac.bead(bead).labels.includes("answered"), "the older answer still stands answered");

		const result = mac.run(["acted", bead]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(mac.bead(bead).labels.includes("waiting-on-human"), "waiting-on-human is untouched");
		assert.ok(!mac.bead(bead).labels.includes("answered"), "only the answered label is removed");
		const asks = mac.run(["asks", "--project", mac.repo, "--json"]);
		assert.equal(asks.status, 0, asks.stderr);
		const listed: Array<{ bead: string; status: string }> = JSON.parse(asks.stdout);
		assert.deepEqual(
			listed.flatMap((entry) => entry.bead === bead ? [entry.status] : []),
			["open"],
			"the newer Ask stays listed as open",
		);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory acted marks an answer acted on an already closed Bead", () => {
	const mac = answeredMac(1);
	const bead = "fac-9.1";

	try {
		mac.closeBead(bead);
		assert.equal(mac.bead(bead).status, "closed");

		const result = mac.run(["acted", bead, "--close", "Done"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(mac.bead(bead).status, "closed", "the Bead stays closed");
		assert.ok(!mac.bead(bead).labels.includes("answered"), "the answered label is removed");
		assert.match(mac.comments(bead).at(-1) ?? "", /^Acted on /, "one acted-on comment was written");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory acted names no acting pane when the caller names none", () => {
	const mac = answeredMac(1);
	const bead = "fac-9.1";

	try {
		const result = mac.run(["acted", bead], { pmAgent: null });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const actedComment = mac.comments(bead).at(-1) ?? "";
		assert.match(actedComment, /^Acted on /, "one acted-on comment was written");
		assert.ok(!actedComment.includes("pm-repo"), "no acting pane is named when the caller names none");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("prose beginning 'Acted on' between two answers takes no answer off the waiting list in factory acted", () => {
	const mac = answeredMac(1);
	const bead = "fac-9.1";

	try {
		runBd(mac, "comments", "add", bead, "Acted on the older answer only; the newer one is still to do");
		assert.equal(mac.run(["ask", bead, "decision", "And which lede?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "the long one"], { pmAgent: null }).status, 0);
		const before = mac.comments(bead);

		const result = mac.run(["acted", bead, "--close", "Done both"]);

		assert.notEqual(result.status, 0, "follow-through prose between two answers hides neither of them");
		assert.match(result.stderr, /the short one/, "the refusal names the older answer in its words");
		assert.match(result.stderr, /the long one/, "the refusal names the newer answer in its words");
		assert.deepEqual(mac.comments(bead), before, "nothing was written");
		assert.ok(mac.bead(bead).labels.includes("answered"), "the answered label stands");
		assert.equal(mac.bead(bead).status, "open", "--close did not close the Bead");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("prose beginning 'Acted on' after two answers takes no answer off the waiting list in factory acted", () => {
	const mac = answeredMac(2);
	const bead = "fac-9.1";

	try {
		runBd(mac, "comments", "add", bead, "Acted on both answers; the report is published");
		const before = mac.comments(bead);

		const result = mac.run(["acted", bead, "--close", "Done both"]);

		assert.notEqual(result.status, 0, "follow-through prose after two answers hides neither of them");
		assert.match(result.stderr, /the short one/, "the refusal names the older answer in its words");
		assert.match(result.stderr, /the long one/, "the refusal names the newer answer in its words");
		assert.deepEqual(mac.comments(bead), before, "nothing was written");
		assert.ok(mac.bead(bead).labels.includes("answered"), "the answered label stands");
		assert.equal(mac.bead(bead).status, "open", "--close did not close the Bead");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an exact-shaped acted-on comment naming only the older answer leaves the newer answer pending alone in factory acted", () => {
	const mac = makeMac();
	const bead = "fac-9.1";

	try {
		mac.addBead(bead);
		runBd(mac, "comments", "add", bead, "The Human's answer, 2026-12-21 10:00: the short one");
		runBd(mac, "label", "add", bead, "answered");
		runBd(mac, "comments", "add", bead, "Acted on 2026-12-21 10:00's answer, 2026-12-21 10:05, by pm-repo");
		runBd(mac, "comments", "add", bead, "The Human's answer, 2026-12-21 11:00: the long one");
		const before = mac.comments(bead);

		const result = mac.run(["acted", bead]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(!mac.bead(bead).labels.includes("answered"), "the answered label is removed");
		const after = mac.comments(bead);
		assert.equal(after.length, before.length + 1, "one acted-on comment is written for the answer still pending");
		assert.ok(after.at(-1)?.includes("Acted on 2026-12-21 11:00's answer"), "the comment names the newer answer alone");
		assert.ok(!after.at(-1)?.includes("2026-12-21 10:00's answer"), "the comment does not name the older answer again");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an exact-shaped acted-on comment naming the older of two answers in the same minute leaves the newer pending alone in factory acted", () => {
	const mac = makeMac();
	const bead = "fac-9.1";

	try {
		mac.addBead(bead);
		runBd(mac, "comments", "add", bead, "The Human's answer, 2026-12-21 10:00: the short one");
		runBd(mac, "label", "add", bead, "answered");
		runBd(mac, "comments", "add", bead, "Acted on 2026-12-21 10:00's answer, 2026-12-21 10:05, by pm-repo");
		runBd(mac, "comments", "add", bead, "The Human's answer, 2026-12-21 10:00: the long one");
		const before = mac.comments(bead);

		const result = mac.run(["acted", bead]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(!mac.bead(bead).labels.includes("answered"), "the answered label is removed");
		const after = mac.comments(bead);
		assert.equal(after.length, before.length + 1, "the newer answer in the same minute is still pending, so one acted-on comment is written for it");
		assert.ok(after.at(-1)?.includes("Acted on 2026-12-21 10:00's answer"), "the comment names the answer in that minute");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory acted recovers an interrupted run whose genuine acted-on comment named every answer, removing the label and closing with no second comment", () => {
	const mac = answeredMac(2);
	const bead = "fac-9.1";

	try {
		assert.equal(mac.run(["acted", "--all", bead]).status, 0);
		assert.ok(!mac.bead(bead).labels.includes("answered"), "the first run removed the label it then appears not to have removed");
		// The interrupted state: the genuine acted-on comment stands while the answered label remains.
		runBd(mac, "label", "add", bead, "answered");
		const before = mac.comments(bead);

		const result = mac.run(["acted", bead, "--close", "Done both"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.deepEqual(mac.comments(bead), before, "no second acted-on comment is written");
		assert.ok(!mac.bead(bead).labels.includes("answered"), "rerunning removes the answered label");
		assert.equal(mac.bead(bead).status, "closed", "rerunning with --close closes the Bead");
		assert.equal(mac.bead(bead).close_reason, "Done both", "the Bead closes with the reason given");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory acted refuses a pending-empty Bead with no genuine acted-on comment naming an answer present", () => {
	const mac = makeMac();
	const bead = "fac-9.1";

	try {
		mac.addBead(bead);
		runBd(mac, "label", "add", bead, "answered");
		runBd(mac, "comments", "add", bead, "Acted on 2026-12-21 09:00's answer, 2026-12-21 09:05, by pm-repo");
		const before = mac.comments(bead);

		const result = mac.run(["acted", bead, "--close", "Done"]);

		assert.notEqual(result.status, 0, "a shaped comment naming no answer present is no recovery");
		assert.match(result.stderr, /answered/, "the refusal names the answered label");
		assert.deepEqual(mac.comments(bead), before, "nothing was written");
		assert.ok(mac.bead(bead).labels.includes("answered"), "the answered label stands");
		assert.equal(mac.bead(bead).status, "open", "--close did not close the Bead");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** Another Epic's work lands on develop, as one file with this content. */
const landOnDevelop = (mac: Mac, file: string, content: string): void => {
	const writer = concurrentWriter(mac, "develop");
	writeFileSync(join(writer, file), content);
	git(writer, "add", file);
	git(writer, "commit", "-qm", "destination work");
	git(writer, "push", "-q", "origin", "develop");
};

/** A clash on develop: the same file added on both sides with other content. */
const clashOnDevelop = (mac: Mac): void => landOnDevelop(mac, "epic.txt", "another Epic's work on develop\n");

const resolverStarts = (mac: Mac): Array<string> =>
	mac.archonCalls().filter((call) => call.startsWith("workflow run factory-resolver"));

/** Lands the approved Epic into the clash, and checks the resolver started and nothing else moved. */
const assertLandingStartsResolver = (mac: Mac, env: Record<string, string> = {}): void => {
	mac.approveEpicReview();
	const approvedHead = git(mac.epicWorktree, "rev-parse", "HEAD");
	const developBefore = ref(mac, "develop");
	const epicBranchBefore = ref(mac, epicBranch);

	const result = mac.run(["land", epic], { env });

	assert.equal(result.status, 0, result.stderr || result.stdout);
	const line = lastLandingLine(result.stdout);
	assert.match(line, /started the factory-resolver Workflow/, "the last line the epic review keeps for its Notice says the resolver started");
	assert.match(line, /against develop/, "the last line names the destination");
	assert.match(line, /nothing was landed/, "the last line says nothing landed yet");

	const starts = resolverStarts(mac);
	assert.equal(starts.length, 1, "one resolver Run was started");
	assert.match(starts[0], new RegExp(`--from ${epicBranch} --base develop`), "the resolver starts from the Epic branch against the destination");
	assert.ok(starts[0].endsWith(`· ${epic}`), "the resolver's message names the Epic for bin/finish");

	assert.equal(ref(mac, "develop"), developBefore, "the destination did not move");
	assert.equal(ref(mac, epicBranch), epicBranchBefore, "the Epic branch did not move");
	assert.ok(mac.bead(epic).labels.includes(`epic-review-approved:${approvedHead}`), "the approval still stands, unused");
	assert.ok(!mac.bead(epic).labels.includes("landing-used"), "the approval was not spent");
	assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
};

void test("factory land starts the resolver when the Epic's squash does not apply cleanly, says so in its last line, and leaves the approval unused and both branches unmoved", () => {
	const mac = makeMac();

	try {
		// The destination side of the clash: another Epic landed on develop first,
		// adding the same file the Epic branch adds, with other content.
		clashOnDevelop(mac);

		assertLandingStartsResolver(mac);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land starts the resolver where the Epic lands by pull request when its branch would clash with the destination, opens no pull request, and leaves the approval unused and both branches unmoved", () => {
	const mac = makeMac({ pullRequest: true });

	try {
		// The destination side of the clash: another Epic landed on develop first,
		// adding the same file the Epic branch adds, with other content.
		clashOnDevelop(mac);

		assertLandingStartsResolver(mac);
		assert.doesNotMatch(mac.ghCalls(), /pr create/, "no pull request was opened for a branch that does not apply cleanly");
		assert.doesNotMatch(mac.ghCalls(), /pr merge/, "nothing was merged");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land starts no resolver when the squash check fails, even when the check's own output speaks of commits that do not apply cleanly", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		const developBefore = ref(mac, "develop");

		// A project whose own tests print the landing's clash words, as this repo's do.
		const result = mac.run(["land", epic], { env: { FACTORY_CHECK: "echo \"the Run's commits do not apply cleanly to develop\"; false" } });

		assert.notEqual(result.status, 0, "a failed check is a failed landing");
		assert.equal(resolverStarts(mac).length, 0, "no resolver Run was started");
		assert.equal(ref(mac, "develop"), developBefore, "the destination did not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** A check that passes wherever the Epic's work or develop's new work stands alone, fails where both stand, and counts its runs. */
const failsOnlyTogether = (mac: Mac) => {
	const count = join(mac.dir, "check-count.txt");
	const check = join(mac.dir, "together-check.sh");
	writeFileSync(check, `#!/bin/sh\nprintf 'ran\\n' >> "$CHECK_COUNT"\nif [ -e epic.txt ] && [ -e renamed.txt ] && ! grep -q 'new name' epic.txt; then echo 'test fails: epic.txt reads the old name'; exit 1; fi\n`, { mode: 0o755 });

	return { count, env: { CHECK_COUNT: count, FACTORY_CHECK: check } };
};

/** Another Epic's work lands on develop in a file of its own, so the Epic still applies cleanly. */
const landBesideOnDevelop = (mac: Mac): void => {
	landOnDevelop(mac, "renamed.txt", "a new name\n");
	git(mac.repo, "fetch", "-q", "origin");
};

/** A Run's artifacts folder beside the others of its project, holding the record of one passed check. */
const runWithPass = (mac: Mac, run: string, commit: string, command: string): string => {
	const artifacts = join(mac.dir, "runs", run);
	mkdirSync(artifacts, { recursive: true });
	execFileSync(join(root, "bin", "full-check-record"), ["write", artifacts, git(mac.repo, "rev-parse", `${commit}^{tree}`), command]);

	return artifacts;
};

for (const pullRequest of [false, true]) {
	void test(`factory land starts the resolver once where the Epic and develop each pass the check and fail it joined, in a project that lands by ${pullRequest ? "pull request" : "squash"}`, () => {
		const mac = makeMac({ pullRequest });

		try {
			landBesideOnDevelop(mac);
			assertLandingStartsResolver(mac, failsOnlyTogether(mac).env);

			const saved = /whole output is saved at (\S+)/.exec(mac.comments(epic).join("\n"))?.[1] ?? "";
			assert.match(readFileSync(saved, "utf8"), /epic\.txt reads the old name/, "the Epic names the file that shows the resolver what failed");
			assert.doesNotMatch(mac.ghCalls(), /pr (create|merge)/, "no pull request was opened or merged");
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	});

	void test(`an Epic whose own head fails the check is refused as a failed check and starts no resolver, in a project that lands by ${pullRequest ? "pull request" : "squash"}`, () => {
		const mac = makeMac({ pullRequest });

		try {
			landBesideOnDevelop(mac);
			mac.approveEpicReview();
			const developBefore = ref(mac, "develop");

			const result = mac.run(["land", epic], { env: { FACTORY_CHECK: "test ! -e epic.txt" } });

			assert.notEqual(result.status, 0, "a failed check is a failed landing");
			assert.match(result.stderr, /the check failed/);
			assert.equal(resolverStarts(mac).length, 0, "no resolver Run was started");
			assert.equal(ref(mac, "develop"), developBefore, "the destination did not move");
			assert.ok(!mac.bead(epic).labels.includes("landing-used"), "the approval was not spent");
			assert.doesNotMatch(mac.ghCalls(), /pr (create|merge)/, "no pull request was opened or merged");
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	});
}

void test("an Epic that lands onto a develop whose own tip fails the check starts no resolver, and the refusal names develop", () => {
	const mac = makeMac();

	try {
		landBesideOnDevelop(mac);
		mac.approveEpicReview();

		const result = mac.run(["land", epic], { env: { FACTORY_CHECK: "test ! -e renamed.txt" } });

		assert.notEqual(result.status, 0, "a failed check is a failed landing");
		assert.match(result.stderr, /the check does not pass on develop .* by itself/);
		assert.equal(resolverStarts(mac).length, 0, "no resolver Run was started");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("an Epic that already holds develop's tip and fails the check is refused after that one check", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		const { check, count } = countingCheck(mac);

		const result = mac.run(["land", epic], { env: { CHECK_COUNT: count, FACTORY_CHECK: `${check}; false` } });

		assert.notEqual(result.status, 0, "a failed check is a failed landing");
		assert.equal(checkRuns(count), 1, "the joined tree is the Epic's own, so its check already answered");
		assert.equal(resolverStarts(mac).length, 0, "no resolver Run was started");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("the passes on record, the final review's and the one develop's tip landed on, answer for each side, so only the joined tree is checked", () => {
	const mac = makeMac();

	try {
		const { count, env } = failsOnlyTogether(mac);
		const reviewed = git(mac.epicWorktree, "rev-parse", "HEAD");
		// The final review passed the tree the Epic made with the develop of its day,
		// which is not the tree of the Epic's own head, and approved that head.
		git(mac.repo, "checkout", "-q", "--detach", "develop");
		writeFileSync(join(mac.repo, "epic.txt"), "the tree the review joined\n");
		git(mac.repo, "add", "epic.txt");
		git(mac.repo, "commit", "-qm", "joined for the review");
		const review = runWithPass(mac, "review", "HEAD", env.FACTORY_CHECK);
		writeFileSync(join(review, "approved"), `${reviewed}\n`);
		git(mac.repo, "checkout", "-q", "main");
		landBesideOnDevelop(mac);
		runWithPass(mac, "earlier-landing", "origin/develop", env.FACTORY_CHECK);

		assertLandingStartsResolver(mac, { ...env, ARTIFACTS_DIR: review });
		assert.equal(checkRuns(count), 1, "neither side was checked again");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a pass on record under another check command answers for neither side, so each is checked once", () => {
	const mac = makeMac();

	try {
		const { count, env } = failsOnlyTogether(mac);
		landBesideOnDevelop(mac);
		const review = runWithPass(mac, "review", epicBranch, "a narrower check");
		writeFileSync(join(review, "approved"), `${git(mac.epicWorktree, "rev-parse", "HEAD")}\n`);
		runWithPass(mac, "earlier-landing", "origin/develop", "a narrower check");

		assertLandingStartsResolver(mac, { ...env, ARTIFACTS_DIR: review });
		assert.equal(checkRuns(count), 3, "the joined tree and each side");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** One shell node of factory-resolver, as lines, read out of its YAML the way tests/epic-review.test.ts reads factory-epic-review's. */
const resolverNodeBlock = (id: string): string => {
	const lines = readFileSync(join(root, "workflows", "factory", "factory-resolver", "factory-resolver.yaml"), "utf8").split("\n");
	const start = lines.indexOf(`  - id: ${id}`);
	assert.ok(start >= 0, `factory-resolver has a ${id} node`);
	let keyLine = start + 1;

	while (keyLine < lines.length && !lines[keyLine].startsWith("  - id: ") && !lines[keyLine].startsWith("    bash:")) {keyLine++;}

	assert.ok(lines[keyLine]?.startsWith("    bash:"), `factory-resolver's ${id} node carries a bash block`);
	assert.equal(lines[keyLine].slice("    bash:".length).trim(), "|", `factory-resolver's ${id} node is a bash block this test can read`);
	const body: Array<string> = [];

	for (const line of lines.slice(keyLine + 1)) {
		if (line.trim() !== "" && !line.startsWith("      ")) {break;}

		body.push(line.slice(6));
	}

	return body.join("\n");
};

/** Links the real Factory helpers the resolver's shell nodes call by their installed path into a test Mac's home, as install does. */
const linkFactoryBin = (mac: Mac): void => {
	const factoryBin = join(mac.home, ".local", "share", "factory", "bin");
	mkdirSync(factoryBin, { recursive: true });

	for (const name of readdirSync(join(root, "bin"))) {
		symlinkSync(join(root, "bin", name), join(factoryBin, name));
	}
};

/**
 * Runs one factory-resolver shell node the way Archon does, in the given worktree:
 * the Run's environment, with the stand-in bd and archon first on PATH. A splice a
 * node takes from an AI node's output is handed in as `splice`: Archon shell-quotes
 * an AI node's output in a shell node, so the value is handed in single-quoted the
 * same way, standing in for Archon's own splicing at that edge.
 */
const runResolverNode = (
	mac: Mac,
	worktree: string,
	artifacts: string,
	id: string,
	options: { env?: Record<string, string>; splice?: Record<string, string> } = {},
): { status: number | null; stdout: string; stderr: string } => {
	let body = resolverNodeBlock(id);

	for (const [token, value] of Object.entries(options.splice ?? {})) {
		body = body.replaceAll(token, `'${value.replaceAll("'", String.raw`'\''`)}'`);
	}

	const env: NodeJS.ProcessEnv = {
		...process.env,
		HOME: mac.home,
		PATH: `${join(mac.dir, "bin")}:${process.env.PATH ?? ""}`,
		BD_STATE: join(mac.dir, "beads.json"),
		ARCHON_LOG: join(mac.dir, "archon.log"),
		HERDR_LOG: join(mac.dir, "herdr.log"),
		ARTIFACTS_DIR: artifacts,
		WORKFLOW_ID: "resolver-run-1",
		ARGUMENTS: `pm-repo · ${epic}`,
		BASE_BRANCH: "develop",
		FACTORY_CHECK: "true",
		...options.env,
	};

	delete env.INPUTS_CHECK_COMMAND;

	if (!options.env?.INPUTS_FOLLOWS) {delete env.INPUTS_FOLLOWS;}

	delete env.ADOPTED_RUN_DIR;

	return spawnSync("bash", ["-c", body], { cwd: worktree, encoding: "utf8", env });
};

/**
 * A resolver Run as it stands before its first node: the Factory's helpers installed, an
 * artifacts folder, and a linked worktree on its own branch at the Epic head, as Archon
 * starts it with --from.
 */
const startResolverRun = (mac: Mac) => {
	linkFactoryBin(mac);
	const artifacts = join(mac.dir, "resolver-artifacts");
	mkdirSync(artifacts, { recursive: true });
	const worktree = join(mac.dir, "resolver-worktree");
	execFileSync("git", ["-C", mac.repo, "worktree", "add", "-q", "-b", "resolver-run", worktree, epicBranch]);

	return { artifacts, worktree };
};

/** The stub resolver agent's merge: merge origin's develop, settle epic.txt keeping both sides, commit. */
const stubResolveMerge = (worktree: string): string => {
	git(worktree, "fetch", "-q", "origin", "develop");
	const merged = spawnSync("git", ["-C", worktree, "merge", "--no-commit", "refs/remotes/origin/develop"], { encoding: "utf8" });
	assert.notEqual(merged.status, 0, "the stub merge meets the clash it settles");
	writeFileSync(join(worktree, "epic.txt"), "the Epic's work\nanother Epic's work on develop\n");
	git(worktree, "add", "epic.txt");
	git(worktree, "commit", "-qm", `settled the clash with develop on ${epic}`);

	return git(worktree, "rev-parse", "HEAD");
};

void test("a stub resolver Run settles the clash, moves the approval to the resolved head and lands the Epic through factory land, end to end against a bare remote", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		const developTip = ref(mac, "develop");

		const { artifacts, worktree } = startResolverRun(mac);

		const target = runResolverNode(mac, worktree, artifacts, "resolver-target");
		assert.equal(target.status, 0, target.stderr);
		assert.equal(readFileSync(join(artifacts, "resolver-epic-head"), "utf8").trim(), oldHead, "the target read the Epic head the approval names");
		assert.equal(readFileSync(join(artifacts, "resolver-base-commit"), "utf8").trim(), developTip, "the target read the destination's latest tip");

		const resolvedHead = stubResolveMerge(worktree);

		const checks = runResolverNode(mac, worktree, artifacts, "checks");
		assert.equal(checks.status, 0, checks.stderr);

		const approved = runResolverNode(mac, worktree, artifacts, "approve-epic");
		assert.equal(approved.status, 0, approved.stderr);
		assert.equal(ref(mac, epicBranch), resolvedHead, "the resolution stands on the Epic branch on the remote");
		assert.equal(git(mac.epicWorktree, "rev-parse", "HEAD"), resolvedHead, "the Epic Manager's worktree fast-forwarded to the resolved head");
		let labels = mac.bead(epic).labels;
		assert.ok(labels.includes(`epic-review-approved:${resolvedHead}`), "the approval moved to the resolved head");
		assert.ok(!labels.includes(`epic-review-approved:${oldHead}`), "no approval of the old head stands");

		const landed = runResolverNode(mac, worktree, artifacts, "land-epic");
		assert.equal(landed.status, 0, landed.stderr);
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\nanother Epic's work on develop\n", "develop carries the resolution");
		assert.equal(mac.bead(epic).status, "closed", "the landing closed the Epic");
		labels = mac.bead(epic).labels;
		assert.ok(labels.includes("landing-used"), "the moved approval was spent by the landing");
		assert.match(readFileSync(join(artifacts, "landing"), "utf8"), /^landed fac-9 on develop/, "the landing note is factory land's last line, for bin/finish");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a stub resolver Run told that the two merge without a conflict settles what they fail together, and lands the Epic on one full check", () => {
	const mac = makeMac();

	try {
		landBesideOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const { count, env } = failsOnlyTogether(mac);
		const { artifacts, worktree } = startResolverRun(mac);

		const target = runResolverNode(mac, worktree, artifacts, "resolver-target", { env });
		assert.equal(target.status, 0, target.stderr);
		assert.match(target.stdout, /^The clash: the two merge without a conflict/m, "the agent is told which kind of clash it settles");

		git(worktree, "merge", "-q", "--no-edit", "refs/remotes/origin/develop");
		writeFileSync(join(worktree, "epic.txt"), "the Epic's work, by its new name\n");
		git(worktree, "commit", "-qam", `settled the clash with develop on ${epic}`);

		for (const node of ["checks", "approve-epic", "land-epic"]) {
			const done = runResolverNode(mac, worktree, artifacts, node, { env });
			assert.equal(done.status, 0, `${node}: ${done.stderr}`);
		}

		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work, by its new name\n", "develop carries the settlement");
		assert.equal(fileAt(mac, "develop", "renamed.txt"), "a new name\n", "and the work it clashed with");
		assert.equal(mac.bead(epic).status, "closed", "the landing closed the Epic");
		assert.equal(checkRuns(count), 1, "the checks step's pass answered for the landing");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a stub resolver Run settles the clash and the resolved head lands by pull request where the project lands that way, end to end against a bare remote", () => {
	const mac = makeMac({ pullRequest: true });

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");

		const { artifacts, worktree } = startResolverRun(mac);

		// The stand-in gh at the edge, with the folders it records its pull request in:
		// the resolver nodes run with this Mac's stand-ins first on PATH, so the
		// landing they start opens and merges its pull request through it.
		const ghEnv = {
			GH_LOG: join(mac.dir, "gh.log"),
			GH_OPEN: join(mac.dir, "gh-open"),
			GH_HEAD: join(mac.dir, "gh-head"),
			GH_BASE: join(mac.dir, "gh-base"),
			REMOTE: mac.remote,
			FACTORY_LAND_HEAD_DELAY: "0",
		};

		const target = runResolverNode(mac, worktree, artifacts, "resolver-target", { env: ghEnv });
		assert.equal(target.status, 0, target.stderr);

		const resolvedHead = stubResolveMerge(worktree);

		const checks = runResolverNode(mac, worktree, artifacts, "checks", { env: ghEnv });
		assert.equal(checks.status, 0, checks.stderr);

		const approved = runResolverNode(mac, worktree, artifacts, "approve-epic", { env: ghEnv });
		assert.equal(approved.status, 0, approved.stderr);
		assert.equal(ref(mac, epicBranch), resolvedHead, "the resolution stands on the Epic branch on the remote");
		let labels = mac.bead(epic).labels;
		assert.ok(labels.includes(`epic-review-approved:${resolvedHead}`), "the approval moved to the resolved head");
		assert.ok(!labels.includes(`epic-review-approved:${oldHead}`), "no approval of the old head stands");

		const landed = runResolverNode(mac, worktree, artifacts, "land-epic", { env: ghEnv });
		assert.equal(landed.status, 0, landed.stderr);
		assert.match(mac.ghCalls(), /pr create --base develop /, "a pull request into develop is opened for the resolved head");
		assert.match(mac.ghCalls(), /pr merge --squash --subject Epic fac-9: Build the Epic work, landed by Archon Run resolver-run-1 /, "the resolved head is squash-merged by pull request, titled after the Epic");
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\nanother Epic's work on develop\n", "develop carries the resolution");
		assert.equal(mac.bead(epic).status, "closed", "the landing closed the Epic");
		labels = mac.bead(epic).labels;
		assert.ok(labels.includes("landing-used"), "the moved approval was spent by the landing");
		assert.match(readFileSync(join(artifacts, "landing"), "utf8"), /^landed fac-9 on develop/, "the landing note is factory land's last line, for bin/finish");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a resolver started for an approved Epic head refuses a head pushed after approval that no epic review approved, so no approval moves and nothing lands", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		const developTip = ref(mac, "develop");

		// A commit pushed to the Epic branch after the epic review approved it, while
		// the resolver Run that factory land started waits to run: no review read it.
		writeFileSync(join(mac.epicWorktree, "unreviewed.txt"), "never reviewed\n");
		git(mac.epicWorktree, "add", "unreviewed.txt");
		git(mac.epicWorktree, "commit", "-qm", "unreviewed work");
		git(mac.epicWorktree, "push", "-q", "origin", epicBranch);
		const unreviewedHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		assert.notEqual(unreviewedHead, oldHead, "the pushed commit moved the Epic branch past the approved head");

		const { artifacts, worktree } = startResolverRun(mac);

		const target = runResolverNode(mac, worktree, artifacts, "resolver-target");
		assert.notEqual(target.status, 0, "resolver-target refuses a head no epic review approved");
		assert.match(target.stderr, /has not approved/, "the refusal says the epic review has not approved this head");
		assert.match(target.stderr, /fresh epic review is needed/, "the refusal says a fresh epic review is needed");
		assert.ok(!existsSync(join(artifacts, "resolver-epic-head")), "no agent is handed a target to settle");

		const labels = mac.bead(epic).labels;
		assert.ok(labels.includes(`epic-review-approved:${oldHead}`), "the approval still names the old head");
		assert.ok(!labels.includes(`epic-review-approved:${unreviewedHead}`), "no approval of the unreviewed head stands");
		assert.ok(!labels.includes(`epic-review-approved-on:develop:${unreviewedHead}`), "no compared-against approval of the unreviewed head stands");
		assert.ok(!labels.includes("landing-used"), "the approval was not spent");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
		assert.equal(ref(mac, epicBranch), unreviewedHead, "the Epic branch on the remote did not move");
		assert.equal(ref(mac, "develop"), developTip, "the destination did not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a resolver started for an approved Epic head refuses when that approval was already used to land, so no second landing is settled", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		const developTip = ref(mac, "develop");

		// The approval was spent by a landing that stood while this resolver waited:
		// both approval labels still name the head, but one approval lands once.
		const spent = spawnSync(join(mac.dir, "bin", "bd"), ["label", "add", epic, "landing-used"], {
			encoding: "utf8",
			env: { ...process.env, HOME: mac.home, BD_STATE: join(mac.dir, "beads.json") },
		});

		assert.equal(spent.status, 0, spent.stderr);

		const { artifacts, worktree } = startResolverRun(mac);

		const target = runResolverNode(mac, worktree, artifacts, "resolver-target");
		assert.notEqual(target.status, 0, "resolver-target refuses an approval already used to land");
		assert.match(target.stderr, /already used to land/, "the refusal says the approval was already used");
		assert.match(target.stderr, /fresh epic review is needed/, "the refusal says a fresh epic review is needed");
		assert.ok(!existsSync(join(artifacts, "resolver-epic-head")), "no agent is handed a target to settle");

		const labels = mac.bead(epic).labels;
		assert.ok(labels.includes(`epic-review-approved-on:develop:${oldHead}`), "the approval still names the old head");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
		assert.equal(ref(mac, epicBranch), oldHead, "the Epic branch on the remote did not move");
		assert.equal(ref(mac, "develop"), developTip, "the destination did not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a resolver whose approval labels cannot be added moves no branch and leaves the approval naming the old head", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		mac.approveEpicReview(oldHead, "develop");
		const developTip = ref(mac, "develop");

		const { artifacts, worktree } = startResolverRun(mac);

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target").status, 0);
		const resolvedHead = stubResolveMerge(worktree);
		assert.equal(runResolverNode(mac, worktree, artifacts, "checks").status, 0);

		// The second approval label cannot be added (fac-as77.92.2 review): the
		// label the node added first comes back off, and nothing has been pushed yet.
		const approved = runResolverNode(mac, worktree, artifacts, "approve-epic", {
			env: { BD_FAIL_LABEL: `epic-review-approved-on:develop:${resolvedHead}` },
		});

		assert.notEqual(approved.status, 0, "approve-epic fails when an approval label cannot be added");
		assert.equal(ref(mac, epicBranch), oldHead, "the Epic branch on the remote did not move");
		assert.equal(ref(mac, "develop"), developTip, "the destination did not move");
		assert.equal(git(mac.epicWorktree, "rev-parse", "HEAD"), oldHead, "the Epic Manager's worktree still stands at the approved head");
		const labels = mac.bead(epic).labels;
		assert.ok(labels.includes(`epic-review-approved:${oldHead}`), "the approval still names the old head");
		assert.ok(labels.includes(`epic-review-approved-on:develop:${oldHead}`), "the approval's compared-against label still names the old head");
		assert.ok(!labels.includes(`epic-review-approved:${resolvedHead}`), "no approval of the resolved head stands");
		assert.ok(!labels.includes(`epic-review-approved-on:develop:${resolvedHead}`), "no compared-against approval of the resolved head stands");
		assert.ok(!labels.includes("landing-used"), "the approval was not spent");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a resolver whose push of the resolved head is refused leaves the approval naming the old head", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		const developTip = ref(mac, "develop");

		const { artifacts, worktree } = startResolverRun(mac);

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target").status, 0);
		const resolvedHead = stubResolveMerge(worktree);
		assert.equal(runResolverNode(mac, worktree, artifacts, "checks").status, 0);

		// The Epic branch moves on origin after the resolver read it, without the
		// Epic Manager's worktree moving, so the node's lease on the old head
		// refuses its push: the new approval labels come back off again.
		writeFileSync(join(mac.epicWorktree, "concurrent.txt"), "concurrent Epic work\n");
		git(mac.epicWorktree, "add", "concurrent.txt");
		git(mac.epicWorktree, "commit", "-qm", "concurrent Epic work");
		git(mac.epicWorktree, "push", "-q", "origin", epicBranch);
		const concurrentHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		git(mac.epicWorktree, "reset", "-q", "--hard", oldHead);

		const approved = runResolverNode(mac, worktree, artifacts, "approve-epic");
		assert.notEqual(approved.status, 0, "approve-epic fails when its push is refused");
		assert.equal(ref(mac, epicBranch), concurrentHead, "the Epic branch on the remote stands where the concurrent work left it");
		assert.equal(ref(mac, "develop"), developTip, "the destination did not move");
		assert.equal(git(mac.epicWorktree, "rev-parse", "HEAD"), oldHead, "the Epic Manager's worktree still stands at the approved head");
		const labels = mac.bead(epic).labels;
		assert.ok(labels.includes(`epic-review-approved:${oldHead}`), "the approval still names the old head");
		assert.ok(!labels.includes(`epic-review-approved:${resolvedHead}`), "no approval of the resolved head stands");
		assert.ok(!labels.includes("landing-used"), "the approval was not spent");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a resolver that fails its full check moves no branch and spends no approval", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		const developBefore = ref(mac, "develop");
		const epicBranchBefore = ref(mac, epicBranch);

		const { artifacts, worktree } = startResolverRun(mac);

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target").status, 0);
		stubResolveMerge(worktree);

		// Archon never runs the approval or landing nodes after a failed checks
		// node; what stands here is what a failed resolver leaves behind.
		const checks = runResolverNode(mac, worktree, artifacts, "checks", { env: { FACTORY_CHECK: "false" } });
		assert.notEqual(checks.status, 0, "the full check failed on the merged tree");

		assert.equal(ref(mac, epicBranch), epicBranchBefore, "the Epic branch did not move");
		assert.equal(ref(mac, "develop"), developBefore, "the destination did not move");
		assert.equal(git(mac.epicWorktree, "rev-parse", "HEAD"), oldHead, "the Epic Manager's worktree still stands at the approved head");
		const labels = mac.bead(epic).labels;
		assert.ok(labels.includes(`epic-review-approved:${oldHead}`), "the approval still names the old head");
		assert.ok(!labels.includes("landing-used"), "the approval was not spent");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a resolver that judges the two changes opposite puts one decision Ask on the Epic, worded as what each side would change, and lands nothing", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		const developBefore = ref(mac, "develop");
		const epicBranchBefore = ref(mac, epicBranch);

		const { artifacts, worktree } = startResolverRun(mac);

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target").status, 0);
		// The stub resolver found the clash, judged it opposite, and aborted its merge.
		git(worktree, "fetch", "-q", "origin", "develop");
		const merged = spawnSync("git", ["-C", worktree, "merge", "--no-commit", "refs/remotes/origin/develop"], { encoding: "utf8" });
		assert.notEqual(merged.status, 0, "the stub merge meets the clash it judges");
		git(worktree, "merge", "--abort");

		const question = "If the Epic wins, you won't see a prompt when saving. If the destination wins, every save asks first. Which should you see?";
		const result = runResolverNode(mac, worktree, artifacts, "opposite", { splice: { "$resolve.output.question": question } });

		assert.equal(result.status, 0, result.stderr);
		const asks = mac.comments(epic).filter((comment) => comment.startsWith("Ask: "));
		assert.equal(asks.length, 1, "exactly one Ask stands on the Epic");
		assert.match(asks[0], /^Ask: decision$/m, "the Ask is a decision Ask");
		assert.equal(asks[0].split("\n").at(-1), `Question: ${question}`, "the Ask holds the resolver's question exactly as worded, apostrophe and all");
		assert.ok(mac.bead(epic).labels.includes("waiting-on-human"), "the Epic waits on the Human");
		assert.match(readFileSync(join(artifacts, "resolver-ending"), "utf8"), /put one decision Ask/, "the ending note bin/finish reports");

		assert.equal(ref(mac, epicBranch), epicBranchBefore, "the Epic branch did not move");
		assert.equal(ref(mac, "develop"), developBefore, "the destination did not move");
		assert.ok(!mac.bead(epic).labels.includes("landing-used"), "the approval was not spent");
		assert.ok(mac.bead(epic).labels.includes(`epic-review-approved:${oldHead}`), "the approval still names the old head");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a resolver in a repo with no origin refuses at its target, before any agent runs, instead of settling a clash it could never put on the Epic branch", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const oldHead = git(mac.epicWorktree, "rev-parse", "HEAD");
		const developTip = ref(mac, "develop");

		// No origin: the destination's clash commit stands on the local develop (in
		// this fixture it landed through the bare remote), and the bare remote
		// beside the repo is no longer its origin.
		git(mac.repo, "fetch", "-q", "origin", "develop");
		git(mac.repo, "update-ref", "refs/heads/develop", developTip);
		git(mac.repo, "remote", "remove", "origin");

		const { artifacts, worktree } = startResolverRun(mac);

		const target = runResolverNode(mac, worktree, artifacts, "resolver-target");
		assert.notEqual(target.status, 0, "resolver-target refuses a repo with no origin");
		assert.match(target.stderr, /no origin/, "the refusal says the repo has no origin");
		assert.ok(!existsSync(join(artifacts, "resolver-epic-head")), "no agent is handed a target to settle");

		const labels = mac.bead(epic).labels;
		assert.ok(labels.includes(`epic-review-approved:${oldHead}`), "the approval still names the old head");
		assert.ok(!labels.includes("landing-used"), "the approval was not spent");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
		assert.equal(execFileSync("git", ["-C", mac.repo, "rev-parse", `refs/heads/${epicBranch}`], { encoding: "utf8" }).trim(), oldHead, "the local Epic branch did not move");
		assert.equal(execFileSync("git", ["-C", mac.repo, "rev-parse", "refs/heads/develop"], { encoding: "utf8" }).trim(), developTip, "the local destination did not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a resolution review that withholds leaves its findings on the Epic and moves no branch", () => {
	const mac = makeMac();

	try {
		clashOnDevelop(mac);
		mac.approveEpicReview(undefined, "develop");
		const developBefore = ref(mac, "develop");
		const epicBranchBefore = ref(mac, epicBranch);

		const { artifacts, worktree } = startResolverRun(mac);

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target").status, 0);
		stubResolveMerge(worktree);
		assert.equal(runResolverNode(mac, worktree, artifacts, "checks").status, 0);

		const feedback = "The resolution drops the destination's prompt on save, which its Spec asks for.";

		const result = runResolverNode(mac, worktree, artifacts, "review-withheld", {
			splice: { "$review.output.feedback": feedback },
		});

		assert.equal(result.status, 0, result.stderr);
		const comments = mac.comments(epic);
		assert.equal(comments.length, 1, "the withheld findings stand on the Epic");
		assert.match(comments[0], /Resolution review withheld approval/, "the comment names the withheld resolution review");
		assert.ok(comments[0].includes(feedback), "the comment holds the review's feedback exactly as worded, apostrophe and all");
		assert.match(readFileSync(join(artifacts, "resolver-ending"), "utf8"), /withheld approval/, "the ending note bin/finish reports");
		assert.equal(ref(mac, epicBranch), epicBranchBefore, "the Epic branch did not move");
		assert.equal(ref(mac, "develop"), developBefore, "the destination did not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** The stub resolver agent's merge for the landing-follows kind: merge origin's develop into a branch standing at base, settle clash.txt keeping both sides, commit. */
const stubResolveFollowsMerge = (worktree: string): string => {
	git(worktree, "fetch", "-q", "origin", "develop");
	const merged = spawnSync("git", ["-C", worktree, "merge", "--no-commit", "refs/remotes/origin/develop"], { encoding: "utf8" });
	assert.notEqual(merged.status, 0, "the stub merge meets the clash it settles");
	writeFileSync(join(worktree, "clash.txt"), "the landing branch's work\nthe followed branch's work\n");
	git(worktree, "add", "clash.txt");
	git(worktree, "commit", "-qm", `settled the clash between base and develop for ${epic}`);

	return git(worktree, "rev-parse", "HEAD");
};

/**
 * A resolver Run of the landing-follows kind, as it stands before its first node: the landing
 * branch base follows develop and the two clash in clash.txt on origin, fac-9 names no Epic
 * branch and carries no approval, and the Run's worktree stands at origin's base.
 */
const startLandingFollowsRun = (mac: Mac, reference = "origin/base") => {
	git(mac.repo, "checkout", "-q", "-b", "base", "main");
	writeFileSync(join(mac.repo, "clash.txt"), "the landing branch's work\n");
	git(mac.repo, "add", "clash.txt");
	git(mac.repo, "commit", "-qm", "landing branch work");
	git(mac.repo, "push", "-q", "origin", "base");
	git(mac.repo, "checkout", "-q", "develop");
	writeFileSync(join(mac.repo, "clash.txt"), "the followed branch's work\n");
	git(mac.repo, "add", "clash.txt");
	git(mac.repo, "commit", "-qm", "followed branch work");
	git(mac.repo, "push", "-q", "origin", "develop");
	git(mac.repo, "checkout", "-q", "main");
	runBd(mac, "update", epic, "--remove-label", `epic-branch:${epicBranch}`);

	linkFactoryBin(mac);
	const artifacts = join(mac.dir, "landing-follows-artifacts");
	mkdirSync(artifacts, { recursive: true });
	const worktree = join(mac.dir, "landing-follows-worktree");
	execFileSync("git", ["-C", mac.repo, "worktree", "add", "-q", "-b", "landing-follows-run", worktree, reference]);

	return { artifacts, worktree, env: { BASE_BRANCH: "base", INPUTS_FOLLOWS: "develop" } };
};

void test("a stub resolver Run of the landing-follows kind settles the clash, lands it on the landing branch and leaves the unopened Epic untouched", () => {
	const mac = makeMac();

	try {
		const { artifacts, worktree, env } = startLandingFollowsRun(mac);
		const baseTip = ref(mac, "base");
		const developTip = ref(mac, "develop");
		const epicBranchTip = ref(mac, epicBranch);

		const target = runResolverNode(mac, worktree, artifacts, "resolver-target", { env });
		assert.equal(target.status, 0, target.stderr);
		assert.match(target.stdout, /Landing branch: base/, "the agent is told the landing branch");
		assert.match(target.stdout, /Followed branch: develop/, "the agent is told the branch it follows");
		assert.equal(readFileSync(join(artifacts, "resolver-landing-head"), "utf8").trim(), baseTip, "the target read the landing branch as origin has it");
		assert.equal(readFileSync(join(artifacts, "resolver-follows-commit"), "utf8").trim(), developTip, "the target read the followed branch as origin has it");
		assert.ok(!existsSync(join(artifacts, "resolver-epic-head")), "no agent is handed an Epic head, because there is none");

		stubResolveFollowsMerge(worktree);

		for (const node of ["checks", "approve-epic"]) {
			const done = runResolverNode(mac, worktree, artifacts, node, { env });
			assert.equal(done.status, 0, `${node}: ${done.stderr}`);
		}

		assert.equal(ref(mac, "base"), baseTip, "the approval step alone lands nothing");
		assert.ok(!mac.bead(epic).labels.some((label) => label.startsWith("epic-review-approved")), "no Epic approval was asked for or moved");

		const landed = runResolverNode(mac, worktree, artifacts, "land-epic", { env });

		assert.equal(landed.status, 0, landed.stderr);
		assert.equal(fileAt(mac, "base", "clash.txt"), "the landing branch's work\nthe followed branch's work\n", "the landing branch carries the settlement");
		assert.match(readFileSync(join(artifacts, "landing"), "utf8"), /Epic fac-9 can be opened/, "the landing note bin/finish reports says the Epic can be opened");
		assert.equal(ref(mac, epicBranch), epicBranchTip, "the Epic branch the bead no longer names did not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open to be opened");
		assert.ok(!mac.bead(epic).labels.includes("landing-used"), "no Epic landing was spent");

		// What em asks next: is the followed branch an ancestor of the landing branch on
		// origin, so no merge is attempted again? A squash landing leaves it unmerged.
		git(mac.repo, "fetch", "-q", "origin", "base", "develop");
		assert.equal(spawnSync("git", ["-C", mac.repo, "merge-base", "--is-ancestor", "origin/develop", "origin/base"]).status, 0, "the followed branch stands merged into the landing branch");
		assert.equal(spawnSync("git", ["-C", mac.repo, "merge-tree", "--write-tree", "origin/base", "origin/develop"]).status, 0, "merging the followed branch again asks for no settlement");

		// The real finish node on the real landing note: the Notice the Project Manager
		// gets says the Epic can be opened.
		const finished = spawnSync(join(root, "bin", "finish"), ["factory-resolver"], {
			cwd: worktree,
			encoding: "utf8",
			env: {
				...process.env,
				HOME: mac.home,
				PATH: `${join(mac.dir, "bin")}:${process.env.PATH ?? ""}`,
				BD_STATE: join(mac.dir, "beads.json"),
				HERDR_LOG: join(mac.dir, "herdr.log"),
				ARCHON_LOG: join(mac.dir, "archon.log"),
				ARTIFACTS_DIR: artifacts,
				WORKFLOW_ID: "resolver-run-1",
				ARGUMENTS: `pm-repo · ${epic}`,
			},
		});

		assert.equal(finished.status, 0, finished.stderr);
		assert.match(mac.notice("pm-repo"), /Epic fac-9 can be opened/, "the Notice says the Epic can be opened");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing-follows resolver in a project that lands by pull request still lands a merge the followed branch stands merged in, and opens no pull request", () => {
	const mac = makeMac({ pullRequest: true });

	try {
		const { artifacts, worktree, env } = startLandingFollowsRun(mac);

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target", { env }).status, 0);
		stubResolveFollowsMerge(worktree);

		for (const node of ["checks", "approve-epic", "land-epic"]) {
			const done = runResolverNode(mac, worktree, artifacts, node, { env });
			assert.equal(done.status, 0, `${node}: ${done.stderr}`);
		}

		assert.equal(mac.ghCalls(), "", "no pull request was opened for a merge landing");
		assert.equal(fileAt(mac, "base", "clash.txt"), "the landing branch's work\nthe followed branch's work\n", "the landing branch carries the settlement");
		git(mac.repo, "fetch", "-q", "origin", "base", "develop");
		assert.equal(spawnSync("git", ["-C", mac.repo, "merge-base", "--is-ancestor", "origin/develop", "origin/base"]).status, 0, "the followed branch stands merged into the landing branch");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open to be opened");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing-follows resolver that judges the two sides opposite puts one decision Ask on the unopened Epic and lands nothing", () => {
	const mac = makeMac();

	try {
		const { artifacts, worktree, env } = startLandingFollowsRun(mac);
		const baseBefore = ref(mac, "base");
		const developBefore = ref(mac, "develop");

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target", { env }).status, 0);
		git(worktree, "fetch", "-q", "origin", "develop");
		const merged = spawnSync("git", ["-C", worktree, "merge", "--no-commit", "refs/remotes/origin/develop"], { encoding: "utf8" });
		assert.notEqual(merged.status, 0, "the stub merge meets the clash it judges");
		git(worktree, "merge", "--abort");

		const question = "If the landing branch wins, you won't see the followed work's prompt. If the followed branch wins, every save asks first. Which should you see?";
		const result = runResolverNode(mac, worktree, artifacts, "opposite", { env, splice: { "$resolve.output.question": question } });

		assert.equal(result.status, 0, result.stderr);
		const asks = mac.comments(epic).filter((comment) => comment.startsWith("Ask: "));
		assert.equal(asks.length, 1, "exactly one Ask stands on the Epic");
		assert.equal(asks[0].split("\n").at(-1), `Question: ${question}`, "the Ask holds the resolver's question exactly as worded");
		assert.match(readFileSync(join(artifacts, "resolver-ending"), "utf8"), /put one decision Ask on Bead fac-9 and landed nothing, with the landing branch base and the followed branch develop as they were/, "the ending note bin/finish reports");
		assert.equal(ref(mac, "base"), baseBefore, "the landing branch did not move");
		assert.equal(ref(mac, "develop"), developBefore, "the followed branch did not move");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing-follows settlement that leaves the landing branch's files as they are still lands, so the followed branch stands merged", () => {
	const mac = makeMac();

	try {
		const { artifacts, worktree, env } = startLandingFollowsRun(mac);
		const baseTip = ref(mac, "base");

		assert.equal(runResolverNode(mac, worktree, artifacts, "resolver-target", { env }).status, 0);

		// The settlement the landing side wins outright: a merge commit of the two tips
		// carrying the landing branch's own tree, as when the person answers that side
		// wins where the two clashed and nothing else differs.
		const settled = git(worktree, "commit-tree", `${baseTip}^{tree}`, "-p", baseTip, "-p", ref(mac, "develop"), "-m", `settled the clash between base and develop for ${epic}`);
		git(worktree, "reset", "-q", "--hard", settled);

		for (const node of ["checks", "approve-epic", "land-epic"]) {
			const done = runResolverNode(mac, worktree, artifacts, node, { env });
			assert.equal(done.status, 0, `${node}: ${done.stderr}`);
		}

		assert.notEqual(ref(mac, "base"), baseTip, "the merge commit landed on the landing branch");
		assert.equal(fileAt(mac, "base", "clash.txt"), "the landing branch's work\n", "the landing branch's files stand as they were");
		git(mac.repo, "fetch", "-q", "origin", "base", "develop");
		assert.equal(spawnSync("git", ["-C", mac.repo, "merge-base", "--is-ancestor", "origin/develop", "origin/base"]).status, 0, "the followed branch stands merged into the landing branch, so em opens the Epic");
		assert.match(readFileSync(join(artifacts, "landing"), "utf8"), /Epic fac-9 can be opened/, "the landing note bin/finish reports says the Epic can be opened");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});
