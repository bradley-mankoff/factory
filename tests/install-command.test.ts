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
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { logOf, makeMac, releaseArchive, repoRoot, stub } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** The one-command installer the person pipes into sh. */
const command = join(repoRoot, "scripts", "install-command");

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

void test("when Homebrew lives at its prefix but not on PATH, it is found through its shell lines", () => {
	onMac(makeMac({ blank: true }), (mac) => {
		const stubBin = mac.env.PATH.split(":").find((dir) => existsSync(join(dir, "brew")));
		assert.ok(stubBin, "the stand-in Mac starts with brew on PATH");
		const prefixBin = join(dirname(mac.home), "brew-prefix", "bin");
		mkdirSync(prefixBin, { recursive: true });
		copyFileSync(join(stubBin, "brew"), join(prefixBin, "brew"));
		chmodSync(join(prefixBin, "brew"), 0o755);
		rmSync(join(stubBin, "brew"));

		const release = releaseArchive();
		const tty = join(dirname(mac.home), "tty-answer");
		writeFileSync(tty, "yes\n");

		const env = {
			...mac.env,
			FACTORY_TTY: tty,
			FACTORY_BREW_CANDIDATES: join(prefixBin, "brew"),
			FACTORY_RELEASE_TARBALL: release.archive,
			FACTORY_VERSION: release.version,
			FACTORY_SOURCE: release.source,
		};

		try {
			const result = pipedRun(mac, env);
			const output = `${result.stdout}${result.stderr}`;
			assert.equal(result.status, 0, result.stderr || result.stdout);
			assert.equal(output.includes("Homebrew is needed first"), false, "a prefix Homebrew is not reported missing");

			for (const formula of ["install node", "install beads", "install gh", "install herdr"]) {
				assert.ok(logOf(mac.logs.brew).includes(formula), `Homebrew installed the missing ${formula.replace("install ", "")}:\n${logOf(mac.logs.brew)}`);
			}

			assert.deepEqual(
				JSON.parse(readFileSync(join(factoryRoot(mac), "version.json"), "utf8")),
				{ version: release.version, source: release.source },
				"the install records the release's version and source",
			);
			assert.ok(existsSync(join(factoryRoot(mac), "bin", "factory")), "the Factory's commands are installed");
		} finally {
			rmSync(release.archive, { force: true });
		}
	});
});

/** Answer the installer's one question through the terminal it names, while the script
 * itself arrives through a pipe: stdin carries the script's bytes, never the answer. */
const answerFile = (mac: Mac, answer: string): NodeJS.ProcessEnv => {
	const tty = join(dirname(mac.home), "tty-answer");
	writeFileSync(tty, `${answer}\n`);

	return { ...mac.env, FACTORY_TTY: tty };
};

void test("on a blank Mac, it lists what it will install and asks one question on the terminal, and a no changes nothing", () => {
	onMac(makeMac({ blank: true }), (mac) => {
		const release = releaseArchive();
		let env = answerFile(mac, "no");
		env = { ...env, FACTORY_RELEASE_TARBALL: release.archive, FACTORY_VERSION: release.version, FACTORY_SOURCE: release.source };

		try {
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
			assert.equal(output.split("Install all of this?").length - 1, 1, "the person is asked exactly one question");
			assert.match(output, /Nothing was installed/, "a no is answered plainly");
			assert.equal(logOf(mac.logs.brew), "", "Homebrew installed nothing on a no");
			assert.equal(logOf(mac.logs.curl), "", "nothing was downloaded on a no");
			assert.equal(existsSync(join(factoryRoot(mac), "release", "scripts", "install.sh")), false, "no release was unpacked");
			assert.equal(existsSync(join(factoryRoot(mac), "version.json")), false, "no version was recorded");
		} finally {
			rmSync(release.archive, { force: true });
		}
	});
});

void test("on a blank Mac, a yes installs the missing tools through Homebrew and then the Factory, recording its version and source", () => {
	onMac(makeMac({ blank: true }), (mac) => {
		const release = releaseArchive();
		let env = answerFile(mac, "yes");
		env = { ...env, FACTORY_RELEASE_TARBALL: release.archive, FACTORY_VERSION: release.version, FACTORY_SOURCE: release.source };

		try {
			const result = pipedRun(mac, env);
			assert.equal(result.status, 0, result.stderr || result.stdout);

			const brewed = logOf(mac.logs.brew).trim().split("\n");

			for (const formula of ["install node", "install beads", "install gh", "install herdr"]) {
				assert.ok(brewed.includes(formula), `Homebrew installed the missing ${formula.replace("install ", "")}:\n${logOf(mac.logs.brew)}`);
			}

			assert.ok(existsSync(join(factoryRoot(mac), "release", "scripts", "install.sh")), "the release was unpacked into the Factory's own folder");
			assert.ok(existsSync(join(factoryRoot(mac), "bin", "factory")), "the Factory's commands are installed");
			assert.ok(existsSync(join(factoryRoot(mac), "project-manager", "start")), "the Project Manager is installed");
			assert.deepEqual(
				JSON.parse(readFileSync(join(factoryRoot(mac), "version.json"), "utf8")),
				{ version: release.version, source: release.source },
				"the install records the release's version and source",
			);

			const printed = spawnSync(join(factoryRoot(mac), "bin", "factory"), ["version"], { cwd: mac.home, encoding: "utf8", env });
			assert.equal(printed.status, 0, printed.stderr || printed.stdout);
			assert.ok(printed.stdout.includes(release.version), "factory version prints the release's version");
			assert.ok(printed.stdout.includes(release.source), "factory version prints where it was installed from");
		} finally {
			rmSync(release.archive, { force: true });
		}
	});
});

void test("the flag answers the one question, so an unattended run installs with no terminal", () => {
	onMac(makeMac({ blank: true }), (mac) => {
		const release = releaseArchive();

		const env = {
			...mac.env,
			FACTORY_RELEASE_TARBALL: release.archive,
			FACTORY_VERSION: release.version,
			FACTORY_SOURCE: release.source,
			FACTORY_TTY: join(dirname(mac.home), "no-such-terminal"),
		};

		try {
			const result = spawnSync("sh", ["-s", "--", "--yes"], { cwd: mac.home, encoding: "utf8", env, input: piped() });
			assert.equal(result.status, 0, result.stderr || result.stdout);
			assert.equal(`${result.stdout}${result.stderr}`.includes("Install all of this?"), false, "an unattended run asks nothing");
			assert.deepEqual(
				JSON.parse(readFileSync(join(factoryRoot(mac), "version.json"), "utf8")),
				{ version: release.version, source: release.source },
				"the unattended run records the release's version and source",
			);
			assert.ok(existsSync(join(factoryRoot(mac), "bin", "factory")), "the Factory's commands are installed");
		} finally {
			rmSync(release.archive, { force: true });
		}
	});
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
	const mac = makeMac({ blank: true });

	try {
		const release = releaseArchive();

		try {
			const { base, stop } = await startServer(release.archive, release.version);

			try {
				const tty = join(dirname(mac.home), "tty-answer");
				writeFileSync(tty, "yes\n");
				const env: NodeJS.ProcessEnv = { ...mac.env, FACTORY_TTY: tty, FACTORY_RELEASE_BASE: base };
				delete env.FACTORY_RELEASE_TARBALL;
				delete env.FACTORY_VERSION;
				delete env.FACTORY_SOURCE;
				const result = pipedRun(mac, env);
				const output = `${result.stdout}${result.stderr}`;
				assert.equal(result.status, 0, result.stderr || result.stdout);
				assert.ok(output.includes("the newest Factory release"), "the listing names the release it will fetch");
				assert.match(output, /Archon/, "the listing names the pinned Archon the Factory brings");

				for (const formula of ["install node", "install beads", "install gh", "install herdr"]) {
					assert.ok(logOf(mac.logs.brew).includes(formula), `Homebrew installed the missing ${formula.replace("install ", "")}:\n${logOf(mac.logs.brew)}`);
				}

				assert.ok(logOf(mac.logs.curl).includes("127.0.0.1"), "the install downloaded from the release host");
				assert.deepEqual(
					JSON.parse(readFileSync(join(factoryRoot(mac), "version.json"), "utf8")),
					{ version: release.version, source: `${base}/releases/tag/${release.version}` },
					"the install records the downloaded release's version and source",
				);

				const printed = spawnSync(join(factoryRoot(mac), "bin", "factory"), ["version"], { cwd: mac.home, encoding: "utf8", env });
				assert.equal(printed.status, 0, printed.stderr || printed.stdout);
				assert.ok(printed.stdout.includes(release.version), "factory version prints the release's version");
			} finally {
				stop();
			}
		} finally {
			rmSync(release.archive, { force: true });
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("when the release host holds no release, it says so plainly and installs no Factory", async () => {
	const mac = makeMac({ blank: true });

	try {
		const release = releaseArchive();

		try {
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
			rmSync(release.archive, { force: true });
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("when the release's archive cannot be downloaded, it names the release plainly", async () => {
	const mac = makeMac({ blank: true });

	try {
		const release = releaseArchive();

		try {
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
			rmSync(release.archive, { force: true });
		}
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("a second run after a run stopped part way carries on and completes the install", () => {
	onMac(makeMac({ blank: true }), (mac) => {
		const release = releaseArchive();
		const bad = join(dirname(mac.home), "bad.tar.gz");
		writeFileSync(bad, "not an archive\n");

		const env = {
			...answerFile(mac, "yes"),
			FACTORY_RELEASE_TARBALL: bad,
			FACTORY_VERSION: release.version,
			FACTORY_SOURCE: release.source,
		};

		try {
			const first = pipedRun(mac, env);
			assert.notEqual(first.status, 0, "the interrupted run fails");
			assert.equal(existsSync(join(factoryRoot(mac), "bin", "factory")), false, "the interrupted run installs no Factory command");
			assert.ok(logOf(mac.logs.brew).includes("install node"), "the interrupted run already brought the tools");

			const brewed = logOf(mac.logs.brew);
			const second = pipedRun(mac, { ...env, FACTORY_RELEASE_TARBALL: release.archive });
			assert.equal(second.status, 0, second.stderr || second.stdout);
			assert.equal(logOf(mac.logs.brew), brewed, "the second run installs no tool twice");
			assert.ok(existsSync(join(factoryRoot(mac), "bin", "factory")), "the second run installs the Factory's commands");
			assert.deepEqual(
				JSON.parse(readFileSync(join(factoryRoot(mac), "version.json"), "utf8")),
				{ version: release.version, source: release.source },
				"the second run records the release's version and source",
			);
		} finally {
			rmSync(release.archive, { force: true });
		}
	});
});

/** Every file under a folder with its bytes, so an untouched folder compares equal. */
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

void test("a person's own pi folder is byte for byte the same after the install as before it", () => {
	onMac(makeMac({ blank: true, personalPiVersion: "1.2.0" }), (mac) => {
		const personal = join(mac.home, ".pi", "agent");
		writeFileSync(join(personal, "auth.json"), '{"token":"their-own"}\n');
		writeFileSync(join(personal, "settings.json"), '{"packages":["npm:their-own"]}\n');
		mkdirSync(join(personal, "extensions"), { recursive: true });
		writeFileSync(join(personal, "extensions", "theirs.ts"), "// their own extension\n");
		const before = snapshot(personal);

		const release = releaseArchive();
		let env = answerFile(mac, "yes");
		env = { ...env, FACTORY_RELEASE_TARBALL: release.archive, FACTORY_VERSION: release.version, FACTORY_SOURCE: release.source };

		try {
			const result = pipedRun(mac, env);
			assert.equal(result.status, 0, result.stderr || result.stdout);
			assert.deepEqual(snapshot(personal), before, "the person's own pi folder is unchanged");
			assert.equal(
				spawnSync("pi", ["--version"], { encoding: "utf8", env }).stdout,
				"1.2.0\n",
				"the pi the person already runs keeps its version",
			);
		} finally {
			rmSync(release.archive, { force: true });
		}
	});
});

void test("when a Homebrew install reads standard input to the end, the piped run still installs every missing tool and the Factory", () => {
	onMac(makeMac({ blank: true }), (mac) => {
		// A Homebrew that reads its standard input to the end on every call, as a real
		// brew install did on the blank test Mac, before running the stand-in's own
		// install: the run proves the pipe the command arrived through survives it.
		const binDir = mac.env.PATH.split(":")[0];
		const real = join(binDir, "brew.real");
		renameSync(join(binDir, "brew"), real);
		stub(join(binDir, "brew"), `cat > /dev/null\nexec "${real}" "$@"`);

		const release = releaseArchive();
		let env = answerFile(mac, "yes");
		env = { ...env, FACTORY_RELEASE_TARBALL: release.archive, FACTORY_VERSION: release.version, FACTORY_SOURCE: release.source };

		try {
			const result = pipedRun(mac, env);
			const output = `${result.stdout}${result.stderr}`;
			assert.equal(result.status, 0, result.stderr || result.stdout);

			for (const formula of ["install node", "install beads", "install gh", "install herdr"]) {
				assert.ok(logOf(mac.logs.brew).includes(formula), `Homebrew installed the missing ${formula.replace("install ", "")}:\n${logOf(mac.logs.brew)}`);
			}

			assert.ok(existsSync(join(factoryRoot(mac), "bin", "factory")), "the Factory's commands are installed");
			assert.deepEqual(
				JSON.parse(readFileSync(join(factoryRoot(mac), "version.json"), "utf8")),
				{ version: release.version, source: release.source },
				"the install records the release's version and source",
			);
			assert.match(output, /The Factory is installed/, "the run prints that the Factory is installed");
		} finally {
			rmSync(release.archive, { force: true });
		}
	});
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

void test("after an unattended install, the closing lines name factory new as the step after setup", () => {
	onMac(makeMac({ blank: true }), (mac) => {
		const release = releaseArchive();

		const env = {
			...mac.env,
			FACTORY_RELEASE_TARBALL: release.archive,
			FACTORY_VERSION: release.version,
			FACTORY_SOURCE: release.source,
			FACTORY_TTY: join(dirname(mac.home), "no-such-terminal"),
		};

		try {
			const result = spawnSync("sh", ["-s", "--", "--yes"], { cwd: mac.home, encoding: "utf8", env, input: piped() });
			assert.equal(result.status, 0, result.stderr || result.stdout);
			const output = `${result.stdout}${result.stderr}`;
			assert.ok(output.includes("factory new <name>"), "the closing lines name factory new as the step after setup");
			assert.match(output, /Project Manager/, "the closing lines say the new project opens its Project Manager");
		} finally {
			rmSync(release.archive, { force: true });
		}
	});
});
