/**
 * A new role's first models at install (fac-as77.92.12). The seam is installation:
 * scripts/install.sh runs on a stand-in Mac holding a Chains file written before landing and
 * spec-check existed, and the test reads back the file install leaves. What the seeding leaves
 * alone is tested at bin/archon-roles' own seam in tests/archon-roles.test.ts.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { makeMac, repoRoot } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** The Chains file at the path the shipped Profile names. */
const chainsFile = (mac: Mac): string => join(mac.home, ".config", "factory", "chains.json");

/** One entry in a role's Chain in a Chains file a test writes. */
type ChainsEntry = { model: string; thinking: string };

/** Write a Chains file holding the object, and return its text. */
const writeChains = (mac: Mac, chains: Record<string, Array<ChainsEntry>>): string => {
	const text = `${JSON.stringify(chains, null, 2)}\n`;
	const path = chainsFile(mac);
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text);

	return text;
};

/** Run install on the stand-in Mac and fail the test when install itself fails. */
const installOk = (mac: Mac): void => {
	const result = mac.install();
	assert.equal(result.status, 0, result.stderr || result.stdout);
};

/** Removes the stand-in Mac's scratch folder. */
const removeMac = (mac: Mac): void => {
	rmSync(dirname(mac.home), { recursive: true, force: true });
};

/** Every line of a Chains file written before landing, review, work-advisor and spec-check were roles, each on its own test model. */
const rolesBefore = {
	pm: [{ model: "test/pm", thinking: "high" }],
	em: [{ model: "test/em", thinking: "high" }],
	eo: [{ model: "test/eo", thinking: "high" }],
	gm: [{ model: "test/gm", thinking: "high" }],
	work: [
		{ model: "test/work", thinking: "medium" },
		{ model: "test/work-fallback", thinking: "low" },
	],
	"spec-review": [{ model: "test/spec-review", thinking: "high" }],
	"standards-review": [{ model: "test/standards", thinking: "high" }],
	demo: [{ model: "test/demo", thinking: "low" }],
	scout: [{ model: "test/scout", thinking: "low" }],
	mine: [{ model: "test/mine", thinking: "max" }],
};

void test("install seeds landing from work, review from the old spec-review line, and work-advisor and spec-check from review over a Chains file lacking all four, and a second install changes nothing after they are changed", () => {
	const mac = makeMac({ bare: true });

	try {
		writeChains(mac, rolesBefore);

		installOk(mac);

		const { em: _gone, ...rolesBeforeEm } = rolesBefore;
		assert.deepEqual(JSON.parse(readFileSync(chainsFile(mac), "utf8")), {
			...rolesBeforeEm,
			landing: [
				{ model: "test/work", thinking: "medium" },
				{ model: "test/work-fallback", thinking: "low" },
			],
			review: [{ model: "test/spec-review", thinking: "high" }],
			"work-advisor": [{ model: "test/spec-review", thinking: "high" }],
			"spec-check": [{ model: "test/spec-review", thinking: "high" }],
		}, "landing holds what work holds, review holds what the old spec-review line holds, and work-advisor and spec-check hold what review holds; the gone em line is taken out, the other old lines still stand, and every other key is unchanged");

		const missing = spawnSync(join(repoRoot, "bin", "missing-model-roles"), [chainsFile(mac)], { encoding: "utf8" });
		assert.equal(missing.status, 0, "no role is reported missing after the seeding");
		assert.equal(missing.stdout, "", "no role is named as missing");

		const changed = writeChains(mac, {
			...rolesBeforeEm,
			work: [{ model: "test/new-work", thinking: "low" }],
			landing: [{ model: "test/new-landing", thinking: "high" }],
			review: [{ model: "test/new-review", thinking: "low" }],
			"work-advisor": [{ model: "test/new-work-advisor", thinking: "high" }],
			"spec-check": [{ model: "test/spec-review", thinking: "high" }],
		});

		installOk(mac);

		assert.equal(readFileSync(chainsFile(mac), "utf8"), changed, "a second install changes nothing, though landing, review, work-advisor and work were changed");
	} finally {
		removeMac(mac);
	}
});
