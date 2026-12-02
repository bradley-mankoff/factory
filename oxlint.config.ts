import cloudflare from "@cloudflare/oxlint-config";
import { defineConfig } from "oxlint";

export default defineConfig({
	extends: [cloudflare],
	env: cloudflare.env,
	ignorePatterns: [
		...cloudflare.ignorePatterns,
		// The vendored plugin is its own upstream's code, not this repo's.
		"tools/oxlint/anti-slop/**",
		// Copied evidence of the Archon and pi spike, not Factory code (AGENTS.md).
		"reference/**",
	],
	jsPlugins: [{ name: "anti-slop", specifier: "./tools/oxlint/anti-slop/index.ts" }],
	rules: {
		"anti-slop/no-module-mocking": "error",
		// Type predicates are the sanctioned narrowing; ad hoc checks stay rejected.
		"anti-slop/no-runtime-typeof": ["error", { allowInTypeGuards: true }],
		"anti-slop/no-shape-in-symbol-names": "error",
		"anti-slop/no-unknown-parameters": "error",
		"anti-slop/require-readable-spacing": "error",
		"anti-slop/require-safety-comment-for-type-assertion": "error",
	},
});
