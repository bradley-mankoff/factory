import { eslintCompatPlugin } from "@oxlint/plugins";

import { noModuleMockingRule } from "./rules/no-module-mocking.ts";
import { noRuntimeTypeofRule } from "./rules/no-runtime-typeof.ts";
import { noForbiddenTermInSymbolNamesRule } from "./rules/no-shape-in-symbol-names.ts";
import { noUnknownParametersRule } from "./rules/no-unknown-parameters.ts";
import { requireReadableSpacingRule } from "./rules/require-readable-spacing.ts";
import { requireSafetyCommentForTypeAssertionRule } from "./rules/require-safety-comment-for-type-assertion.ts";

/**
 * The anti-slop rules the Cloudflare preset does not already carry. The preset,
 * through @nkzw/oxlint-config's vendored quality plugin, already enables the rest
 * of anti-slop's generic rules (no-array-filter-map, no-chained-type-assertions,
 * no-conditional-empty-object-spread, no-known-value-widening, no-object-parameters,
 * no-reduce-accumulator-copy, no-reflect-apply, no-reflect-get, no-unknown-returns,
 * no-unknown-type-aliases, no-unsafe-dictionary-type and no-widen-then-assert, plus
 * the native oxc/no-accumulating-spread), so this plugin registers only the missing
 * six. See UPSTREAM.md for the source revision and what was left out.
 */
const antiSlopPlugin = eslintCompatPlugin({
	meta: { name: "anti-slop" },
	rules: {
		"no-module-mocking": noModuleMockingRule,
		"no-runtime-typeof": noRuntimeTypeofRule,
		"no-shape-in-symbol-names": noForbiddenTermInSymbolNamesRule,
		"no-unknown-parameters": noUnknownParametersRule,
		"require-readable-spacing": requireReadableSpacingRule,
		"require-safety-comment-for-type-assertion": requireSafetyCommentForTypeAssertionRule,
	},
});

export default antiSlopPlugin;
