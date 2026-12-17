/**
 * A tiny release host for the install-command tests (fac-y6zb.2): it answers the two
 * requests the one-command installer makes of the release host, so a test points the
 * script at it with FACTORY_RELEASE_BASE and the script runs the same download a person
 * runs. It runs as its own process, because the test blocks waiting for the installer
 * while the installer is asking it for the release.
 *
 * Usage: node release-server.mjs <tarball> <version> [missing | no-tarball].
 * It prints BASE=<url> once it is listening, then serves until killed. /releases/latest
 * redirects the way GitHub's does; with `missing` it points at /releases the way GitHub's
 * does when no release exists yet; with `no-tarball` the tag's archive answers 404.
 */
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

const [tarball, version, mode] = process.argv.slice(2);
const bytes = readFileSync(tarball);

const server = createServer((req, res) => {
	if (req.url === "/releases/latest") {
		res.writeHead(302, { Location: mode === "missing" ? "/releases" : `/releases/tag/${version}` });
		res.end();
	} else if (req.url === "/releases") {
		res.writeHead(200, { "Content-Type": "text/plain" });
		res.end("no releases yet\n");
	} else if (req.url === `/releases/tag/${version}`) {
		res.writeHead(200, { "Content-Type": "text/plain" });
		res.end("release page\n");
	} else if (req.url === `/archive/refs/tags/${version}.tar.gz`) {
		if (mode === "no-tarball") {
			res.writeHead(404);
			res.end("not found\n");
		} else {
			res.writeHead(200, { "Content-Type": "application/gzip", "Content-Length": String(bytes.length) });
			res.end(bytes);
		}
	} else {
		res.writeHead(404);
		res.end("no such path\n");
	}
});

server.listen(0, "127.0.0.1", () => {
	const address = server.address();

	if (address === null || !Number.isInteger(address.port)) {
		throw new Error("the release server is not listening");
	}

	process.stdout.write(`BASE=http://127.0.0.1:${address.port}\n`);
});
