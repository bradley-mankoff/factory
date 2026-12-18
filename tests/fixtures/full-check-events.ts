/**
 * The checked shape of one `full-check-events` line, shared by the tests that read a
 * Run's full-check events back (fac-as77.73.2): the waiting line a full check writes
 * the moment it finds no free slot, and the ended line it writes when the check ends.
 * Every field is checked here once, where the full-check, check-command, epic-review
 * and nodes tests read them the same way, so a change to the format edits this one
 * place rather than a copy in each test.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** One line of `full-check-events`: a waiting check's line, or an ended check's line with its end and result. */
export type FullCheckEvent = {
	event: string;
	node: string;
	label: string;
	run: string;
	project: string;
	wait_began: string | null;
	wait_ended?: string | null;
	check_ended?: string;
	seconds_waited?: number;
	seconds_run?: number;
	result?: string;
};

/** A guard that checks a text value before the caller reads it as one. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks one parsed full-check event before the caller reads its fields. */
function isFullCheckEvent(value: unknown): value is FullCheckEvent {
	return (
		typeof value === "object"
		&& value !== null
		&& !Array.isArray(value)
		&& "event" in value && isString(value.event)
		&& "node" in value && isString(value.node)
		&& "label" in value && isString(value.label)
		&& "run" in value && isString(value.run)
		&& "project" in value && isString(value.project)
		&& "wait_began" in value && (value.wait_began === null || isString(value.wait_began))
		&& (!("wait_ended" in value) || value.wait_ended === null || isString(value.wait_ended))
		&& (!("check_ended" in value) || isString(value.check_ended))
		&& (!("seconds_waited" in value) || typeof value.seconds_waited === "number")
		&& (!("seconds_run" in value) || typeof value.seconds_run === "number")
		&& (!("result" in value) || isString(value.result))
	);
}

/** One full-check event line, parsed from JSON and checked before the caller reads its fields. */
export const parseFullCheckEvent = (line: string): FullCheckEvent => {
	const parsed: unknown = JSON.parse(line);

	if (!isFullCheckEvent(parsed)) {
		throw new Error(`a full-check event is a JSON object naming node, label, run and project: ${line}`);
	}

	return parsed;
};

/** The JSON lines bin/full-check left in an artifacts folder, one object per line, or none where no such file stands. */
export const fullCheckEvents = (artifacts: string): Array<FullCheckEvent> => {
	const path = join(artifacts, "full-check-events");

	if (!existsSync(path)) {return [];}

	return readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => parseFullCheckEvent(line));
};
