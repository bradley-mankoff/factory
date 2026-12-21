// The MCP server class the bridge constructs. The stub agy never opens the
// bridge's /mcp route, so registering a handler and connecting do nothing.
export class Server {
	constructor() {}
	setRequestHandler() {}
	async connect() {}
	async close() {}
}
