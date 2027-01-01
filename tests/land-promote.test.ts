/**
 * Promoting and releasing with `factory land --promote` (fac-as77.1.5): develop moves
 * onto main only after its landing Ask on the root Bead is answered yes, and a promotion
 * that cuts a release brings the peer Mac to the new main. The seam is the command, run
 * as a PM would run it: `bin/land`'s promote branch, its check of the merged tree run
 * through `bin/full-check`, on the shared Mac in tests/fixtures/land-mac.ts. The landing
 * Ask is put in with the real `factory ask` and answered with the real `factory answer`,
 * so a test reads the gate back through the same state those commands wrote. Nothing here
 * looks inside bin/factory.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { recordManager } from "./fixtures/factory-home.ts";
import { epic, rootBead, git, ref, fileAt, lastLandingLine, countingCheck, checkRuns, concurrentWriter, makeMac, landedMac, askLanding, namedSavedOutput } from "./fixtures/land-mac.ts";
import type { Mac } from "./fixtures/land-mac.ts";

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

void test("a landing question answered in the person's own words with no mark refuses the promotion, showing his words and both readings", () => {
	const { mac, result: landed } = landedMac();

	try {
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		askLanding(mac, rootBead, "Yes I thought we already did that");
		const before = ref(mac, "main");

		const result = mac.run(["land", "--promote"]);

		assert.notEqual(result.status, 0, "the promotion is refused on an answer with no mark");
		assert.match(result.stderr, /Yes I thought we already did that/, "the refusal shows the person's words");
		assert.match(result.stderr, new RegExp(`factory answer --yes ${rootBead}`), "the refusal shows the yes reading");
		assert.match(result.stderr, new RegExp(`factory answer --no ${rootBead}`), "the refusal shows the no reading");
		assert.match(result.stderr, /ask again only where the words are neither a clear yes nor a clear no/, "the refusal says to ask again only where the words are neither");
		assert.equal(ref(mac, "main"), before, "main does not move");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("reading a typed landing answer as yes moves main, leaving his words, one dated reading naming its pane, and no second question or answer", () => {
	const { mac, result: landed } = landedMac();

	try {
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		askLanding(mac, rootBead, "Yes I thought we already did that");
		assert.notEqual(mac.run(["land", "--promote"]).status, 0, "the promotion is refused before the reading");
		const before = ref(mac, "main");

		const reading = mac.run(["answer", "--yes", rootBead]);

		assert.equal(reading.status, 0, reading.stderr);
		const comments = mac.comments(rootBead);
		assert.equal(comments.filter((text) => text.startsWith("Ask: landing")).length, 1, "one question stands on the Bead");
		assert.equal(comments.filter((text) => text.startsWith("The Human's answer")).length, 1, "one answer stands on the Bead");
		assert.match(comments.find((text) => text.startsWith("The Human's answer")) ?? "", /^The Human's answer, \d{4}-\d{2}-\d{2} \d{2}:\d{2}: Yes I thought we already did that$/, "his words stand as typed, with no mark beside them");
		const readings = comments.filter((text) => /as yes|as no/.test(text));
		assert.equal(readings.length, 1, "one reading stands on the Bead");
		assert.match(readings[0], /^Read \d{4}-\d{2}-\d{2} \d{2}:\d{2}'s answer as yes, \d{4}-\d{2}-\d{2} \d{2}:\d{2}, by pm-repo$/, "the dated reading says it means yes and names the pane that read it");

		const promoted = mac.run(["land", "--promote"]);

		assert.equal(promoted.status, 0, promoted.stderr || promoted.stdout);
		assert.notEqual(ref(mac, "main"), before, "main moves on the reading");
		assert.equal(fileAt(mac, "main", "epic.txt"), "the Epic's work\n", "develop's work reached main");
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("reading a typed landing answer as no refuses the promotion as rejected, with main unmoved", () => {
	const { mac, result: landed } = landedMac();

	try {
		assert.equal(landed.status, 0, landed.stderr || landed.stdout);
		askLanding(mac, rootBead, "Yes I thought we already did that");
		const before = ref(mac, "main");

		const reading = mac.run(["answer", "--no", rootBead]);

		assert.equal(reading.status, 0, reading.stderr);
		const comments = mac.comments(rootBead);
		assert.equal(comments.filter((text) => text.startsWith("Ask: landing")).length, 1, "one question stands on the Bead");
		assert.equal(comments.filter((text) => text.startsWith("The Human's answer")).length, 1, "one answer stands on the Bead");
		assert.match(comments.find((text) => text.startsWith("The Human's answer")) ?? "", /^The Human's answer, \d{4}-\d{2}-\d{2} \d{2}:\d{2}: Yes I thought we already did that$/, "his words stand as typed, with no mark beside them");
		const readings = comments.filter((text) => /as yes|as no/.test(text));
		assert.equal(readings.length, 1, "one reading stands on the Bead");
		assert.match(readings[0], /^Read \d{4}-\d{2}-\d{2} \d{2}:\d{2}'s answer as no, \d{4}-\d{2}-\d{2} \d{2}:\d{2}, by pm-repo$/, "the dated reading says it means no and names the pane that read it");

		const refused = mac.run(["land", "--promote"]);

		assert.notEqual(refused.status, 0, "the promotion is refused on a no reading");
		assert.match(refused.stderr, /rejected/, "the refusal reads the answer as a rejection");
		assert.equal(ref(mac, "main"), before, "main does not move");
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
