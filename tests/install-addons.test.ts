/**
 * The opt-in parts the Profile's PARTS names for install's steps outside the Factory's folders
 * (fac-amz.5, fac-0r6.2): the `commands` part links the Factory's commands into
 * ~/.local/bin and drops the retired Factory links an earlier install left in the shared
 * skills folder, and the `login-jobs` part writes the launchd jobs that start the herdr
 * server and the Beads board at login, refresh both model catalogs hourly and run the
 * watchdog every 2 minutes (no model call except the triage agent it hands a fault
 * no rule names — a pane's or a Run's — to on the watchdog Chain), and the `hub` part
 * writes the hub page's login job and, where the Profile names Tailscale serving,
 * forwards a path of the Mac's Tailscale address to it (fac-ook.2). A neutral Profile
 * names none of them, so its install writes nothing outside the Factory's folders but
 * the GM's login job, the /tmp sweep's and the daily promotion job at 09:00, which every
 * Mac gets with no setting naming them (fac-as77.31.4, fac-as77.76.1, fac-as77.92.6). An
 * install into a home that is not the account's own writes no login job at all
 * (fac-as77.176.1). The seam is installation:
 * scripts/install.sh runs on a temporary Mac with stand-ins at the system's edges, and the
 * test reads back what it left outside those folders. Nothing here looks inside install.sh.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { installedMac, logOf, makeMac, pinnedValue, profileWithParts } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";

/** The command links the `commands` part keeps on PATH, each with what it resolves to. */
const commandLinks = (mac: Mac): Array<[string, string]> => {
	const factory = join(mac.home, ".local", "share", "factory");

	return [
		["archon", join(factory, "commands", "archon")],
		["pm", join(factory, "project-manager", "pm")],
		["factory", join(factory, "bin", "factory")],
	];
};

type Job = {
	Label: string;
	RunAtLoad?: boolean;
	StartCalendarInterval?: Record<string, number>;
	ProgramArguments: Array<string>;
	EnvironmentVariables: Record<string, string>;
};

/** A guard that checks a string before the test reads it as text. */
function isString(value: unknown): value is string {
	return typeof value === "string";
}

/** A guard that checks the launchd job before the test reads its program. */
function isJob(value: unknown): value is Job {
	if (typeof value !== "object" || value === null || Array.isArray(value)) {
		return false;
	}

	if (!("Label" in value) || !("ProgramArguments" in value) || !("EnvironmentVariables" in value)) {
		return false;
	}

	if (typeof value.Label !== "string" || ("RunAtLoad" in value && typeof value.RunAtLoad !== "boolean")) {
		return false;
	}

	if (!Array.isArray(value.ProgramArguments)) {
		return false;
	}

	if (!value.ProgramArguments.every(isString)) {
		return false;
	}

	const env: unknown = value.EnvironmentVariables;

	if (typeof env !== "object" || env === null || Array.isArray(env)) {
		return false;
	}

	return Object.values(env).every(isString);
}

/** The hub page's login job as install leaves it. */
const hubJobPath = (mac: Mac): string => join(mac.home, "Library", "LaunchAgents", "factory.hub.plist");

/** The launchd job as launchd reads it. */
const hubJobAt = (mac: Mac): Job => {
	const parsed: unknown = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", hubJobPath(mac)], { encoding: "utf8" }));

	if (!isJob(parsed)) {
		throw new Error("plutil did not print the hub job");
	}

	return parsed;
};

/** The port the hub page's server listens on: the one place it lives is the pin at the top of install.sh. */
const hubPort = pinnedValue("hub_port");

/** The login jobs the `login-jobs` part writes, by the plist file each leaves. */
const loginJobs = (mac: Mac): Array<string> =>
	["factory.herdr.plist", "factory.bdui.plist", "factory.models.plist", "factory.watchdog.plist"].map((job) => join(mac.home, "Library", "LaunchAgents", job));

void test("a neutral Profile writes nothing outside the Factory's folders but the login jobs of the GM, the /tmp sweep, the waiting Runs and the daily promotion", () => {
	const mac = makeMac();

	try {
		// A retired link an earlier install left, pointing at the Factory's copy: with the
		// part off even this cleanup stays out of the shared folder.
		const stale = join(mac.home, ".agents", "skills", "code-review");
		symlinkSync(join(mac.home, ".local", "share", "factory", "skills", "code-review"), stale);

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.ok(existsSync(join(mac.home, ".local", "share", "factory", "bin", "factory")), "the install itself ran: the Factory's own command is in place");
		assert.equal(existsSync(join(mac.home, ".local", "bin")), false, "no command folder is made on PATH");

		for (const job of [...loginJobs(mac), join(mac.home, "Library", "LaunchAgents", "factory.demos.plist")]) {
			assert.equal(existsSync(job), false, `no login job is written at ${job}`);
		}

		assert.ok(
			existsSync(join(mac.home, "Library", "LaunchAgents", "factory.gm.plist")),
			"the GM's login job is written with no setting naming it",
		);
		assert.ok(
			existsSync(join(mac.home, "Library", "LaunchAgents", "factory.tmp-sweep.plist")),
			"the /tmp sweep's login job is written with no setting naming it",
		);
		assert.ok(
			existsSync(join(mac.home, "Library", "LaunchAgents", "factory.daily-promotion.plist")),
			"the daily promotion login job is written with no setting naming it",
		);
		assert.ok(
			existsSync(join(mac.home, "Library", "LaunchAgents", "factory.follow-ups.plist")),
			"the follow-ups login job is written with no setting naming it",
		);
		assert.ok(
			existsSync(join(mac.home, "Library", "LaunchAgents", "factory.run-look.plist")),
			"the login job that starts the Runs that wait is written with no setting naming it",
		);
		assert.deepEqual(readdirSync(join(mac.home, ".agents", "skills")), ["code-review"], "the shared skills folder keeps only what it held");
		assert.ok(lstatSync(stale).isSymbolicLink(), "the stale link is left alone while the part is off");
		assert.equal(existsSync(join(mac.home, ".openclaw")), false, "install writes no OpenClaw file");
		assert.match(logOf(mac.logs.launchctl), /bootstrap gui\/\d+ .*factory\.gm\.plist/, "the GM's login job is loaded");
		assert.match(logOf(mac.logs.launchctl), /bootstrap gui\/\d+ .*factory\.tmp-sweep\.plist/, "the /tmp sweep's login job is loaded");
		assert.match(logOf(mac.logs.launchctl), /bootstrap gui\/\d+ .*factory\.daily-promotion\.plist/, "the daily promotion login job is loaded");
		assert.match(logOf(mac.logs.launchctl), /bootstrap gui\/\d+ .*factory\.follow-ups\.plist/, "the follow-ups login job is loaded");
		assert.doesNotMatch(logOf(mac.logs.launchctl), /factory\.(herdr|bdui|demos)\.plist/, "no other login job is loaded");
		assert.equal(logOf(mac.logs.tailscale), "", "the demo folder is published nowhere");
		assert.equal(logOf(mac.logs.openclaw), "", "no OpenClaw command is called");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install writes the daily promotion job at 09:00, running the daily promotion program and no other", () => {
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const path = join(mac.home, "Library", "LaunchAgents", "factory.daily-promotion.plist");
		const parsed: unknown = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", path], { encoding: "utf8" }));

		if (!isJob(parsed)) {
			throw new Error("plutil did not print the daily promotion job");
		}

		assert.equal(parsed.Label, "factory.daily-promotion");
		assert.deepEqual(parsed.ProgramArguments, [join(mac.home, ".local", "share", "factory", "bin", "daily-promotion")]);
		assert.deepEqual(parsed.StartCalendarInterval, { Hour: 9, Minute: 0 }, "the job runs at 09:00 this Mac's time");
		assert.equal(parsed.RunAtLoad, undefined, "the job does not run at every login: launchd runs the missed 09:00 job when a sleeping Mac wakes");
		assert.ok(existsSync(join(mac.home, ".local", "share", "factory", "bin", "daily-promotion")), "install puts the program the job runs in place");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("install writes the follow-ups job at 09:00, running the follow-ups program and no other", () => {
	const mac = makeMac();

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const path = join(mac.home, "Library", "LaunchAgents", "factory.follow-ups.plist");
		const parsed: unknown = JSON.parse(execFileSync("plutil", ["-convert", "json", "-o", "-", path], { encoding: "utf8" }));

		if (!isJob(parsed)) {
			throw new Error("plutil did not print the follow-ups job");
		}

		assert.equal(parsed.Label, "factory.follow-ups");
		assert.deepEqual(parsed.ProgramArguments, [join(mac.home, ".local", "share", "factory", "bin", "follow-ups")]);
		assert.deepEqual(parsed.StartCalendarInterval, { Hour: 9, Minute: 0 }, "the job runs at 09:00 this Mac's time");
		assert.equal(parsed.RunAtLoad, undefined, "the job does not run at every login: launchd runs the missed 09:00 job when a sleeping Mac wakes");
		assert.ok(existsSync(join(mac.home, ".local", "share", "factory", "bin", "follow-ups")), "install puts the program the job runs in place");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("an install into a home that is not the account's own leaves the login jobs out and says so", () => {
	const mac = makeMac({ profile: profileWithParts("login-jobs") });
	delete mac.env.FACTORY_LAUNCHCTL;

	try {
		// The hub and usage-app parts are off, and their job files stand here already: dropping
		// an unasked part's jobs and switching an app off must leave both files and launchctl alone.
		const agents = join(mac.home, "Library", "LaunchAgents");
		const hubFile = join(agents, "factory.hub.plist");
		const usageFile = join(agents, "com.bradley-mankoff.usagebar.plist");
		writeFileSync(hubFile, "the hub job this home already had\n");
		writeFileSync(usageFile, "the usage app's job this home already had\n");

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(logOf(mac.logs.launchctl), "", "the launchctl on PATH is never asked");
		assert.deepEqual(readdirSync(agents).sort(), ["com.bradley-mankoff.usagebar.plist", "factory.hub.plist"], "no login job is written, and the two standing files are the only ones there");
		assert.equal(readFileSync(hubFile, "utf8"), "the hub job this home already had\n", "the hub job file is left as it was");
		assert.equal(readFileSync(usageFile, "utf8"), "the usage app's job this home already had\n", "the usage app's job file is left as it was");
		const said = result.stderr.split("\n").filter((line) => line.includes("left out the login jobs"));
		assert.equal(said.length, 1, `one line says so: ${result.stderr}`);
		assert.match(said.join(""), /not this account's own home folder/, "the line says why");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("an install whose named launchctl is gone fails and asks no other", () => {
	const mac = makeMac({ profile: profileWithParts("login-jobs") });
	const gone = join(dirname(mac.home), "gone", "launchctl");
	mac.env.FACTORY_LAUNCHCTL = gone;

	try {
		const result = mac.install();
		assert.notEqual(result.status, 0, "install fails");
		assert.ok(result.stderr.includes(gone), `install names the missing program: ${result.stderr}`);
		assert.equal(logOf(mac.logs.launchctl), "", "the launchctl on PATH is never asked");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("naming only commands links the Factory's commands and drops its retired link, with no login-jobs job", () => {
	const mac = makeMac({ profile: profileWithParts("commands") });

	try {
		const stale = join(mac.home, ".agents", "skills", "code-review");
		symlinkSync(join(mac.home, ".local", "share", "factory", "skills", "code-review"), stale);

		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		for (const [name, target] of commandLinks(mac)) {
			const link = join(mac.home, ".local", "bin", name);
			assert.ok(lstatSync(link).isSymbolicLink(), `~/.local/bin/${name} is a link`);
			assert.equal(realpathSync(link), realpathSync(target), `~/.local/bin/${name} resolves to the Factory's own file`);
		}

		assert.equal(existsSync(stale), false, "the retired link the earlier install left is dropped");

		for (const job of loginJobs(mac)) {
			assert.equal(existsSync(job), false, `no login-jobs job is written at ${job}`);
		}

		assert.match(logOf(mac.logs.launchctl), /bootstrap gui\/\d+ .*factory\.gm\.plist/, "the GM's login job is loaded");
		assert.doesNotMatch(logOf(mac.logs.launchctl), /factory\.(herdr|bdui)\.plist/, "no login-jobs job is loaded");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

/** A Mac whose Profile names the login jobs and Tailscale serving, and no other add-on. */
const loginJobsMac = (): Mac => installedMac({ profile: profileWithParts("login-jobs"), profileExtra: "DEMOS_SERVE=tailscale\n" });

void test("naming only login-jobs writes the herdr, board, model-refresh and watchdog jobs, with no command link", () => {
	const mac = loginJobsMac();

	try {
		for (const job of loginJobs(mac)) {
			assert.ok(existsSync(job), `the login job is written at ${job}`);
		}

		assert.match(logOf(mac.logs.launchctl), /bootstrap gui\/\d+ .*factory\.herdr\.plist/, "the herdr job is loaded at login");
		assert.equal(existsSync(join(mac.home, ".local", "bin")), false, "no command folder is made on PATH");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with hub named and Tailscale serving named, install writes the hub page's login job and forwards /hub/ to its server on the tailnet", () => {
	const mac = makeMac({ profile: profileWithParts("hub"), profileExtra: "DEMOS_SERVE=tailscale\n" });

	try {
		const result = mac.install();
		assert.equal(result.status, 0, result.stderr || result.stdout);

		const job = hubJobAt(mac);
		assert.equal(job.Label, "factory.hub");
		assert.equal(job.RunAtLoad, true, "the hub page's server starts at login");
		assert.deepEqual(
			job.ProgramArguments,
			[join(mac.home, ".local", "share", "factory", "bin", "hub-serve"), hubPort],
			"the job runs the hub page's server at the pinned port",
		);
		assert.match(logOf(mac.logs.launchctl), /bootstrap gui\/\d+ .*factory\.hub\.plist/, "install loads the hub job now");
		assert.equal(job.EnvironmentVariables.HUB_CACHE_SECONDS, undefined, "install writes no cache override: the hub server's own five-second default stands (fac-as77.24.14)");
		assert.equal(
			logOf(mac.logs.tailscale).trim(),
			`status --json\nserve --bg --set-path /hub/ http://127.0.0.1:${hubPort}`,
			"install asks Tailscale who owns this Mac, then its address forwards the /hub/ path to the hub server, and nothing else is published this way",
		);
		assert.match(
			readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8"),
			/^HUB_TAILSCALE_LOGIN='person@example\.com'$/m,
			"the person's Tailscale login is recorded in the Profile, so the hub server accepts its answers over Tailscale from that identity alone",
		);
		assert.match(
			readFileSync(join(mac.home, ".config", "factory", "profile"), "utf8"),
			/^HUB_TAILSCALE_NAME='macbook\.tailnet-name\.ts\.net'$/m,
			"and this Mac's own Tailscale name is recorded beside it (its trailing dot dropped), so the hub server accepts answers only at that name or the loopback address",
		);
		// The commands part is not named here, so no ~/.local/bin/archon link exists
		// for the page's server to find: `factory asks`, which the server runs for the
		// open Human gates, calls a bare `archon`, so that wrapper must resolve through
		// the Factory's own commands folder on the job's PATH or the page loses its
		// open Human gates.
		assert.equal(existsSync(join(mac.home, ".local", "bin", "archon")), false, "the commands part is off, so no archon link stands on the usual PATH folder");
		assert.ok(
			(job.EnvironmentVariables.PATH ?? "").split(":").includes(join(mac.home, ".local", "share", "factory", "commands")),
			"the hub job's PATH carries the Factory's commands folder, where the archon wrapper lives",
		);
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("with hub named and no Tailscale serving, install writes the hub job and publishes nothing", () => {
	const mac = makeMac({ profile: profileWithParts("hub") });

	try {
		const result = mac.step("publish_hub");
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.ok(existsSync(hubJobPath(mac)), "the hub page's login job is written");
		assert.equal(logOf(mac.logs.tailscale), "", "nothing is forwarded to the tailnet, so the page is reached on the Mac alone");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("without hub, install writes neither the hub job nor its tailnet forwarding, even where Tailscale serving is named", () => {
	const mac = loginJobsMac();

	try {
		assert.equal(existsSync(hubJobPath(mac)), false, "no hub login job is written");
		assert.doesNotMatch(logOf(mac.logs.launchctl), /(bootout|bootstrap) .*factory\.hub/, "no hub job is loaded");
		assert.match(logOf(mac.logs.tailscale), /--set-path \/demos/, "the demo folder is still published as before");
		assert.doesNotMatch(logOf(mac.logs.tailscale), /--set-path \/hub/, "the hub page is forwarded nowhere");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});

void test("the demo job needs the login-jobs part as well as DEMOS_SERVE", () => {
	const mac = makeMac({ profile: profileWithParts(""), profileExtra: "DEMOS_SERVE=tailscale\n" });

	try {
		const result = mac.step("publish_demos");
		assert.equal(result.status, 0, result.stderr || result.stdout);

		assert.equal(
			existsSync(join(mac.home, "Library", "LaunchAgents", "factory.demos.plist")),
			false,
			"no demo job is written while the part is off",
		);
		assert.equal(logOf(mac.logs.tailscale), "", "the demo folder is published nowhere");
	} finally {
		rmSync(dirname(mac.home), { recursive: true, force: true });
	}
});
