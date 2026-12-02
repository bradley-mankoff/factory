# Vendored anti-slop rules

Source: [dmmulroy/anti-slop](https://github.com/dmmulroy/anti-slop),
commit `63dbb09f73438e550a6991dc6d778f979ffbf183`.

## What was copied

From that commit's `src/`, verbatim, into `tools/oxlint/anti-slop/`:

- `rules/no-module-mocking.ts`
- `rules/no-runtime-typeof.ts`
- `rules/no-shape-in-symbol-names.ts`
- `rules/no-unknown-parameters.ts`
- `rules/require-readable-spacing.ts`
- `rules/require-safety-comment-for-type-assertion.ts`
- `shared/scope.ts` (used by `no-module-mocking`)
- `shared/function-parameters.ts` (used by `no-unknown-parameters`)
- `vendor/eslint-stylistic/` entirely (used by `require-readable-spacing`;
  its own `UPSTREAM.md` and `LICENSE` travel with it, as that file requires)

`index.ts` beside this file is the Factory's own: it registers only the six
rules above, in the shape of upstream's `src/index.ts`.

## What was left out, and why

The Cloudflare preset (`@cloudflare/oxlint-config` 0.2.0, through
`@nkzw/oxlint-config` 4.1.0's vendored `quality` plugin) already enables the
rest of anti-slop's generic rules — `no-array-filter-map`,
`no-chained-type-assertions`, `no-conditional-empty-object-spread`,
`no-known-value-widening`, `no-object-parameters`, `no-reduce-accumulator-copy`,
`no-reflect-apply`, `no-reflect-get`, `no-unknown-returns`,
`no-unknown-type-aliases`, `no-unsafe-dictionary-type` and `no-widen-then-assert`
— plus the native `oxc/no-accumulating-spread` companion. Copying them again
would run each check twice under two names.

The opt-in Effect rule group (`effect/`) is not copied: no file in this repo
imports Effect. The upstream tests (`*.test.ts`) are not copied either; the
linter's own run over this repo is the evidence the vendored rules hold.

## Updating

Fetch an explicit upstream revision, diff these files against that revision's
`src/`, and port relevant fixes while keeping `index.ts` to the rules the
preset still lacks. If a later preset adopts one of the six, delete that rule
here instead of running it twice. Then record the new revision above.
