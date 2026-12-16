/**
 * The two Macs' GMs send each other a line (fac-as77.48.1). Two seams, named by the Epic's
 * Spec: the sender, `factory gm-send "<line>"` run with a stand-in ssh that runs the peer
 * helper against a scratch peer home; and the receiver, the peer helper run on the peer
 * with a scratch herdr and the real tell-pm copied beside it as install puts them. Each
 * test reads the Notice file the real tell-pm writes and the stand-ins' logs
 * the way a GM on the other Mac would find them, never the code inside either command.
 * A later Bead (fac-as77.48.2) adds files to the same command; this file covers the line.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { scratchDir } from "./fixtures/scratch.ts";

const repoRoot = path.resolve(import.meta.dirname, "..");
const factory = path.join(repoRoot, "bin", "factory");
const helperSource = path.join(repoRoot, "bin", "gm-receive");
const findManagerSource = path.join(repoRoot, "bin", "pm-find-manager");
const tellPmSource = path.join(repoRoot, "bin", "tell-pm");

type Options = {
	// The Profile's GM_PEER value; null leaves the key out, "" names no peer.
	peer?: string | null;
	sshFails?: boolean;
	helperPresent?: boolean;
	gmRunning?: boolean;
	noticeReading?: boolean;
	// A version label the peer fixture carries, to prove the capability check is not a
	// version match against the sender's Factory.
	peerVersion?: string;
	// A bare ssh-style PATH on the peer, as a non-interactive ssh shell has one: only the
	// standard folders, none of the folders a Mac installs herdr in. The peer's herdr
	// stand-in then sits in the peer's own ~/.local/bin, where the helper must find it.
	bareSshPath?: boolean;
};

function makeHarness(options: Options = {}) {
	const root = scratchDir("factory-gm-send-");
	const senderHome = path.join(root, "sender-home");
	const peerHome = path.join(root, "peer-home");
	const senderBin = path.join(root, "sender-bin");
	const peerStubBin = path.join(root, "peer-bin");
	const peerInstalledBin = path.join(peerHome, ".local", "share", "factory", "bin");
	const peerLauncherDir = path.join(peerHome, ".local", "share", "factory", "project-manager");
	const sshLog = path.join(root, "ssh.log");
	const herdrLog = path.join(root, "herdr.log");
	for (const dir of [senderHome, peerHome, senderBin, peerStubBin, peerInstalledBin, peerLauncherDir]) {
		fs.mkdirSync(dir, { recursive: true });
	}

	// The sending Mac's Profile, naming the peer only where the test says it does.
	const peer = options.peer === undefined ? "peer-mac" : options.peer;
	fs.mkdirSync(path.join(senderHome, ".config", "factory"), { recursive: true });
	fs.writeFileSync(
		path.join(senderHome, ".config", "factory", "profile"),
		`${peer === null ? "" : `GM_PEER=${peer}\n`}`,
	);

	// The sending Mac's name, as `hostname` answers on a real Mac.
	const hostname = path.join(senderBin, "hostname");
	fs.writeFileSync(hostname, "#!/bin/sh\necho sender-mac\n");
	fs.chmodSync(hostname, 0o755);

	// The stand-in ssh: it logs how it was called, then runs the remote command string on
	// the scratch peer, the way the peer's shell would, with the peer's HOME and PATH.
	const ssh = path.join(senderBin, "ssh");
	fs.writeFileSync(
		ssh,
		`#!/bin/sh
printf '%s\\n' "$*" >> "$SSH_LOG"
if [ "$SSH_FAILS" = 1 ]; then echo "ssh: connect to host peer-mac: unreachable" >&2; exit 255; fi
while [ "$#" -gt 0 ]; do
	case "$1" in
	-o) shift 2 ;;
	-*) shift ;;
	*) break ;;
	esac
done
shift
HOME="$PEER_HOME" PATH="$PEER_PATH" eval "$*"
`,
	);
	fs.chmodSync(ssh, 0o755);

	// The peer's herdr: it logs every call and answers `pane list` with the panes the
	// test names, so a prompt or send-keys call would show in the log. Under a bare ssh
	// PATH it sits in the peer's own ~/.local/bin instead, a folder that PATH never names.
	const herdrStub = `#!/bin/sh
printf '%s\\n' "$*" >> "$HERDR_LOG"
if [ "$1 $2" = "pane list" ]; then printf '{"result":{"panes":%s}}\\n' "$HERDR_PANES"; fi
exit 0
`;
	const herdr = path.join(peerStubBin, "herdr");
	fs.writeFileSync(herdr, herdrStub);
	fs.chmodSync(herdr, 0o755);
	if (options.bareSshPath) {
		const peerLocalBin = path.join(peerHome, ".local", "bin");
		fs.mkdirSync(peerLocalBin, { recursive: true });
		const localHerdr = path.join(peerLocalBin, "herdr");
		fs.writeFileSync(localHerdr, herdrStub);
		fs.chmodSync(localHerdr, 0o755);
	}

	// The peer's own tell-pm and running-Manager test, beside each other as install puts
	// them: the real ones, never a stand-in reimplementing what this repo owns, so a
	// Notice in the file below is the real tell-pm's dated line, as a GM would find it.
	fs.copyFileSync(tellPmSource, path.join(peerInstalledBin, "tell-pm"));
	fs.chmodSync(path.join(peerInstalledBin, "tell-pm"), 0o755);
	fs.copyFileSync(findManagerSource, path.join(peerInstalledBin, "pm-find-manager"));
	fs.chmodSync(path.join(peerInstalledBin, "pm-find-manager"), 0o755);

	// The peer's receiving helper, where the sender reaches it over ssh.
	if (options.helperPresent !== false) {
		fs.copyFileSync(helperSource, path.join(peerInstalledBin, "gm-receive"));
		fs.chmodSync(path.join(peerInstalledBin, "gm-receive"), 0o755);
	}

	// The peer's GM launcher: its Notice-reading capability is the line that names the
	// GM's Notice file, as a Factory whose GM reads Notices writes it.
	const noticeReading = options.noticeReading !== false;
	fs.writeFileSync(
		path.join(peerLauncherDir, "gm"),
		[
			"#!/bin/sh",
			`# The peer GM launcher, Factory ${options.peerVersion ?? "0.10.0"}, as this test wrote it.`,
			...(noticeReading ? ["FACTORY_NOTICES_FILE=$HOME/.local/share/factory/notices/gm.md"] : []),
			"",
		].join("\n"),
	);

	const gmRunning = options.gmRunning !== false;
	const panes = gmRunning ? [{ label: "gm", agent: "pi", pane_id: "w1:p1", workspace_id: "w1", tab_id: "w1:t1" }] : [];
	// The peer shell's PATH: the stub bin ahead of the test Mac's PATH ordinarily, so no
	// call reaches a real herdr; under a bare ssh PATH, only the standard folders a
	// non-interactive ssh shell holds, which name neither the stub bin nor Homebrew's.
	const peerPath = options.bareSshPath
		? `${path.join(peerHome, ".cargo", "bin")}:/usr/bin:/bin:/usr/sbin:/sbin`
		: `${peerStubBin}:${peerInstalledBin}:${process.env.PATH}`;

	function senderEnv(extraEnv: Record<string, string> = {}): NodeJS.ProcessEnv {
		const environment: NodeJS.ProcessEnv = {
			...process.env,
			HOME: senderHome,
			PATH: `${senderBin}:${process.env.PATH}`,
			SSH_LOG: sshLog,
			SSH_FAILS: options.sshFails ? "1" : "0",
			PEER_HOME: peerHome,
			PEER_PATH: peerPath,
			HERDR_LOG: herdrLog,
			HERDR_PANES: JSON.stringify(panes),
			...extraEnv,
		};
		delete environment.FACTORY_PM_AGENT;
		delete environment.GM_PEER;
		return environment;
	}

	function gmSend(line: string): { status: number | null; stdout: string; stderr: string } {
		const result = spawnSync(factory, ["gm-send", line], { encoding: "utf8", env: senderEnv() });
		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	}

	function receive(sender: string, line: string): { status: number | null; stdout: string; stderr: string } {
		const result = spawnSync(path.join(peerInstalledBin, "gm-receive"), [sender, line], {
			encoding: "utf8",
			env: { ...senderEnv({ HOME: peerHome }), PATH: peerPath },
		});
		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	}

	const noticeFile = path.join(peerHome, ".local", "share", "factory", "notices", "gm.md");
	const noticeLines = (): Array<string> =>
		fs.existsSync(noticeFile) ? fs.readFileSync(noticeFile, "utf8").split("\n").filter(Boolean) : [];
	const logOf = (file: string): string => (fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "");
	const logShowsTyping = (log: string): boolean => /(prompt|send-keys)/.test(log);

	return {
		gmSend,
		receive,
		noticeFile,
		noticeLines,
		sshLog: () => logOf(sshLog),
		herdrLog: () => logOf(herdrLog),
		logShowsTyping,
	};
}

void test("factory gm-send leaves one Notice naming the sending Mac and the line in the peer GM's Notice file, through the peer's tell-pm, and types into no pane", () => {
	const h = makeHarness();

	const result = h.gmSend("the build is green on my side");

	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /sent/, "the sender prints a confirmation");
	assert.match(result.stdout, /the build is green on my side/, "the confirmation names what was sent");
	assert.equal(h.sshLog().includes("peer-mac"), true, "the sender reached the named peer");
	assert.equal(h.logShowsTyping(h.sshLog()), false, "the ssh call never asks herdr to type");
	const lines = h.noticeLines();
	assert.equal(lines.length, 1, "exactly one Notice is left");
	assert.match(lines[0], /sender-mac/, "the Notice names the sending Mac");
	assert.match(lines[0], /the build is green on my side/, "the Notice carries the line");
	assert.equal(h.logShowsTyping(h.herdrLog()), false, "herdr prompt and send-keys were never called");
});

void test("a peer on a different Factory version still receives, because the check is the helper and Notice reading, not a version match", () => {
	const h = makeHarness({ peerVersion: "0.9.0" });

	const result = h.gmSend("older Factory, same link");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.noticeLines().length, 1);
	assert.match(h.noticeLines()[0], /older Factory, same link/);
});

void test("factory gm-send with no GM_PEER in the Profile refuses, sends nothing and never calls ssh", () => {
	const h = makeHarness({ peer: null });

	const result = h.gmSend("hello");

	assert.notEqual(result.status, 0, "no peer named is a refusal");
	assert.match(result.stderr, /GM_PEER/, "the error names the missing Profile key");
	assert.equal(h.sshLog(), "", "ssh was never called");
	assert.equal(h.noticeLines().length, 0, "no Notice was left");
});

void test("factory gm-send with an empty GM_PEER refuses like a missing one", () => {
	const h = makeHarness({ peer: "" });

	const result = h.gmSend("hello");

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /GM_PEER/);
	assert.equal(h.sshLog(), "", "ssh was never called");
	assert.equal(h.noticeLines().length, 0);
});

void test("factory gm-send when ssh fails exits nonzero with one clear error and leaves no Notice", () => {
	const h = makeHarness({ sshFails: true });

	const result = h.gmSend("hello");

	assert.notEqual(result.status, 0, "a failed ssh is a failed send");
	assert.match(h.sshLog(), /ConnectTimeout/, "the sender gives ssh a connect timeout, so a peer that silently drops packets fails in seconds instead of hanging");
	const errorLines = result.stderr.split("\n").filter(Boolean);
	assert.equal(errorLines.length, 1, `one clear error, in: ${result.stderr}`);
	assert.match(errorLines[0], /gm-send/, "the error says which command failed");
	assert.equal(h.noticeLines().length, 0, "no Notice was left");
	assert.equal(h.logShowsTyping(h.herdrLog()), false);
});

void test("factory gm-send when the peer has no receiving helper exits nonzero and leaves no Notice", () => {
	const h = makeHarness({ helperPresent: false });

	const result = h.gmSend("hello");

	assert.notEqual(result.status, 0, "an absent helper is a failed send");
	assert.match(result.stderr, /gm-send/);
	assert.match(result.stderr, /no gm-receive/, "the error says plainly that the other Mac has no receiving helper");
	assert.doesNotMatch(result.stderr, /no such file/, "the error is not the remote shell's own message");
	assert.equal(h.noticeLines().length, 0, "no Notice was left");
});

void test("factory gm-send when the peer GM is not running exits nonzero, writes nothing on the peer and types into no pane", () => {
	const h = makeHarness({ gmRunning: false });

	const result = h.gmSend("hello");

	assert.notEqual(result.status, 0, "a peer GM that is not running is a failed send");
	assert.equal(h.noticeLines().length, 0, "no Notice was left");
	assert.equal(h.logShowsTyping(h.herdrLog()), false, "herdr prompt and send-keys were never called");
	assert.equal(h.logShowsTyping(h.sshLog()), false);
});

void test("factory gm-send when the peer GM does not read Notices exits nonzero and writes nothing on the peer", () => {
	const h = makeHarness({ noticeReading: false });

	const result = h.gmSend("hello");

	assert.notEqual(result.status, 0, "a peer GM without Notice reading is a failed send");
	assert.equal(h.noticeLines().length, 0, "no Notice was left");
});

void test("the receiving helper calls its own tell-pm for gm with the one-line Notice, and never types into a pane", () => {
	const h = makeHarness();

	const result = h.receive("sender-mac", "first part\nsecond part");

	assert.equal(result.status, 0, result.stderr);
	const lines = h.noticeLines();
	assert.equal(lines.length, 1, "one Notice line is left");
	assert.match(lines[0], /sender-mac/);
	assert.match(lines[0], /first part second part/);
	assert.equal(h.logShowsTyping(h.herdrLog()), false, "herdr prompt and send-keys were never called");
});

void test("the receiving helper refuses when its own GM pane is not running, calling no tell-pm and writing nothing", () => {
	const h = makeHarness({ gmRunning: false });

	const result = h.receive("sender-mac", "hello");

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /not running|no running GM/i, "the refusal says the GM is not running");
	assert.equal(fs.existsSync(h.noticeFile), false, "no Notice file was written");
});

void test("the receiving helper refuses when its own GM does not read Notices, calling no tell-pm and writing nothing", () => {
	const h = makeHarness({ noticeReading: false });

	const result = h.receive("sender-mac", "hello");

	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /Notice/i, "the refusal names the missing Notice reading");
	assert.equal(fs.existsSync(h.noticeFile), false, "no Notice file was written");
});

void test("the receiving helper on a different Factory version still leaves the Notice", () => {
	const h = makeHarness({ peerVersion: "0.8.0" });

	const result = h.receive("sender-mac", "hello from an older Factory");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.noticeLines().length, 1);
});

void test("the receiving helper finds its own Mac's herdr under a bare ssh PATH and leaves the Notice", () => {
	// A non-interactive ssh shell reads only ~/.zshenv, so its PATH holds none of the
	// folders a Mac installs herdr in; the helper must find this Mac's herdr on its own.
	const h = makeHarness({ bareSshPath: true });

	const result = h.receive("sender-mac", "sent over a bare ssh shell");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.noticeLines().length, 1, "one Notice line is left");
	assert.match(h.noticeLines()[0], /sender-mac/);
	assert.match(h.noticeLines()[0], /sent over a bare ssh shell/);
	assert.equal(h.logShowsTyping(h.herdrLog()), false, "herdr prompt and send-keys were never called");
});

void test("factory gm-send reaches a peer whose ssh shell has a bare PATH, as a real non-interactive ssh shell does", () => {
	const h = makeHarness({ bareSshPath: true });

	const result = h.gmSend("the other Mac is on a bare PATH");

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.noticeLines().length, 1, "exactly one Notice is left");
	assert.match(h.noticeLines()[0], /sender-mac/);
	assert.match(h.noticeLines()[0], /the other Mac is on a bare PATH/);
	assert.equal(h.logShowsTyping(h.sshLog()), false, "the ssh call never asks herdr to type");
	assert.equal(h.logShowsTyping(h.herdrLog()), false, "herdr prompt and send-keys were never called");
});

void test("the README advertises the two-computer GM link as a feature that comes with the Factory", () => {
	const readme = fs.readFileSync(path.join(repoRoot, "README.md"), "utf8");

	assert.match(readme, /gm-send/, "the README names the command a GM uses to reach the other Mac's GM");
	assert.match(readme, /other Mac/, "the README advertises the link between two computers");
	assert.match(readme, /comes with the Factory/, "the README offers the link as a feature that comes with the Factory");
});

void test("the core spec stays single-user, naming the two-computer link only as an optional feature beside it", () => {
	const coreSpec = fs.readFileSync(path.join(repoRoot, "2026-10-16-factory-stack.md"), "utf8");

	// The core description stays worded for one person on one computer: the Goal still
	// opens with the one Human and no link, and the spec itself says the core is worded
	// that way because most people who install the Factory have one computer.
	const goal = coreSpec.slice(0, coreSpec.indexOf("## Words"));
	assert.match(goal, /one person on one computer/, "the spec states the core is worded for one person on one computer");
	assert.match(goal, /most people who install the Factory have one computer/, "the spec says why the core stays single-computer");
	const optionalAt = goal.indexOf("An optional second Mac");
	assert.ok(optionalAt > 0, "the spec names the link as an optional second Mac beside the core");
	const core = goal.slice(0, optionalAt);
	assert.match(core, /The Human gives an Idea/, "the core description still opens with one Human giving an Idea");
	assert.doesNotMatch(core, /gm-send|GM_PEER/, "the core description does not make the two-computer link part of the core");
	// Wherever the spec names the link at all, it names it only as an optional feature
	// beside that core, one a Mac with no peer named does not have.
	const linkParagraphs = coreSpec.split(/\n\n+/).filter((paragraph) => /gm-send|GM_PEER/.test(paragraph));
	assert.ok(linkParagraphs.length >= 1, "the spec names the link somewhere beside the core");
	for (const paragraph of linkParagraphs) {
		assert.match(paragraph, /optional/i, "every paragraph naming the link calls it optional");
		assert.match(paragraph, /works unchanged/, "every paragraph naming the link says a Mac with no peer named works unchanged");
	}
});

