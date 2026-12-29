/**
 * The one temporary Mac the landing tests share (fac-as77.198.6): a repo on main (and
 * develop, where asked) with its bare remote, the Epic Manager's worktree, stand-ins for
 * bd, herdr, archon and gh, and a Beads store the stand-in bd holds. Each test file's
 * process makes the Mac once for each set of choices and copies it per test, so the
 * four files share this one builder instead of each building a Mac its own way.
 * Every subject runs the Factory itself through `Mac.run`, which is `bin/factory`.
 * What only one subject needs stays in that subject's file beside its tests: reach
 * picks a test file by the names in its own text, so the program one subject runs is
 * named only where that subject's tests stand. A subject's own helpers — the release
 * stand-ins, the kept-worktree checks, the resolver's shell nodes — live with it there.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { copyOf, putStandInBd } from "./copy-template.ts";
import { scratchDir } from "./scratch.ts";

export const root = join(import.meta.dirname, "..", "..");
const factoryCommand = join(root, "bin", "factory");
export const epic = "fac-9";
export const epicBranch = "fac-9-epic-work";
export const rootBead = "fac-0";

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

export type Mac = {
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

export const git = (repo: string, ...args: Array<string>): string =>
	execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" }).trim();

export const ref = (mac: Mac, branch: string): string =>
	execFileSync("git", ["-C", mac.remote, "rev-parse", `refs/heads/${branch}`], { encoding: "utf8" }).trim();

export const fileAt = (mac: Mac, branch: string, path: string): string =>
	execFileSync("git", ["-C", mac.remote, "show", `${branch}:${path}`], { encoding: "utf8" });

/**
 * The last line of `factory land`'s output, without its `factory:` prefix: the line the
 * epic review's land-epic node keeps as the landing note bin/finish reads (`tail -1`),
 * so the Notice a Project Manager gets carries only what this line carries.
 */
export const lastLandingLine = (stdout: string): string => {
	const lines = stdout.split("\n").filter((line) => line.length > 0);

	return (lines.at(-1) ?? "").replace(/^factory: /, "");
};

/** A full-check stand-in that records each run, so a test can count the checks a move ran. */
export const countingCheck = (mac: Mac) => {
	const count = join(mac.dir, "check-count.txt");
	const check = join(mac.dir, "counting-check.sh");
	writeFileSync(check, `#!/bin/sh\nprintf 'ran\\n' >> "$CHECK_COUNT"\n`, { mode: 0o755 });

	return { check, count };
};

/** How many times a counting check ran, or 0 while its file was never written. */
export const checkRuns = (count: string): number =>
	(existsSync(count) ? readFileSync(count, "utf8").trim().split("\n").filter(Boolean) : []).length;

/** A clone beside the bare remote that a check can push a commit from, standing in for another writer. */
export const concurrentWriter = (mac: Mac, branch: string): string => {
	const writer = join(mac.dir, `writer-${branch.replaceAll("/", "-")}`);
	execFileSync("git", ["clone", "-q", mac.remote, writer]);
	git(writer, "config", "user.name", "Factory Test");
	git(writer, "config", "user.email", "factory-test@example.invalid");
	git(writer, "checkout", "-q", branch);

	return writer;
};

/** Runs the stand-in bd on a test Mac, as a Manager at the Beads edge would, failing the test on its error. */
export const runBd = (mac: Mac, ...args: Array<string>): void => {
	const result = spawnSync(join(mac.dir, "bin", "bd"), args, {
		cwd: mac.repo, encoding: "utf8", env: { ...process.env, HOME: mac.home, BD_STATE: join(mac.dir, "beads.json") },
	});

	assert.equal(result.status, 0, result.stderr || result.stdout);
};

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
export const finishMac = (dir: string, options: MacOptions): Mac => {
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
export const makeMac = (options: MacOptions = {}): Mac => finishMac(copyOf(JSON.stringify(options), () => buildMac(options)).dir, options);

/** Where the destinations stood before a landing, and what the landing said. */
type Landing = { before: { develop: string; main: string }; result: { status: number | null; stdout: string; stderr: string } };

/** The one landing of each landed Mac this file's copies are made of, by the folder it ran in. */
const landings = new Map<string, Landing>();

/**
 * A Mac whose approved Epic `factory land` has landed, and that landing: a copy of one that ran for
 * real, because many tests read what a plain landing left or go on from it (fac-as77.158.6).
 */
export const landedMac = (options: MacOptions = {}): Landing & { mac: Mac } => {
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

/** Puts the landing Ask and takes the Human's answer, the way a PM and the Human do. */
export const askLanding = (mac: Mac, bead: string, answer?: string, mark?: "yes" | "no"): void => {
	const asked = mac.run(["ask", bead, "landing", "Land this on the next branch?"]);
	assert.equal(asked.status, 0, asked.stderr);

	if (answer !== undefined) {
		const answered = mac.run(["answer", ...(mark ? [`--${mark}`] : []), bead, ...answer.split(" ")], { pmAgent: null });
		assert.equal(answered.status, 0, answered.stderr);
	}
};

/** The path a refusal names as holding a check's whole output, read out of what the caller was shown. */
export const namedSavedOutput = (shown: string): string => {
	const named = /whole output is saved at (\S+)/.exec(shown);
	assert.ok(named, "the refusal names the file holding the whole output");

	return named[1];
};
