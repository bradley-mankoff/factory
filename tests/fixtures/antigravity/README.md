# Packages the Gemini bridge tests run

Two npm/git packages the tests in `tests/antigravity-bridge.test.ts` load under pi,
kept here as the exact artifacts rather than fetched, so the tests need no network
and run the same code on every Mac. The bridge is unpacked once in a scratch folder
for a test file by `tests/fixtures/antigravity-mac.ts`, and pi-soft-delete is unpacked
per test.

- `pi-antigravity-bridge-1.23.12.tgz`: `@estebanforge/pi-antigravity-bridge`
  1.23.12 from npm, the release `bin/factory_core/addons.py` pins as
  `GEMINI_BRIDGE`. The tests load it as the Managers' pi folder does, with a
  stub `agy` in place of Google's CLI. sha256
  `8df972976d2179101708b04cd447eda1a46e40a2021f86db9942ca53302f92c2`.
- `pi-soft-delete-0.1.0.tgz`: pi-soft-delete 0.1.0, the Human's own package
  (`git:github.com/bradley-mankoff/pi-soft-delete`), trimmed to its extension
  files, its package files and the `cc-safety-net` 2.8.1 `api` entry and chunk
  it imports. The tests load it beside the bridge to show that agy's native
  `rm` reaches pi as a bash call and is archived before it runs. sha256
  `fb073873ee9f33668662abdff9b69ac0b3cde49dc423674a443d8c78ca858bdc`.

`deps/` holds the stand-ins for the bridge's three dependencies, which the tests
never exercise: the dialog helpers, the `AskAntigravity` shared pieces, and the
MCP server classes. Each package's own LICENSE travels in its tarball.
