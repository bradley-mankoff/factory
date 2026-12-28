// The second reporter scripts/check gives Node beside its usual spec one: it writes one
// line for each test file that ends — how long the file took, then the file — to the
// destination scripts/check names, so the check can close by naming the slowest files.
// Node's own reporters name tests, not the files they ran in, which is why this one stands.
export default async function* checkReporter(source) {
	for await (const event of source) {
		// A file's own complete event names the file as it was handed to Node, where a test
		// inside it names the test: the file is the one whose name its path ends with.
		const { data } = event;

		if (event.type === "test:complete" && data?.file && data.file.endsWith(`/${data.name}`) && Number.isFinite(data.details?.duration_ms)) {
			yield `${Math.round(data.details.duration_ms)}\t${data.file}\n`;
		}
	}
}
