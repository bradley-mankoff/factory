// The HTTP transport the bridge mounts at /mcp. The stub agy never calls it;
// the approval-gate routes the tests use are the bridge's own HTTP handlers.
export class StreamableHTTPServerTransport {
	constructor() {}
	async handleRequest() {}
	async close() {}
}
