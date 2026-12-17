/**
 * The checked shape of a parsed model catalog store, shared by the tests that read a
 * store back (fac-as77.52): a catalog parse that only checks the top level would let a
 * store pi could never read pass, so every provider entry and model id is checked here
 * once, where both tests read it the same way.
 */

/** A guard that checks a value is a string before the test reads it as one. */
export function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks one model entry in a catalog names its id as a string. */
function isModelEntry(value: unknown): value is { id: string } {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("id" in value)) {
		return false;
	}

	return isString(value.id);
}

/** A guard that checks one provider entry in a catalog holds only model entries with string ids. */
function isProviderCatalog(value: unknown): value is { models?: Array<{ id: string }> } {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("models" in value) || value.models === undefined) {
		return true;
	}

	return Array.isArray(value.models) && value.models.every(isModelEntry);
}

/** A guard that checks a parsed catalog holds a checked shape for every provider it names. */
export function isModelCatalog(value: unknown): value is { providers: Record<string, { models?: Array<{ id: string }> }> } {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("providers" in value)) {
		return false;
	}

	const providers: unknown = value.providers;

	if (typeof providers !== "object" || providers === null || Array.isArray(providers)) {
		return false;
	}

	return Object.values(providers).every(isProviderCatalog);
}
