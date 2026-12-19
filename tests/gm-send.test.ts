/**
 * The two Macs' GMs send each other a line (fac-as77.48.1). Two seams, named by the Epic's
 * Spec: the sender, `factory gm-send "<line>"` run with a stand-in ssh that runs the peer
 * helper against a scratch peer home; and the receiver, the peer helper run on the peer
 * with a scratch herdr and the real tell-pm copied beside it as install puts them. Each
 * test reads the Notice file the real tell-pm writes and the stand-ins' logs
 * the way a GM on the other Mac would find them, never the code inside either command.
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
const epicOwnerPaneSource = path.join(repoRoot, "bin", "epic-owner-pane");
const paneNameSource = path.join(repoRoot, "bin", "pm-pane");
const tellPmSource = path.join(repoRoot, "bin", "tell-pm");

type Options = {
	// The Profile's GM_PEER value; null leaves the key out, "" names no peer.
	peer?: string | null;
	sshFails?: boolean;
	helperPresent?: boolean;
	gmRunning?: boolean;
	noticeReading?: boolean;
	// The version the peer fixture's readable version record carries, to prove the
	// capability check is not a version match against the sender's Factory: a
	// version-gating check would read this record and see a different version.
	peerVersion?: string;
	// A bare ssh-style PATH on the peer, as a non-interactive ssh shell has one: only the
	// standard folders, none of the folders a Mac installs herdr in. The peer's herdr
	// stand-in then sits in the peer's own ~/.local/bin, where the helper must find it.
	bareSshPath?: boolean;
	// The scratch peer home sits inside its own git working tree, so its Downloads
	// folder is a destination inside a git repo, which the receiver must refuse.
	peerGit?: boolean;
	// The scratch peer's ~/Downloads exists as a regular file, not a folder.
	peerDownloadsFile?: boolean;
	// The scratch peer's notices folder exists as a regular file, so its real
	// tell-pm cannot leave a Notice there, as a peer whose Notice file cannot be
	// written would fail.
	peerNoticesFile?: boolean;
	// The peer GM runs for the sender's readiness check and stops before the send
	// itself, so the helper refuses on the second ssh call, not the first.
	gmStopsAfterCheck?: boolean;
};

/** The one line a failed send prints on stderr, asserting there is exactly one. */
function oneErrorLine(stderr: string): string {
	const lines = stderr.split("\n").filter(Boolean);
	assert.equal(lines.length, 1, `one clear error, in: ${stderr}`);

	return lines[0];
}

/**
 * A tar carrying exactly these members, under exactly these names. The system's
 * tar is not used for this: on a Mac it folds a real `._name` file on disk into
 * the entry it shadows (its metadata, never a member of its own), so a tar made
 * from a folder on disk can never put a `._` member in front of the helper, and
 * a test built that way would pass whether or not the helper skips such
 * entries. Python's tarfile writes the member names it is given, so the helper
 * here really is handed a `._` entry to skip or to place.
 */
function tarWithMembers(members: Array<[string, string]>): Buffer {
	const script = [
		"import io, sys, tarfile",
		"arguments = sys.argv[1:]",
		"buffer = io.BytesIO()",
		"with tarfile.open(fileobj=buffer, mode='w') as archive:",
		"    for index in range(0, len(arguments), 2):",
		"        data = arguments[index + 1].encode()",
		"        info = tarfile.TarInfo(arguments[index])",
		"        info.size = len(data)",
		"        archive.addfile(info, io.BytesIO(data))",
		"sys.stdout.buffer.write(buffer.getvalue())",
	].join("\n");

	const memberNamesAndContents = members.flatMap(([name, content]) => [name, content]);
	const result = spawnSync("python3", ["-c", script, ...memberNamesAndContents]);
	assert.equal(result.status, 0, `building a tar with python tarfile failed: ${result.stderr}`);

	return result.stdout;
}

/** The contents of a stand-in log file, or empty where no call has written it yet. */
function logOf(file: string): string {
	return fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "";
}

/** Whether a stand-in log shows the sender typing into a pane, which gm-send never does. */
function logShowsTyping(log: string): boolean {
	return /(prompt|send-keys)/.test(log);
}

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
if [ "$1 $2" = "pane list" ]; then
	if [ "$HERDR_GM_STOPS_AFTER_CHECK" = 1 ]; then
		count_file="$HERDR_LOG.count"
		count=0
		if [ -f "$count_file" ]; then count=$(cat "$count_file"); fi
		count=$((count + 1))
		printf '%s\\n' "$count" >"$count_file"
		if [ "$count" -gt 1 ]; then printf '{"result":{"panes":[]}}\\n'; exit 0; fi
	fi
	printf '{"result":{"panes":%s}}\\n' "$HERDR_PANES"
fi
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
	fs.copyFileSync(epicOwnerPaneSource, path.join(peerInstalledBin, "epic-owner-pane"));
	fs.chmodSync(path.join(peerInstalledBin, "epic-owner-pane"), 0o755);
	fs.copyFileSync(paneNameSource, path.join(peerInstalledBin, "pm-pane"));
	fs.chmodSync(path.join(peerInstalledBin, "pm-pane"), 0o755);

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
			"# The peer GM launcher, as this test wrote it.",
			...(noticeReading ? ["FACTORY_NOTICES_FILE=$HOME/.local/share/factory/notices/gm.md"] : []),
			"",
		].join("\n"),
	);

	// The peer's readable version record, in the Factory root beside its bin folder
	// (`version.json` at `factory_root` in bin/gm-receive, the record `factory
	// version` reads): a check that gated on the peer's Factory version would read
	// this mismatched version and refuse, so the different-version tests below
	// would fail if such gating appeared. A launcher comment, which no code reads
	// for gating, could never do that.
	if (options.peerVersion !== undefined) {
		fs.writeFileSync(
			path.join(path.dirname(peerInstalledBin), "version.json"),
			`${JSON.stringify({ version: options.peerVersion, source: "the peer fixture in this test" }, null, 2)}\n`,
		);
	}

	if (options.peerDownloadsFile) {
		fs.writeFileSync(path.join(peerHome, "Downloads"), "not a folder\n");
	}

	if (options.peerNoticesFile) {
		const noticesPath = path.join(peerHome, ".local", "share", "factory", "notices");
		fs.mkdirSync(path.dirname(noticesPath), { recursive: true });
		fs.writeFileSync(noticesPath, "not a folder\n");
	}

	if (options.peerGit) {
		const init = spawnSync("git", ["init", "--quiet", peerHome], { encoding: "utf8" });
		assert.equal(init.status, 0, `git init of the scratch peer home failed: ${init.stderr}`);
	}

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
			HERDR_GM_STOPS_AFTER_CHECK: options.gmStopsAfterCheck ? "1" : "0",
			...extraEnv,
		};

		delete environment.FACTORY_PM_AGENT;
		delete environment.GM_PEER;

		return environment;
	}

	function gmSend(line: string, paths: Array<string> = []) {
		const result = spawnSync(factory, ["gm-send", line, ...paths], { encoding: "utf8", env: senderEnv() });

		return { status: result.status, stdout: result.stdout, stderr: result.stderr };
	}

	function receive(sender: string, line: string): { status: number | null; stdout: string; stderr: string } {
		return receiveWithInput(sender, line, [], "");
	}

	// The receiver seam with files: tar the named items out of a sender-side source
	// folder with the system's tar, then run the peer helper on that tar, naming each
	// item's basename, exactly as the sender's tar stream reaches it over ssh.
	function receiveFiles(
		sender: string,
		line: string,
		sourceRoot: string,
		names: Array<string>,
	): { status: number | null; stdout: string; stderr: string } {
		const tar = spawnSync("tar", ["-cf", "-", "-C", sourceRoot, ...names]);
		assert.equal(tar.status, 0, `the test's tar of ${names.join(", ")} failed: ${tar.stderr}`);

		return receiveWithInput(sender, line, names, tar.stdout);
	}

	// Every file in the scratch peer's home outside its ~/Downloads, as relative
	// paths, so a failed send can prove it wrote nothing anywhere else on the peer.
	const peerFilesOutsideDownloads = (): Array<string> => {
		const found: Array<string> = [];

		const walk = (dir: string, prefix: string): void => {
			const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));

			for (const entry of entries) {
				if (prefix === "" && entry.name === "Downloads" && entry.isDirectory()) {continue;}

				const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;

				if (entry.isDirectory()) {walk(path.join(dir, entry.name), relative);}
				else {found.push(relative);}
			}
		};

		if (fs.existsSync(peerHome)) {walk(peerHome, "");}

		return found;
	};

	// The receiver seam with a caller-supplied stdin: a tar, a tar cut off partway,
	// or bytes that are not a tar at all.
	function receiveWithInput(
		sender: string,
		line: string,
		names: Array<string>,
		input: Buffer | string,
	) {
		const result = spawnSync(path.join(peerInstalledBin, "gm-receive"), [sender, line, ...names], {
			input,
			env: { ...senderEnv({ HOME: peerHome }), PATH: peerPath },
		});

		return { status: result.status, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
	}

	const downloadsDir = path.join(peerHome, "Downloads");
	const listDownloads = (): Array<string> => (fs.existsSync(downloadsDir) ? fs.readdirSync(downloadsDir).sort() : []);
	const readDownload = (relative: string): string => fs.readFileSync(path.join(downloadsDir, relative), "utf8");

	const seedDownload = (relative: string, content: string): void => {
		const target = path.join(downloadsDir, relative);
		fs.mkdirSync(path.dirname(target), { recursive: true });
		fs.writeFileSync(target, content);
	};

	const noticeFile = path.join(peerHome, ".local", "share", "factory", "notices", "gm.md");

	const noticeLines = (): Array<string> =>
		fs.existsSync(noticeFile) ? fs.readFileSync(noticeFile, "utf8").split("\n").filter(Boolean) : [];

	return {
		gmSend,
		receive,
		receiveFiles,
		receiveWithInput,
		peerFilesOutsideDownloads,
		downloadsDir,
		listDownloads,
		readDownload,
		seedDownload,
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
	const errorLine = oneErrorLine(result.stderr);
	assert.match(errorLine, /gm-send/, "the error says which command failed");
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

void test("factory gm-send with a file and a folder copies both into the peer's Downloads, creating it when missing, prints their exact paths and lists them in the Notice", () => {
	const h = makeHarness();
	const source = scratchDir("factory-gm-send-files-");
	fs.writeFileSync(path.join(source, "notes.txt"), "hello, peer GM\n");
	fs.mkdirSync(path.join(source, "handoff"));
	fs.writeFileSync(path.join(source, "handoff", "inner.txt"), "inside the folder\n");

	const result = h.gmSend("here are the files", [path.join(source, "notes.txt"), path.join(source, "handoff")]);

	assert.equal(result.status, 0, result.stderr);
	const notesPath = path.join(h.downloadsDir, "notes.txt");
	const folderPath = path.join(h.downloadsDir, "handoff");
	assert.ok(result.stdout.includes(notesPath), "the sender prints the file's exact destination path");
	assert.ok(result.stdout.includes(folderPath), "the sender prints the folder's exact destination path");
	assert.equal(h.readDownload("notes.txt"), "hello, peer GM\n");
	assert.equal(h.readDownload(path.join("handoff", "inner.txt")), "inside the folder\n");
	const lines = h.noticeLines();
	assert.equal(lines.length, 1, "exactly one Notice is left");
	assert.match(lines[0], /sender-mac/, "the Notice names the sending Mac");
	assert.match(lines[0], /here are the files/, "the Notice carries the line");
	assert.ok(lines[0].includes(notesPath), "the Notice lists the file's exact destination path");
	assert.ok(lines[0].includes(folderPath), "the Notice lists the folder's exact destination path");
	assert.equal(h.logShowsTyping(h.sshLog()), false, "the ssh call never asks herdr to type");
	assert.equal(h.logShowsTyping(h.herdrLog()), false, "herdr prompt and send-keys were never called");
});

void test("the receiving helper creates ~/Downloads when missing, writes the file and folder directly there and lists their exact paths in the Notice", () => {
	const h = makeHarness();
	const source = scratchDir("factory-gm-receive-files-");
	fs.writeFileSync(path.join(source, "notes.txt"), "hello, peer GM\n");
	fs.mkdirSync(path.join(source, "handoff"));
	fs.writeFileSync(path.join(source, "handoff", "inner.txt"), "inside the folder\n");
	assert.equal(fs.existsSync(h.downloadsDir), false, "the scratch peer starts with no Downloads folder");

	const result = h.receiveFiles("sender-mac", "here are the files", source, ["notes.txt", "handoff"]);

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readDownload("notes.txt"), "hello, peer GM\n");
	assert.equal(h.readDownload(path.join("handoff", "inner.txt")), "inside the folder\n");
	const notesPath = path.join(h.downloadsDir, "notes.txt");
	const folderPath = path.join(h.downloadsDir, "handoff");
	assert.ok(result.stdout.includes(notesPath), "the helper reports the file's exact destination path");
	assert.ok(result.stdout.includes(folderPath), "the helper reports the folder's exact destination path");
	const lines = h.noticeLines();
	assert.equal(lines.length, 1, "exactly one Notice is left");
	assert.ok(lines[0].includes(notesPath), "the Notice lists the file's exact destination path");
	assert.ok(lines[0].includes(folderPath), "the Notice lists the folder's exact destination path");
	assert.equal(h.logShowsTyping(h.herdrLog()), false, "herdr prompt and send-keys were never called");
});

void test("the receiving helper gives a name already in Downloads a -2 suffix, then -3, leaving the existing items untouched", () => {
	const h = makeHarness();
	h.seedDownload("notes.txt", "already here\n");
	const source = scratchDir("factory-gm-receive-collision-");
	fs.writeFileSync(path.join(source, "notes.txt"), "the new copy\n");

	const first = h.receiveFiles("sender-mac", "a copy, please", source, ["notes.txt"]);

	assert.equal(first.status, 0, first.stderr);
	const secondPath = path.join(h.downloadsDir, "notes.txt-2");
	assert.ok(first.stdout.includes(secondPath), "the helper reports the suffixed destination path");
	assert.equal(h.readDownload("notes.txt"), "already here\n", "the existing file is untouched");
	assert.equal(h.readDownload("notes.txt-2"), "the new copy\n");
	assert.ok(h.noticeLines()[0].includes(secondPath), "the Notice lists the suffixed path, not the taken one");

	const second = h.receiveFiles("sender-mac", "another copy, please", source, ["notes.txt"]);

	assert.equal(second.status, 0, second.stderr);
	const thirdPath = path.join(h.downloadsDir, "notes.txt-3");
	assert.ok(second.stdout.includes(thirdPath), "the next copy takes the next suffix");
	assert.equal(h.readDownload("notes.txt"), "already here\n", "the existing file is still untouched");
	assert.equal(h.readDownload("notes.txt-2"), "the new copy\n", "the first copy is untouched by the second");
	assert.equal(h.readDownload("notes.txt-3"), "the new copy\n");
});

void test("factory gm-send with files whose names already exist in the peer's Downloads prints and notices the suffixed paths", () => {
	const h = makeHarness();
	h.seedDownload("notes.txt", "already here\n");
	const source = scratchDir("factory-gm-send-collision-");
	fs.writeFileSync(path.join(source, "notes.txt"), "the new copy\n");

	const result = h.gmSend("a copy, please", [path.join(source, "notes.txt")]);

	assert.equal(result.status, 0, result.stderr);
	const secondPath = path.join(h.downloadsDir, "notes.txt-2");
	assert.ok(result.stdout.includes(secondPath), "the sender prints the suffixed destination path");
	assert.equal(h.readDownload("notes.txt"), "already here\n", "the existing file is untouched");
	assert.equal(h.readDownload("notes.txt-2"), "the new copy\n");
	assert.equal(h.noticeLines().length, 1, "exactly one Notice is left");
	assert.ok(h.noticeLines()[0].includes(secondPath), "the Notice lists the suffixed path");
});

void test("factory gm-send with two files of the same name copies both, the second under a -2 suffix", () => {
	const h = makeHarness();
	const first = scratchDir("factory-gm-send-dup-a-");
	const second = scratchDir("factory-gm-send-dup-b-");
	fs.writeFileSync(path.join(first, "report.txt"), "from the first folder\n");
	fs.writeFileSync(path.join(second, "report.txt"), "from the second folder\n");

	const result = h.gmSend("both reports", [path.join(first, "report.txt"), path.join(second, "report.txt")]);

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readDownload("report.txt"), "from the first folder\n");
	assert.equal(h.readDownload("report.txt-2"), "from the second folder\n");
	assert.ok(result.stdout.includes(path.join(h.downloadsDir, "report.txt-2")), "the sender prints the suffixed path");
	assert.ok(h.noticeLines()[0].includes(path.join(h.downloadsDir, "report.txt-2")), "the Notice lists the suffixed path");
});

void test("factory gm-send with two folders of the same name copies both, the second under a -2 suffix", () => {
	const h = makeHarness();
	const first = scratchDir("factory-gm-send-dupfolder-a-");
	const second = scratchDir("factory-gm-send-dupfolder-b-");
	fs.mkdirSync(path.join(first, "handoff"));
	fs.mkdirSync(path.join(second, "handoff"));
	fs.writeFileSync(path.join(first, "handoff", "inner.txt"), "from the first folder\n");
	fs.writeFileSync(path.join(second, "handoff", "inner.txt"), "from the second folder\n");

	const result = h.gmSend("both folders", [path.join(first, "handoff"), path.join(second, "handoff")]);

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readDownload(path.join("handoff", "inner.txt")), "from the first folder\n");
	assert.equal(h.readDownload(path.join("handoff-2", "inner.txt")), "from the second folder\n");
	assert.ok(result.stdout.includes(path.join(h.downloadsDir, "handoff-2")), "the sender prints the suffixed folder path");
});

void test("factory gm-send naming a missing local path refuses before ssh is ever called, copying nothing and leaving no Notice", () => {
	const h = makeHarness();
	const missing = path.join(scratchDir("factory-gm-send-missing-"), "nope.txt");

	const result = h.gmSend("here it is", [missing]);

	assert.notEqual(result.status, 0, "a missing local path is a failed send");
	const errorLine = oneErrorLine(result.stderr);
	assert.match(errorLine, /gm-send/);
	assert.ok(errorLine.includes(missing), "the error names the missing path");
	assert.equal(h.sshLog(), "", "ssh was never called: every local path is checked first");
	assert.equal(h.noticeLines().length, 0, "no Notice was left");
	assert.equal(fs.existsSync(h.downloadsDir), false, "nothing was written on the peer");
});

void test("factory gm-send refusing a file whose name has a line break copies nothing and never calls ssh", () => {
	const h = makeHarness();
	const source = scratchDir("factory-gm-send-newline-");
	const named = path.join(source, "bad\nname.txt");
	fs.writeFileSync(named, "hello, peer GM\n");

	const result = h.gmSend("here it is", [named]);

	assert.notEqual(result.status, 0, "a name with a line break cannot be listed exactly, so it is refused");
	const errorLine = oneErrorLine(result.stderr);
	assert.match(errorLine, /gm-send/);
	assert.equal(h.sshLog(), "", "ssh was never called");
	assert.equal(h.noticeLines().length, 0, "no Notice was left");
	assert.equal(fs.existsSync(h.downloadsDir), false, "nothing was written on the peer");
});

void test("factory gm-send with files to a peer whose GM is not running copies nothing, creates no Downloads, leaves no Notice and prints one error", () => {
	const h = makeHarness({ gmRunning: false });
	const source = scratchDir("factory-gm-send-unready-");
	fs.writeFileSync(path.join(source, "notes.txt"), "hello, peer GM\n");

	const result = h.gmSend("here it is", [path.join(source, "notes.txt")]);

	assert.notEqual(result.status, 0, "an unready peer is a failed send");
	const errorLine = oneErrorLine(result.stderr);
	assert.equal(
		errorLine,
		"factory: gm-send: the GM at peer-mac did not take the line and files (the peer is not ready): gm-receive: no running GM on this Mac (no gm pane with an agent in it), so no Notice was left",
		"the one error is clean: no doubled period and the peer's 'no Notice was left' is not repeated as 'nothing was sent'",
	);
	assert.equal(fs.existsSync(h.downloadsDir), false, "no Downloads folder was created on the peer");
	assert.equal(h.noticeLines().length, 0, "no Notice was left");
	assert.equal(h.logShowsTyping(h.sshLog()), false, "the ssh call never asks herdr to type");
	assert.equal(h.logShowsTyping(h.herdrLog()), false, "herdr prompt and send-keys were never called");
});

void test("factory gm-send with files to a peer whose Downloads sits inside a git working tree refuses with nothing copied and no Notice", () => {
	const h = makeHarness({ peerGit: true });
	const source = scratchDir("factory-gm-send-git-");
	fs.writeFileSync(path.join(source, "notes.txt"), "hello, peer GM\n");

	const result = h.gmSend("here it is", [path.join(source, "notes.txt")]);

	assert.notEqual(result.status, 0, "a destination inside a git tree is refused");
	const errorLine = oneErrorLine(result.stderr);
	assert.match(errorLine, /git working tree/, "the error says why the destination was refused");
	assert.equal(fs.existsSync(h.downloadsDir), false, "nothing was written inside the peer's git tree");
	assert.equal(h.noticeLines().length, 0, "no Notice was left");
	assert.equal(h.logShowsTyping(h.herdrLog()), false, "herdr prompt and send-keys were never called");
});

void test("factory gm-send when a file cannot be read mid-send leaves no copies, no staging and no Notice, with one error", () => {
	const h = makeHarness();
	const source = scratchDir("factory-gm-send-unreadable-");
	const unreadable = path.join(source, "notes.txt");
	fs.writeFileSync(unreadable, "hello, peer GM\n");
	fs.chmodSync(unreadable, 0o000);

	const result = h.gmSend("here it is", [unreadable]);

	assert.notEqual(result.status, 0, "a failed copy is a failed send");
	const errorLine = oneErrorLine(result.stderr);
	assert.match(errorLine, /gm-send/);
	assert.deepEqual(h.listDownloads(), [], "no copies and no staging remain in the peer's Downloads");
	assert.equal(h.noticeLines().length, 0, "no Notice was left");
	fs.chmodSync(unreadable, 0o644);
});

void test("factory gm-send with a folder whose contents cannot all be read leaves no copies, no Notice and one error, and writes nothing on the peer outside its Downloads", () => {
	const h = makeHarness();
	const source = scratchDir("factory-gm-send-folder-unreadable-");
	const handoff = path.join(source, "handoff");
	fs.mkdirSync(handoff);
	fs.writeFileSync(path.join(handoff, "a.txt"), "readable\n");
	const unreadable = path.join(handoff, "b.txt");
	fs.writeFileSync(unreadable, "cannot be read\n");
	fs.chmodSync(unreadable, 0o000);
	const peerBefore = h.peerFilesOutsideDownloads();

	const result = h.gmSend("here is the folder", [handoff]);

	assert.notEqual(result.status, 0, "a folder that cannot be read whole is a failed send, never a partial one");
	const errorLine = oneErrorLine(result.stderr);
	assert.match(errorLine, /gm-send/);
	assert.deepEqual(h.listDownloads(), [], "no partial folder and no staging remain in the peer's Downloads");
	assert.equal(h.noticeLines().length, 0, "no Notice was left");
	assert.deepEqual(h.peerFilesOutsideDownloads(), peerBefore, "nothing was written anywhere on the peer outside its ~/Downloads");
	fs.chmodSync(unreadable, 0o644);
});

void test("factory gm-send reports the peer GM's own refusal when it stops between the readiness check and the send, not a broken pipe from writing the files", () => {
	const h = makeHarness({ gmStopsAfterCheck: true });
	const source = scratchDir("factory-gm-send-stops-");
	const notes = path.join(source, "notes.txt");
	// Larger than a pipe buffer, so a sender still streaming the tar into the
	// second ssh call would hit a broken pipe when the peer helper exits unread.
	fs.writeFileSync(notes, "x".repeat(200_000));

	const result = h.gmSend("here it is", [notes]);

	assert.notEqual(result.status, 0, "a peer GM that stops before the send is a failed send");
	const errorLine = oneErrorLine(result.stderr);
	assert.match(errorLine, /no running GM|not running/i, "the one error reports the peer's own refusal");
	assert.doesNotMatch(errorLine, /Broken pipe/i, "the error is not a broken pipe from writing to a peer that has gone");
	assert.deepEqual(h.listDownloads(), [], "nothing was copied into the peer's Downloads");
	assert.equal(h.noticeLines().length, 0, "no Notice was left");
});

void test("factory gm-send with files when the peer's Downloads is not a folder copies nothing and leaves no Notice", () => {
	const h = makeHarness({ peerDownloadsFile: true });
	const source = scratchDir("factory-gm-send-notfolder-");
	fs.writeFileSync(path.join(source, "notes.txt"), "hello, peer GM\n");

	const result = h.gmSend("here it is", [path.join(source, "notes.txt")]);

	assert.notEqual(result.status, 0, "a Downloads that is not a folder is a failed send");
	const errorLine = oneErrorLine(result.stderr);
	assert.equal(
		errorLine,
		"factory: gm-send: the GM at peer-mac did not take the line and files (the peer is not ready): gm-receive: ~/Downloads on this Mac exists but is not a folder, so nothing was sent",
		"the one error is clean: no doubled period and no doubled 'nothing was sent'",
	);
	assert.equal(fs.readFileSync(h.downloadsDir, "utf8"), "not a folder\n", "the peer's Downloads file is untouched");
	assert.equal(h.noticeLines().length, 0, "no Notice was left");
});

void test("the receiving helper refuses files whose destination is inside a git working tree, writing nothing there and leaving no Notice", () => {
	const h = makeHarness({ peerGit: true });
	const source = scratchDir("factory-gm-receive-git-");
	fs.writeFileSync(path.join(source, "notes.txt"), "hello, peer GM\n");

	const result = h.receiveFiles("sender-mac", "here it is", source, ["notes.txt"]);

	assert.notEqual(result.status, 0, "a destination inside a git tree is refused");
	assert.match(result.stderr, /git working tree/, "the refusal says why");
	assert.equal(fs.existsSync(h.downloadsDir), false, "nothing was written inside the git tree");
	assert.equal(fs.existsSync(h.noticeFile), false, "no Notice file was written");
});

void test("the receiving helper refuses files when its own GM pane is not running, creating no Downloads and writing nothing", () => {
	const h = makeHarness({ gmRunning: false });
	const source = scratchDir("factory-gm-receive-unready-");
	fs.writeFileSync(path.join(source, "notes.txt"), "hello, peer GM\n");

	const result = h.receiveFiles("sender-mac", "here it is", source, ["notes.txt"]);

	assert.notEqual(result.status, 0, "an unready peer helper refuses");
	assert.match(result.stderr, /not running|no running GM/i, "the refusal says the GM is not running");
	assert.equal(fs.existsSync(h.downloadsDir), false, "no Downloads folder was created");
	assert.equal(fs.existsSync(h.noticeFile), false, "no Notice file was written");
});

void test("the receiving helper removes the files it already placed when its tell-pm cannot leave the Notice, leaving no copies, no staging, no Notice and nothing written outside Downloads", () => {
	const h = makeHarness({ peerNoticesFile: true });
	const source = scratchDir("factory-gm-receive-tellpm-fails-");
	fs.writeFileSync(path.join(source, "notes.txt"), "hello, peer GM\n");
	fs.mkdirSync(path.join(source, "handoff"));
	fs.writeFileSync(path.join(source, "handoff", "inner.txt"), "inside the folder\n");
	const peerBefore = h.peerFilesOutsideDownloads();

	const result = h.receiveFiles("sender-mac", "here are the files", source, ["notes.txt", "handoff"]);

	assert.notEqual(result.status, 0, "a Notice that cannot be left is a failed receive, even after placement");
	assert.match(result.stderr, /tell-pm could not leave the Notice/, "the refusal says why the placed files were removed");
	assert.deepEqual(h.listDownloads(), [], "every placed copy and the staging folder were removed from Downloads");
	assert.equal(fs.existsSync(h.noticeFile), false, "no Notice file was written");
	assert.deepEqual(h.peerFilesOutsideDownloads(), peerBefore, "nothing was written anywhere on the peer outside its ~/Downloads");
});

void test("the receiving helper skips a nested AppleDouble entry inside a sent folder rather than placing it as content", () => {
	const h = makeHarness();

	// The tar carries a real `._inner.txt` member beside inner.txt, the AppleDouble
	// entry a macOS tar makes for inner.txt's metadata. The helper must skip it at
	// that nested depth, not place it in Downloads as content the sender sent.
	const tar = tarWithMembers([
		["handoff/inner.txt", "inside the folder\n"],
		["handoff/._inner.txt", "AppleDouble metadata, not content\n"],
	]);

	const result = h.receiveWithInput("sender-mac", "here is the folder", ["handoff"], tar);

	assert.equal(result.status, 0, result.stderr);
	assert.equal(h.readDownload(path.join("handoff", "inner.txt")), "inside the folder\n");
	assert.deepEqual(
		fs.readdirSync(path.join(h.downloadsDir, "handoff")),
		["inner.txt"],
		"the nested AppleDouble entry was skipped, not placed beside the file it shadows",
	);
});

void test("the receiving helper refuses a sent file really named ._... at the top level, placing nothing and leaving no Notice", () => {
	const h = makeHarness();
	const tar = tarWithMembers([["._notes.txt", "a file really named as AppleDouble metadata\n"]]);

	const result = h.receiveWithInput("sender-mac", "here is the file", ["._notes.txt"], tar);

	assert.notEqual(result.status, 0, "a top-level file skipped as AppleDouble metadata names no placed item, so the send fails");
	assert.match(result.stderr, /did not name the expected items/, "the refusal says why");
	assert.deepEqual(h.listDownloads(), [], "no copies and no staging remain in Downloads");
	assert.equal(fs.existsSync(h.noticeFile), false, "no Notice file was written");
});

void test("factory gm-send with a top-level file really named ._... prints the peer's refusal as one clean line, placing nothing and leaving no Notice", () => {
	const h = makeHarness();
	const source = scratchDir("factory-gm-send-appledouble-");
	const named = path.join(source, "._notes.txt");
	fs.writeFileSync(named, "a file really named as AppleDouble metadata\n");

	const result = h.gmSend("here is the file", [named]);

	assert.notEqual(result.status, 0, "a top-level file the peer skips as AppleDouble metadata names no placed item, so the send fails");
	const errorLine = oneErrorLine(result.stderr);
	assert.equal(
		errorLine,
		"factory: gm-send: the GM at peer-mac did not take the line and files: gm-receive: any copies it made were removed and no Notice was left: the sent files did not name the expected items; nothing was sent",
		"the one error is clean: the peer's single assurance is not repeated in other words",
	);
	assert.deepEqual(h.listDownloads(), [], "no copies and no staging remain in Downloads");
	assert.equal(fs.existsSync(h.noticeFile), false, "no Notice file was written");
});

void test("the receiving helper refuses a tar cut off inside the last folder, before its end blocks, placing nothing and leaving no Notice", () => {
	const h = makeHarness();
	const source = scratchDir("factory-gm-receive-truncated-");
	fs.mkdirSync(path.join(source, "handoff"));
	fs.writeFileSync(path.join(source, "handoff", "a.txt"), "readable\n");
	fs.writeFileSync(path.join(source, "handoff", "b.txt"), "never arrives\n");

	const completeTar = spawnSync("tar", ["-cf", "-", "-C", source, "handoff"], {
		env: { ...process.env, COPYFILE_DISABLE: "1" },
	});

	assert.equal(completeTar.status, 0, `the test's tar failed: ${completeTar.stderr}`);
	// Cut the archive at a.txt's end: the blocks that follow in a whole tar are
	// b.txt and the end-of-archive blocks, so what reaches the helper looks like
	// a folder whose second file and ending never arrived. Walking the 512-byte
	// tar blocks by each header's size field finds that boundary.
	let cut = -1;

	for (let offset = 0; offset + 512 <= completeTar.stdout.length && cut < 0;) {
		const header = completeTar.stdout.subarray(offset, offset + 512);

		if (header.every((byte) => byte === 0)) {break;}

		const sizeText = header.subarray(124, 136).toString("utf8").split("\0")[0].trim();
		const size = sizeText ? Number.parseInt(sizeText, 8) : 0;
		const name = header.subarray(0, 100).toString("utf8").split("\0")[0];
		offset += 512 + Math.ceil(size / 512) * 512;

		if (name === "handoff/a.txt") {cut = offset;}
	}

	assert.ok(cut > 0 && cut < completeTar.stdout.length, "the test found the boundary after a.txt in its own tar");
	const peerBefore = h.peerFilesOutsideDownloads();

	const result = h.receiveWithInput("sender-mac", "here is the folder", ["handoff"], completeTar.stdout.subarray(0, cut));

	assert.notEqual(result.status, 0, "a tar cut off before its end is a failed receive, never a partial folder");
	assert.match(result.stderr, /gm-receive/);
	assert.deepEqual(h.listDownloads(), [], "no partial folder and no staging remain in Downloads");
	assert.equal(fs.existsSync(h.noticeFile), false, "no Notice file was written");
	assert.deepEqual(h.peerFilesOutsideDownloads(), peerBefore, "nothing was written anywhere on the peer outside its ~/Downloads");
});

void test("the receiving helper given bytes that are not a tar removes its staging, places nothing and leaves no Notice", () => {
	const h = makeHarness();

	const result = h.receiveWithInput("sender-mac", "here it is", ["notes.txt"], "not a tar at all\n");

	assert.notEqual(result.status, 0, "an unreadable tar is a failed receive");
	const errorLine = oneErrorLine(result.stderr);
	assert.match(errorLine, /gm-receive/);
	assert.deepEqual(h.listDownloads(), [], "no copies and no staging remain in Downloads");
	assert.equal(fs.existsSync(h.noticeFile), false, "no Notice file was written");
});
