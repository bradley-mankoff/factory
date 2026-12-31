/**
 * One setting opens and closes the assistant door (fac-as77.181.6): `factory settings
 * ASSISTANT_DOOR yes` installs the sign-in kit, starts the door as a login job and
 * publishes port 8443 with Tailscale Funnel, and `no` stops the door and takes that
 * port off the internet before the command returns. Port 443, which carries the
 * private status page, is never touched. The seam is the factory command and install,
 * against stand-ins for Tailscale and launchd: real programs only where the Mac itself
 * is the system under test (the door server the login job starts, real uv running
 * offline on the proved copy of the door's packages).
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { factoryHome, promised } from "./fixtures/factory-home.ts";
import type { Home } from "./fixtures/factory-home.ts";
import { freeDoorPort } from "./fixtures/door-server.ts";
import { servePage } from "./fixtures/page-server.ts";
import type { SettingsData } from "./fixtures/page-server.ts";
import { makeMac } from "./fixtures/install-mac.ts";
import type { Mac } from "./fixtures/install-mac.ts";
import { doorKitEnv } from "./fixtures/door-kit.ts";
import type { DoorKitEnv } from "./fixtures/door-kit.ts";

const root = join(import.meta.dirname, "..");

const DOOR_LABEL = "factory.assistant-door";
const DOOR_SECRET = "door-setting-secret-value";
const PUBLIC_HOST = "macbook.test.ts.net";
const PUBLIC_URL = `https://${PUBLIC_HOST}:8443`;
const PUBLIC_URL_PATTERN = PUBLIC_URL.split(".").join(String.raw`\.`);

/** The one proved copy of the door's kept packages for every door this file opens, kept on this Mac between checks, fetched afresh after a day or when it stops working, and proved offline before any test uses it. */
const doorUv: DoorKitEnv = doorKitEnv();

/** A launchd stand-in that starts a bootstrapped door job for real and stops it at
 * bootout, as launchd does: the plist's own program and environment are what runs.
 * Other jobs are only recorded as loaded, so an install starts no other server. */
const launchctlStandIn = String.raw`#!/usr/bin/env python3
import os, plistlib, signal, subprocess, sys, time
home = os.environ["HOME"]
log = os.environ.get("LAUNCHCTL_LOG") or os.path.join(os.environ.get("STAND_INS", home), "launchctl.log")
with open(log, "a") as handle:
    handle.write(" ".join(sys.argv[1:]) + "\n")
loaded_path = os.path.join(home, ".launchctl-loaded")
def loaded():
    rows = []
    if os.path.exists(loaded_path):
        for line in open(loaded_path).read().splitlines():
            if line:
                rows.append(line.split("\t"))
    return rows
def save(rows):
    with open(loaded_path, "w") as handle:
        for row in rows:
            handle.write("\t".join(row) + "\n")
# A slow stop, where a test marks it: a timer this stand-in starts at bootout kills
# the door and unloads the job 12 seconds later, as a door slow to end after SIGTERM
# lets go in launchd's own time, not when anyone asks again. 12 seconds is a
# little longer than the 10-second close wait a person meets, so the wait for
# the job to go expires first and the wait for the port to close catches it.
stand_ins = os.environ.get("STAND_INS", home)
slow_marker = os.path.join(stand_ins, "door-bootout-slow")
slow_stamp = os.path.join(stand_ins, "door-bootout-at")
if len(sys.argv) > 1 and sys.argv[1] == "__slow_expire":
    time.sleep(12)
    pid, stamp = sys.argv[2], sys.argv[4]
    if pid:
        try:
            os.killpg(int(pid), signal.SIGTERM)
        except (ProcessLookupError, PermissionError):
            pass
    save([row for row in loaded() if row[0] != "factory.assistant-door"])
    try:
        os.unlink(stamp)
    except OSError:
        pass
    sys.exit(0)
args = sys.argv[1:]
if not args:
    sys.exit(0)
if args[0] == "print":
    label = args[1].split("/")[-1]
    for row in loaded():
        if row[0] == label:
            path = row[1] if len(row) > 1 else os.path.join(home, "Library", "LaunchAgents", label + ".plist")
            sys.stdout.write(label + " = {\n\tpath = " + path + "\n\tstate = running\n}\n")
            sys.exit(0)
    sys.exit(1)
if args[0] == "bootstrap":
    plist = args[2]
    label = os.path.basename(plist)[:-6]
    rows = [row for row in loaded() if row[0] != label]
    pid = ""
    if label == "factory.assistant-door":
        with open(plist, "rb") as handle:
            job = plistlib.load(handle)
        env = dict(os.environ)
        env.update(job.get("EnvironmentVariables") or {})
        for key in ("StandardOutPath", "StandardErrorPath"):
            folder = os.path.dirname(job[key])
            if folder:
                os.makedirs(folder, exist_ok=True)
        out = open(job["StandardOutPath"], "ab")
        err = open(job["StandardErrorPath"], "ab")
        proc = subprocess.Popen(job["ProgramArguments"], env=env, stdin=subprocess.DEVNULL, stdout=out, stderr=err, start_new_session=True, cwd=home)
        pid = str(proc.pid)
    rows.append([label, plist, pid])
    save(rows)
    sys.exit(0)
if args[0] == "bootout":
    label = args[1].split("/")[-1]
    if label == "factory.assistant-door" and os.path.exists(slow_marker):
        if not os.path.exists(slow_stamp):
            with open(slow_stamp, "w") as handle:
                handle.write(str(time.time()))
            pid = next((row[2] for row in loaded() if row[0] == label and len(row) > 2 and row[2]), "")
            subprocess.Popen([sys.executable, os.path.abspath(__file__), "__slow_expire", pid, loaded_path, slow_stamp], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        sys.exit(0)
    rows = loaded()
    for row in rows:
        if row[0] == label and len(row) > 2 and row[2]:
            try:
                os.killpg(int(row[2]), signal.SIGTERM)
            except ProcessLookupError:
                pass
    save([row for row in rows if row[0] != label])
    sys.exit(0)
sys.exit(0)
`;

/** The shell line for a program that hangs, then answers as itself: one process sleeps
 * for `seconds`, then becomes `realProgram` (exec, never a child), so the answer after
 * the sleep is the healthy stand-in's own. An empty answer would read the same as no
 * answer, and a case could then pass with its limit taken away. `afterSleep`, where a
 * case gives one, is a python statement run just before becoming it: the funnel-status
 * hang takes its marker away there, so becoming itself does not hang again. */
const hangsThenBecomes = (realProgram: string, seconds = 60, afterSleep = ""): string =>
	`exec python3 -c 'import os,sys,time; time.sleep(${seconds});${afterSleep ? ` ${afterSleep};` : ""} os.execv(sys.argv[1], sys.argv[1:])' "${realProgram}" "$@"`;

/** A Tailscale stand-in: logs every call, answers `status --json` as this Mac's does
 * (its DNS name and, while the funnel-allowed marker stands, the funnel capability),
 * and keeps the ports it was told to publish in a state file a test can compare.
 * As the real program does: `funnel status --json` answers {} where nothing is
 * configured (a marker a test stands), hangs a minute, then answers, where a test
 * marks it not answering (so a missing answer is told from a late healthy one only
 * by the wait that cuts it off, never by empty output),
 * and `funnel --https=8443 off` is refused before the config is looked at where
 * Funnel is not allowed, and ends "handler does not exist" where nothing is published. */
const tailscaleStandIn = `#!/bin/sh
printf '%s\\n' "$*" >> "$STAND_INS/tailscale.log"
state="$STAND_INS/tailscale-state"
case "$1" in
status)
	if [ -e "$STAND_INS/funnel-allowed" ]; then caps='"funnel","https://tailscale.com/cap/funnel-ports?ports=443,8443,10000"'; else caps='"https://tailscale.com/cap/funnel-ports?ports=443,8443,10000"'; fi
	printf '{"Self":{"DNSName":"${PUBLIC_HOST}.","Capabilities":[%s]}}\\n' "$caps" ;;
funnel)
	if [ "$2" = status ]; then
		if [ -e "$STAND_INS/funnel-status-hangs" ]; then ${hangsThenBecomes("$0", 60, 'os.path.exists(os.path.join(os.environ["STAND_INS"],"funnel-status-hangs")) and os.unlink(os.path.join(os.environ["STAND_INS"],"funnel-status-hangs"))')}; fi
		if [ -e "$STAND_INS/funnel-status-empty" ]; then printf '{}\\n'; exit 0; fi
		tcp=''; web=''; allow=''
		if grep -q '^serve 443 ' "$state" 2>/dev/null || grep -q '^funnel 443 ' "$state" 2>/dev/null; then
			tcp='"443":{"HTTPS":true}'; web='"macbook.test.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:8794"}}}'
		fi
		if grep -q '^funnel 443 ' "$state" 2>/dev/null; then allow='"macbook.test.ts.net:443":true'; fi
		if grep -q '^funnel 8443 ' "$state" 2>/dev/null; then
			if [ -n "$tcp" ]; then tcp="$tcp,"; fi
			tcp="\${tcp}\\"8443\\":{\\"HTTPS\\":true}"
			if [ -n "$web" ]; then web="$web,"; fi
			web="\${web}\\"macbook.test.ts.net:8443\\":{\\"Handlers\\":{\\"/\\":{\\"Proxy\\":\\"http://127.0.0.1:8797\\"}}}"
			if [ -n "$allow" ]; then allow="$allow,"; fi
			allow="\${allow}\\"macbook.test.ts.net:8443\\":true"
		fi
		printf '{"TCP":{%s},"Web":{%s},"AllowFunnel":{%s}}\\n' "$tcp" "$web" "$allow"
	else
		port=''; target=''; off=''
		for a in "$@"; do
			case "$a" in
			--https=*) port="\${a#--https=}" ;;
			off) off=1 ;;
			http://*) target="$a" ;;
			esac
		done
		if [ -n "$off" ]; then
			if [ -e "$STAND_INS/funnel-off-fails" ]; then exit 1; fi
			if [ ! -e "$STAND_INS/funnel-allowed" ]; then echo "Funnel is not enabled for this device" >&2; exit 1; fi
			if ! grep -Eq "^(serve|funnel) $port " "$state" 2>/dev/null; then echo "handler does not exist" >&2; exit 1; fi
			grep -Ev "^(serve|funnel) $port " "$state" > "$state.tmp" 2>/dev/null || true
			mv "$state.tmp" "$state"
		else
			if [ -e "$STAND_INS/funnel-on-fails" ]; then exit 1; fi
			printf 'funnel %s %s\\n' "$port" "$target" >> "$state"
		fi
	fi ;;
serve)
	if [ "$2" = reset ]; then
		grep -v '^serve ' "$state" > "$state.tmp" 2>/dev/null || true
		mv "$state.tmp" "$state"
		exit 0
	fi
	port=''; target=''; off=''
	for a in "$@"; do
		case "$a" in
		--https=*) port="\${a#--https=}" ;;
		off) off=1 ;;
		http://*) target="$a" ;;
		esac
	done
	if [ -n "$off" ]; then
		grep -Ev "^(serve|funnel) $port " "$state" > "$state.tmp" 2>/dev/null || true
		mv "$state.tmp" "$state"
	else
		printf 'serve %s %s\\n' "$port" "$target" >> "$state"
	fi ;;
esac
exit 0
`;

const program = (path: string, text: string): string => {
	rmSync(path, { force: true });
	writeFileSync(path, text);
	chmodSync(path, 0o755);

	return path;
};

const logOf = (path: string): string => (existsSync(path) ? readFileSync(path, "utf8") : "");

/** Waits until a check holds, polling the thing itself rather than a fixed sleep. */
const until = async (check: () => Promise<boolean>, seconds = 90): Promise<boolean> => {
	const deadline = Date.now() + seconds * 1000;

	while (Date.now() < deadline) {
		if (await check()) {return true;}

		await new Promise((resolve) => {setTimeout(resolve, 100);});
	}

	return check();
};

const answering = async (port: number): Promise<boolean> =>
	fetch(`http://127.0.0.1:${port}/.well-known/oauth-authorization-server`)
		.then((reply) => reply.status === 200)
		.catch(() => false);

const notAnswering = async (port: number): Promise<boolean> =>
	fetch(`http://127.0.0.1:${port}/.well-known/oauth-authorization-server`)
		.then(() => false)
		.catch(() => true);

type DoorMac = {
	mac: Home;
	port: number;
	standIns: string;
	tailscale: string;
	launchctl: string;
	env: NodeJS.ProcessEnv;
};

/** A factory home with the door's outside programs stood in, its sign-in entry written
 * only its owner can read (unless the test removes it), and Funnel allowed (unless the
 * test takes that away). The private status page's place on port 443 stands in the
 * Tailscale stand-in's state before anything opens the door. */
const doorMac = ({ secret = true, funnel = true }: { secret?: boolean; funnel?: boolean } = {}): DoorMac => {
	const mac = factoryHome();
	const standIns = join(dirname(mac.home), "stand-ins");
	const port = 0;
	const state = join(standIns, "tailscale-state");

	writeFileSync(state, "serve 443 http://127.0.0.1:8794\n");

	if (funnel) {writeFileSync(join(standIns, "funnel-allowed"), "");}

	if (secret) {
		const entry = join(mac.home, ".config", "factory", "assistant-door.env");
		mkdirSync(dirname(entry), { recursive: true });
		writeFileSync(entry, [
			"FACTORY_DOOR_GITHUB_CLIENT_ID=door-setting-client-id",
			`FACTORY_DOOR_GITHUB_CLIENT_SECRET=${DOOR_SECRET}`,
			"FACTORY_DOOR_ALLOWED_GITHUB_LOGIN=door-person",
			"",
		].join("\n"));
		chmodSync(entry, 0o600);
	}

	const tailscale = program(join(standIns, "tailscale"), tailscaleStandIn);
	const launchctl = program(join(standIns, "launchctl"), launchctlStandIn);

	return {
		mac,
		port,
		standIns,
		tailscale,
		launchctl,
		// No time limit is shortened here: the waits are the ones a person meets
		// (15 for launchctl and for Tailscale, 30 to start and 10 to close, as
		// control.py defaults them), so a healthy program that is slow only
		// because this Mac is busy cannot read as a broken door. A case where a
		// program hangs or never starts shortens only the limit that case
		// meets, in that case. The loopback answer wait a person meets is
		// 2 seconds; here it is 15, which costs nothing where nothing listens
		// (the try is refused at once) or the door answers, and stops a slow
		// answer on a busy Mac being read as no door.
		env: {
			FACTORY_TAILSCALE: tailscale,
			FACTORY_LAUNCHCTL: launchctl,
			FACTORY_DOOR_LOOPBACK_TIMEOUT_SECONDS: "15",
			UV_CACHE_DIR: doorUv.UV_CACHE_DIR,
			UV_PYTHON_INSTALL_DIR: doorUv.UV_PYTHON_INSTALL_DIR,
			UV_OFFLINE: doorUv.UV_OFFLINE,
		},
	};
};

const withPort = async (door: DoorMac): Promise<DoorMac> => {
	const port = await freeDoorPort();

	return { ...door, port, env: { ...door.env, FACTORY_DOOR_LOCAL_PORT: String(port) } };
};

/** Stops a door a test opened through the stand-in launchd, so no server outlives it. */
const stopDoor = (door: DoorMac): void => {
	spawnSync(door.launchctl, ["bootout", `gui/${process.getuid?.() ?? 0}/${DOOR_LABEL}`], {
		env: { ...door.mac.env, ...door.env, LAUNCHCTL_LOG: join(door.standIns, "launchctl.log") },
		encoding: "utf8",
	});
};

const private443 = (door: DoorMac): Array<string> =>
	logOf(join(door.standIns, "tailscale-state")).split("\n").filter((line) => line.startsWith("serve 443 ") || line.startsWith("funnel 443 "));

const doorPlist = (home: string): string => join(home, "Library", "LaunchAgents", `${DOOR_LABEL}.plist`);

/** Opens the door through factory settings and waits until it answers as the door. */
const openedViaSettings = async (door: DoorMac): Promise<void> => {
	const opened = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: door.env });

	assert.equal(opened.status, 0, opened.stderr || opened.stdout);
	assert.ok(await until(() => answering(door.port)), "the door answers while it is open");
};

void test("the assistant door setting is closed by default and takes effect at once", () => {
	const mac = factoryHome();
	const shown = mac.run("factory", ["settings", "ASSISTANT_DOOR"]);

	assert.equal(shown.status, 0, shown.stderr || shown.stdout);
	assert.match(shown.stdout, /Value: no/, "with no Profile line, the door is closed");
	assert.match(shown.stdout, /Default: no/, "closed is the default a fresh install starts from");
	assert.match(shown.stdout, /Takes effect: at once/, "changing it opens or closes the door in that command, not at the next install");
});

void test("opening the door installs the kit, starts it at login and publishes exactly one port that is not 443", async () => {
	const door = await withPort(doorMac());
	const before443 = private443(door);

	try {
		const opened = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: door.env });

		assert.equal(opened.status, 0, opened.stderr || opened.stdout);
		assert.match(opened.stdout, /ASSISTANT_DOOR changed from no to yes/, "the setting itself is written");
		assert.match(opened.stdout, new RegExp(`${PUBLIC_URL_PATTERN}/mcp`), "the address for the assistant, as the running server serves it at /mcp, is printed");
		assert.match(opened.stdout, /password written as an ordinary word is not blanked/, "the person is told an ordinary-word password passes through, because no detector finds it");
		assert.match(opened.stdout, /Give your assistant/, "and the sentence to give the assistant is printed with the address");

		// The kit stands on the proved copy this file runs on: its doors run offline on that copy, so a serving door means FastMCP and the detector are in it.
		assert.ok(await until(() => answering(door.port)), "the door server the login job started answers on its loopback port");

		// The two addresses the setup text names, read from the running server itself: it
		// serves the assistant at /mcp and GitHub's sign-in returns it to /auth/callback,
		// and neither is its 404.
		for (const path of ["/mcp", "/auth/callback"]) {
			const reply = await fetch(`http://127.0.0.1:${door.port}${path}`).catch(() => undefined);

			assert.ok(reply && reply.status !== 404, `the running server serves ${path} (its answer was ${reply?.status ?? "no answer"}), as the setup text names it`);
		}

		const tailscaleLog = logOf(join(door.standIns, "tailscale.log"));
		const funnelOn = tailscaleLog.split("\n").filter((line) => line.startsWith("funnel --bg"));

		assert.deepEqual(
			funnelOn,
			[`funnel --bg --https=8443 http://127.0.0.1:${door.port}`],
			"exactly one port is published, 8443 to the door's loopback port, judged by what the Tailscale stand-in recorded",
		);
		assert.doesNotMatch(tailscaleLog, /funnel[^\n]*\b443\b/, "port 443 is never funnelled");

		assert.ok(existsSync(doorPlist(door.mac.home)), "the login job's file is written");
		const plist = readFileSync(doorPlist(door.mac.home), "utf8");

		assert.match(plist, new RegExp(`<string>${DOOR_LABEL}</string>`), "the job is the door's own");
		assert.match(plist, /<key>RunAtLoad<\/key>\s*<true\/>/, "launchd starts it at every login");
		assert.match(plist, /assistant-door/, "the job runs the assistant door program");
		assert.match(plist, new RegExp(`assistant-door ${door.port}</string>`), "at the loopback port Funnel forwards to");
		assert.match(logOf(join(door.standIns, "launchctl.log")), new RegExp(`bootstrap gui/\\d+ .*${DOOR_LABEL}\\.plist`), "install loads the job now, not only at the next login");

		assert.deepEqual(private443(door), before443, "port 443's private setup is the same while the door is open");

		// The sign-in secret stands only in its own file, readable only by its owner.
		const entry = join(door.mac.home, ".config", "factory", "assistant-door.env");

		assert.equal(statSync(entry).mode & 0o777, 0o600, "the sign-in secret's file is readable only by the person");

		const wheres: Array<[string, string]> = [
			["the Profile", readFileSync(join(door.mac.home, ".config", "factory", "profile"), "utf8")],
			["the login job", plist],
			["the Tailscale calls", tailscaleLog],
			["the launchctl calls", logOf(join(door.standIns, "launchctl.log"))],
			["the door's own log, where the running door writes both its output streams", logOf(join(door.mac.home, ".local", "share", "factory", "assistant-door.log"))],
			["what the opening command printed", `${opened.stdout}\n${opened.stderr}`],
		];

		for (const [where, text] of wheres) {
			assert.ok(!text.includes(DOOR_SECRET), `the sign-in secret is in no ${where}`);
		}
	} finally {
		stopDoor(door);
	}
});

void test("closing the door stops its server and takes its port off the internet before the command returns", async () => {
	const door = await withPort(doorMac());
	const before443 = private443(door);

	try {
		const opened = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: door.env });

		assert.equal(opened.status, 0, opened.stderr || opened.stdout);
		assert.ok(await until(() => answering(door.port)), "the door answers while it is open, so its closing can be judged");

		const closed = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "no"], { env: door.env });

		assert.equal(closed.status, 0, closed.stderr || closed.stdout);
		assert.match(closed.stdout, /ASSISTANT_DOOR changed from yes to no/, "the setting itself is written back");
		assert.match(closed.stdout, /door is closed/i, "the command says the door is closed");

		assert.ok(await notAnswering(door.port), "checked once, directly after the command returned: the loopback port is already closed, not closed within a wait after it");
		assert.match(logOf(join(door.standIns, "tailscale.log")), /^funnel --https=8443 off$/m, "Funnel was told to take exactly that port off the internet");
		assert.equal(existsSync(doorPlist(door.mac.home)), false, "the login job is taken away, so the door does not start at the next login");
		assert.deepEqual(private443(door), before443, "port 443's private setup is the same after closing as before opening");

		const shown = door.mac.run("factory", ["settings", "ASSISTANT_DOOR"]);

		assert.match(shown.stdout, /Value: no/, "the setting reads closed afterwards");
	} finally {
		stopDoor(door);
	}
});

void test("closing it when Tailscale will not take the port off the internet still stops the server and removes its job file, fails naming the port and records the setting no", async () => {
	const door = await withPort(doorMac());

	try {
		await openedViaSettings(door);
		writeFileSync(join(door.standIns, "funnel-off-fails"), "");

		const refused = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "no"], { env: door.env });
		const said = `${refused.stdout}\n${refused.stderr}`;

		assert.notEqual(refused.status, 0, "the closing ends non-zero where Funnel refused");
		assert.match(said, /may still be public/, "it says port 8443 may still be public instead of claiming the door shut");
		assert.doesNotMatch(said, /door is closed\. Port/i, "and it nowhere prints the closed line a successful closing prints");
		assert.equal(existsSync(doorPlist(door.mac.home)), false, "the job file was removed all the same, so no sentence speaks of a file that stands");
		assert.doesNotMatch(said, /job file was left|next install retries/, "and the refusal speaks of no retry through a job file that is gone");
		assert.match(logOf(join(door.standIns, "tailscale-state")), /^funnel 8443 /m, "the stand-in still holds port 8443 public, as the refusal said");

		const shown = door.mac.run("factory", ["settings", "ASSISTANT_DOOR"]);

		assert.match(shown.stdout, /Value: no/, "the person's wish to close is recorded even though the closing failed, so the next install does not open the door again");
		assert.ok(await notAnswering(door.port), "checked directly after the refused closing: the server was stopped all the same, because every closing step is tried whatever the step before it answered");

		rmSync(join(door.standIns, "funnel-off-fails"));

		const retried = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "no"], { env: door.env });

		assert.equal(retried.status, 0, retried.stderr || retried.stdout);
		assert.ok(await notAnswering(door.port), "checked directly after the retried closing returns: nothing answers on the loopback port");
		assert.doesNotMatch(logOf(join(door.standIns, "tailscale-state")), /^funnel 8443 /m, "the retried closing took port 8443 off the internet");
		assert.equal(existsSync(doorPlist(door.mac.home)), false, "and no job file stands after it");
	} finally {
		stopDoor(door);
	}
});

void test("closing it when launchctl does not answer takes the port off the internet first, fails as failed and records the setting no", async () => {
	const door = await withPort(doorMac());

	try {
		await openedViaSettings(door);
		program(join(door.standIns, "launchctl-real"), launchctlStandIn);
		program(door.launchctl, `#!/bin/sh\nif [ "$1" = print ]; then ${hangsThenBecomes(join(door.standIns, "launchctl-real"))}; fi\nexec "${join(door.standIns, "launchctl-real")}" "$@"\n`);

		// print hangs, so its limit is shortened for this closing only; bootout is
		// the healthy call on the same limit, and 6 seconds leaves it room on a
		// busy Mac.
		const refused = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "no"], { env: { ...door.env, FACTORY_DOOR_LAUNCHCTL_TIMEOUT_SECONDS: "6" } });
		const said = `${refused.stdout}\n${refused.stderr}`;

		assert.notEqual(refused.status, 0, "the closing ends non-zero where launchctl never answered");
		assert.match(said, /did not answer/, "it says launchctl did not answer, reported as missing and never read as no job loaded");
		assert.match(logOf(join(door.standIns, "tailscale.log")), /^funnel --https=8443 off$/m, "the public port was taken off the internet first, before the unanswered launchctl question was reported");
		assert.match(said, /did not answer whether/, "the refusal names the unanswered job question and nothing the closing could not settle");
		assert.ok(await notAnswering(door.port), "checked directly after the refused closing: the bootout that was still asked for stopped the server, whatever print answered");
		const shown = door.mac.run("factory", ["settings", "ASSISTANT_DOOR"]);

		assert.match(shown.stdout, /Value: no/, "the person's wish to close is recorded, so the next install does not reopen the door");
		assert.equal(existsSync(doorPlist(door.mac.home)), false, "the job file was removed all the same; running the closing again is the retry, and the refusal says so");
		assert.doesNotMatch(said, /job file was left|next install retries/, "and no sentence speaks of a job file left standing for a retry that does not exist");

		program(door.launchctl, launchctlStandIn);
	} finally {
		program(door.launchctl, launchctlStandIn);
		stopDoor(door);
	}
});

void test("closing it when the bootout is cut off after stopping the job still closes cleanly", async () => {
	const door = await withPort(doorMac());

	try {
		await openedViaSettings(door);
		program(join(door.standIns, "launchctl-real"), launchctlStandIn);
		// The hang is 120 seconds, far past the 6-second limit below, so a busy
		// Mac cannot blur a cut-off bootout with one whose sleep merely ran
		// out: taking the limit away would hold the closing for the full hang,
		// and the elapsed assertion below would fail there instead of passing.
		const bootoutHangSeconds = 120;

		program(door.launchctl, `#!/bin/sh\n"${join(door.standIns, "launchctl-real")}" "$@"\ncode=$?\nif [ "$1" = bootout ]; then ${hangsThenBecomes(join(door.standIns, "launchctl-real"), bootoutHangSeconds)}; fi\nexit $code\n`);

		// bootout hangs after the real one stopped the job; print is the healthy
		// call on the same limit, so it likewise stays at 6 seconds here.
		const started = Date.now();
		const closed = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "no"], { env: { ...door.env, FACTORY_DOOR_LAUNCHCTL_TIMEOUT_SECONDS: "6" } });
		const elapsed = Date.now() - started;
		const said = `${closed.stdout}\n${closed.stderr}`;

		assert.equal(closed.status, 0, closed.stderr || closed.stdout);
		assert.ok(elapsed < bootoutHangSeconds * 500, `the closing ended at its launchctl limit, well before the hanging bootout's ${bootoutHangSeconds} seconds could end (${Math.round(elapsed / 1000)}s), not when the sleep ran out and the real answer followed`);
		assert.match(said, /door is closed/i, "the job was gone, the port closed and 8443 off at the final reading, so the cut-off bootout answer is not read as still loaded");
		assert.ok(await notAnswering(door.port), "checked directly after the command returned: nothing answers on the loopback port");
		assert.equal(existsSync(doorPlist(door.mac.home)), false, "and the job file was taken away");

		program(door.launchctl, launchctlStandIn);
	} finally {
		program(door.launchctl, launchctlStandIn);
		stopDoor(door);
	}
});

void test("closing it when launchctl will not let the job go names the loaded job and the answering server", async () => {
	const door = await withPort(doorMac());

	try {
		await openedViaSettings(door);
		program(join(door.standIns, "launchctl-real"), launchctlStandIn);
		program(door.launchctl, `#!/bin/sh\nif [ "$1" = bootout ]; then exit 0; fi\nexec "${join(door.standIns, "launchctl-real")}" "$@"\n`);

		// The job never goes and the server never stops, so the close waits are
		// the limits this closing meets; they alone are shortened, to 3 seconds.
		const refused = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "no"], { env: { ...door.env, FACTORY_DOOR_CLOSE_TIMEOUT_SECONDS: "3" } });
		const said = `${refused.stdout}\n${refused.stderr}`;

		assert.notEqual(refused.status, 0, "the closing ends non-zero where the job would not go");
		assert.match(said, /its login job is still loaded/, "the final reading names the job that is still loaded");
		assert.match(said, /a server still answers on 127\.0\.0\.1:/, "and the final reading names the server still answering behind it, which the step answers alone never looked at");
		assert.match(logOf(join(door.standIns, "tailscale.log")), /^funnel --https=8443 off$/m, "the public port was taken off the internet all the same");
		assert.ok(await answering(door.port), "checked directly after the refusal: the server still answers, as the refusal said");
		assert.equal(existsSync(doorPlist(door.mac.home)), false, "and the job file was removed all the same");

		const shown = door.mac.run("factory", ["settings", "ASSISTANT_DOOR"]);

		assert.match(shown.stdout, /Value: no/, "the wish to close is recorded even though the job stands");

		program(door.launchctl, launchctlStandIn);
	} finally {
		program(door.launchctl, launchctlStandIn);
		stopDoor(door);
	}
});

void test("closing it when the job is unloaded but this door still answers names the answering server", async () => {
	const door = await withPort(doorMac());

	try {
		await openedViaSettings(door);
		const loaded = readFileSync(join(door.mac.home, ".launchctl-loaded"), "utf8").split("\n").find((line) => line.startsWith(DOOR_LABEL));
		const pid = Number(loaded?.split("\t").at(2));

		assert.ok(Number.isInteger(pid) && pid > 0, "the stand-in launchd recorded the door's process, so the test can stop it by hand afterwards");
		program(join(door.standIns, "launchctl-real"), launchctlStandIn);
		program(door.launchctl, `#!/bin/sh\nif [ "$1" = bootout ]; then grep -v '^factory.assistant-door' "$HOME/.launchctl-loaded" > "$HOME/.launchctl-loaded.tmp" || true; mv "$HOME/.launchctl-loaded.tmp" "$HOME/.launchctl-loaded"; exit 0; fi\nexec "${join(door.standIns, "launchctl-real")}" "$@"\n`);

		// The door keeps answering, so the wait for the port to close is the limit
		// this closing meets; it alone is shortened, to 3 seconds.
		const refused = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "no"], { env: { ...door.env, FACTORY_DOOR_CLOSE_TIMEOUT_SECONDS: "3" } });
		const said = `${refused.stdout}\n${refused.stderr}`;

		assert.notEqual(refused.status, 0, "the closing ends non-zero where this door still answers with no job loaded");
		assert.match(said, /a server still answers on 127\.0\.0\.1:/, "the final reading names the door's own answer on the loopback port, checked as this door, not read as stopped because no job stands");
		assert.doesNotMatch(said, /door server is stopped/, "and it nowhere claims the server stopped while it answers");
		assert.ok(await answering(door.port), "checked directly after the refusal: this door still answers, as the refusal said");

		program(door.launchctl, launchctlStandIn);

		try { process.kill(-pid, "SIGKILL"); } catch { /* the process may already have ended */ }
	} finally {
		program(door.launchctl, launchctlStandIn);
		stopDoor(door);
	}
});

void test("opening it when another program already holds the loopback port publishes nothing", async () => {
	const door = await withPort(doorMac());

	// The holder answers as this door does, so the closing's last reading would
	// name it again beside the reason that already names it.
	const holder = [
		"import json, sys",
		"from http.server import BaseHTTPRequestHandler, HTTPServer",
		"class Handler(BaseHTTPRequestHandler):",
		" def do_GET(self):",
		"  body = json.dumps({'authorization_endpoint': 'http://127.0.0.1/authorize'}).encode()",
		"  self.send_response(200); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(body))); self.end_headers(); self.wfile.write(body)",
		" def log_message(self, *args): pass",
		"HTTPServer(('127.0.0.1', int(sys.argv[1])), Handler).serve_forever()",
	].join("\n");

	const other = spawn("python3", ["-c", holder, String(door.port)], {
		cwd: door.mac.home,
		env: door.mac.env,
		stdio: "ignore",
	});

	try {
		assert.ok(await until(() => fetch(`http://127.0.0.1:${door.port}/`).then((reply) => reply.status === 200).catch(() => false), 20), "another program holds the door's loopback port and answers there");

		const refused = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: door.env });
		const said = `${refused.stdout}\n${refused.stderr}`;

		assert.notEqual(refused.status, 0, "the opening is refused");
		assert.match(said, /already held by another program/, "it names the taken port as the reason");
		assert.doesNotMatch(said, /door was closed again/, "a first opening was never open, so the refusal does not say the door was closed again");
		assert.doesNotMatch(said, /a server still answers/, "the holder is already named as the reason, so the refusal does not name the same server again");
		assert.doesNotMatch(logOf(join(door.standIns, "tailscale.log")), /^funnel --bg/m, "the other program is not published to the internet");
		assert.equal(existsSync(doorPlist(door.mac.home)), false, "no login job is written");
	} finally {
		other.kill("SIGKILL");
		stopDoor(door);
	}
});

void test("opening it where Funnel refuses to publish stops the door again and leaves the port not public", async () => {
	const door = await withPort(doorMac());

	try {
		writeFileSync(join(door.standIns, "funnel-on-fails"), "");

		const refused = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: door.env });
		const said = `${refused.stdout}\n${refused.stderr}`;

		assert.notEqual(refused.status, 0, "the opening is refused");
		assert.match(said, /refused to publish port 8443/, "it names Tailscale's refusal");
		assert.match(logOf(join(door.standIns, "tailscale.log")), /^funnel status --json$/m, "the rollback reads from Funnel's status whether the refused publish left port 8443 public, where a cut-off publish may already have published it");
		assert.doesNotMatch(logOf(join(door.standIns, "tailscale-state")), /^funnel 8443 /m, "and port 8443 is not public after the refused opening");
		assert.ok(await notAnswering(door.port), "checked directly after the refused opening: the door the job started was stopped again");
		assert.equal(existsSync(doorPlist(door.mac.home)), false, "and its job file was taken away");
	} finally {
		stopDoor(door);
	}
});

void test("correcting the sign-in entry and opening again restarts the door on the corrected entry", async () => {
	const door = await withPort(doorMac());
	const bootoutOrBootstrap = () => logOf(join(door.standIns, "launchctl.log")).split("\n").filter((line) => /^(bootstrap|bootout) /.test(line) && line.includes(DOOR_LABEL)).length;

	try {
		await openedViaSettings(door);
		const loaded = bootoutOrBootstrap();

		const entry = join(door.mac.home, ".config", "factory", "assistant-door.env");

		writeFileSync(entry, readFileSync(entry, "utf8").replace(DOOR_SECRET, `${DOOR_SECRET}-corrected`));
		chmodSync(entry, 0o600);

		const reopened = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: door.env });

		assert.equal(reopened.status, 0, reopened.stderr || reopened.stdout);
		assert.ok(bootoutOrBootstrap() > loaded, "the job was stopped and loaded again, so the running door reads the corrected entry instead of keeping the old secret");
		assert.ok(await answering(door.port), "checked directly after the command returned: the restarted door answers");
	} finally {
		stopDoor(door);
	}
});

void test("changing the setting on the status page opens and closes the door through the same path as the command", async () => {
	const door = await withPort(doorMac());
	const page = await servePage(door.mac, door.env);

	try {
		const unconfirmed = await page.act("/settings/save", { key: "ASSISTANT_DOOR", value: "yes" });

		assert.equal(unconfirmed.status, 409, "the door asks first, in its confirmation words, on the page as on the command");
		assert.doesNotMatch(logOf(join(door.standIns, "tailscale.log")), /^funnel --bg/m, "nothing is published before the person confirms");

		const opened = await page.act("/settings/save", { key: "ASSISTANT_DOOR", value: "yes", confirmed: true });

		assert.equal(opened.status, 200, opened.message);
		assert.match(opened.message, new RegExp(PUBLIC_URL_PATTERN), "the page's answer carries the address, as the command prints it");
		assert.match(opened.message, /password written as an ordinary word is not blanked/, "and the ordinary-word password warning, so opening from a phone teaches what the command teaches");
		assert.match(logOf(join(door.standIns, "tailscale.log")), new RegExp(`^funnel --bg --https=8443 http://127\\.0\\.0\\.1:${door.port}$`, "m"), "saving yes on the page publishes port 8443, as the command does");
		assert.ok(await answering(door.port), "checked directly after the save returned: the door the page opened answers");

		const closed = await page.act("/settings/save", { key: "ASSISTANT_DOOR", value: "no" });

		assert.equal(closed.status, 200, "closing from the page asks for no confirmation: it publishes nothing");
		assert.match(logOf(join(door.standIns, "tailscale.log")), /^funnel --https=8443 off$/m, "saving no on the page takes port 8443 off the internet, as the command does");
		assert.ok(await notAnswering(door.port), "checked directly after the save returned: nothing answers on the loopback port");
		assert.equal(existsSync(doorPlist(door.mac.home)), false, "and the page's closing took the login job away");
	} finally {
		stopDoor(door);
	}
});

void test("a refused closing from the status page shows the recorded no at once, not the cached yes", async () => {
	const door = await withPort(doorMac());
	const page = await servePage(door.mac, { ...door.env, HUB_CACHE_SECONDS: "60" });

	try {
		const opened = await page.act("/settings/save", { key: "ASSISTANT_DOOR", value: "yes", confirmed: true });

		const doorValue = async () => promised<SettingsData>((await page.ask("/settings/data.json")).body).settings.find((each) => each.key === "ASSISTANT_DOOR")?.value;

		assert.equal(opened.status, 200, opened.message);
		assert.equal(await doorValue(), "yes", "the page shows the door open, and the cache now holds that answer");

		writeFileSync(join(door.standIns, "funnel-off-fails"), "");

		const refused = await page.act("/settings/save", { key: "ASSISTANT_DOOR", value: "no" });

		assert.equal(refused.status, 409, "the refused closing is reported as refused");
		assert.match(refused.message, /may still be public/, "naming the port that stayed public");
		assert.equal(await doorValue(), "no", "checked directly after the refused save: the page shows the recorded no at once, not the cached yes");
	} finally {
		stopDoor(door);
	}
});

void test("closing a door that is already off succeeds, as real Tailscale's nothing-published answer is told from a failure", async () => {
	const door = await withPort(doorMac());

	try {
		const neverOpened = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "no"], { env: door.env });

		assert.equal(neverOpened.status, 0, neverOpened.stderr || neverOpened.stdout);
		assert.match(neverOpened.stdout, /door is closed/i, "a door that was never opened closes cleanly: nothing published there is told from a refusal");
		assert.equal(existsSync(doorPlist(door.mac.home)), false, "no job file is left behind");

		await openedViaSettings(door);

		const closed = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "no"], { env: door.env });

		assert.equal(closed.status, 0, closed.stderr || closed.stdout);

		const closedAgain = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "no"], { env: door.env });

		assert.equal(closedAgain.status, 0, closedAgain.stderr || closedAgain.stdout);
		assert.match(closedAgain.stdout, /door is closed/i, "closing an already-closed door succeeds again, instead of trapping the person with may-still-be-public forever");
	} finally {
		stopDoor(door);
	}
});

void test("closing a door that was never opened succeeds on a Mac without Funnel permission whose Funnel status is {}", async () => {
	const door = await withPort(doorMac({ funnel: false }));

	try {
		writeFileSync(join(door.standIns, "funnel-status-empty"), "");

		const refused = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: door.env });

		assert.notEqual(refused.status, 0, "opening is refused without Funnel permission, as it should be");

		// Real Tailscale refuses `funnel --https=8443 off` before looking at the config on
		// such a Mac, and its status answers {}: neither may read as still public.
		const closed = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "no"], { env: door.env });
		const said = `${closed.stdout}\n${closed.stderr}`;

		assert.equal(closed.status, 0, closed.stderr || closed.stdout);
		assert.match(said, /door is closed/i, "a door that was never opened closes cleanly where Funnel was never allowed and nothing is published");
		assert.doesNotMatch(said, /may still be public|job file/, "and no sentence claims a public port or a standing job file where there are neither");
		assert.equal(existsSync(doorPlist(door.mac.home)), false, "no job file is left behind, for there never was one");
	} finally {
		stopDoor(door);
	}
});

void test("closing a door that was never opened succeeds on a Mac without Tailscale", async () => {
	const door = await withPort(doorMac());
	const env = { ...door.env, FACTORY_TAILSCALE: join(door.standIns, "no-tailscale-here") };

	try {
		const closed = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "no"], { env });
		const said = `${closed.stdout}\n${closed.stderr}`;

		assert.equal(closed.status, 0, closed.stderr || closed.stdout);
		assert.match(said, /door is closed/i, "with no Tailscale program nothing is public, so a never-opened door closes cleanly");
		assert.doesNotMatch(said, /may still be public|job file/, "and no sentence claims a public port or a standing job file where there are neither");
		assert.equal(existsSync(doorPlist(door.mac.home)), false, "no job file is left behind");
	} finally {
		stopDoor(door);
	}
});

void test("closing it when Tailscale does not answer still stops the server and removes its job, and ends naming only the port that could not be checked", async () => {
	const door = await withPort(doorMac());

	try {
		await openedViaSettings(door);
		writeFileSync(join(door.standIns, "funnel-status-hangs"), "");

		// Funnel status is the only Tailscale call this closing makes, and it
		// hangs, so its limit alone is shortened, to 2 seconds, for this closing.
		const refused = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "no"], { env: { ...door.env, FACTORY_DOOR_TAILSCALE_STATUS_TIMEOUT_SECONDS: "2" } });
		const said = `${refused.stdout}\n${refused.stderr}`;

		assert.notEqual(refused.status, 0, "the closing ends non-zero where the port could not be checked");
		assert.match(said, /port 8443 could not be checked/, "it names only the port, as the one thing left unsettled");
		assert.match(said, /run[^.]*again[^.]*Tailscale runs/, "and says to run it again when Tailscale runs");
		assert.doesNotMatch(said, /may still be public|job file|next install retries/, "and claims no public port beyond the unchecked one, no standing job file and no install retry");
		assert.ok(await notAnswering(door.port), "checked directly after the refusal: the server is stopped all the same");
		assert.equal(existsSync(doorPlist(door.mac.home)), false, "and its login job file is removed all the same");

		const shown = door.mac.run("factory", ["settings", "ASSISTANT_DOOR"]);

		assert.match(shown.stdout, /Value: no/, "the wish to close is recorded, so nothing reopens the door");

		rmSync(join(door.standIns, "funnel-status-hangs"));

		const retried = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "no"], { env: door.env });

		assert.equal(retried.status, 0, retried.stderr || retried.stdout);
		assert.doesNotMatch(logOf(join(door.standIns, "tailscale-state")), /^funnel 8443 /m, "the closing run again, when Tailscale answers, takes the port off the internet");
	} finally {
		rmSync(join(door.standIns, "funnel-status-hangs"), { force: true });
		stopDoor(door);
	}
});

void test("reopening it where the running door is slow to stop closes first and only then starts afresh", async () => {
	const door = await withPort(doorMac());

	try {
		await openedViaSettings(door);
		writeFileSync(join(door.standIns, "door-bootout-slow"), "");

		const entry = join(door.mac.home, ".config", "factory", "assistant-door.env");

		writeFileSync(entry, `${readFileSync(entry, "utf8")}# corrected\n`);
		chmodSync(entry, 0o600);
		const tailscaleBefore = logOf(join(door.standIns, "tailscale.log")).length;

		const reopened = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: door.env });

		assert.equal(reopened.status, 0, reopened.stderr || reopened.stdout);
		const during = logOf(join(door.standIns, "tailscale.log")).slice(tailscaleBefore);
		const offAt = during.indexOf("funnel --https=8443 off");
		const bgAt = during.lastIndexOf("funnel --bg");

		assert.ok(offAt >= 0, "reopening with changed facts went through the closing, which took port 8443 off the internet instead of leaving it public pointing at the freed port");
		assert.ok(bgAt > offAt, "and only after that closing landed did it publish again, starting afresh");
		assert.ok(await answering(door.port), "checked directly after the command returned: the restarted door answers");
	} finally {
		rmSync(join(door.standIns, "door-bootout-slow"), { force: true });
		rmSync(join(door.standIns, "door-bootout-at"), { force: true });
		stopDoor(door);
	}
});

void test("reopening it where another program took the port after the old door stopped takes the port off the internet", async () => {
	const door = await withPort(doorMac());
	let other: ReturnType<typeof spawn> | undefined;

	try {
		await openedViaSettings(door);

		const loaded = readFileSync(join(door.mac.home, ".launchctl-loaded"), "utf8").split("\n").find((line) => line.startsWith(DOOR_LABEL));
		const pid = Number(loaded?.split("\t").at(2));

		assert.ok(Number.isInteger(pid) && pid > 0, "the stand-in launchd recorded the door's process");
		process.kill(-pid, "SIGKILL");
		assert.ok(await until(() => notAnswering(door.port), 20), "the door process is stopped, its job still loaded");

		other = spawn("python3", ["-m", "http.server", String(door.port), "--bind", "127.0.0.1"], {
			cwd: door.mac.home,
			env: door.mac.env,
			stdio: "ignore",
	});
		assert.ok(await until(() => fetch(`http://127.0.0.1:${door.port}/`).then((reply) => reply.status === 200).catch(() => false), 20), "another program now holds the loopback port");

		const entry = join(door.mac.home, ".config", "factory", "assistant-door.env");

		writeFileSync(entry, `${readFileSync(entry, "utf8")}# corrected\n`);
		chmodSync(entry, 0o600);

		// The other program keeps answering, so the wait for the port to close
		// inside the closing is the limit this reopening meets; it alone is
		// shortened, to 3 seconds.
		const refused = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: { ...door.env, FACTORY_DOOR_CLOSE_TIMEOUT_SECONDS: "3" } });
		const said = `${refused.stdout}\n${refused.stderr}`;

		assert.notEqual(refused.status, 0, "the reopening is refused");
		assert.match(said, /already held by another program/, "it names the taken port");
		assert.doesNotMatch(logOf(join(door.standIns, "tailscale-state")), /^funnel 8443 /m, "the rollback took port 8443 off the internet, so the other program was not left public pointing at it");
		assert.equal(existsSync(doorPlist(door.mac.home)), false, "and took the job file away, leaving nothing open");
	} finally {
		other?.kill("SIGKILL");
		stopDoor(door);
	}
});

void test("opening it walked through every failing step leaves nothing public and names each step", async () => {
	const door = await withPort(doorMac());
	const agentsDir = join(door.mac.home, "Library", "LaunchAgents");
	let other: ReturnType<typeof spawn> | undefined;

	const attempt = (env: NodeJS.ProcessEnv = door.env) => door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env });
	const public8443 = () => /^funnel 8443 /m.test(logOf(join(door.standIns, "tailscale-state")));

	const checkClosed = async (step: string, pattern: RegExp, foreign = false, env: NodeJS.ProcessEnv = door.env): Promise<string> => {
		const refused = attempt(env);
		const said = `${refused.stdout}\n${refused.stderr}`;

		assert.notEqual(refused.status, 0, `${step}: the opening is refused`);
		assert.match(said, pattern, `${step}: the message names the step that failed`);
		assert.equal(public8443(), false, `${step}: port 8443 is not public after the refusal`);
		assert.equal(existsSync(doorPlist(door.mac.home)), false, `${step}: no login job file stands after the refusal`);

		if (!foreign) {
			assert.ok(await notAnswering(door.port), `${step}: checked directly after the refusal, nothing answers on the loopback port`);
		}

		return said;
	};

	try {
		// Step 1: another program already holds the loopback port.
		other = spawn("python3", ["-m", "http.server", String(door.port), "--bind", "127.0.0.1"], { cwd: door.mac.home, env: door.mac.env, stdio: "ignore" });
		assert.ok(await until(() => fetch(`http://127.0.0.1:${door.port}/`).then((reply) => reply.status === 200).catch(() => false), 20), "step 1 setup: another program holds the loopback port");
		await checkClosed("step 1, the port is taken", /already held by another program/, true);
		other.kill("SIGKILL");
		other = undefined;
		assert.ok(await until(() => notAnswering(door.port), 20), "step 1 setup cleared: the loopback port is free again");

		// Step 2: the login job file cannot be written.
		mkdirSync(agentsDir, { recursive: true });
		chmodSync(agentsDir, 0o555);
		await checkClosed("step 2, the job file cannot be written", /login job file[^\n]*could not be written/);
		chmodSync(agentsDir, 0o755);

		// Step 3: launchctl refuses to bootstrap the job.
		program(join(door.standIns, "launchctl-real"), launchctlStandIn);
		program(door.launchctl, `#!/bin/sh\nif [ "$1" = bootstrap ]; then echo "bootstrap failed" >&2; exit 1; fi\nexec "${join(door.standIns, "launchctl-real")}" "$@"\n`);
		await checkClosed("step 3, bootstrap fails", /login job could not be loaded/);

		// Step 4: the job loads but nothing answers as this door on its port.
		program(door.launchctl, `#!/bin/sh\nprintf '%s\\n' "$*" >> "$STAND_INS/launchctl.log"\nif [ "$1" = bootstrap ]; then printf 'factory.assistant-door\\t%s\\t\\n' "$3" >> "$HOME/.launchctl-loaded"; exit 0; fi\nexec "${join(door.standIns, "launchctl-real")}" "$@"\n`);
		// The door never starts, so the start wait is the limit this step meets;
		// it alone is shortened, to 5 seconds, for this attempt.
		await checkClosed("step 4, the door never answers", /did not start answering as this door/, false, { ...door.env, FACTORY_DOOR_START_TIMEOUT_SECONDS: "5" });
		program(door.launchctl, launchctlStandIn);

		// Step 5: Tailscale refuses to publish the port.
		writeFileSync(join(door.standIns, "funnel-on-fails"), "");
		await checkClosed("step 5, Funnel refuses to publish", /refused to publish port 8443/);
		rmSync(join(door.standIns, "funnel-on-fails"));

		// With every fault cleared, the same opening succeeds.
		const opened = attempt();

		assert.equal(opened.status, 0, opened.stderr || opened.stdout);
		assert.ok(await until(() => answering(door.port)), "with every fault cleared the door opens and answers");

		// Step 6: on a reopening with changed facts, launchctl does not answer print.
		const entry = join(door.mac.home, ".config", "factory", "assistant-door.env");

		writeFileSync(entry, `${readFileSync(entry, "utf8")}# corrected\n`);
		chmodSync(entry, 0o600);
		program(door.launchctl, `#!/bin/sh\nif [ "$1" = print ]; then ${hangsThenBecomes(join(door.standIns, "launchctl-real"))}; fi\nexec "${join(door.standIns, "launchctl-real")}" "$@"\n`);
		// print hangs, so its limit is shortened for this attempt only; bootout
		// is the healthy call on the same limit, so it stays at 6 seconds.
		const saidPrint = await checkClosed("step 6, launchctl does not answer print while reopening", /did not answer/, false, { ...door.env, FACTORY_DOOR_LAUNCHCTL_TIMEOUT_SECONDS: "6" });

		assert.match(saidPrint, /setting was not changed/, "step 6: the refusal says the setting stands as it was, yes, though the closing shut the door — the page still showing yes is then true, not a claim about the door");
		program(door.launchctl, launchctlStandIn);

		// Step 7: on a reopening, the running door is slow to stop: the closing runs
		// first (the port comes off the internet), and only then it starts afresh.
		const reopened = attempt();

		assert.equal(reopened.status, 0, reopened.stderr || reopened.stdout);
		assert.ok(await until(() => answering(door.port)), "step 7 setup: the door is open again");
		writeFileSync(entry, `${readFileSync(entry, "utf8")}# corrected again\n`);
		chmodSync(entry, 0o600);
		writeFileSync(join(door.standIns, "door-bootout-slow"), "");
		const tailscaleBefore = logOf(join(door.standIns, "tailscale.log")).length;
		const slow = attempt();

		assert.equal(slow.status, 0, slow.stderr || slow.stdout);
		const during = logOf(join(door.standIns, "tailscale.log")).slice(tailscaleBefore);

		assert.ok(during.indexOf("funnel --https=8443 off") >= 0 && during.lastIndexOf("funnel --bg") > during.indexOf("funnel --https=8443 off"), "step 7: the closing took port 8443 off the internet before the reopening published it again");
		assert.ok(await answering(door.port), "step 7: checked directly after the command returned, the restarted door answers");

		// Step 8: on a reopening, the closing first leaves the job and its server
		// standing (launchctl will not boot it out): the reopening refuses naming both,
		// with the public port taken off all the same.
		writeFileSync(entry, `${readFileSync(entry, "utf8")}# corrected once more\n`);
		chmodSync(entry, 0o600);
		program(door.launchctl, `#!/bin/sh\nif [ "$1" = bootout ]; then exit 0; fi\nexec "${join(door.standIns, "launchctl-real")}" "$@"\n`);
		// The job never goes and the server never stops, so the close waits are
		// the limits this attempt meets; they alone are shortened, to 3 seconds.
		const stuck = attempt({ ...door.env, FACTORY_DOOR_CLOSE_TIMEOUT_SECONDS: "3" });
		const saidStuck = `${stuck.stdout}\n${stuck.stderr}`;

		assert.notEqual(stuck.status, 0, "step 8: the reopening is refused where its closing first left the job standing");
		assert.match(saidStuck, /something still stands; its login job is still loaded/, "step 8: what still stands follows the refusal in one clause, with no second but");
		assert.match(saidStuck, /its login job is still loaded/, "step 8: and names the loaded job");
		assert.match(saidStuck, /a server still answers on 127\.0\.0\.1:/, "step 8: and the answering server behind it");
		assert.equal(public8443(), false, "step 8: port 8443 is not public after the refusal");
		assert.ok(await answering(door.port), "step 8: checked directly after the refusal, the old door still answers, as the refusal said");
	} finally {
		other?.kill("SIGKILL");

		try { chmodSync(agentsDir, 0o755); } catch { /* the folder may never have been made */ }

		rmSync(join(door.standIns, "funnel-on-fails"), { force: true });
		rmSync(join(door.standIns, "door-bootout-slow"), { force: true });
		rmSync(join(door.standIns, "door-bootout-at"), { force: true });
		program(door.launchctl, launchctlStandIn);
		stopDoor(door);
	}
});

void test("an install whose Profile says no with the door's job file standing retries the closing instead of reopening", async () => {
	const shipped = readFileSync(join(root, "config", "profile"), "utf8");
	const mac: Mac = makeMac({ profile: `${shipped}\nASSISTANT_DOOR=no\n` });
	const port = await freeDoorPort();

	try {
		writeFileSync(doorPlist(mac.home), "<plist>standing from a refused closing</plist>\n");
		mac.env.FACTORY_DOOR_LOCAL_PORT = String(port);
		// As in doorMac(): a loopback answer slow only because this Mac is busy
		// is not read as no door.
		mac.env.FACTORY_DOOR_LOOPBACK_TIMEOUT_SECONDS = "15";

		const result = mac.install();

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(existsSync(doorPlist(mac.home)), false, "install took the standing job file away in its closing retry");
		assert.match(macLog(mac.logs.tailscale), /^funnel status --json$/m, "the closing read whether port 8443 was public from Funnel's status, which answers {} on this stand-in Mac: nothing published, so no off need run");
		assert.doesNotMatch(macLog(mac.logs.tailscale), /^funnel --bg/m, "nothing was published by the retry");
	} finally {
		spawnSync(String(mac.env.FACTORY_LAUNCHCTL), ["bootout", `gui/${process.getuid?.() ?? 0}/${DOOR_LABEL}`], { env: mac.env });
	}
});

void test("opening it without Funnel allowed in Tailscale opens nothing and prints the exact step", async () => {
	const door = await withPort(doorMac({ funnel: false }));

	try {
		const refused = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: door.env });
		const said = `${refused.stdout}\n${refused.stderr}`;

		assert.notEqual(refused.status, 0, "the opening is refused");
		assert.match(said, /console\.tailscale\.com\/admin\/acls/, "it names the Tailscale access-controls page");
		assert.match(said, /Add Funnel to policy/, "and the exact step there: expand Funnel and add it to the policy");
		assert.match(said, /factory settings ASSISTANT_DOOR yes/, "and to run the same command again afterwards");
		assert.match(said, /The door is closed\./, "and it says the door is closed, as it stands, having read what stands");

		assert.equal(existsSync(doorPlist(door.mac.home)), false, "no login job is written");
		assert.doesNotMatch(logOf(join(door.standIns, "launchctl.log")), new RegExp(`^bootstrap .*${DOOR_LABEL}`, "m"), "no job is loaded: launchctl was only asked, at most, never told to load one");
		assert.doesNotMatch(logOf(join(door.standIns, "tailscale.log")), /^funnel --bg/m, "no port is published");
		assert.ok(await notAnswering(door.port), "nothing listens on the door's loopback port");

		const shown = door.mac.run("factory", ["settings", "ASSISTANT_DOOR"]);

		assert.match(shown.stdout, /Value: no/, "the setting stays closed, because nothing was opened");
	} finally {
		stopDoor(door);
	}
});

void test("opening it without a GitHub sign-in entry opens nothing and prints the exact step", async () => {
	const door = await withPort(doorMac({ secret: false }));

	try {
		const refused = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: door.env });
		const said = `${refused.stdout}\n${refused.stderr}`;

		assert.notEqual(refused.status, 0, "the opening is refused");
		assert.match(said, /github\.com\/settings\/applications\/new/, "it names where the sign-in entry is made on GitHub");
		assert.match(said, new RegExp(`Redirect URI: ${PUBLIC_URL_PATTERN}/auth/callback`), "with the Redirect URI GitHub sends the person back to, as the running server serves it");
		assert.match(said, /assistant-door\.env/, "and the file the Client ID and secret go in");
		assert.match(said, /600/, "said to be readable only by the person");
		assert.match(said, /FACTORY_DOOR_GITHUB_CLIENT_ID=/, "each line the file must hold is named");
		assert.match(said, /factory settings ASSISTANT_DOOR yes/, "and to run the same command again afterwards");

		assert.match(said, /The door is closed\./, "and it says the door is closed, as it stands, having read what stands");
		assert.equal(existsSync(doorPlist(door.mac.home)), false, "no login job is written");
		assert.doesNotMatch(logOf(join(door.standIns, "launchctl.log")), new RegExp(`^bootstrap .*${DOOR_LABEL}`, "m"), "no job is loaded: launchctl was only asked, at most, never told to load one");
		assert.doesNotMatch(logOf(join(door.standIns, "tailscale.log")), /^funnel --bg/m, "no port is published");
		assert.ok(await notAnswering(door.port), "nothing listens on the door's loopback port");

		const shown = door.mac.run("factory", ["settings", "ASSISTANT_DOOR"]);

		assert.match(shown.stdout, /Value: no/, "the setting stays closed, because nothing was opened");
	} finally {
		stopDoor(door);
	}
});

void test("opening it when Tailscale and launchctl do not answer says whether the door is open is not known, and says closed once launchctl answers that no job stands", async () => {
	const door = await withPort(doorMac());

	try {
		mkdirSync(dirname(doorPlist(door.mac.home)), { recursive: true });
		writeFileSync(doorPlist(door.mac.home), "<plist>standing from a refused closing</plist>\n");
		program(join(door.standIns, "tailscale-real"), tailscaleStandIn);
		// Hangs a minute, then answers as the real stand-in does: one process, read
		// as missing only where a wait cuts it off.
		program(door.tailscale, `#!/bin/sh\n${hangsThenBecomes(join(door.standIns, "tailscale-real"))}\n`);
		program(join(door.standIns, "launchctl-real"), launchctlStandIn);
		program(door.launchctl, `#!/bin/sh
if [ "$1" = print ]; then ${hangsThenBecomes(join(door.standIns, "launchctl-real"))}; fi
exec "${join(door.standIns, "launchctl-real")}" "$@"
`);

		// Every call to either program hangs in this attempt, so both limits
		// alone are shortened, to 2 seconds, for it.
		const refused = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: { ...door.env, FACTORY_DOOR_LAUNCHCTL_TIMEOUT_SECONDS: "2", FACTORY_DOOR_TAILSCALE_STATUS_TIMEOUT_SECONDS: "2" } });
		const said = `${refused.stdout}\n${refused.stderr}`;

		assert.notEqual(refused.status, 0, "the opening is refused");
		assert.match(said, /Tailscale did not name this Mac/, "it names the check that failed first");
		assert.match(said, /Whether the door is open is not known/, "and it says the standing is not known, because the readings behind it never arrived");
		assert.match(said, /launchctl did not answer whether the door's login job is loaded/, "and it names launchctl among what did not answer");
		assert.match(said, /port 8443 could not be checked \(Tailscale did not answer\)/, "and it names Tailscale among what did not answer");
		assert.doesNotMatch(said, /The door is closed\./, "and nowhere reads the missing answers as closed");
		assert.doesNotMatch(said, /still open as it was/, "and nowhere reads them as still open either");

		program(door.launchctl, launchctlStandIn);

		// Tailscale still hangs on every call; launchctl is healthy again and
		// keeps the full wait.
		const refusedAgain = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: { ...door.env, FACTORY_DOOR_TAILSCALE_STATUS_TIMEOUT_SECONDS: "2" } });
		const saidAgain = `${refusedAgain.stdout}\n${refusedAgain.stderr}`;

		assert.match(saidAgain, /The door is closed\./, "once launchctl answers that no job is loaded and no server answers, a silent Tailscale still leaves the door truly said closed");
		assert.ok(await notAnswering(door.port), "nothing listens on the door's loopback port, as the closed words say");
	} finally {
		program(door.launchctl, launchctlStandIn);
		program(door.tailscale, tailscaleStandIn);
		stopDoor(door);
	}
});

void test("opening it when only launchctl does not answer, with port 8443 known off, says the port is not published and the standing is not known, never closed", async () => {
	const door = await withPort(doorMac({ secret: false }));

	try {
		program(join(door.standIns, "launchctl-real"), launchctlStandIn);
		program(door.launchctl, `#!/bin/sh
if [ "$1" = print ]; then ${hangsThenBecomes(join(door.standIns, "launchctl-real"))}; fi
exec "${join(door.standIns, "launchctl-real")}" "$@"
`);

		// print is the only launchctl call this attempt makes, and it hangs, so
		// its limit alone is shortened, to 2 seconds, for this attempt.
		const refused = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: { ...door.env, FACTORY_DOOR_LAUNCHCTL_TIMEOUT_SECONDS: "2" } });
		const said = `${refused.stdout}\n${refused.stderr}`;

		assert.notEqual(refused.status, 0, "the opening is refused at the missing entry");
		assert.match(said, /no GitHub sign-in entry was found/, "it names the check that failed");
		assert.match(said, /Port 8443 is not published, but whether the door is open is not known/, "and it says the port is known off but the standing is not known, because the job could not be read");
		assert.match(said, /launchctl did not answer whether the door's login job is loaded/, "and it names launchctl as what did not answer");
		assert.doesNotMatch(said, /The door is closed\./, "and nowhere reads the silent launchctl as no job loaded, closed");
		assert.doesNotMatch(said, /still open as it was/, "and nowhere reads it as still open either");

		program(door.launchctl, launchctlStandIn);

		const refusedAgain = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: door.env });
		const saidAgain = `${refusedAgain.stdout}\n${refusedAgain.stderr}`;

		assert.match(saidAgain, /The door is closed\./, "once launchctl answers that no job is loaded, the known-off port leaves the door truly said closed");
	} finally {
		program(door.launchctl, launchctlStandIn);
		stopDoor(door);
	}
});

void test("opening it again where port 8443 was taken off the internet by hand says the door is not open to the assistant, and where port 8443 is published but nothing answers says that", async () => {
	const door = await withPort(doorMac());

	try {
		await openedViaSettings(door);

		const state = join(door.standIns, "tailscale-state");

		writeFileSync(state, readFileSync(state, "utf8").split("\n").filter((line) => !line.startsWith("funnel 8443 ")).join("\n"));
		rmSync(join(door.mac.home, ".config", "factory", "assistant-door.env"));

		const refused = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: door.env });
		const said = `${refused.stdout}\n${refused.stderr}`;

		assert.notEqual(refused.status, 0, "the opening is refused at the missing entry");
		assert.match(said, /no GitHub sign-in entry was found/, "it names the check that failed");
		assert.match(said, /not open to the assistant/, "and it says the door is not open to the assistant, its server running with the port unpublished");
		assert.match(said, /its server answers on the loopback port/, "and it says its server answers on the loopback port, as it does");
		assert.doesNotMatch(said, /nothing answers/, "and nowhere says nothing answers, which the running server gives the lie to");
		assert.match(said, /port 8443 is not published/, "and it names the unpublished port");
		assert.doesNotMatch(said, /still open as it was/, "and nowhere says still open, which the assistant could not reach");
		assert.doesNotMatch(said, /The door is closed\./, "and nowhere says closed either, while the server runs");
		assert.ok(await answering(door.port), "the server still answers on the loopback port, as the sentence said");

		// The same standing with its job loaded but nothing answering — the server
		// starting again, or failing at each start: no running server is claimed.
		stopDoor(door);

		const loadedFile = join(door.mac.home, ".launchctl-loaded");

		writeFileSync(loadedFile, `${readFileSync(loadedFile, "utf8")}${DOOR_LABEL}\t${doorPlist(door.mac.home)}\t\n`);
		assert.ok(await until(() => notAnswering(door.port), 20), "nothing answers on the loopback port now, though the job stands loaded in the stand-in launchd");

		const refusedAgain = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: door.env });
		const saidAgain = `${refusedAgain.stdout}\n${refusedAgain.stderr}`;

		assert.match(saidAgain, /nothing answers on the loopback port/, "and it says nothing answers, as it stands");
		assert.doesNotMatch(saidAgain, /its server answers/, "and it claims no running server it did not read answering");
		assert.doesNotMatch(saidAgain, /still open as it was/);
		assert.doesNotMatch(logOf(join(door.standIns, "tailscale-state")), /^funnel 8443 /m, "checked directly after the refusal: port 8443 is not published, as the sentence said");
		assert.ok(await notAnswering(door.port), "checked directly after the refusal: nothing answers on the loopback port, as the sentence said");

		// The same standing with port 8443 published again: published for a door
		// whose server does not answer, its loaded job alone counting for nothing.
		writeFileSync(state, `${readFileSync(state, "utf8")}funnel 8443 http://127.0.0.1:${door.port}\n`);

		const refusedThird = door.mac.run("factory", ["settings", "ASSISTANT_DOOR", "yes"], { env: door.env });
		const saidThird = `${refusedThird.stdout}\n${refusedThird.stderr}`;

		assert.match(saidThird, /Port 8443 is published, but no door server answers on the loopback port/, "and it says port 8443 is published but no door server answers, as it stands");
		assert.doesNotMatch(saidThird, /still open as it was/, "and nowhere says still open, which a loaded job alone cannot claim");
		assert.doesNotMatch(saidThird, /its server answers/, "and it claims no running server it did not read answering");
		assert.match(logOf(join(door.standIns, "tailscale-state")), /^funnel 8443 /m, "checked directly after the refusal: port 8443 is published, as the sentence said");
		assert.ok(await notAnswering(door.port), "checked directly after the refusal: no door server answers on the loopback port, as the sentence said");
	} finally {
		stopDoor(door);
	}
});

/** The log a stand-in kept, or nothing where it kept none. */
const macLog = (path: string): string => logOf(path);

void test("a fresh install starts no door server, installs no sign-in kit and runs no Funnel command", () => {
	const mac: Mac = makeMac();

	try {
		const result = mac.install();

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.equal(macLog(mac.logs.tailscale), "", "no Tailscale program is called: nothing is published");
		assert.doesNotMatch(macLog(mac.logs.launchctl), new RegExp(DOOR_LABEL), "no assistant door login job is loaded");
		assert.equal(existsSync(doorPlist(mac.home)), false, "and none is written");
		assert.doesNotMatch(macLog(mac.logs.uv), /assistant-door/, "the sign-in kit is not installed: uv is never asked to fetch the door's packages");
	} finally {
		spawnSync(String(mac.env.FACTORY_LAUNCHCTL), ["bootout", `gui/${process.getuid?.() ?? 0}/${DOOR_LABEL}`], { env: mac.env });
	}
});

void test("an install whose Profile opens the door writes its login job, publishes port 8443 and starts it", async () => {
	const shipped = readFileSync(join(root, "config", "profile"), "utf8");
	const mac: Mac = makeMac({ profile: `${shipped}\nASSISTANT_DOOR=yes\n` });
	const port = await freeDoorPort();
	const realUv = spawnSync("/bin/sh", ["-c", "command -v uv"], { encoding: "utf8" }).stdout.trim();

	assert.ok(realUv.length > 0, "this Mac has the uv the door's own shebang needs");

	try {
		// The sign-in entry, before install asks for it: only its owner can read it.
		const entry = join(mac.home, ".config", "factory", "assistant-door.env");
		mkdirSync(dirname(entry), { recursive: true });
		writeFileSync(entry, [
			"FACTORY_DOOR_GITHUB_CLIENT_ID=door-setting-client-id",
			`FACTORY_DOOR_GITHUB_CLIENT_SECRET=${DOOR_SECRET}`,
			"FACTORY_DOOR_ALLOWED_GITHUB_LOGIN=door-person",
			"",
		].join("\n"));
		chmodSync(entry, 0o600);

		// stand-ins that behave as launchd and uv do at the door's edge: launchd starts
		// the door job it bootstraps, and real uv installs the door's packages from
		// the proved copy, offline (UV_OFFLINE=1), when the door starts.
		program(String(mac.env.FACTORY_LAUNCHCTL), launchctlStandIn);
		program(join(dirname(mac.home), "bin", "uv"), `#!/bin/sh
printf '%s\\n' "$*" >> "$UV_LOG"
case "$*" in
*assistant-door*) exec "${realUv}" "$@" ;;
*code-review-graph*)
	mkdir -p "$HOME/.local/share/factory/tools/bin"
	printf '#!/bin/sh\\nexit 0\\n' > "$HOME/.local/share/factory/tools/bin/code-review-graph"
	chmod +x "$HOME/.local/share/factory/tools/bin/code-review-graph" ;;
esac
exit 0
`);
		mac.env.FACTORY_DOOR_LOCAL_PORT = String(port);
		mac.env.FACTORY_DOOR_LOOPBACK_TIMEOUT_SECONDS = "15";
		mac.env.UV_CACHE_DIR = doorUv.UV_CACHE_DIR;
		mac.env.UV_PYTHON_INSTALL_DIR = doorUv.UV_PYTHON_INSTALL_DIR;
		mac.env.UV_OFFLINE = doorUv.UV_OFFLINE;
		// The Tailscale stand-in of a pretend Mac answers status without naming this
		// Mac macbook.test.ts.net; the door's address is read from that answer, so
		// this test reads the funnel line it was actually given.
		const result = mac.install();

		assert.equal(result.status, 0, result.stderr || result.stdout);
		assert.ok(existsSync(doorPlist(mac.home)), "install writes the door's login job where the Profile opens the door");
		assert.match(macLog(mac.logs.tailscale), new RegExp(`^funnel --bg --https=8443 http://127\\.0\\.0\\.1:${port}$`, "m"), "install publishes exactly port 8443 to the door");
		assert.doesNotMatch(macLog(mac.logs.tailscale), /funnel[^\n]*\b443\b/, "and never port 443");
		assert.ok(await until(() => answering(port)), "the door install started answers on its loopback port");
		assert.ok(!readFileSync(doorPlist(mac.home), "utf8").includes(DOOR_SECRET), "the sign-in secret is in no login job install writes");
	} finally {
		spawnSync(String(mac.env.FACTORY_LAUNCHCTL), ["bootout", `gui/${process.getuid?.() ?? 0}/${DOOR_LABEL}`], { env: mac.env });
	}
});

void test("an install refused before the opening touches anything says the door still open as it was, or closed, as it stands", async () => {
	// Every install with the setting on runs the opening again. For each check that can
	// fail before the opening touches anything, a first install (the door never opened)
	// says the door is closed, and a second install over an open door says it is still
	// open as it was — and each time the words are compared with what stands: the login
	// job file, the answering server on the loopback port, and port 8443 in the
	// Tailscale stand-in's state. Install itself adds no claim of its own.
	const shipped = readFileSync(join(root, "config", "profile"), "utf8");
	const mac: Mac = makeMac({ profile: `${shipped}\nASSISTANT_DOOR=yes\n` });
	const standIns = join(dirname(mac.home), "stand-ins");
	const port = await freeDoorPort();
	const realUv = spawnSync("/bin/sh", ["-c", "command -v uv"], { encoding: "utf8" }).stdout.trim();

	assert.ok(realUv.length > 0, "this Mac has the uv the door's own shebang needs");

	try {
		mkdirSync(standIns, { recursive: true });
		mac.env.STAND_INS = standIns;
		writeFileSync(join(standIns, "tailscale-state"), "serve 443 http://127.0.0.1:8794\n");
		writeFileSync(join(standIns, "funnel-allowed"), "");

		const tailscalePath = String(mac.env.FACTORY_TAILSCALE);

		program(`${tailscalePath}-real`, tailscaleStandIn);
		program(tailscalePath, tailscaleStandIn);
		program(String(mac.env.FACTORY_LAUNCHCTL), launchctlStandIn);
		program(join(dirname(mac.home), "bin", "uv"), `#!/bin/sh
printf '%s\\n' "$*" >> "$UV_LOG"
case "$*" in
*assistant-door*)
	if [ -e "$STAND_INS/kit-fails" ]; then echo "uv: fetching the kit failed" >&2; exit 1; fi
	exec "${realUv}" "$@" ;;
*code-review-graph*)
	mkdir -p "$HOME/.local/share/factory/tools/bin"
	printf '#!/bin/sh\\nexit 0\\n' > "$HOME/.local/share/factory/tools/bin/code-review-graph"
	chmod +x "$HOME/.local/share/factory/tools/bin/code-review-graph" ;;
esac
exit 0
`);

		const entry = join(mac.home, ".config", "factory", "assistant-door.env");

		const writeEntry = (): void => {
			mkdirSync(dirname(entry), { recursive: true });
			writeFileSync(entry, [
				"FACTORY_DOOR_GITHUB_CLIENT_ID=door-setting-client-id",
				`FACTORY_DOOR_GITHUB_CLIENT_SECRET=${DOOR_SECRET}`,
				"FACTORY_DOOR_ALLOWED_GITHUB_LOGIN=door-person",
				"",
			].join("\n"));
			chmodSync(entry, 0o600);
		};

		writeEntry();
		mac.env.FACTORY_DOOR_LOCAL_PORT = String(port);
		mac.env.FACTORY_DOOR_LOOPBACK_TIMEOUT_SECONDS = "15";
		mac.env.UV_CACHE_DIR = doorUv.UV_CACHE_DIR;
		mac.env.UV_PYTHON_INSTALL_DIR = doorUv.UV_PYTHON_INSTALL_DIR;
		mac.env.UV_OFFLINE = doorUv.UV_OFFLINE;

		const hangingTailscale = `#!/bin/sh
if [ "$1" = status ]; then ${hangsThenBecomes(tailscalePath + "-real")}; fi
exec "${tailscalePath}-real" "$@"
`;

		const checks = [
			{
				name: "Tailscale does not answer",
				refused: /did not name this Mac/,
				// Only the installs of this check hang on Tailscale status, so only
				// they shorten its limit, to 6 seconds (funnel status in the standing
				// reading is healthy on the same limit there). Every other install
				// on this Mac keeps a person's 15 seconds.
				breakIt: (): void => {
					program(tailscalePath, hangingTailscale);
					mac.env.FACTORY_DOOR_TAILSCALE_STATUS_TIMEOUT_SECONDS = "6";
				},
				fix: (): void => {
					program(tailscalePath, tailscaleStandIn);
					delete mac.env.FACTORY_DOOR_TAILSCALE_STATUS_TIMEOUT_SECONDS;
				},
			},
			{
				name: "Funnel is not allowed",
				refused: /Funnel is not allowed for this Mac in Tailscale/,
				breakIt: (): void => { rmSync(join(standIns, "funnel-allowed")); },
				fix: (): void => { writeFileSync(join(standIns, "funnel-allowed"), ""); },
			},
			{
				name: "the sign-in entry is missing",
				refused: /no GitHub sign-in entry was found/,
				breakIt: (): void => { rmSync(entry, { force: true }); },
				fix: writeEntry,
			},
			{
				name: "the sign-in kit cannot be fetched",
				refused: /sign-in kit could not be installed/,
				breakIt: (): void => { writeFileSync(join(standIns, "kit-fails"), ""); },
				fix: (): void => { rmSync(join(standIns, "kit-fails"), { force: true }); },
			},
		] as const;

		// What stands, read where a person would look: the login job file, the server
		// answering on the loopback port, and port 8443 in Tailscale's state.
		const reality = async (servingExpected: boolean): Promise<{ job: boolean; serving: boolean; published: boolean }> => ({
			job: existsSync(doorPlist(mac.home)),
			// An open door's server is waited for (it may be starting again on the same
			// port), a closed door's is checked at once, directly after the install.
			serving: servingExpected ? await until(() => answering(port), 20) : await answering(port),
			published: /^funnel 8443 /m.test(logOf(join(standIns, "tailscale-state"))),
		});

		const doorLog = (): string => logOf(join(mac.home, ".local", "share", "factory", "assistant-door.log")).slice(-2000);

		const refusedInstall = () => {
			const result = mac.install();

			return { status: result.status, said: `${result.stdout}\n${result.stderr}` };
		};

		for (const check of checks) {
			check.breakIt();
			const { status, said } = refusedInstall();

			assert.equal(status, 0, `${check.name}, first install: install goes on either way: ${said}`);
			assert.match(said, check.refused, `${check.name}, first install: the refusal names the check that failed`);
			assert.match(said, /The door is closed\./, `${check.name}, first install: the words say the door is closed`);
			assert.doesNotMatch(said, /still open as it was/, `${check.name}, first install: and nowhere says it is still open`);
			assert.doesNotMatch(said, /stayed closed/, `${check.name}, first install: and install adds no stayed-closed claim of its own`);
			assert.deepEqual(await reality(false), { job: false, serving: false, published: false }, `${check.name}, first install: closed words, and closed it is — no job, no server, no port 8443`);
			check.fix();
		}

		const opened = mac.install();

		assert.equal(opened.status, 0, opened.stderr || opened.stdout);
		assert.ok(await until(() => answering(port)), "with every check fixed the same install opens the door and it answers");
		assert.deepEqual(await reality(true), { job: true, serving: true, published: true }, `open it is: the job stands, the server answers and port 8443 is published. The door's log ends: ${doorLog()}`);

		for (const check of checks) {
			check.breakIt();
			const { status, said } = refusedInstall();

			assert.equal(status, 0, `${check.name}, second install: install goes on either way: ${said}`);
			assert.match(said, check.refused, `${check.name}, second install: the refusal names the check that failed`);
			assert.match(said, /still open as it was/, `${check.name}, second install: the words say the door is still open as it was`);
			assert.doesNotMatch(said, /The door is closed\./, `${check.name}, second install: and nowhere says it is closed`);
			assert.doesNotMatch(said, /stayed closed/, `${check.name}, second install: and install adds no stayed-closed claim of its own`);
			assert.deepEqual(await reality(true), { job: true, serving: true, published: true }, `${check.name}, second install: still-open words, and still open it is — the job stands, the server answers and port 8443 is published. The door's log ends: ${doorLog()}`);
			check.fix();
		}
	} finally {
		spawnSync(String(mac.env.FACTORY_LAUNCHCTL), ["bootout", `gui/${process.getuid?.() ?? 0}/${DOOR_LABEL}`], { env: mac.env });
	}
});
