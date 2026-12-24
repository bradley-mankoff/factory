/**
 * A session that passes usage on through pi's own usage entry (fac-as77.144): pi's prompt
 * cache warmer persists each refresh exactly this way, with `appendUsage("cache_warm", …)`,
 * and a session forwarding a sub-agent's usage does the same under its own kind. This
 * fixture appends the one usage entry its environment names at the first turn's end, so a
 * test reads what the session activity recorder makes of that entry.
 *
 * ACTIVITY_TEST_USAGE_KIND, ACTIVITY_TEST_USAGE_PROVIDER and ACTIVITY_TEST_USAGE_MODEL:
 * the entry's kind, provider and model. ACTIVITY_TEST_USAGE_JSON: the usage object, as
 * pi reports it.
 */
import type { ExtensionAPI, SessionManager } from "@earendil-works/pi-coding-agent";
import type { Usage } from "@earendil-works/pi-ai";

/** The JSON values a parsed record can hold. */
type JsonValue = string | number | boolean | null | Array<JsonValue> | { [key: string]: JsonValue };

/** A parsed record, whose fields the fixture reads. */
type JsonRecord = Record<string, JsonValue>;

/** A guard that checks a value parsed as JSON before the fixture reads its fields. */
function isRecord(value: unknown): value is JsonRecord {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A guard that checks a field before the fixture reads it as a number. */
function isNumber(value: unknown): value is number {
	return typeof value === "number";
}

/** One field of a parsed usage object as a number, or zero when the test named none. */
function countOf(record: JsonRecord, key: string): number {
	const value: unknown = record[key];

	return isNumber(value) ? value : 0;
}

/** One split field of a parsed usage object as a number, or undefined when the test
 * named none, as pi leaves a count it does not report. */
function optionalCountOf(record: JsonRecord, key: string): number | undefined {
	const value: unknown = record[key];

	return isNumber(value) ? value : undefined;
}

/** The usage the environment named, as pi reports it: every count beside its cost. */
function usageOf(): Usage {
	const parsed: unknown = JSON.parse(process.env.ACTIVITY_TEST_USAGE_JSON ?? "{}");
	const record: JsonRecord = isRecord(parsed) ? parsed : {};
	const costValue: unknown = record.cost;
	const cost: JsonRecord = isRecord(costValue) ? costValue : {};

	return {
		input: countOf(record, "input"),
		output: countOf(record, "output"),
		cacheRead: countOf(record, "cacheRead"),
		cacheWrite: countOf(record, "cacheWrite"),
		cacheWrite1h: optionalCountOf(record, "cacheWrite1h"),
		reasoning: optionalCountOf(record, "reasoning"),
		totalTokens: countOf(record, "totalTokens"),
		cost: {
			input: countOf(cost, "input"),
			output: countOf(cost, "output"),
			cacheRead: countOf(cost, "cacheRead"),
			cacheWrite: countOf(cost, "cacheWrite"),
			total: countOf(cost, "total"),
		},
	};
}

/** The part of pi's session manager beyond the read-only view an extension is given:
 * the warmer appends its refresh through the same manager, so it carries this method. */
type UsageAppender = { appendUsage: SessionManager["appendUsage"] };

/** A guard that checks a session manager carries the warmer's own append method. */
function isUsageAppender(value: unknown): value is UsageAppender {
	return isRecord(value) && "appendUsage" in value && typeof value.appendUsage === "function";
}

export default function appendUsage(pi: ExtensionAPI): void {
	let appended = false;

	pi.on("turn_end", (_event, ctx) => {
		if (appended) {return;}

		appended = true;

		const manager: unknown = ctx.sessionManager;

		if (isUsageAppender(manager)) {
			manager.appendUsage(
				process.env.ACTIVITY_TEST_USAGE_KIND ?? "cache_warm",
				process.env.ACTIVITY_TEST_USAGE_PROVIDER ?? "",
				process.env.ACTIVITY_TEST_USAGE_MODEL ?? "",
				usageOf(),
			);
		}
	});
}
