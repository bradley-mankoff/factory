/**
 * `factory acted` (fac-as77.198.6): acknowledging an answered Ask — writing the dated
 * acted-on comment, removing the answered label, and with --close closing the Bead —
 * so the answer leaves the waiting list only when a Manager has acted on it. The seam
 * is the command run on the shared Mac in tests/fixtures/land-mac.ts, with answers put
 * and taken through the real `factory ask` and `factory answer`, and read back through
 * the stand-in `bd` at the Beads edge. Nothing here looks inside bin/factory.
 * bin/factory_core/landing.py is named here so scripts/reach, which picks a test by the
 * names in its text, runs this test for a change to the landing module alone.
 */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { test } from "node:test";
import { copyOf } from "./fixtures/copy-template.ts";
import { runBd, finishMac, makeMac } from "./fixtures/land-mac.ts";
import type { Mac } from "./fixtures/land-mac.ts";

/** The date one answer comment carries, the person's or the GM's, or undefined when it is no answer comment. */
const answerDateOf = (text: string): string | undefined =>
	/^(?:The Human|The GM)'s answer, (\d{4}-\d{2}-\d{2} \d{2}:\d{2})/.exec(text)?.[1];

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
