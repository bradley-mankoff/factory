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
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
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
	beads: Record<string, BeadState>;
	unreadable?: Array<string>;
	waitingExtras?: Array<JsonValue>;
};

/** The JSON values a stand-in bd state file can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A guard that checks a parsed JSON object before the test reads its fields. */
function isRecord(value: unknown): value is Record<string, JsonValue> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** One comment as bd shows it, before the test reads its text. */
type CommentRow = { text: string };

/** A guard that checks one comment row before the test reads its text. */
function isCommentRow(value: unknown): value is CommentRow {
	return isRecord(value) && typeof value.text === "string";
}

/** A guard that checks one Bead as bd shows it before the test reads its status. */
function isShownBead(value: unknown): value is ShownBead {
	return isRecord(value) && typeof value.status === "string" && (value.close_reason === undefined || typeof value.close_reason === "string");
}

/** A guard that checks the stand-in bd's state file before a test edits it. */
function isBeadsState(value: unknown): value is BeadsState {
	return isRecord(value) && isRecord(value.beads);
}

type Mac = {
	dir: string;
	home: string;
	repo: string;
	remote: string;
	epicWorktree: string;
	herdrLog: string;
	run: (args: Array<string>, options?: { pmAgent?: string | null; env?: Record<string, string> }) => { status: number | null; stdout: string; stderr: string };
	/** Adds a Bead under the Epic, as to-beads makes one: a task whose parent is the Epic, or another parent where one is named, carrying the labels named where given, at the status named where given. */
	addBead: (id: string, parent?: string, options?: { labels?: Array<string>; status?: string }) => void;
	/** Closes a Bead through the stand-in bd, as a Manager settling it would. */
	closeBead: (id: string) => void;
	/** Makes bd fail to answer for one Bead's record, as a broken Beads read would. */
	makeBeadUnreadable: (id: string) => void;
	/** Makes bd answer for one Bead's record again, as a repaired Beads read would. */
	makeBeadReadable: (id: string) => void;
	/** Adds one raw entry bd's waiting-on-human list answers, malformed ones included. */
	addWaitingExtra: (entry: JsonValue) => void;
	/** Takes the raw extra entries off bd's waiting-on-human list, so it names only Beads again. */
	clearWaitingExtras: () => void;
	approveEpicReview: (head?: string, base?: string) => void;
	herdrCalls: () => Array<string>;
	bead: (id: string) => ShownBead;
	/** The comments bd holds on a Bead, as texts. */
	comments: (id: string) => Array<string>;
	ghCalls: () => string;
	notice: (pane: string) => string;
	accumulated: () => string;
	/** The GM's kept-for-catch-up store (gm.kept, beside its Notice file), or "" while nothing is kept there. */
	kept: () => string;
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

/** One temporary Mac: a repo on main (and develop, where asked), an Epic branch with two
 * commits (one per Bead, as a built Epic's branch carries) pushed to a bare remote, the
 * EM's worktree on that branch, and stand-ins for bd, herdr and archon on PATH. The Profile lands by squash and names the repo, so bin/land
 * reaches the bare remote. */
const makeMac = (
	options: { develop?: boolean; pullRequest?: boolean; strayRootLabel?: boolean; landingBranch?: string; noHerdr?: boolean; ownerPane?: boolean } = {},
): Mac => {
	const dir = scratchDir("factory-land-epic-");
	const home = join(dir, "home");
	const bin = join(dir, "bin");
	const repo = join(dir, "repo");
	const remote = join(dir, "remote.git");
	const herdrLog = join(dir, "herdr.log");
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

	const beads = {
		[rootBead]: {
			id: rootBead,
			issue_type: "epic",
			title: "repo",
			status: "open",
			labels: ["project-root"],
			comments: [],
		},
		[epic]: epicBead,
	};

	writeFileSync(stateFile, JSON.stringify({ beads }) + "\n");

	// Beads, at the edge, holding its state in one file the way a database would: a test
	// reads back what factory ask, factory answer and factory land wrote through it.
	writeFileSync(
		join(bin, "bd"),
		`#!/usr/bin/env node
const fs = require("node:fs");
let args = process.argv.slice(2);
const at = args.indexOf("-C");
if (at !== -1) args = args.slice(at + 2);
const state = JSON.parse(fs.readFileSync(process.env.BD_STATE, "utf8"));
const save = () => fs.writeFileSync(process.env.BD_STATE, JSON.stringify(state) + "\\n");
const pub = (b) => ({ id: b.id, issue_type: b.issue_type, title: b.title, status: b.status, close_reason: b.close_reason, parent: b.parent, labels: b.labels, created_at: "2026-12-01T00:00:00Z" });
const verb = args[0];
const beadId = (verb === "comments" && args[1] === "add") || verb === "label" ? args[2] : args[1];
const bead = state.beads[beadId];
if (verb === "show") {
	if ((state.unreadable || []).includes(beadId)) { process.stderr.write("bd: error: could not read " + beadId + "\\n"); process.exit(1); }
	// An absent Bead, as bd answers one: exit 1, the not-found line on stderr and its error object on stdout.
	if (!bead) { process.stderr.write("Issue " + beadId + " not found\\n"); process.stdout.write(JSON.stringify({ error: "no issues found matching the provided IDs" }) + "\\n"); process.exit(1); }
	process.stdout.write(JSON.stringify([pub(bead)]) + "\\n");
} else if (verb === "comments" && args[1] === "add") {
	bead.comments.push({ text: args[3] }); save();
} else if (verb === "comments") {
	process.stdout.write(JSON.stringify(bead ? bead.comments : []) + "\\n");
} else if (verb === "label" && args[1] === "list") {
	process.stdout.write(JSON.stringify(bead ? bead.labels : []) + "\\n");
} else if (verb === "label" && args[1] === "add") {
	if (process.env.BD_FAIL_LABEL === args[3]) { process.stderr.write("bd: could not add the label " + args[3] + "\\n"); process.exit(1); }
	if (bead && !bead.labels.includes(args[3])) bead.labels.push(args[3]); save();
} else if (verb === "label" && args[1] === "remove") {
	if (process.env.BD_FAIL_LABEL === args[3]) { process.stderr.write("bd: could not remove the label " + args[3] + "\\n"); process.exit(1); }
	if (bead) bead.labels = bead.labels.filter((l) => l !== args[3]); save();
} else if (verb === "export") {
	for (const b of Object.values(state.beads)) {
		process.stdout.write(JSON.stringify({ ...pub(b), comments: b.comments }) + "\\n");
	}
} else if (verb === "list") {
	const flag = args.indexOf("--label");
	const label = flag === -1 ? null : args[flag + 1];
	const li = args.indexOf("--label-pattern");
	const pattern = li === -1 ? null : args[li + 1];
	let all = Object.values(state.beads);
	if (label) all = all.filter((b) => b.labels.includes(label));
	if (pattern) {
		const prefix = pattern.replace(/:\\*$/, ":");
		all = all.filter((b) => b.labels.some((l) => l.startsWith(prefix)));
	}
	let rows = all.map(pub);
	if (label === "waiting-on-human" && Array.isArray(state.waitingExtras)) rows = rows.concat(state.waitingExtras);
	process.stdout.write(JSON.stringify(rows) + "\\n");
} else if (verb === "close") {
	if (process.env.BD_FAIL_CLOSE === beadId) { process.stderr.write("bd: could not close " + beadId + "\\n"); process.exit(1); }
	if (!bead) { process.stderr.write("bd: no bead\\n"); process.exit(1); }
	const reasonAt = args.indexOf("--reason");
	bead.status = "closed";
	bead.close_reason = reasonAt === -1 ? "" : args[reasonAt + 1];
	save();
} else if (verb === "update") {
	const add = args.indexOf("--add-label");
	const rem = args.indexOf("--remove-label");
	if (bead && add !== -1 && !bead.labels.includes(args[add + 1])) bead.labels.push(args[add + 1]);
	if (bead && rem !== -1) bead.labels = bead.labels.filter((l) => l !== args[rem + 1]);
	save();
}
process.exit(0);
`,
		{ mode: 0o755 },
	);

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

	writeFileSync(join(bin, "archon"), `#!/bin/sh\nif [ "$1 $2" = "workflow attention" ] && [ "$3" = "--json" ]; then printf '{"items":[]}\\n'; exit 0; fi\nprintf '{"ok":false}\\n'\nexit 1\n`, { mode: 0o755 });

	// GitHub, at the edge, for a pull-request landing: it records each call, opens one
	// pull request naming the branch and base it was given, answers its head from the
	// bare remote, and merges by moving the base branch there, as a squash merge would.
	writeFileSync(
		join(bin, "gh"),
		`#!/usr/bin/env node
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const args = process.argv.slice(2);
fs.appendFileSync(process.env.GH_LOG, args.join(" ") + "\\n");
const flag = (name) => { const at = args.indexOf(name); return at === -1 ? "" : args[at + 1]; };
const read = (f) => fs.readFileSync(f, "utf8").trim();
const url = "https://github.com/example/repo/pull/7";
if (args[1] === "create") {
	fs.writeFileSync(process.env.GH_OPEN, url);
	fs.writeFileSync(process.env.GH_HEAD, flag("--head").split(":").pop());
	fs.writeFileSync(process.env.GH_BASE, flag("--base"));
	process.stdout.write(url + "\\n");
} else if (args[1] === "view") {
	if (flag("--json") === "url") process.stdout.write(read(process.env.GH_OPEN) + "\\n");
	else if (flag("--json") === "headRefOid") {
		const head = execFileSync("git", ["-C", process.env.REMOTE, "rev-parse", "refs/heads/" + read(process.env.GH_HEAD)], { encoding: "utf8" }).trim();
		process.stdout.write(head + "\\n");
	} else process.exit(1);
} else if (args[1] === "merge") {
	const head = execFileSync("git", ["-C", process.env.REMOTE, "rev-parse", "refs/heads/" + read(process.env.GH_HEAD)], { encoding: "utf8" }).trim();
	execFileSync("git", ["-C", process.env.REMOTE, "update-ref", "refs/heads/" + read(process.env.GH_BASE), head]);
	for (const f of [process.env.GH_OPEN, process.env.GH_HEAD, process.env.GH_BASE]) fs.rmSync(f, { force: true });
} else process.exit(1);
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
		// A Mac with no herdr: only the stand-in bin, node's own folder (so the node stand-ins
		// still run) and the system folders, none of which holds a herdr.
		PATH: options.noHerdr ? `${bin}:${dirname(process.execPath)}:/usr/bin:/bin` : `${bin}:${process.env.PATH ?? ""}`,
		SHELL: join(bin, "login-shell"),
		BD_STATE: stateFile,
		HERDR_LOG: herdrLog,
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

	const run = (args: Array<string>, runOptions: { pmAgent?: string | null; env?: Record<string, string> } = {}) => {
		const childEnv = { ...env };

		if (runOptions.pmAgent === null) {delete childEnv.FACTORY_PM_AGENT;}
		else if (runOptions.pmAgent) {childEnv.FACTORY_PM_AGENT = runOptions.pmAgent;}

		if (runOptions.env) {Object.assign(childEnv, runOptions.env);}

		const result = spawnSync(factoryCommand, args, { cwd: repo, encoding: "utf8", env: childEnv });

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
		const unspent = spawnSync(join(bin, "bd"), ["label", "remove", epic, "landing-used"], { encoding: "utf8", env });
		assert.equal(unspent.status, 0, unspent.stderr);
		const labelled = spawnSync(join(bin, "bd"), ["label", "add", epic, `epic-review-approved:${approvedHead}`], { encoding: "utf8", env });
		assert.equal(labelled.status, 0, labelled.stderr);

		if (base !== undefined) {
			const compared = spawnSync(join(bin, "bd"), ["label", "add", epic, `epic-review-approved-on:${base}:${approvedHead}`], { encoding: "utf8", env });
			assert.equal(compared.status, 0, compared.stderr);
		}
	};

	const comments = (id: string): Array<string> => {
		const shown = spawnSync(join(bin, "bd"), ["comments", id, "--json"], { encoding: "utf8", env });
		assert.equal(shown.status, 0, shown.stderr);
		const parsedRows: unknown = JSON.parse(shown.stdout);

		if (!Array.isArray(parsedRows) || !parsedRows.every(isCommentRow)) {
			throw new Error(`bd comments ${id} answered with no comment rows`);
		}

		return parsedRows.map((row) => row.text);
	};

	const bead = (id: string): ShownBead => {
		const shown = spawnSync(join(bin, "bd"), ["show", id, "--json"], { encoding: "utf8", env });
		assert.equal(shown.status, 0, shown.stderr);
		const parsedRows: unknown = JSON.parse(shown.stdout);

		if (!Array.isArray(parsedRows) || !parsedRows.every(isShownBead)) {
			throw new Error(`bd show ${id} answered with no Bead rows`);
		}

		const rows = parsedRows;
		assert.equal(rows.length, 1, `bd show ${id} answers one Bead`);

		return rows[0];
	};

	const editState = (mutate: (state: BeadsState) => void): void => {
		const parsed: unknown = JSON.parse(readFileSync(stateFile, "utf8"));

		if (!isBeadsState(parsed)) {
			throw new Error("the stand-in bd holds no readable state");
		}

		const state = parsed;
		mutate(state);
		writeFileSync(stateFile, `${JSON.stringify(state)}\n`);
	};

	const addBead = (id: string, parent: string = epic, options: { labels?: Array<string>; status?: string } = {}): void => {
		editState((state) => {
			state.beads[id] = { id, issue_type: "task", title: `${id} work`, status: options.status ?? "open", parent, labels: options.labels ?? [], comments: [] };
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

	const makeBeadReadable = (id: string): void => {
		editState((state) => {
			state.unreadable = (state.unreadable ?? []).filter((unreadable) => unreadable !== id);
		});
	};

	const addWaitingExtra = (entry: JsonValue): void => {
		editState((state) => {
			state.waitingExtras = [...(state.waitingExtras ?? []), entry];
		});
	};

	const clearWaitingExtras = (): void => {
		editState((state) => {
			state.waitingExtras = [];
		});
	};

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
	const accumulated = (): string => noticesFileText("gm.accumulated");
	const kept = (): string => noticesFileText("gm.kept");

	const addProfileLine = (line: string): void => {
		appendFileSync(join(home, ".config", "factory", "profile"), `${line}\n`);
	};

	return { dir, home, repo, remote, epicWorktree, herdrLog, run, approveEpicReview, herdrCalls, bead, ghCalls, notice, accumulated, kept, addProfileLine, comments, closeBead, addBead, makeBeadUnreadable, makeBeadReadable, addWaitingExtra, clearWaitingExtras, };

};

/** Puts the landing Ask and takes the Human's answer, the way a PM and the Human do. */
const askLanding = (mac: Mac, bead: string, answer?: string): void => {
	const asked = mac.run(["ask", bead, "landing", "Land this on the next branch?"]);
	assert.equal(asked.status, 0, asked.stderr);

	if (answer !== undefined) {
		const answered = mac.run(["answer", bead, ...answer.split(" ")], { pmAgent: null });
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
		assert.equal(mac.run(["ask", "fac-10", "grilling", "Which feed?"]).status, 0);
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
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");

		// The approval was left unused: once bd can read the Bead again and the Human
		// has answered, the same approval lands it.
		mac.makeBeadReadable("fac-10");
		assert.equal(mac.run(["answer", "fac-10", "the mirror"], { pmAgent: null }).status, 0);
		// The answered child itself still stands open, which blocks the Epic's close:
		// settle it, and the same approval lands the Epic (fac-as77.70.1).
		mac.closeBead("fac-10");
		const landed = mac.run(["land", epic]);
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.notEqual(ref(mac, "develop"), before, "the unused approval lands the Epic once the chain reads and the Ask is answered");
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
		assert.ok(existsSync(mac.epicWorktree), "the EM's worktree stands");

		// The approval was left unused: once the list names only Beads, the same
		// approval lands the Epic.
		mac.clearWaitingExtras();
		const landed = mac.run(["land", epic]);
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.notEqual(ref(mac, "develop"), before, "the unused approval lands the Epic once the waiting list reads");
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

		// The approval was left unused: the same approval lands the Epic on the branch it compared against.
		const landed = mac.run(["land", epic, "--onto", "develop"]);
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n", "the unused approval lands the Epic on develop");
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

		// The approval was left unused in the only way a moved head allows: no landing-used mark stands,
		// so a fresh review approving the current head against develop lands the Epic.
		mac.approveEpicReview(undefined, "develop");
		const landed = mac.run(["land", epic, "--onto", "develop"]);
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n", "a fresh approval of the current head lands the Epic on develop");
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

		// The approval was left unused: once the Profile no longer protects develop, the same approval lands it.
		writeFileSync(join(mac.home, ".config", "factory", "profile"), `LANDING=squash\nPROTECTED_TARGETS="repo"\n`);
		const landed = mac.run(["land", epic, "--onto", "develop"]);
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n", "the unused approval lands the Epic once develop is unprotected");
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

void test("factory land with no --onto refuses a landing branch the Profile protects, by name, moves nothing and leaves the approval unused", () => {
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
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land with no --onto lands on a protected landing branch once the Profile no longer protects it, on the approval the refusal left unused", () => {
	const mac = makeMac({ landingBranch: "owner/poc" });

	try {
		mac.approveEpicReview();
		writeFileSync(join(mac.home, ".config", "factory", "profile"), `LANDING=squash\nPROTECTED_TARGETS="repo:owner/poc"\n`);
		const refused = mac.run(["land", epic]);
		assert.notEqual(refused.status, 0, "a protected landing branch is refused first, leaving the approval unused");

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
		askLanding(mac, rootBead, "no, the heading is wrong");

		assert.match(mac.notice("pm-repo"), /no, the heading is wrong/, "the PM's Notice file carries the Human's words");
		assert.doesNotMatch(mac.notice(`em-repo-${epic}`), /no, the heading is wrong/, "the rejection is not sent to the EM");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

for (const answer of [
	"yes",
	"Yes.",
	"YES!",
	"yep",
	"ok",
	"lgtm",
	"approve",
	"yes, ship it",
	"sounds good",
	"land",
	"Land.",
	"LAND!",
	"land it",
	"i do approve the landing",
	"I approve",
	"i do approve the landing, fwiw",
	"please approve it",
	"please land it",
	"yes, no changes needed",
	"Yes, no objections",
	"sure, no problem",
	"lgtm, nothing to rework",
	"yes, why not",
	"approve. not a single issue",
	"i approve, no rework needed",
	"i approve the rework",
	"i approve the reworked version",
	"i approve, no changes needed",
	"i approve, not a single issue",
	"i approve, never seen a problem",
]) {
	void test(`factory land --promote lands develop on main when its landing Ask was answered '${answer}'`, () => {
		const mac = makeMac();

		try {
			mac.approveEpicReview();
			assert.equal(mac.run(["land", epic]).status, 0);
			askLanding(mac, rootBead, answer);
			const before = ref(mac, "main");

			const result = mac.run(["land", "--promote"]);

			assert.equal(result.status, 0, result.stderr || result.stdout);
			assert.notEqual(ref(mac, "main"), before, "main moved");
			assert.equal(fileAt(mac, "main", "epic.txt"), "the Epic's work\n", "the Epic's work reached main");
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	});
}

for (const answer of [
	"no",
	"nope",
	"not yet",
	"reject",
	"wait",
	"no, rework X",
	"don't land it",
	"please don't land it",
	"do not land it",
	"i do not approve the landing",
	"rework the heading",
	"please rework the heading",
	"i can't approve this",
	"i cannot approve this",
	"i won't approve",
	"i cant approve this",
	"i wont approve",
	"let's not land it",
	"rework",
	"please rework",
]) {
	void test(`factory land --promote refuses and moves nothing for a plain no: '${answer}'`, () => {
		const mac = makeMac();

		try {
			askLanding(mac, rootBead, answer);
			const before = ref(mac, "main");

			const result = mac.run(["land", "--promote"]);

			assert.notEqual(result.status, 0, `a promotion answered '${answer}' is refused`);
			assert.match(result.stderr, /rejected/, `an answer of '${answer}' reads as a rejection`);
			assert.equal(ref(mac, "main"), before, `main does not move on '${answer}'`);
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	});
}

for (const answer of [
	"what does this change?",
	"hmm",
	"i approve, but fix the heading first",
	"i approve, but please fix the typo first",
	"i approve, but wait until tomorrow",
	"i approve, but hold it until monday",
	"i approve but hold off for now",
	"i approve, but later",
	"i approve, land it later",
	"i approve, after the tests pass",
	"i approve once ci is green",
	"I approve, but only after the fix",
	"i have no objection to landing it",
	"i see no reason not to land it",
	"why not land it",
	"why not land it?",
	"does it need rework?",
	"can you rework it?",
	"I approve, but rework the heading first",
	"i approve the landing, but not yet",
	"i approve, not landing yet",
	"I do approve, but no landing until tomorrow",
	"i approve, but not until tomorrow",
	"i approve, not without changes",
	"i approve, not without rework",
	"i approve, not without a fix",
	"i approve, no fix yet",
	"i approve, no changes yet",
	"i approve, nothing fixed yet",
	"i approve, not yet seen a problem",
	"i approve, nothing was fixed",
	"i approve, nothing is fixed",
	"i approve, nothing fixed",
	"i approve, not fixed",
	"i approve, not fixed at all",
	"i approve, not reworked",
	"i approve, nothing reworked",
	"i approve, never fixed",
	"i approve, no it is a problem",
	"i approve, nothing needs fixing",
	"i approve, can't rework it",
	"reworked version looks good, land it",
	"rework not needed, land it",
	"rework isn't needed, approve",
	"please rework nothing, ship it",
	"rework looks good, land it",
	"rework of the heading looks good, land it",
	"rework: looks good, land it",
	"Rework: done. Land it.",
	"rework, approved",
	"rework: fine",
	"rework. approved.",
	"rework approved",
	"rework approved, land it",
	"rework lgtm, land it",
	"rework accepted",
	"rework ok",
	"rework verified",
	"rework passed",
	"rework later, land now",
	"rework next time, land it",
	"i approve \uD83D\uDC4E",
	"i approve, \u274C",
	"i approve \uD83D\uDEAB",
	"i approve \u26D4",
	"i approve \uD83D\uDED1",
]) {
	void test(`factory land --promote refuses as neither yes nor no an answer that opens with neither: '${answer}'`, () => {
		const mac = makeMac();

		try {
			askLanding(mac, rootBead, answer);
			const before = ref(mac, "main");

			const result = mac.run(["land", "--promote"]);

			assert.notEqual(result.status, 0, `a promotion answered '${answer}' is refused`);
			assert.match(result.stderr, /neither a yes nor a no/, `an answer of '${answer}' is neither yes nor no`);
			assert.match(result.stderr, /ask again/i, "the refusal tells the Manager to ask again");
			assert.doesNotMatch(result.stderr, /one word: approve/, "the refusal does not demand the one word approve");
			assert.equal(ref(mac, "main"), before, `main does not move on '${answer}'`);
		} finally {
			rmSync(mac.dir, { recursive: true, force: true });
		}
	});
}

void test("an epic-review approval is used once: landing again on the same approval is refused", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		assert.equal(mac.run(["land", epic]).status, 0);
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
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		assert.equal(mac.run(["land", epic]).status, 0);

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
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		const before = { develop: ref(mac, "develop"), main: ref(mac, "main") };

		const result = mac.run(["land", epic]);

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
	const mac = makeMac({ develop: false });

	try {
		mac.approveEpicReview();
		const before = ref(mac, "main");

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "main"), before, "main moved");
		assert.equal(fileAt(mac, "main", "epic.txt"), "the Epic's work\n", "the Epic's work reached main");
		assert.ok(!existsSync(mac.epicWorktree), "the EM's worktree is removed");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("with the epic review's approval, factory land lands the Epic branch by pull request where the project lands that way", () => {
	const mac = makeMac({ pullRequest: true });

	try {
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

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
	// its line is left either way (kept for the catch-up while the reaching-main
	// setting is off), and the last line names the kept worktree with what it holds.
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
		assert.match(mac.kept(), /Work reached main in repo: fac-9 landed on main/, "the work-reached-main line is left even though the worktree stands");
		assert.equal(mac.accumulated(), "", "nothing waits in the handed file while the reaching-main setting is off");
		const lastLine = lastLandingLine(result.stdout);
		assert.match(lastLine, /squashed onto main and pushed it/, "the last line names the landing's reason");
		assert.match(lastLine, /closed the Epic Bead/, "the last line names the outcome");
		assert.match(lastLine, /kept its worktree at .+, which holds untracked file notes\.txt/, "the last line names the kept worktree and what it holds");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a landing that happened closes the Epic Bead with the squash in its reason", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();

		const result = mac.run(["land", epic]);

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
	const mac = makeMac({ pullRequest: true });

	try {
		mac.approveEpicReview();

		const result = mac.run(["land", epic]);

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

		// The approval was left unused: once the deferred child is settled, the same approval lands the Epic.
		mac.closeBead("fac-10");
		const landed = mac.run(["land", epic]);
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.notEqual(ref(mac, "develop"), before.develop, "the unused approval lands the Epic once the child is settled");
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
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		assert.equal(mac.run(["land", epic]).status, 0);
		askLanding(mac, rootBead, "approve");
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

		askLanding(mac, rootBead, "approve");
		const promoted = mac.run(["land", "--promote"]);

		assert.equal(promoted.status, 0, promoted.stderr || promoted.stdout);
		assert.equal(fileAt(mac, "main", "more-dev.txt"), "the next develop work\n", "the new approval promotes the new work");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote by pull request moves develop onto main and keeps develop standing", () => {
	const mac = makeMac({ pullRequest: true });

	try {
		mac.approveEpicReview();
		assert.equal(mac.run(["land", epic]).status, 0);
		askLanding(mac, rootBead, "approve");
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
		askLanding(mac, rootBead, "approve");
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
	const mac = makeMac({ strayRootLabel: true });

	try {
		// An Epic lands on its epic review's approval now, not a landing Ask (fac-mre8.28);
		// the inherited label must still not take it for the root Bead (fac-mre8.31).
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "develop"), before, "develop moved");
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n", "the Epic's work reached develop");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a rejected landing on an Epic that inherited the root Bead's label reaches its Epic Manager", () => {
	const mac = makeMac({ strayRootLabel: true });

	try {
		askLanding(mac, epic, "reject the heading is wrong");

		const notice = mac.notice(`em-repo-${epic}`);
		assert.match(notice, /reject the heading is wrong/, "the EM's Notice file carries the Human's words");
		assert.doesNotMatch(mac.notice("pm-repo"), /reject the heading is wrong/, "the rejection is not left for the PM instead");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote takes its approval from the root Bead when a child Epic inherited the root Bead's label", () => {
	const mac = makeMac({ strayRootLabel: true });

	try {
		mac.approveEpicReview();
		assert.equal(mac.run(["land", epic]).status, 0);
		askLanding(mac, rootBead, "approve");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "main"), before, "main moved");
		assert.equal(fileAt(mac, "main", "epic.txt"), "the Epic's work\n", "develop's work reached main");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land onto main with the reaching-main setting on writes one dated work-reached-main line to the GM's accumulated file, and no Notice", () => {
	// While GM_REACHING_MAIN is on, work reaching main takes today's route unchanged
	// (fac-as77.31.5): the dated line waits in the handed-with-next-message file
	// (gm.accumulated), never as a Notice, and nothing waits in the kept store.
	const mac = makeMac({ develop: false });

	try {
		mac.addProfileLine("GM_REACHING_MAIN=yes");
		mac.approveEpicReview();

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(mac.accumulated(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} Work reached main in repo: fac-9 landed on main \(squashed onto main and pushed it\)\n$/, "one accumulated line names the project, the Epic and the landing");
		assert.equal(mac.kept(), "", "nothing is kept for the catch-up while the setting is on");
		assert.doesNotMatch(mac.notice("gm"), /Work reached main/, "the event is not left as a Notice for the GM");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land onto main keeps the work-reached-main line for the catch-up while the reaching-main setting is absent", () => {
	// The setting ships off: a Profile naming no GM_REACHING_MAIN keeps the one dated
	// line in the kept-for-catch-up store (gm.kept, beside the GM's Notice file) and
	// leaves nothing in the handed-with-next-message file, so the GM is handed
	// nothing with the person's next message and wakes nothing (fac-as77.125.2).
	const mac = makeMac({ develop: false });

	try {
		mac.approveEpicReview();

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(mac.kept(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} Work reached main in repo: fac-9 landed on main \(squashed onto main and pushed it\)\n$/, "one kept line names the project, the Epic and the landing");
		assert.equal(mac.accumulated(), "", "nothing waits in the handed file while the setting is off");
		assert.doesNotMatch(mac.notice("gm"), /Work reached main/, "the event is not left as a Notice for the GM");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land onto main keeps the work-reached-main line for the catch-up while the reaching-main setting is no", () => {
	// The shipped off value keeps the same way the absent key does: one dated line
	// in the kept store and nothing in the handed file (fac-as77.125.2).
	const mac = makeMac({ develop: false });

	try {
		mac.addProfileLine("GM_REACHING_MAIN=no");
		mac.approveEpicReview();

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(mac.kept(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} Work reached main in repo: fac-9 landed on main \(squashed onto main and pushed it\)\n$/, "one kept line names the project, the Epic and the landing");
		assert.equal(mac.accumulated(), "", "nothing waits in the handed file while the setting is off");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land onto main warns and still lands when the kept work-reached-main line cannot be kept", () => {
	// A failure to keep the line warns and never fails a landing that already
	// happened, matching today's telling failure: main moved, the command ends
	// well, and the last line names telling the GM among the steps left
	// (fac-as77.125.2). The kept store standing as a folder is where the real
	// bin/tell-pm cannot write its line.
	const mac = makeMac({ develop: false });

	try {
		mkdirSync(join(mac.home, ".local", "share", "factory", "notices", "gm.kept"), { recursive: true });
		mac.approveEpicReview();

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(fileAt(mac, "main", "epic.txt"), "the Epic's work\n", "the work reached main though its line was not kept");
		assert.match(result.stderr, /could not keep the line for the catch-up/, "the command warns that the line was not kept");
		assert.equal(mac.accumulated(), "", "nothing waits in the handed file when keeping fails");
		assert.match(lastLandingLine(result.stdout), /telling the GM the work reached main failed/, "the last line names telling the GM as a step left");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land onto develop leaves neither GM line, because the work has not reached main", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n", "the work reached develop");
		assert.equal(mac.accumulated(), "", "no event waits in the handed file until the work reaches main");
		assert.equal(mac.kept(), "", "no line waits in the kept store until the work reaches main");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote with the reaching-main setting on writes one dated work-reached-main line to the GM's accumulated file", () => {
	// While GM_REACHING_MAIN is on, a promotion takes today's handed route like an
	// Epic landing on main does: one dated accumulated line, and the promotion
	// keeps nothing aside. The landing Ask already kept its own new-question
	// line, so the kept store is read against what it held before the promotion.
	const mac = makeMac();

	try {
		mac.addProfileLine("GM_REACHING_MAIN=yes");
		mac.approveEpicReview();
		assert.equal(mac.run(["land", epic]).status, 0);
		askLanding(mac, rootBead, "approve");
		const keptBefore = mac.kept();

		const result = mac.run(["land", "--promote"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.match(mac.accumulated(), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} Work reached main in repo: develop promoted onto main.*fac-9.*\n$/, "one accumulated line names the project, the promotion and the Epic it carried");
		assert.equal(mac.kept(), keptBefore, "the promotion keeps nothing in the kept store while the setting is on");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote keeps the work-reached-main line for the catch-up while the reaching-main setting is absent", () => {
	// The setting ships off: a promotion's one dated line waits in the kept store
	// with the landing Ask's own line, and nothing reaches the handed file
	// (fac-as77.125.2).
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		assert.equal(mac.run(["land", epic]).status, 0);
		askLanding(mac, rootBead, "approve");
		const keptBefore = mac.kept().split("\n").filter(Boolean);

		const result = mac.run(["land", "--promote"]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		const keptLines = mac.kept().split("\n").filter(Boolean);
		assert.equal(keptLines.length, keptBefore.length + 1, "the promotion keeps one line beside the landing Ask's");
		assert.match(keptLines.at(-1) ?? "", /^\d{4}-\d{2}-\d{2} \d{2}:\d{2} Work reached main in repo: develop promoted onto main.*fac-9.*$/, "the kept line names the project, the promotion and the Epic it carried");
		assert.equal(mac.accumulated(), "", "nothing waits in the handed file while the setting is off");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote ends with one last line naming the promotion's reason and a step bd refused as left", () => {
	// The promotion happened, so the approval's used mark failing is a step left, never a
	// failed promotion: the last line names the reason main moved, the outcome and that step.
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		assert.equal(mac.run(["land", epic]).status, 0);
		askLanding(mac, rootBead, "approve");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"], { env: { BD_FAIL_LABEL: "landing-used" } });

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.notEqual(ref(mac, "main"), before, "main moved: develop promoted onto it");
		const lastLine = lastLandingLine(result.stdout);
		assert.match(lastLine, /promoted develop onto main for repo/, "the last line names the outcome");
		assert.match(lastLine, /squashed onto main and pushed it/, "the last line names the landing's reason");
		assert.match(lastLine, /carrying fac-9/, "the last line names the Epic the promotion carried");
		assert.match(lastLine, /marking fac-0's promotion approval used failed/, "the last line names the approval's used mark as left");
		assert.match(lastLine, /left for the Manager that started the review/, "the last line names the step as left for the Manager that started the review");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("a refused factory land leaves neither GM line", () => {
	const mac = makeMac({ develop: false });

	try {
		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "an Epic with no epic-review approval is refused");
		assert.equal(mac.accumulated(), "", "no work reached main, so no event waits in the handed file");
		assert.equal(mac.kept(), "", "no work reached main, so no line waits in the kept store");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land --promote moves develop onto main after its approved landing Ask, listing the Epics it carries", () => {
	const mac = makeMac();

	try {
		// The Epic lands on develop first, so develop carries it.
		mac.approveEpicReview();
		const landed = mac.run(["land", epic]);
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n");

		askLanding(mac, rootBead, "approve");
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
	const mac = makeMac();
	const bead = "fac-9.1";

	try {
		mac.addBead(bead);
		assert.equal(mac.run(["ask", bead, "decision", "Which headline?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "the short one"], { pmAgent: null }).status, 0);
		assert.equal(mac.run(["ask", bead, "decision", "And which lede?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "the long one"], { pmAgent: null }).status, 0);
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
	const mac = makeMac();
	const bead = "fac-9.1";

	try {
		mac.addBead(bead);
		assert.equal(mac.run(["ask", bead, "decision", "Which headline?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "the short one"], { pmAgent: null }).status, 0);
		assert.equal(mac.run(["ask", bead, "decision", "And which lede?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "the long one"], { pmAgent: null }).status, 0);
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
	const mac = makeMac();
	const bead = "fac-9.1";

	try {
		mac.addBead(bead);
		assert.equal(mac.run(["ask", bead, "decision", "Which headline?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "the short one"], { pmAgent: null }).status, 0);
		assert.equal(mac.run(["acted", bead]).status, 0);
		assert.ok(!mac.bead(bead).labels.includes("answered"), "the first answer is marked acted on");

		assert.equal(mac.run(["ask", bead, "decision", "And which lede?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "the long one"], { pmAgent: null }).status, 0);

		const secondDate = answerDateOf(
			mac.comments(bead).filter((text) => text.startsWith("The Human's answer") || text.startsWith("The GM's answer")).at(-1) ?? "",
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
	const mac = makeMac();
	const bead = "fac-9.1";

	try {
		mac.addBead(bead);
		assert.equal(mac.run(["ask", bead, "decision", "Which headline?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "the short one"], { pmAgent: null }).status, 0);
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

void test("a GM-marked answer counts as an answer in factory acted", () => {
	const mac = makeMac();
	const bead = "fac-9.1";

	try {
		mkdirSync(join(mac.home, ".local", "state", "factory", "gm"), { recursive: true });
		writeFileSync(join(mac.home, ".local", "state", "factory", "gm", "grants"), "spec approval\n");
		mac.addBead(bead);
		assert.equal(mac.run(["ask", bead, "spec-review", "Approve this Spec?"]).status, 0);
		assert.equal(mac.run(["answer", "--gm", bead, "Approved."], { pmAgent: null }).status, 0);
		assert.ok(mac.comments(bead).some((text) => text.startsWith("The GM's answer")), "the answer stands on the Bead as the GM's");

		const gmDate = answerDateOf(mac.comments(bead).find((text) => text.startsWith("The GM's answer")) ?? "");

		assert.ok(gmDate, "the GM-marked answer carries its date");

		const result = mac.run(["acted", bead]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(!mac.bead(bead).labels.includes("answered"), "the answered label is removed");
		assert.ok(mac.comments(bead).at(-1)?.includes(`Acted on ${gmDate}'s answer`), "the comment names the GM-marked answer acted on");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory acted marks an answer acted on an already closed Bead", () => {
	const mac = makeMac();
	const bead = "fac-9.1";

	try {
		mac.addBead(bead);
		assert.equal(mac.run(["ask", bead, "decision", "Which headline?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "the short one"], { pmAgent: null }).status, 0);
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
	const mac = makeMac();
	const bead = "fac-9.1";

	try {
		mac.addBead(bead);
		assert.equal(mac.run(["ask", bead, "decision", "Which headline?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "the short one"], { pmAgent: null }).status, 0);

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
	const mac = makeMac();
	const bead = "fac-9.1";

	try {
		mac.addBead(bead);
		assert.equal(mac.run(["ask", bead, "decision", "Which headline?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "the short one"], { pmAgent: null }).status, 0);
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
	const mac = makeMac();
	const bead = "fac-9.1";

	try {
		mac.addBead(bead);
		assert.equal(mac.run(["ask", bead, "decision", "Which headline?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "the short one"], { pmAgent: null }).status, 0);
		assert.equal(mac.run(["ask", bead, "decision", "And which lede?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "the long one"], { pmAgent: null }).status, 0);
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
	const mac = makeMac();
	const bead = "fac-9.1";

	try {
		mac.addBead(bead);
		assert.equal(mac.run(["ask", bead, "decision", "Which headline?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "the short one"], { pmAgent: null }).status, 0);
		assert.equal(mac.run(["ask", bead, "decision", "And which lede?"]).status, 0);
		assert.equal(mac.run(["answer", bead, "the long one"], { pmAgent: null }).status, 0);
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
