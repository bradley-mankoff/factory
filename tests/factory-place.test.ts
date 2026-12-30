/**
 * `factory place` (fac-as77.214.2): one command puts an Epic at the end of a level, at its
 * start with `--first`, or directly after another Epic with `--after`, and prints the old
 * and new place. The seam is the command itself, run in a project folder against the
 * stand-in bd, with the Beads read back afterwards: the Epic's level in Beads and the
 * order on the project's root Bead. A refusal changes nothing.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { Bead, Home } from "./fixtures/factory-home.ts";

const epic = (id: string, priority: number, extra: Partial<Bead> = {}): Bead => ({ id, issue_type: "epic", priority, parent: "appa-root", ...extra });

/** Puts an order on a project's root Bead in its stand-in Beads, as the Epics the Human has placed stand there. */
const setEpicOrder = (folder: string, order: Array<string>): void => {
	const path = join(folder, ".beads", "stand-in.json");
	const beads = promised<Array<Bead>>(readFileSync(path, "utf8"));
	writeFileSync(path, JSON.stringify(beads.map((bead) => bead.labels?.includes("project-root") ? { ...bead, metadata: { ...(bead.metadata ?? {}), epic_order: order.join(",") } } : bead)));
};

/** The order as the root Bead now holds it, read back from the project's Beads. */
const orderOf = (mac: Home, name = "appa"): Array<string> =>
	(mac.beads(name).find((bead) => bead.labels?.includes("project-root"))?.metadata?.epic_order ?? "").split(",").filter(Boolean);

/** One Bead of a project as it now stands in Beads. */
const beadOf = (mac: Home, id: string, name = "appa"): Bead => mac.beads(name).find((bead) => bead.id === id) ?? { id };

const place = (mac: Home, folder: string, ...args: Array<string>) => mac.run("factory", ["place", ...args], { cwd: folder });

/** A project whose P1 Epics stand a2 before a1 (a1 never placed), whose a3 stands at P2, and whose closed Epic the order still names. */
const placedProject = () => {
	const mac = factoryHome();

	const folder = mac.project("appa", {
		priority: 2,
		beads: [
			epic("appa-a1", 1, { created_at: "2026-01-01T00:00:00Z" }),
			epic("appa-a2", 1, { created_at: "2026-01-02T00:00:00Z" }),
			epic("appa-a3", 2, { created_at: "2026-01-03T00:00:00Z" }),
			epic("appa-a4", 2, { created_at: "2026-01-04T00:00:00Z" }),
			epic("appa-gone", 1, { status: "closed", created_at: "2025-12-31T00:00:00Z" }),
		],
	});

	setEpicOrder(folder, ["appa-a3", "appa-a2", "appa-gone"]);

	return { mac, folder };
};

void test("factory place puts an Epic at the end of a level, changes its level, keeps the others' order and prints the old and new place", () => {
	const { mac, folder } = placedProject();

	const result = place(mac, folder, "appa-a3", "P1");

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /appa-a3/);
	assert.match(result.stdout, /P2, 1st in its level/, "it prints where the Epic stood");
	assert.match(result.stdout, /P1, 3rd in its level/, "and where it now stands, after the Epics already at P1");
	assert.equal(beadOf(mac, "appa-a3").priority, 1, "its level in Beads changed");
	assert.equal(beadOf(mac, "appa-a2").priority, 1);
	assert.equal(beadOf(mac, "appa-a1").priority, 1);
	assert.deepEqual(orderOf(mac), ["appa-a2", "appa-a1", "appa-a3", "appa-a4"], "the others keep their order, the closed Epic drops out, and those above P1 follow");
});

void test("factory place --first puts an Epic at the start of a level", () => {
	const { mac, folder } = placedProject();

	const result = place(mac, folder, "appa-a3", "P1", "--first");

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /P1, 1st in its level/);
	assert.equal(beadOf(mac, "appa-a3").priority, 1);
	assert.deepEqual(orderOf(mac), ["appa-a3", "appa-a2", "appa-a1", "appa-a4"]);
});

void test("factory place --after puts an Epic directly after the named one, at the same level it already has", () => {
	const { mac, folder } = placedProject();

	const result = place(mac, folder, "appa-a3", "P1", "--after", "appa-a2");

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /P2, 1st in its level/);
	assert.match(result.stdout, /P1, 2nd in its level/);
	assert.equal(beadOf(mac, "appa-a3").priority, 1);
	assert.deepEqual(orderOf(mac), ["appa-a2", "appa-a3", "appa-a1", "appa-a4"], "directly after its neighbour, the rest where they stood");
});

void test("factory place to the level an Epic already has keeps that level and still moves it", () => {
	const { mac, folder } = placedProject();

	const result = place(mac, folder, "appa-a2", "P1", "--first");

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /P1, 1st in its level/, "the new place, though the level is unchanged");
	assert.equal(beadOf(mac, "appa-a2").priority, 1);
	assert.deepEqual(orderOf(mac), ["appa-a2", "appa-a1", "appa-a3", "appa-a4"]);
});

void test("Epics that were never placed stand after the placed ones at their level by when they were made, a deferred one among them, once another Epic is placed", () => {
	const mac = factoryHome();

	const folder = mac.project("appa", {
		priority: 2,
		beads: [
			epic("appa-early", 1, { created_at: "2026-01-01T00:00:00Z" }),
			epic("appa-deferred", 1, { status: "deferred", created_at: "2026-01-02T00:00:00Z" }),
			epic("appa-late", 1, { created_at: "2026-01-03T00:00:00Z" }),
			epic("appa-other", 2, { created_at: "2026-01-04T00:00:00Z" }),
		],
	});

	const result = place(mac, folder, "appa-other", "P2");

	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(orderOf(mac), ["appa-early", "appa-deferred", "appa-late", "appa-other"], "never placed: at the end of their level by when made, deferred as open");
});

void test("factory place refuses a closed Epic, the root Bead, a project with no root Bead, a closed or other-level --after Epic and a level that is not P0 to P4, and changes nothing", () => {
	const { mac, folder } = placedProject();
	const rootless = mac.project("appb", { rootless: true, beads: [epic("appb-one", 1, { parent: undefined })] });
	const before = mac.beads("appa");
	const beforeRootless = mac.beads("appb");

	for (const [args, said] of [
		[["appa-gone", "P1"], /closed/],
		[["appa-root", "P1"], /root/],
		[["appa-a3", "P1", "--after", "appa-gone"], /closed/],
		[["appa-a3", "P1", "--after", "appa-a4"], /P2.*not P1|not at P1|another level|stands at P2/],
		[["appa-a3", "P5"], /P0 to P4/],
		[["appa-a3", "soon"], /P0 to P4/],
		[["appa-a3", "P1", "--first", "--after", "appa-a2"], /takes --first or --after, not both/],
		[["appa-a3", "P1", "--after", "appa-a2", "--first"], /takes --first or --after, not both/],
	] as const) {
		const result = place(mac, folder, ...args);
		assert.notEqual(result.status, 0, `${args.join(" ")} must be refused`);
		assert.match(result.stderr, said, `${args.join(" ")}`);
	}

	const lost = place(mac, rootless, "appb-one", "P1");
	assert.notEqual(lost.status, 0, "a project without a root Bead refuses");
	assert.match(lost.stderr, /root Bead/);

	assert.deepEqual(mac.beads("appa"), before, "no refusal changed a Bead");
	assert.deepEqual(mac.beads("appb"), beforeRootless, "no refusal changed a Bead of the rootless project");
});

void test("factory place stops waiting for a bd that does not answer where it reads the Beads, and changes nothing", () => {
	const { mac, folder } = placedProject();
	const before = mac.beads("appa");
	writeFileSync(join(folder, ".beads", "slow.json"), JSON.stringify({ list: 25 }));

	const result = place(mac, folder, "appa-a3", "P1");

	assert.notEqual(result.status, 0, "a read cut off at its limit refuses rather than waiting without an end");
	assert.match(result.stderr, /this project's Beads could not be read/, "an answer that never arrived is reported as unreadable, not read as nothing there");
	assert.deepEqual(mac.beads("appa"), before, "nothing changed");
});

void test("factory place stops waiting for a bd that does not answer where it writes the order, and says whether it happened is not known", () => {
	const { mac, folder } = placedProject();
	writeFileSync(join(folder, ".beads", "slow.json"), JSON.stringify({ update: 25 }));

	const result = place(mac, folder, "appa-a3", "P1");

	assert.notEqual(result.status, 0, "a write cut off at its limit refuses rather than waiting without an end");
	assert.match(result.stderr, /bd did not answer within 20 seconds, so whether it happened is not known/, "a cut-off write may still have happened, and the words say so");
});
