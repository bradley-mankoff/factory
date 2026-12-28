/** The one record of an Epic (factory_core/epics.py): `factory epic` and the approval it keeps. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { factoryHome } from "./fixtures/factory-home.ts";

const withEpic = (labels: Array<string> = []) => {
	const mac = factoryHome();

	const cwd = mac.project("app", {
		beads: [
			{ id: "app-1", title: "An Epic", issue_type: "epic", priority: 1, labels: ["epic-branch:app-1-work", ...labels], metadata: { short_name: "two words" } },
			{ id: "app-1.1", parent: "app-1" },
			{ id: "app-1.1.1", parent: "app-1.1" },
			{ id: "app-9" },
		],
	});

	return {
		epic: (...args: Array<string>) => mac.run("factory", ["epic", ...args], { cwd }),
		labels: () => mac.beads("app").find(({ id }) => id === "app-1")?.labels ?? [],
	};
};

void test("any Bead under an Epic leads to that Epic's facts, whole or one at a time", () => {
	const { epic } = withEpic();
	assert.equal(epic("app-1.1.1", "branch").stdout, "app-1-work\n");
	assert.equal(epic("app-1", "short_name").stdout, "two words\n");
	const { id, title, priority, approved, landed } = JSON.parse(epic("app-1.1").stdout);
	assert.deepEqual([id, title, priority, approved, landed], ["app-1", "An Epic", 1, [], ""]);
	assert.equal(epic("app-9").status, 1, "a Bead under no Epic");
	assert.equal(epic("app-1", "no-such-field").status, 1);
	assert.equal(epic("--on", "app-1-work").stdout, "app-1\n");
	assert.equal(epic("--on", "another-branch").status, 1);
});

void test("an approval holds for the head and the base it judged, and for one landing", () => {
	const { epic, labels } = withEpic();
	assert.equal(epic("app-1", "is-approved", "aaa", "--on", "develop").status, 1);
	assert.equal(epic("app-1", "approve", "aaa", "--on", "develop").status, 0);
	assert.equal(epic("app-1", "is-approved", "aaa", "--on", "develop").status, 0);
	assert.equal(epic("app-1", "is-approved", "bbb", "--on", "develop").status, 1, "another head");
	assert.equal(epic("app-1", "is-approved", "aaa", "--on", "main").status, 1, "another base");

	const used = withEpic([...labels(), "landing-used"]);
	assert.equal(used.epic("app-1", "landed").stdout, "yes\n");
	assert.equal(used.epic("app-1", "is-approved", "aaa", "--on", "develop").status, 1, "already used");
	used.epic("app-1", "approve", "ccc", "--on", "develop");
	assert.equal(used.epic("app-1", "is-approved", "ccc", "--on", "develop").status, 0, "a fresh approval stands");
});

void test("an approval follows a settled clash to its new head and leaves the old one", () => {
	const { epic } = withEpic();
	epic("app-1", "approve", "old", "--on", "develop");
	assert.equal(epic("app-1", "move-approval", "old", "new", "--on", "develop").status, 0);
	assert.equal(epic("app-1", "approved").stdout, "new\n");
});
