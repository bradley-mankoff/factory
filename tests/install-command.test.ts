/**
 * The one-command installer (fac-y6zb.2): one pasted line fetches a shell script and pipes
 * it into sh, which brings the Factory's core onto a blank Mac after a single yes. The seam
 * is the command on the stand-in Mac: the test runs the script as a person would, piped
 * into sh with a temporary HOME and stand-ins at the system's edges, and reads back what
 * it prints, its exit status and what is on the Mac afterwards. Nothing here reads the
 * script's insides, and no test reaches past this Mac: a local release archive or a local
 * release server standing in for GitHub answers the download the script runs. A no changes
 * nothing; a yes, or the flag for an unattended run, installs the missing tools through
 * Homebrew and then the Factory from the archive, recording that release's version and
 * source.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, pinnedValue, profileValue, releaseArchive, repoRoot, stub } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";
import { once } from "./fixtures/once.ts";

/** The one-command installer the person pipes into sh. */
const command = join(repoRoot, "scripts", "install-command");

/** The public address of the page that tells a newcomer what the Factory runs, contacts and records (fac-as77.218.3). */
const privacyPageUrl = "https://github.com/bradley-mankoff/factory/blob/main/PRIVACY.md";

/** The Factory root on the stand-in Mac, which the installer fills. */
const factoryRoot = (mac: Mac): string => join(mac.home, ".local", "share", "factory");

/** Run the test's body on its own temporary Mac, then remove the Mac. */
const onMac = (mac: Mac, body: (mac: Mac) => void): void => {
	try {
		body(mac);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
};

/** The script's bytes, as the person's pipe feeds them to sh. */
const piped = (): string => readFileSync(command, "utf8");

/** Run the installer as the person does, piped into sh. */
const pipedRun = (mac: Mac, env: NodeJS.ProcessEnv = mac.env, args: Array<string> = []) =>
	spawnSync("sh", args, { cwd: mac.home, encoding: "utf8", env, input: piped() });

void test("on a Mac that is not macOS, it says the Factory is for Macs and exits nonzero having changed nothing", () => {
	onMac(makeMac({ blank: true }), (mac) => {
		const override = join(dirname(mac.home), "override-bin");
		mkdirSync(override, { recursive: true });
		stub(join(override, "uname"), `case "$1" in -s) printf 'Linux\\n' ;; *) exec /usr/bin/uname "$@" ;; esac`);
		const env = { ...mac.env, PATH: `${override}:${mac.env.PATH}` };

		const result = pipedRun(mac, env);
		assert.notEqual(result.status, 0, "the installer stops outside macOS");
		assert.match(
			`${result.stdout}${result.stderr}`,
			/[Ff]actory is for Macs/,
			"the person is told the Factory is for Macs",
		);
		assert.equal(existsSync(join(factoryRoot(mac), "release")), false, "no release was unpacked");
		assert.equal(existsSync(join(factoryRoot(mac), "version.json")), false, "no version was recorded");
		assert.equal(existsSync(join(factoryRoot(mac), "bin", "factory")), false, "no Factory command was installed");
		assert.equal(logOf(mac.logs.brew), "", "Homebrew was never called");
		assert.equal(logOf(mac.logs.curl), "", "nothing was downloaded");
	});
});

void test("with no Homebrew, it prints Homebrew's own install line and exits nonzero having changed nothing", () => {
	onMac(makeMac({ blank: true, noBrew: true }), (mac) => {
		// No Homebrew anywhere: not on PATH and none at the prefixes the script would
		// otherwise find on this Mac, so the stand-in Mac holds none at all.
		const env = { ...mac.env, FACTORY_BREW_CANDIDATES: join(dirname(mac.home), "no-brew-here") };
		const result = pipedRun(mac, env);
		assert.notEqual(result.status, 0, "the installer stops with no Homebrew");
		assert.ok(
			`${result.stdout}${result.stderr}`.includes(
				'/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"',
			),
			"the person is given Homebrew's own install line",
		);
		assert.equal(existsSync(join(factoryRoot(mac), "release")), false, "no release was unpacked");
		assert.equal(existsSync(join(factoryRoot(mac), "version.json")), false, "no version was recorded");
		assert.equal(existsSync(join(factoryRoot(mac), "bin", "factory")), false, "no Factory command was installed");
		assert.equal(logOf(mac.logs.curl), "", "nothing was downloaded");
	});
});

/** A folder's files with their bytes, so an untouched folder compares equal. */
const snapshot = (dir: string): Map<string, string> => {
	const out = new Map<string, string>();

	const walk = (at: string, prefix: string): void => {
		for (const entry of readdirSync(at, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
			if (entry.isDirectory()) {
				walk(join(at, entry.name), `${prefix}${entry.name}/`);
			} else if (entry.isFile()) {
				out.set(`${prefix}${entry.name}`, readFileSync(join(at, entry.name), "utf8"));
			}
		}
	};

	walk(dir, "");

	return out;
};

/**
 * One whole run on a blank Mac, which the tests below each read for one promise: the person pastes the
 * command and answers yes, and the release comes from a local server through the same download as from
 * GitHub. Homebrew stands at its prefix with none on PATH, and reads its standard input to the end on
 * every call, as a real brew install did on the blank test Mac. The person already runs a pi of his own.
 */
const freshInstall = once(async () => {
	const mac = makeMac({ blank: true, personalPiVersion: "1.2.0" });
	const stubBin = mac.env.PATH!.split(":")[0];
	const prefixBin = join(dirname(mac.home), "brew-prefix", "bin");
	mkdirSync(prefixBin, { recursive: true });
	renameSync(join(stubBin, "brew"), join(prefixBin, "brew.real"));
	stub(join(prefixBin, "brew"), `cat > /dev/null\nexec "$(dirname "$0")/brew.real" "$@"`);

	const personal = join(mac.home, ".pi", "agent");
	writeFileSync(join(personal, "auth.json"), '{"token":"their-own"}\n');
	writeFileSync(join(personal, "settings.json"), '{"packages":["npm:their-own"]}\n');
	mkdirSync(join(personal, "extensions"), { recursive: true });
	writeFileSync(join(personal, "extensions", "theirs.ts"), "// their own extension\n");
	const before = snapshot(personal);

	const release = releaseArchive();
	const { base, stop } = await startServer(release.archive, release.version);

	try {
		const env = { ...answerFile(mac, "yes"), FACTORY_BREW_CANDIDATES: join(prefixBin, "brew"), FACTORY_RELEASE_BASE: base };
		const result = pipedRun(mac, env);
		assert.equal(result.status, 0, result.stderr || result.stdout);

		return { mac, env, base, release, personal, before, output: `${result.stdout}${result.stderr}`, brewed: logOf(mac.logs.brew) };
	} finally {
		stop();
	}
});

void test("when Homebrew lives at its prefix but not on PATH, it is found through its shell lines", async () => {
	const { output, brewed } = await freshInstall();

	assert.equal(output.includes("Homebrew is needed first"), false, "a prefix Homebrew is not reported missing");
	assert.match(brewed, /^install /m, "it is the Homebrew that installs");
});

/** Answer the installer's one question through the terminal it names, while the script
 * itself arrives through a pipe: stdin carries the script's bytes, never the answer. */
const answerFile = (mac: Mac, answer: string): NodeJS.ProcessEnv => {
	const tty = join(dirname(mac.home), "tty-answer");
	writeFileSync(tty, `${answer}\n`);

	return { ...mac.env, FACTORY_TTY: tty };
};

/** The short summary printed between the install list and the one question: the lines after the list's last line, through the page's address, which is its last line. */
const summaryLines = (output: string): Array<string> => {
	const lines = output.split("\n");
	const listEnd = lines.findIndex((line) => line.includes("plus the pinned Archon"));
	assert.ok(listEnd >= 0, "the listing ends with the pinned Archon line");
	const urlAt = lines.findIndex((line, index) => index > listEnd && line.includes(privacyPageUrl));
	assert.ok(urlAt > listEnd, "the page's address is printed after the list");

	return lines.slice(listEnd + 1, urlAt + 1);
};

/** The summary a stranger is made to see before the yes (fac-as77.218.3, after Run 0ba9f041), checked only mechanically, as AGENTS.md requires: no test compares wording, so what its lines say is judged by reading the output beside the page. It stands after the list without running on as more list items, holds the Bead's five points as five bullet lines between its heading and the address, is at most eight lines of at most 80 characters with its address included, and the address comes last and once. */
const assertSummary = (output: string): void => {
	const block = summaryLines(output);
	const text = block.join("\n");

	assert.ok(block.length <= 8, `the summary with its address is at most eight lines, got ${block.length}: ${text}`);
	assert.ok(!block.at(0)?.startsWith("- "), `the summary does not run on as more items in the install list; its first line is: ${block.at(0)}`);
	assert.equal(block.filter((line) => line.startsWith("- ")).length, 5, `the summary holds five bullet lines for the Bead's five points: ${text}`);

	for (const line of block) {
		assert.ok(line.length <= 80, `every summary line fits an 80-column terminal, got ${line.length} characters: ${line}`);
	}

	assert.ok(block.at(-1)?.includes(privacyPageUrl), "the page's address comes on the summary's last line");
	assert.equal(output.split(privacyPageUrl).length - 1, 1, "the page's address is printed once");
};

void test("on a blank Mac, it lists what it will install and asks one question on the terminal, and a no changes nothing", () => {
	onMac(makeMac({ blank: true }), (mac) => {
		const release = releaseArchive();
		let env = answerFile(mac, "no");
		env = { ...env, FACTORY_RELEASE_TARBALL: release.archive, FACTORY_VERSION: release.version, FACTORY_SOURCE: release.source };

		const result = pipedRun(mac, env);
		const output = `${result.stdout}${result.stderr}`;
		assert.notEqual(result.status, 0, "a no stops the install");
		assert.match(output, /node/i, "the listing names the JavaScript runtime");
		assert.match(output, /beads|bd/i, "the listing names Beads");
		assert.match(output, /gh/i, "the listing names the GitHub command line tool");
		assert.match(output, /herdr/i, "the listing names herdr");
		assert.ok(output.includes(release.version), "the listing names the Factory release");
		assert.match(output, /Archon/, "the listing names the pinned Archon the Factory brings");
		assert.match(output, /Factory's own pi/, "the listing names the Factory's own pi");
		assert.match(output, /Claude bridge/, "the listing names the Claude bridge the Factory brings");
		assert.equal(output.split(privacyPageUrl).length - 1, 1, "the listing prints the page's public address once");
		assert.ok(
			output.indexOf(privacyPageUrl) > output.indexOf("Factory's own pi") && output.indexOf(privacyPageUrl) < output.indexOf("Install all of this?"),
			"the page's address stands after the list and before the one question",
		);
		assertSummary(output);
		assert.equal(output.split("Install all of this?").length - 1, 1, "the person is asked exactly one question");
		assert.match(output, /Nothing was installed/, "a no is answered plainly");
		assert.equal(logOf(mac.logs.brew), "", "Homebrew installed nothing on a no");
		assert.equal(logOf(mac.logs.curl), "", "nothing was downloaded on a no");
		assert.equal(existsSync(join(factoryRoot(mac), "release", "scripts", "install.sh")), false, "no release was unpacked");
		assert.equal(existsSync(join(factoryRoot(mac), "version.json")), false, "no version was recorded");
	});
});

void test("on a blank Mac, a yes installs every missing tool through Homebrew, one that reads standard input to the end included, and then the Factory, recording its version and source", async () => {
	const { mac, env, base, release, output, brewed } = await freshInstall();

	for (const formula of ["install node", "install beads", "install gh", "install herdr"]) {
		assert.ok(brewed.trim().split("\n").includes(formula), `Homebrew installed the missing ${formula.replace("install ", "")}:\n${brewed}`);
	}

	assert.ok(existsSync(join(factoryRoot(mac), "release", "scripts", "install.sh")), "the release was unpacked into the Factory's own folder");
	assert.ok(existsSync(join(factoryRoot(mac), "bin", "factory")), "the Factory's commands are installed");
	assert.ok(existsSync(join(factoryRoot(mac), "project-manager", "start")), "the Project Manager is installed");
	assert.match(output, /The Factory is installed/, "the run prints that the Factory is installed");

	const printed = spawnSync(join(factoryRoot(mac), "bin", "factory"), ["version"], { cwd: mac.home, encoding: "utf8", env });
	assert.equal(printed.status, 0, printed.stderr || printed.stdout);
	assert.ok(printed.stdout.includes(release.version), "factory version prints the release's version");
	assert.ok(printed.stdout.includes(base), "factory version prints where it was installed from");
});

/** Start the release server standing in for the release host as its own process, so it
 * answers while the test blocks waiting for the installer. It prints BASE=<url> once it
 * is listening; `mode` is `missing` when no release exists yet and `no-tarball` when the
 * tag's archive answers 404. A test names it with FACTORY_RELEASE_BASE, so the script
 * runs the same download a person runs. */
const startServer = (tarball: string, version: string, mode?: string): Promise<{ base: string; stop: () => void }> =>
	new Promise((resolve, reject) => {
		const child = spawn(process.execPath, [join(repoRoot, "tests", "fixtures", "release-server.mjs"), tarball, version, ...(mode ? [mode] : [])], {
			stdio: ["ignore", "pipe", "inherit"],
		});

		let out = "";

		const timer = setTimeout(() => {
			child.kill();
			reject(new Error("the release server did not start"));
		}, 15_000);

		child.on("error", (err) => {
			clearTimeout(timer);
			reject(err);
		});
		child.stdout.on("data", (chunk) => {
			out += String(chunk);
			const end = out.indexOf("\n");

			if (end >= 0) {
				clearTimeout(timer);
				resolve({ base: out.slice("BASE=".length, end), stop: () => {
					child.kill();
				} });
			}
		});
	});

void test("a yes installs the Factory through the same download a person runs, pointed at a local release server", async () => {
	const { mac, base, release, output } = await freshInstall();

	assert.ok(output.includes("the newest Factory release"), "the listing names the release it will fetch");
	assert.match(output, /Archon/, "the listing names the pinned Archon the Factory brings");
	assert.ok(logOf(mac.logs.curl).includes("127.0.0.1"), "the install downloaded from the release host");
	assert.deepEqual(
		JSON.parse(readFileSync(join(factoryRoot(mac), "version.json"), "utf8")),
		{ version: release.version, source: `${base}/releases/tag/${release.version}` },
		"the install records the downloaded release's version and source",
	);
});

void test("when the release host holds no release, it says so plainly and installs no Factory", async () => {
	const mac = makeMac({ blank: true });

	try {
		const release = releaseArchive();

		const { base, stop } = await startServer(release.archive, release.version, "missing");

		try {
			const tty = join(dirname(mac.home), "tty-answer");
			writeFileSync(tty, "yes\n");
			const env: NodeJS.ProcessEnv = { ...mac.env, FACTORY_TTY: tty, FACTORY_RELEASE_BASE: base };
			delete env.FACTORY_RELEASE_TARBALL;
			delete env.FACTORY_VERSION;
			delete env.FACTORY_SOURCE;
			const result = pipedRun(mac, env);
			const output = `${result.stdout}${result.stderr}`;
			assert.notEqual(result.status, 0, "the installer stops with no release to fetch");
			assert.match(output, /newest Factory release cannot be found/, "the person is told plainly there is no release");
			assert.equal(existsSync(join(factoryRoot(mac), "release", "scripts", "install.sh")), false, "no release was unpacked");
			assert.equal(existsSync(join(factoryRoot(mac), "version.json")), false, "no version was recorded");
		} finally {
			stop();
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("when the release's archive cannot be downloaded, it names the release plainly", async () => {
	const mac = makeMac({ blank: true });

	try {
		const release = releaseArchive();

		const { base, stop } = await startServer(release.archive, release.version, "no-tarball");

		try {
			const tty = join(dirname(mac.home), "tty-answer");
			writeFileSync(tty, "yes\n");
			const env: NodeJS.ProcessEnv = { ...mac.env, FACTORY_TTY: tty, FACTORY_RELEASE_BASE: base };
			delete env.FACTORY_RELEASE_TARBALL;
			delete env.FACTORY_VERSION;
			delete env.FACTORY_SOURCE;
			const result = pipedRun(mac, env);
			const output = `${result.stdout}${result.stderr}`;
			assert.notEqual(result.status, 0, "the installer stops when the archive is missing");
			assert.ok(output.includes(release.version), "the plain sentence names the release it could not fetch");
			assert.match(output, /cannot be downloaded/, "the person is told plainly the download failed");
			assert.equal(existsSync(join(factoryRoot(mac), "release", "scripts", "install.sh")), false, "no release was unpacked");
			assert.equal(existsSync(join(factoryRoot(mac), "version.json")), false, "no version was recorded");
		} finally {
			stop();
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** An unattended run with --claude and no terminal that stopped at a broken archive, and the same run again with a whole one. */
const secondRun = once(() => {
	const mac = makeMac({ blank: true });
	const release = releaseArchive();
	const bad = join(dirname(mac.home), "bad.tar.gz");
	writeFileSync(bad, "not an archive\n");

	const run = (archive: string) => pipedRun(mac, {
		...mac.env,
		FACTORY_RELEASE_TARBALL: archive,
		FACTORY_VERSION: release.version,
		FACTORY_SOURCE: release.source,
		FACTORY_TTY: join(dirname(mac.home), "no-such-terminal"),
	}, ["-s", "--", "--yes", "--claude"]);

	const first = run(bad);
	assert.notEqual(first.status, 0, "the interrupted run fails");
	assert.equal(existsSync(join(factoryRoot(mac), "bin", "factory")), false, "the interrupted run installs no Factory command");
	const brewed = logOf(mac.logs.brew);
	assert.ok(brewed.includes("install node"), "the interrupted run already brought the tools");
	const second = run(release.archive);
	assert.equal(second.status, 0, second.stderr || second.stdout);

	return { mac, release, brewed, output: `${second.stdout}${second.stderr}` };
});

void test("a second run after a run stopped part way carries on and completes the install", () => {
	const { mac, release, brewed } = secondRun();

	assert.equal(logOf(mac.logs.brew), brewed, "the second run installs no tool twice");
	assert.ok(existsSync(join(factoryRoot(mac), "bin", "factory")), "the second run installs the Factory's commands");
	assert.deepEqual(
		JSON.parse(readFileSync(join(factoryRoot(mac), "version.json"), "utf8")),
		{ version: release.version, source: release.source },
		"the second run records the release's version and source",
	);
});

void test("the flag answers the one question, so an unattended run installs with no terminal", () => {
	assert.equal(secondRun().output.includes("Install all of this?"), false, "an unattended run asks nothing");
	assert.equal(secondRun().output.split(privacyPageUrl).length - 1, 1, "an unattended run prints the page's public address too, once");
	assertSummary(secondRun().output);
});

void test("the one-command installer passes --claude through to install", () => {
	const { mac } = secondRun();

	assert.equal(profileValue(mac.home, mac.profile, "CLAUDE"), "yes", "the choice is recorded in the Profile");

	for (const agent of ["pi-agent", "pm-agent"]) {
		assert.ok(readFileSync(join(factoryRoot(mac), agent, "settings.json"), "utf8").includes(pinnedValue("CLAUDE_BRIDGE")), `the bridge is in the ${agent} package list`);
	}
});

void test("after an unattended install, the closing lines name factory new as the step after setup", () => {
	const { output } = secondRun();

	assert.ok(output.includes("factory new <name>"), "the closing lines name factory new as the step after setup");
	assert.match(output, /Project Manager/, "the closing lines say the new project opens its Project Manager");
});

void test("a person's own pi folder is byte for byte the same after the install as before it", async () => {
	const { env, personal, before } = await freshInstall();

	assert.deepEqual(snapshot(personal), before, "the person's own pi folder is unchanged");
	assert.equal(
		spawnSync("pi", ["--version"], { encoding: "utf8", env }).stdout,
		"1.2.0\n",
		"the pi the person already runs keeps its version",
	);
});

void test("a truncated copy of the command piped into sh installs nothing", () => {
	onMac(makeMac({ blank: true }), (mac) => {
		// A partly downloaded command, as a closed terminal leaves it: the final call
		// that runs the whole script never arrived, so the run must stop before
		// installing anything.
		const text = piped();
		const truncated = text.slice(0, text.lastIndexOf('main "$@"'));

		const env = {
			...mac.env,
			FACTORY_RELEASE_TARBALL: join(dirname(mac.home), "no-such-archive.tar.gz"),
			FACTORY_TTY: join(dirname(mac.home), "no-such-terminal"),
		};

		const result = spawnSync("sh", ["-s", "--", "--yes"], { cwd: mac.home, encoding: "utf8", env, input: truncated });
		const output = `${result.stdout}${result.stderr}`;
		assert.equal(logOf(mac.logs.brew), "", "a truncated command installs no tool");
		assert.equal(logOf(mac.logs.curl), "", "a truncated command downloads nothing");
		assert.equal(existsSync(join(factoryRoot(mac), "release")), false, "no release was unpacked");
		assert.equal(existsSync(join(factoryRoot(mac), "version.json")), false, "no version was recorded");
		assert.equal(output.includes("The Factory is installed"), false, "a truncated command never prints that the Factory is installed");
	});
});
