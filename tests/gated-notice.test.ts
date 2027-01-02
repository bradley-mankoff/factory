/**
 * factory-build's Notice before its Human gate (GLOSSARY.md, `Notice`): the message
 * the Project Manager reads to know a Run waits on the Human, and the one that carries the
 * demo the Human judges from
 * (fac-3mz.7, fac-as77.170.2). The seam is the Workflow's own shell
 * steps: the test reads the shell Archon runs from the Workflow file and runs it for a Run,
 * with a temporary home whose notices folder receives the Notice through the real
 * bin/tell-pm, and the Factory's helpers linked where the node finds them. The gate's
 * message is read the way Archon makes it, from the `taste` node's attention template with
 * each node's output spliced in, so what is judged is what the gate's message is made
 * from (fac-as77.170.1). Nothing here looks inside a node beyond the shell the Workflow
 * gives it, or past what `bd show` answers at the edge.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { putProgram, putStandInBd } from "./fixtures/copy-template.ts";
import { herdrStandIn, promised, recordManagers, stopManager } from "./fixtures/factory-home.ts";
import { scratchDir } from "./fixtures/scratch.ts";
import { nodeBlock, nodeBody, shellQuote } from "./fixtures/workflow.ts";

const root = join(import.meta.dirname, "..");
const workflow = join(root, "workflows", "factory", "factory-build", "factory-build.yaml");

/** The shell Archon runs for one node of the Workflow. */
const nodeBash = (id: string): string => nodeBody(workflow, id, "bash");

type Run = {
	/** The folder holding everything the run made, so the test can remove it. */
	dir: string;
	/** The status the node exited with. */
	status: number | null;
	/** What the node wrote to stderr, which says why a status is not 0. */
	stderr: string;
	/** The Notice the node left, as the Project Manager reads it. */
	notice: () => string;
	/** Whether the node sent the Project Manager a Notice at all. */
	sentNotice: () => boolean;
	/** What the node left in its artifacts folder, or nothing when it left no such note. */
	note: (name: string) => string | undefined;
	/** The message Archon shows for the waiting Run, made from the `taste` node's attention template. */
	gateMessage: () => string;
};

/** One Bead as the stand-in `bd show` answers for it: its title and its description. */
type BeadFixture = {
	title: string;
	description: string;
};

/** The three sentences the gate's message is made from, for the Bead below. */
const footerSentences = "The bottom line of pi, on your Mac. It names the sign-in your next message will use. Is that the right amount of text in that corner?";

/** A Bead whose demo section holds Where, Now and Judge, as the Epic Owner writes them. */
const footerBead: BeadFixture = {
	title: "The footer names the sign-in",
	description: `## What to build

The footer names the sign-in the next message will use.

## What the demo shows

- **Where**: The bottom line of pi, on your Mac.
- **Now**: It names the sign-in your next message will use.
- **Judge**: Is that the right amount of text in that corner?
- **Slides**: A new pane before its first message, then the same pane after an answer.
`,
};

/** A temporary Mac reaching one Run's gate: its home, the Factory's demo folder and the Run's artifacts. */
type Mac = {
	/** The folder holding everything the run made, so the test can remove it. */
	dir: string;
	/** The Mac's home, which holds the Profile the node reads. */
	home: string;
	/** The Factory's demo folder, where the Run's video waits. */
	demos: string;
	/** Where the Factory's helpers answer as this Mac's, and where the notices land. */
	factory: string;
	/** The PATH folder that holds the stand-in bd. */
	stubBin: string;
	/** The Run's artifacts folder, which holds the notes the node leaves. */
	artifacts: string;
};

/**
 * A temporary Mac reaching a Run's gate: the Factory's helpers where the node looks for
 * them, the Run's artifacts naming what the landing holds, and a Profile holding `profile`
 * as its text. `bead` is the Bead the Run builds.
 */
const makeMac = (profile: string, bead: BeadFixture = footerBead): Mac => {
	const dir = scratchDir("factory-gated-notice-");
	const home = join(dir, "home");
	const factory = join(home, ".local", "share", "factory");
	const demos = join(factory, "demos");
	const artifacts = join(dir, "artifacts");
	const stubBin = join(dir, "bin");
	mkdirSync(join(home, ".config", "factory"), { recursive: true });
	mkdirSync(demos, { recursive: true });
	mkdirSync(artifacts, { recursive: true });
	mkdirSync(join(dir, ".beads"));
	symlinkSync(join(root, "bin"), join(factory, "bin"));
	writeFileSync(join(home, ".config", "factory", "profile"), profile);
	writeFileSync(join(artifacts, "held"), "the pull request https://github.com/example/calc/pull/7 into main\n");
	writeFileSync(join(dir, ".beads", "stand-in.json"), JSON.stringify([{ id: "fac-1", ...bead }]));
	putStandInBd(stubBin);

	return { dir, home, demos, factory, artifacts, stubBin };
};

/** The message the `taste` node's gate asks with, as the Workflow writes it. */
const attentionTemplate = (): string => {
	const written = /^ +attention: "(.*)"$/m.exec(nodeBlock(workflow, "taste"));
	assert.ok(written, "the taste node's gate has a message");

	return written[1];
};

/** That Mac's gate steps, run as Archon runs them: `gate-question` first, its output spliced shell-quoted into `his-question` and `ask-human`, as Archon's shell surface splices a node's output into a bash node. */
const runGate = (mac: Mac, extraEnv: Record<string, string> = {}): Run => {
	const env = {
		...process.env,
		HOME: mac.home,
		PATH: `${mac.stubBin}:${process.env.PATH ?? ""}`,
		ARTIFACTS_DIR: mac.artifacts,
		WORKFLOW_ID: "run-123",
		ARGUMENTS: "pm-calc · fac-1",
		FACTORY_DEMOS: mac.demos,
		...extraEnv,
	};

	// A DEMOS_URL the test's own shell inherited must not reach the node.
	delete env.DEMOS_URL;
	const question = spawnSync("bash", ["-c", nodeBash("gate-question")], { cwd: mac.dir, encoding: "utf8", env });
	const gateQuestion = question.stdout.replace(/\n+$/, "");
	const splice = (id: string): string => nodeBash(id).replaceAll("$gate-question.output", () => shellQuote(gateQuestion));
	const askHuman = splice("ask-human");
	const his = spawnSync("bash", ["-c", splice("his-question")], { cwd: mac.dir, encoding: "utf8", env });
	const hisQuestion = his.stdout.replace(/\n+$/, "");
	const result = spawnSync("bash", ["-c", askHuman], { cwd: mac.dir, encoding: "utf8", env });
	const noticeFile = join(mac.factory, "notices", "pm-calc.md");

	return {
		dir: mac.dir,
		status: question.status !== 0 ? question.status : result.status,
		stderr: question.status !== 0 ? question.stderr : result.stderr,
		notice: () => readFileSync(noticeFile, "utf8"),
		sentNotice: () => existsSync(noticeFile),
		note: (name) => (existsSync(join(mac.artifacts, name)) ? readFileSync(join(mac.artifacts, name), "utf8") : undefined),
		gateMessage: () => attentionTemplate().replaceAll("$his-question.output", () => hisQuestion),
	};
};

/** A Run whose demo left the file named for the Human to judge from, for the Bead given or the footer Bead above. */
const makeRun = (profile: string, bead?: BeadFixture, demo = "run-123.html"): Run => {
	const mac = makeMac(profile, bead);
	writeFileSync(join(mac.demos, demo), "the demo");

	return runGate(mac);
};

/** A Run whose demo left neither slideshow nor video for the Human to judge. */
const makeRunWithNoDemo = (profile: string): Run => runGate(makeMac(profile));

void test("the Notice before the gate names the video's private link when the Mac names DEMOS_URL", () => {
	const run = makeRun("DEMOS_URL=https://mac.example-tailnet.ts.net/demos\n", footerBead, "run-123.mp4");

	try {
		assert.equal(run.status, 0, run.stderr);
		assert.match(run.notice(), /https:\/\/mac\.example-tailnet\.ts\.net\/demos\/run-123\.mp4/);
	} finally {
		rmSync(run.dir, { recursive: true, force: true });
	}
});

void test("a Profile that names no DEMOS_URL leaves the Notice naming the video's path", () => {
	const run = makeRun("# This Mac names no DEMOS_URL.\n", footerBead, "run-123.mp4");

	try {
		assert.equal(run.status, 0, run.stderr);
		const notice = run.notice();
		assert.match(notice, /demo at .*\/demos\/run-123\.mp4/);
		assert.doesNotMatch(notice, /https?:\/\/\S*\/demos\/run-123\.mp4/, "no link to the video is named");
	} finally {
		rmSync(run.dir, { recursive: true, force: true });
	}
});

void test("a Profile naming DEMOS_URL as none by hand leaves the Notice naming the demo's path", () => {
	const run = makeRun("DEMOS_URL=none\n");

	try {
		assert.equal(run.status, 0, run.stderr);
		const notice = run.notice();
		assert.match(notice, /demo at .*\/demos\/run-123\.html/, "the demo's path is named");
		assert.doesNotMatch(notice, /none\/run-123\.html/, "no link through the word none is named");
	} finally {
		rmSync(run.dir, { recursive: true, force: true });
	}
});

void test("the Notice that a demo waits opens the closed Project Manager it goes to, from inside a Run", async () => {
	// ask-human runs inside a Run, where an agent opens nothing in the person's herdr; the
	// step is a fixed program, so its Notice opens the stopped Project Manager on the
	// stand-in herdr (fac-as77.179.5).
	const mac = makeMac("# This Mac names no DEMOS_URL.\n");
	writeFileSync(join(mac.demos, "run-123.html"), "<html>the slideshow</html>");
	const standBin = join(mac.home, "stand-bin");
	const standIns = join(mac.home, "stand-ins");
	mkdirSync(standBin, { recursive: true });
	mkdirSync(standIns, { recursive: true });
	writeFileSync(join(standBin, "herdr"), herdrStandIn, { mode: 0o755 });
	const [standing] = recordManagers(mac.home, [{ label: "pm-calc", role: "pm", folder: mac.dir, pane: "p1", state: "idle" }]);
	await stopManager(standing);

	try {
		const run = runGate(mac, { PATH: `${standBin}:${mac.stubBin}:${process.env.PATH ?? ""}`, STAND_INS: standIns });
		assert.equal(run.status, 0, run.stderr);
		assert.match(run.notice(), /waits for the Human's taste-and-fit check/);
		const log = readFileSync(join(standIns, "herdr.log"), "utf8");
		assert.match(log, /^workspace create/m);
		assert.match(log, /^pane run new-pane/m);
	} finally {
		rmSync(mac.dir, { recursive: true, force: true });
	}
});

void test("the Notice before the gate names the slideshow's private link when the Run left an HTML demo and the Mac names DEMOS_URL", () => {
	const run = makeRun("DEMOS_URL=https://mac.example-tailnet.ts.net/demos\n");

	try {
		assert.equal(run.status, 0, run.stderr);
		assert.match(run.notice(), /demo at https:\/\/mac\.example-tailnet\.ts\.net\/demos\/run-123\.html/);
	} finally {
		rmSync(run.dir, { recursive: true, force: true });
	}
});

void test("a Profile that names no DEMOS_URL leaves the Notice naming the slideshow's path", () => {
	const run = makeRun("# This Mac names no DEMOS_URL.\n");

	try {
		assert.equal(run.status, 0, run.stderr);
		const notice = run.notice();
		assert.match(notice, /demo at .*\/demos\/run-123\.html/);
		assert.doesNotMatch(notice, /https?:\/\/\S*\/demos\/run-123\.html/, "no link to the slideshow is named");
	} finally {
		rmSync(run.dir, { recursive: true, force: true });
	}
});

void test("a gate whose demo left neither slideshow nor video ends the Run with a demo-failed note naming the demo, instead of asking the Human", () => {
	const run = makeRunWithNoDemo("# This Mac names no DEMOS_URL.\n");

	try {
		assert.notEqual(run.status, 0, "the node fails, so the Human gate does not open");
		assert.equal(run.note("demo-failed"), "the demo node failed to leave a demo\n", "the Run leaves the note bin/finish reads, naming the demo and not a video");
		assert.equal(run.sentNotice(), false, "the Project Manager was not asked to take the gate to the Human");
	} finally {
		rmSync(run.dir, { recursive: true, force: true });
	}
});

void test("a gate whose question could not be read opens no gate and leaves the note bin/finish reads", () => {
	// No Bead the stand-in bd can show: demo-lines fails, gate-question leaves its note
	// and fails, and ask-human takes no gate to the Human (fac-as77.170.2).
	const mac = makeMac("# This Mac names no DEMOS_URL.\n");
	writeFileSync(join(mac.demos, "run-123.html"), "<html>the slideshow</html>");
	writeFileSync(join(mac.dir, ".beads", "stand-in.json"), "[]");
	const run = runGate(mac);

	try {
		assert.notEqual(run.status, 0, "the gate-question node fails on a Bead bd cannot show");
		assert.equal(run.note("gate-question-failed"), "the gate's question could not be read\n", "the Run leaves the note bin/finish reads");
		assert.equal(run.sentNotice(), false, "no gate is taken to the Human on an unread question");
	} finally {
		rmSync(run.dir, { recursive: true, force: true });
	}
});

void test("the gate's message is the Bead's Where, Now and Judge sentences, with no branch name, squash or Run id (fac-as77.170.1)", () => {
	const run = makeRun("# This Mac names no DEMOS_URL.\n");

	try {
		assert.equal(run.status, 0, run.stderr);
		assert.equal(run.gateMessage(), footerSentences, "the message Archon shows is those three sentences and nothing the landing held");
	} finally {
		rmSync(run.dir, { recursive: true, force: true });
	}
});

void test("the Notice before the gate carries the same three sentences and the demo's link", () => {
	const run = makeRun("DEMOS_URL=https://mac.example-tailnet.ts.net/demos\n");

	try {
		assert.equal(run.status, 0, run.stderr);
		const notice = run.notice();
		assert.ok(notice.includes(footerSentences), "the Notice carries the gate's three sentences word for word");
		assert.match(notice, /https:\/\/mac\.example-tailnet\.ts\.net\/demos\/run-123\.html/, "the Notice carries the demo's link");
	} finally {
		rmSync(run.dir, { recursive: true, force: true });
	}
});

void test("a Bead whose demo section lacks Where, Now and Judge gives its title and asks whether it looks and feels right", () => {
	const run = makeRun("# This Mac names no DEMOS_URL.\n", {
		title: "A role's models reordered, and the Chains file after it",
		description: "## What the demo shows\n\n- **Slides**: The Chains file after the models are reordered.\n",
	});

	try {
		assert.equal(run.status, 0, run.stderr);
		assert.equal(run.gateMessage(), "A role's models reordered, and the Chains file after it. Does it look and feel right?", "the older Bead shows its title and the one question");
	} finally {
		rmSync(run.dir, { recursive: true, force: true });
	}
});

void test("a sentence holding an apostrophe, a double quote, a backtick and a dollar sign arrives unchanged at the gate and in the Notice", () => {
	const sentences = "The user's settings pane, on your Mac. It shows `main`, costs $5, and says \"ready\". Is the user's $5 plan clear in that corner?";

	const run = makeRun("# This Mac names no DEMOS_URL.\n", {
		title: "The settings pane names its plan",
		description: "## What the demo shows\n\n- **Where**: The user's settings pane, on your Mac.\n- **Now**: It shows `main`, costs $5, and says \"ready\".\n- **Judge**: Is the user's $5 plan clear in that corner?\n- **Slides**: The settings pane before its first message, then the same pane after an answer.\n",
	});

	try {
		assert.equal(run.status, 0, run.stderr);
		assert.equal(run.gateMessage(), sentences, "the gate's message keeps every character");
		assert.ok(run.notice().includes(sentences), "the Notice keeps every character");
	} finally {
		rmSync(run.dir, { recursive: true, force: true });
	}
});

/** A Run at its gate on a Mac with the plain words setting named and the stand-in rewriter installed, ending as the file named says. */
const runPlainGate = (setting: "on" | "record" | "off", ending?: "plain-empty"): Run & { bead: () => string } => {
	const mac = makeMac(`PLAIN_WORDS=${setting}\n`);
	const standIns = join(mac.home, "stand-ins");
	mkdirSync(standIns);

	if (ending !== undefined) {writeFileSync(join(standIns, ending), "");}

	putProgram(join(mac.stubBin, "plain-voice-reword"), readFileSync(join(root, "tests", "fixtures", "stand-in-plain-voice-reword.py"), "utf8"));
	writeFileSync(join(mac.demos, "run-123.html"), "the demo");
	const run = runGate(mac, { STAND_INS: standIns });

	return { ...run, bead: () => readFileSync(join(mac.dir, ".beads", "stand-in.json"), "utf8") };
};

void test("on on, the gate asks in his plain words, while the Bead's demo section and the Manager's Notice keep the original", () => {
	const run = runPlainGate("on");

	try {
		assert.equal(run.status, 0, run.stderr);
		assert.equal(run.gateMessage(), `Plain words: ${footerSentences}`);
		assert.ok(run.notice().includes(footerSentences) && !run.notice().includes("Plain words:"), "the Manager reads what was written");
		assert.deepEqual(promised<Array<BeadFixture & { id: string }>>(run.bead()), [{ id: "fac-1", ...footerBead }]);
	} finally {
		rmSync(run.dir, { recursive: true, force: true });
	}
});

void test("a rewriter that gives nothing leaves the gate asking with the original words, marked", () => {
	const run = runPlainGate("on", "plain-empty");

	try {
		assert.equal(run.status, 0, run.stderr);
		assert.equal(run.gateMessage(), `${footerSentences} (Not reworded)`);
		assert.equal(run.sentNotice(), true);
	} finally {
		rmSync(run.dir, { recursive: true, force: true });
	}
});

void test("on record the gate asks byte for byte as on off", () => {
	const record = runPlainGate("record");
	const off = runPlainGate("off");

	try {
		assert.equal(record.gateMessage(), off.gateMessage());
		assert.equal(record.gateMessage(), footerSentences);
	} finally {
		rmSync(record.dir, { recursive: true, force: true });
		rmSync(off.dir, { recursive: true, force: true });
	}
});

void test("only a Bead without the demo label lands without asking, and labels that cannot be read end the Run", () => {
	const dir = scratchDir("factory-wants-demo-");
	const factoryBin = join(dir, "home", ".local", "share", "factory", "bin");
	mkdirSync(factoryBin, { recursive: true });
	mkdirSync(join(dir, "bin"));
	symlinkSync(join(root, "bin", "bead"), join(factoryBin, "bead"));

	const answers = (bd: string) => {
		writeFileSync(join(dir, "bin", "bd"), `#!/bin/sh\n${bd}\n`, { mode: 0o755 });

		const node = spawnSync("bash", ["-c", nodeBash("wants-demo")], {
			encoding: "utf8", env: { HOME: join(dir, "home"), PATH: `${join(dir, "bin")}:${process.env.PATH ?? ""}`, ARGUMENTS: "em-app-app-1 · app-1.2" },
		});

		return { status: node.status, said: node.stdout.trim() };
	};

	assert.deepEqual(answers(`echo '["demo", "after-landing"]'`), { status: 0, said: "yes" });
	assert.deepEqual(answers("echo '[]'"), { status: 0, said: "no" });
	assert.deepEqual(answers(`echo '["demolish"]'`), { status: 0, said: "no" });

	for (const broken of ["exit 1", `echo '{"error": "no database"}'`, "true"]) {
		const answer = answers(broken);
		assert.deepEqual([answer.status, answer.said], [1, ""], broken);
	}
});
