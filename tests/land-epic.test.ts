/**
 * Landing an Epic with `factory land` (fac-as77.1.5, fac-mre8.28): an Epic lands on
 * develop or main only after the epic review approves its current branch head, recorded
 * as the `epic-review-approved:<head>` label the factory-epic-review Workflow's approval
 * node writes; no landing Ask is put to the Human for an Epic. The seam is the command,
 * run as a PM would run it: a scratch repo with a local bare remote, the EM's worktree on
 * the Epic's branch under a temporary HOME, a stateful stand-in `bd` at the Beads edge, a
 * stand-in `herdr` that writes down each call, and the real `bin/land` doing the landing
 * by squash onto the bare remote — its full check run through `bin/full-check`, skipped
 * where the pass record `bin/full-check-record` holds a pass for the same tree and
 * command — on the shared Mac in tests/fixtures/land-mac.ts. Nothing here looks inside
 * bin/factory. bin/factory_core/landing.py is named here so scripts/reach, which picks a
 * test by the names in its text, runs this test for a change to the landing module alone.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { root, epic, epicBranch, git, ref, fileAt, lastLandingLine, concurrentWriter, makeMac, landedMac, askLanding, namedSavedOutput } from "./fixtures/land-mac.ts";
import type { Mac } from "./fixtures/land-mac.ts";
import { installGitThatLosesThePushAnswer, realGit } from "./fixtures/lost-push.ts";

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
		// Pushed, as a reviewed Epic's branch is: the ready check factory land
		// runs first refuses a landing whose Epic branch tips differ, unpushed
		// commits included (fac-as77.75). The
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
	// the gate that reads before any branch moves: the ready check fails when the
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

/** Lands the Epic on a Mac whose Epic Manager has its one pane (in its own tab, unless `env` says herdr names none), asserts the landing itself (it ends well, develop moves, the Epic closes), then hands the Mac and the result to `check` for what each test is about. */
function landEpic(env: Record<string, string>, check: (mac: Mac, result: { stdout: string }) => void): void {
	const mac = makeMac();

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

void test("factory land closes the Epic Manager's tab once, its one pane with it", () => {
	// The Epic Manager is the Epic's one agent, in one pane in one tab: landing
	// closes that tab once, not a pane alone (fac-as77.81.6).
	landEpic({}, (mac, result) => {
		assert.deepEqual(
			mac.herdrCalls().filter((call) => call.startsWith("tab close") || call.startsWith("pane close")),
			["tab close w1:t9"],
			"herdr is asked once to close the tab holding the Epic Manager's pane, and no pane alone",
		);
		assert.match(result.stdout, /closed the Epic's tab w1:t9/, "the output names the closed tab");
		assert.ok(!existsSync(mac.epicWorktree), "the clean worktree is removed");
	});
});

void test("factory land closes the Epic Manager's pane when herdr names no tab for it", () => {
	// The Epic Manager's one pane carries no tab id in herdr's list, so there is no
	// tab to close by id: its pane is closed itself (fac-as77.81.6, fac-as77.189.8).
	landEpic({ HERDR_NO_TAB_ID: "1" }, (mac, result) => {
		assert.deepEqual(
			new Set(mac.herdrCalls().filter((call) => call.startsWith("tab close") || call.startsWith("pane close"))),
			new Set(["pane close w1:p9"]),
			"herdr is asked to close the Epic Manager's one pane, and no tab by an id herdr never named",
		);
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

void test("factory land refused when origin cannot be reached at the squash push says whether the work reached the branch could not be checked, carries git's reason not a moved base, and leaves the approval unused", () => {
	// A push that cannot reach origin at all — here origin is repointed at a folder
	// that is not there after the landing fetched its tip, which the check stands in
	// for — is not a base that changed after its fetch, and the destination cannot
	// be read back from that origin either, so the refusal says whether the work
	// reached the branch could not be checked and never that nothing was pushed
	// (fac-as77.177.2). It still carries git's first fatal line as its reason: git
	// ends that output with its help text ("Please make sure you have the correct
	// access rights / and the repository exists"), so the reason is never the help
	// text's last line (fac-as77.118).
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
		assert.match(result.stderr, /whether the work reached develop could not be checked/, "the refusal says whether the work reached the branch could not be checked");
		assert.doesNotMatch(result.stderr, /nothing was landed|not pushed/, "the refusal never says nothing landed or was not pushed");
		assert.match(result.stderr, /failed \([^)]*does not appear to be a git repository\)/, "the refusal carries git's first fatal line as its reason");
		assert.doesNotMatch(result.stderr, /and the repository exists/, "the refusal does not quote the end of git's help text");
		assert.equal(ref(mac, "develop"), base, "the destination stays where it stood");
		assert.ok(!mac.bead(epic).labels.includes("landing-used"), "the approval is left unused");
		assert.equal(mac.bead(epic).status, "open", "the Epic Bead stays open");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

/** A stand-in check that fails early, on both streams, and then prints fifty more lines: the failing line stands long before the last forty. */
const failingSquashCheck = `printf 'FAILURE the early failing test\\n'; printf 'FAILURE a stderr line\\n' >&2; i=1; while [ $i -le 50 ]; do printf 'output line %s\\n' "$i"; i=$((i+1)); done; exit 1`;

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

void test("factory land refuses an Epic branch whose local tip stands behind origin's, naming both tips, and leaves the approval unused", () => {
	// The other way the two tips can differ from the unpushed case above: origin
	// holds a commit this copy lacks, so the copy that would land is not the copy
	// origin holds (fac-as77.75). These are the cases the deleted ready
	// command's own test held before factory land became the seam (fac-as77.189.10).
	const mac = makeMac();

	try {
		writeFileSync(join(mac.epicWorktree, "epic-extra.txt"), "more Epic work\n");
		git(mac.epicWorktree, "add", "epic-extra.txt");
		git(mac.epicWorktree, "commit", "-qm", "Epic work, pushed");
		git(mac.epicWorktree, "push", "-q", "origin", epicBranch);
		const originTip = ref(mac, epicBranch);
		git(mac.epicWorktree, "reset", "-q", "--hard", "HEAD~1");
		const localTip = execFileSync("git", ["-C", mac.epicWorktree, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
		assert.notEqual(localTip, originTip, "the setup leaves the local tip behind origin's");
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "an Epic branch behind origin does not land");
		assert.match(result.stderr, new RegExp(epicBranch), "the refusal names the Epic branch");
		assert.ok(result.stderr.includes(localTip), "the refusal names the local tip");
		assert.ok(result.stderr.includes(originTip), "the refusal names origin's tip");
		assert.match(result.stderr, /push or pull/, "the refusal says to make the two tips match");
		assert.equal(ref(mac, "develop"), before, "develop does not move");
		assert.equal(mac.bead(epic).labels.includes("landing-used"), false, "the approval is left unused");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land refuses when origin cannot be fetched, saying so in one sentence, and leaves the approval unused", () => {
	const mac = makeMac();

	try {
		mac.approveEpicReview();
		const before = git(mac.repo, "rev-parse", "develop");
		rmSync(mac.remote, { recursive: true });

		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "an Epic whose branch cannot be fetched from origin is not ready, however stale a remote-tracking tip stands");
		assert.match(result.stderr, /origin could not be fetched/, "the refusal says origin could not be fetched");
		assert.equal(git(mac.repo, "rev-parse", "develop"), before, "develop does not move");
		assert.equal(mac.bead(epic).labels.includes("landing-used"), false, "the approval is left unused");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land refuses naming each child still in the way by id, title and status, and names neither a closed nor an after-landing child", () => {
	const mac = makeMac();

	try {
		const inTheWay: Array<[string, string, string]> = [["fac-10", "open", "open"], ["fac-11", "in_progress", "in progress"], ["fac-12", "blocked", "blocked"], ["fac-13", "deferred", "deferred"]];

		for (const [id, status] of inTheWay) {
			mac.addBead(id, epic, { status });
		}

		mac.addBead("fac-14", epic, { status: "closed" });
		mac.addBead("fac-15", epic, { labels: ["after-landing"] });
		mac.approveEpicReview();

		const result = mac.run(["land", epic]);

		assert.notEqual(result.status, 0, "an Epic with children still in the way is refused");

		for (const [id, , said] of inTheWay) {
			assert.match(result.stderr, new RegExp(`${id} ${id} work \\(${said}\\)`), `${id} is named by id, title and status`);
		}

		assert.ok(!result.stderr.includes("fac-14"), "a closed child is not named");
		assert.ok(!result.stderr.includes("fac-15"), "an after-landing child is not named");
		assert.equal(mac.bead(epic).labels.includes("landing-used"), false, "the approval is left unused");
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

/** How many commits on a remote branch name this Epic as their landing, by subject. */
const epicCommitsOn = (mac: Mac, branch: string): number =>
	execFileSync("git", ["-C", mac.remote, "log", "--format=%s", branch], { encoding: "utf8" })
		.split("\n")
		.filter((subject) => subject.startsWith(`Epic ${epic}:`)).length;

void test("factory land of an Epic by squash where the push arrives and its answer is lost ends as landed", () => {
	const mac = makeMac();

	try {
		installGitThatLosesThePushAnswer(mac.dir);
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(existsSync(join(mac.dir, "pushed")), "the stand-in pushed and then failed, so only the answer was lost");
		assert.notEqual(ref(mac, "develop"), before, "develop moved");
		assert.equal(epicCommitsOn(mac, "develop"), 1, "develop holds one commit for the Epic");
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n", "the Epic's work reached develop");
		assert.ok(mac.bead(epic).labels.includes("landing-used"), "the approval is used");
		assert.equal(mac.bead(epic).status, "closed", "the Epic is closed");
		assert.ok(!existsSync(mac.epicWorktree), "the Epic's worktree is gone");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land of an Epic by squash where its push arrived and another commit was pushed on top before the read-back also ends as landed", () => {
	const mac = makeMac();

	try {
		const writer = concurrentWriter(mac, "develop");
		// Once the stand-in's push has really landed, the next git call it sees — the
		// landing's read-back — first puts another writer's commit on top of it on the
		// remote, through the real git so the stand-in is not recursed into.
		installGitThatLosesThePushAnswer(
			mac.dir,
			`if [ -e '${join(mac.dir, "pushed")}' ] && [ ! -e '${join(mac.dir, "topped")}' ]; then
: > '${join(mac.dir, "topped")}'
'${realGit}' -C '${writer}' fetch -q origin
'${realGit}' -C '${writer}' reset -q --hard origin/develop
printf 'another landing on top\\n' > '${join(writer, "top.txt")}'
'${realGit}' -C '${writer}' add top.txt
'${realGit}' -C '${writer}' commit -qm 'Another landing on top'
'${realGit}' -C '${writer}' push -q origin develop
fi`,
		);
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const result = mac.run(["land", epic]);

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(existsSync(join(mac.dir, "pushed")), "the stand-in pushed and then failed, so only the answer was lost");
		assert.ok(existsSync(join(mac.dir, "topped")), "another commit stood on top before the read-back");
		assert.notEqual(ref(mac, "develop"), before, "develop moved");
		assert.equal(epicCommitsOn(mac, "develop"), 1, "develop holds one commit for the Epic, below the other landing");
		assert.equal(subjectAt(mac, "develop"), "Another landing on top", "the other landing stands on top");
		assert.equal(fileAt(mac, "develop", "epic.txt"), "the Epic's work\n", "the Epic's work reached develop");
		assert.ok(mac.bead(epic).labels.includes("landing-used"), "the approval is used");
		assert.equal(mac.bead(epic).status, "closed", "the Epic is closed");
		assert.ok(!existsSync(mac.epicWorktree), "the Epic's worktree is gone");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("factory land of an Epic by squash where origin cannot be read back refuses saying it could not be checked, and the next try ends as landed", () => {
	const mac = makeMac();

	try {
		// The push really lands, then fails; every read-back of develop after that
		// fails too, as while the connection is still down.
		installGitThatLosesThePushAnswer(
			mac.dir,
			`if [ -e '${join(mac.dir, "pushed")}' ]; then
case "$*" in
*"refs/heads/develop:refs/remotes/origin/develop"*) exit 1 ;;
esac
fi`,
		);
		mac.approveEpicReview();
		const before = ref(mac, "develop");

		const refused = mac.run(["land", epic]);

		assert.notEqual(refused.status, 0, "the landing is refused while origin cannot be read back");
		assert.ok(existsSync(join(mac.dir, "pushed")), "the stand-in pushed and then failed");
		assert.notEqual(ref(mac, "develop"), before, "origin did take the push");
		assert.equal(epicCommitsOn(mac, "develop"), 1, "develop holds the one commit for the Epic");
		assert.match(`${refused.stdout}${refused.stderr}`, /whether the work reached develop could not be checked/, "the refusal says whether the work reached the branch could not be checked");
		assert.doesNotMatch(`${refused.stdout}${refused.stderr}`, /nothing was landed|nothing landed|not pushed/, "the refusal never says nothing landed or was not pushed");
		assert.equal(mac.bead(epic).status, "open", "the Epic stays open");
		assert.ok(!mac.bead(epic).labels.includes("landing-used"), "the approval is unused");
		assert.ok(existsSync(mac.epicWorktree), "the Epic's worktree stands");

		// The connection is back: the next try finds nothing left to add, recognises
		// its own earlier landing on develop, and goes on as landed without a second
		// commit for the Epic.
		rmSync(join(mac.dir, "bin", "git"), { force: true });
		const landed = mac.run(["land", epic]);

		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		assert.equal(epicCommitsOn(mac, "develop"), 1, "develop still holds one commit for the Epic");
		assert.ok(mac.bead(epic).labels.includes("landing-used"), "the approval is used");
		assert.equal(mac.bead(epic).status, "closed", "the Epic is closed");
		assert.ok(!existsSync(mac.epicWorktree), "the Epic's worktree is gone");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});
