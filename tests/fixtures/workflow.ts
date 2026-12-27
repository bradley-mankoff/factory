/**
 * How tests read one node of a Workflow's YAML, and how a scratch Archon home is made ready
 * for `archon workflow test`. A node stands at the Workflow's own level or inside a loop, so
 * every read goes by the node's own indentation. A node's shell is run with another node's
 * output spliced in as Archon splices it.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

/** One node as written, from its id line to the next node's at its own level or above. */
export const nodeBlock = (path: string, id: string): string => {
	const lines = readFileSync(path, "utf8").split("\n");
	const start = lines.findIndex((line) => line.trim() === `- id: ${id}`);
	assert.ok(start >= 0, `${path} has a ${id} node`);
	const indent = lines[start].indexOf("-");
	const end = lines.findIndex((line, at) => at > start && line.trim().startsWith("- id: ") && line.indexOf("-") <= indent);

	return lines.slice(start, end === -1 ? undefined : end).join("\n");
};

/** A value the way Archon's shell surface quotes it into a bash script. */
export const shellQuote = (value: string): string => `'${value.replaceAll("'", String.raw`'\''`)}'`;

/** The spec review's result spliced into a verdict step's shell: each value single-quoted,
 * the findings as JSON and approved as the word Archon injects for a boolean. */
export const spliceVerdict = (script: string, approved: boolean, feedback: string, findings: ReadonlyArray<unknown>): string => script
	.replaceAll("$spec.output.approved", shellQuote(String(approved)))
	.replaceAll("$spec.output.feedback", shellQuote(feedback))
	.replaceAll("$spec.output.findings", shellQuote(JSON.stringify(findings)));

type NodeField = { scalar: string; body: string };

/** One field of one node: a `<field>: |` block dedented into `body`, or a one-line `scalar`, which leaves `body` empty. */
export const nodeField = (path: string, id: string, field: string): NodeField => {
	const [first, ...rest] = nodeBlock(path, id).split("\n");
	const fieldIndent = " ".repeat(first.indexOf("-") + 2);
	const key = `${fieldIndent}${field}:`;
	const at = rest.findIndex((line) => line.startsWith(key));
	assert.ok(at >= 0, `${path}'s ${id} node carries a ${field}`);
	const scalar = rest[at].slice(key.length).trim();

	if (scalar !== "|") {return { scalar, body: "" };}

	const bodyIndent = `${fieldIndent}  `;
	const body: Array<string> = [];

	// A block's blank lines are empty rather than indented, so only a line with text left of
	// the block's indentation ends it.
	for (const line of rest.slice(at + 1)) {
		if (line.trim() !== "" && !line.startsWith(bodyIndent)) {break;}

		body.push(line.slice(bodyIndent.length));
	}

	return { scalar, body: body.join("\n") };
};

/** The text of a node's `<field>: |` block. */
export const nodeBody = (path: string, id: string, field: string): string => {
	const { scalar, body } = nodeField(path, id, field);
	assert.equal(scalar, "|", `${path}'s ${id} node is a ${field} block a test can read`);

	return body;
};

/**
 * Makes a scratch Archon home a git checkout with one commit: factory-build's loop fixtures
 * carry exec-code: true, and Archon runs their end condition in a scratch worktree of HEAD.
 */
export const commitHome = (home: string): void => {
	const git = (...args: Array<string>) => execFileSync("git", ["-C", home, "-c", "user.name=Factory Test", "-c", "user.email=factory-test@example.invalid", ...args]);
	git("init", "-q", "-b", "main");
	git("add", "-A");
	git("commit", "-qm", "test home");
};
