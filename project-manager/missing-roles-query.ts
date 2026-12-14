/**
 * The missing-roles query `project-manager/model-roles.ts` publishes and
 * `project-manager/notices.ts` asks, defined once here for both (fac-as77.29.7).
 *
 * The query returns the roles with no model just now, read fresh on each call, and an
 * empty list when none is missing, when the session is no Manager's, or when no block is
 * loaded in the session. It is published on the process under a `Symbol.for` key rather
 * than kept in either extension's load, so the Notices reader finds the query a reload
 * published the way it finds its Notice file, and so the two extensions agree on the key
 * even when pi loads one of them through its install link and the other by its real path.
 *
 * This file is not linked into the Managers' folder's `extensions/`, where install links
 * `notices.ts` and `model-roles.ts`: pi loads every file there as an extension and refuses
 * one that exports no factory function, which this module has none to give. It sits beside
 * them in `project-manager/`, which install copies whole into the Factory root, and an
 * extension loaded through its link is resolved by its real path, so its import of
 * `./missing-roles-query.ts` finds this file beside it there; loaded by its real path, as
 * the tests load them, the same import finds it in this folder.
 */

/** The key the missing-roles query is published under, on the process rather than either load. */
const missingRolesKey = Symbol.for("factory.model-roles.missing");

/** The missing-roles query: the roles with no model just now, or none. */
type MissingRolesQuery = () => Array<string>;

/**
 * The process-wide slot the query is published in.
 *
 * SAFETY: missingRolesKey is this module's own Symbol.for key and no other Factory extension writes to this slot, so it holds only the query published here; branding the shared global never claims another field.
 */
const missingRolesSlot = (): typeof globalThis & { [missingRolesKey]?: MissingRolesQuery } => globalThis as typeof globalThis & { [missingRolesKey]?: MissingRolesQuery };

/** Publishes the missing-roles query on the process, for the Notices reader to ask. */
export function publishMissingRolesQuery(query: MissingRolesQuery): void {
	missingRolesSlot()[missingRolesKey] = query;
}

/** The roles with no model just now, as the published query reports them: an empty list
 * when no query is published in this session or no role is missing, so delivery goes on
 * as before when no block is loaded. */
export function publishedMissingRoles(): Array<string> {
	const query = missingRolesSlot()[missingRolesKey];

	return query ? query() : [];
}
