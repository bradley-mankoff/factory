"""How the Factory runs another program and reads its answer: every read has a time limit and ends whole.

Stopping `factory asks`, this command or the quiet check above with SIGTERM, SIGINT
or SIGHUP ends every read it has running — the quiet check's Bead and gate reads run in
two threads — asks each read to end first and kills one that has not within a second,
then exits with 128 plus the signal's number, so no bd is left queued on a project's
lock behind the stopped command; only reads are ended this way, never a bd write
(fac-as77.141). SIGKILL cannot be caught: the quiet check's caller, pi-herdr-ding,
already kills the whole process group.
"""
from datetime import datetime
import copy
import json
import os
import signal
import subprocess
import sys
import threading
import time
import time as _process_clock


# The moment this process started running its imports, as monotonic seconds. The quiet
# check measures its read budget and hard deadline from here, so the import time after
# this line counts against the 2 seconds pi-herdr-ding allows the whole command, not
# just the time inside the check itself (fac-as77.37.4).
_PROCESS_STARTED_AT = _process_clock.monotonic()


# How long `factory quiet` runs before it stops starting a new Ask read, and the hard
# deadline at which a read still running is cut off, both measured from the process's
# start (_PROCESS_STARTED_AT). pi-herdr-ding kills the hold check at 2 seconds and plays
# the sound whatever the answers were, so the check answers itself ahead of the kill
# when several Asks arrive together: a bd comments read takes about 0.4 seconds on this
# Mac, so a turn whose opening lists are quick reads several Asks inside the budget, and
# a later read that would run past the hard deadline is cut off and counts as a read
# that could not answer — the Asks read before it stay remembered and its Ask waits for
# the next turn. The turn's first new read is the exception: it is not cut off, because
# under load the label read alone can take over a second, and cutting the first comments
# read off at the hard deadline then threw it away on every turn — nothing saved,
# nothing sounded, though label and comments together still finish inside the kill.
# Progress is saved as each read answers, so letting that first read run costs at most
# the sound pi-herdr-ding plays if it kills the turn while that one read is still
# running, while a cut-off first read costs the Ask every turn (fac-as77.37.4).
# The 0.35 seconds between the hard deadline and pi-herdr-ding's kill covers this
# process's start before _PROCESS_STARTED_AT and its exit after the deadline
# (fac-as77.37.4).
QUIET_READ_BUDGET_SECONDS = 1.2


QUIET_HARD_DEADLINE_SECONDS = 1.65


# How long one lookup of what waits on the person may run, in `factory asks`: one
# read (a bd read or an Archon read) gets at most ASK_READ_TIMEOUT_SECONDS, and the
# whole command gets at most ASK_PROJECT_TIMEOUT_SECONDS naming one project or
# ASK_TIMEOUT_SECONDS over every project, so a busy database can never hold the
# command — or the bd reads queued behind it — without end (fac-as77.141). The
# environment can shorten each of them for tests, as the quiet deadlines above
# allow, through FACTORY_ASKS_READ_TIMEOUT_SECONDS, FACTORY_ASKS_PROJECT_TIMEOUT_SECONDS
# and FACTORY_ASKS_TIMEOUT_SECONDS.
ASK_READ_TIMEOUT_SECONDS = 120


ASK_PROJECT_TIMEOUT_SECONDS = 120


ASK_TIMEOUT_SECONDS = 300


def _deadline_seconds_from_env(environment_name, default_seconds):
    """The seconds the environment names for one quiet deadline, or the default.

    `FACTORY_QUIET_READ_BUDGET_SECONDS` and `FACTORY_QUIET_HARD_DEADLINE_SECONDS`
    name other seconds for the two moments above, the way
    `FACTORY_QUIET_STATE_DIR` names the state folder: a value that is not a
    positive finite number of seconds leaves the default, so a turn
    pi-herdr-ding runs keeps 1.2 and 1.65. The quiet tests name far longer
    seconds for their ordinary real-process turns, whose reads a machine under
    parallel load can delay past these defaults without the turn being a
    timing test at all; their deliberate timing cases name short seconds, or
    drive a controlled clock at the production defaults (fac-as77.50).
    """
    try:
        value = float(os.environ.get(environment_name, ""))
    except ValueError:
        return default_seconds
    return value if 0 < value < float("inf") else default_seconds


class ReadBudget:
    """One ask reader's share of a quiet turn's read budget: the one owner of its rule.

    Both moments are measured from the turn's start: no new Ask read starts after the
    budget end, and a read still running at the hard deadline is cut off. The turn's
    first new read is the exception — it always starts and is not cut off — because
    cutting it off at the hard deadline threw the same Ask away on every turn under
    load, so it was never remembered and never sounded (fac-as77.37.4). Each reader
    owns one budget, claimed from that reader's own thread: the Bead and gate readers
    run side by side, and each one's first new read is its unbounded one. The opening
    lists and the presence read take `hard_deadline` whole, without claiming. Both
    readers and the JSON, workflow and presence helpers read their timeouts from here
    and from `run_bounded`, so the rule changes in this one place. The two moments
    are the seconds the environment names through
    `_deadline_seconds_from_env`, or the production defaults when it names none.
    """

    def __init__(self, started_at):
        self.hard_deadline = started_at + _deadline_seconds_from_env(
            "FACTORY_QUIET_HARD_DEADLINE_SECONDS", QUIET_HARD_DEADLINE_SECONDS
        )
        self._starts_until = started_at + _deadline_seconds_from_env(
            "FACTORY_QUIET_READ_BUDGET_SECONDS", QUIET_READ_BUDGET_SECONDS
        )
        self._first_new_read = True

    def claim_new_read(self):
        """Whether a new Ask read may start this turn, and the deadline it must stop by.

        The turn's first claimed read answers (True, None): it starts however slow the
        opening lists were and no deadline cuts it off. A later read answers
        (True, the hard deadline) while the budget has not passed, and (False, None)
        once it has, so the caller leaves the unread Asks for the next turn. Claiming
        spends the first-read allowance whether the read answers or not: a failed
        first read is incomplete for this turn, and the next turn claims afresh.
        """
        if self._first_new_read:
            self._first_new_read = False
            return True, None
        if time.monotonic() >= self._starts_until:
            return False, None
        return True, self.hard_deadline


class AskReadLimits:
    """One command's time bounds, for `factory asks`, `factory wake` and `factory motion`: one read's limit and the whole's.

    A read gets at most the smaller of the two limits left: its own share and the
    seconds left before the whole command's deadline, so both bounds hold at once
    however long the reads before it took. A read cut off at either limit is
    remembered in `cut_off` until the caller starts the next project with
    `begin_project`, so the caller can stop starting that project's remaining reads
    and report its list as incomplete — never as nothing waiting (fac-as77.141).
    """

    def __init__(self, whole_seconds, per_read_seconds):
        self._deadline = time.monotonic() + whole_seconds
        self._per_read_seconds = per_read_seconds
        self.cut_off = False

    def begin_project(self):
        """Clears the cut-off mark for the next project the command reads."""
        self.cut_off = False

    def for_parallel_project(self):
        """Limits for one project read beside others: the same deadline and share, its own cut-off mark."""
        limits = copy.copy(self)
        limits.cut_off = False
        return limits

    def note_cutoff(self):
        """Remembers that a read was cut off at one of the limits."""
        self.cut_off = True

    def timeout(self):
        """The seconds the next read may run, or None when the whole command's limit is spent."""
        remaining = self._deadline - time.monotonic()
        if remaining <= 0:
            self.cut_off = True
            return None
        return min(self._per_read_seconds, remaining)


# Every bounded read currently running, registered where the read starts, so a
# command stopped by SIGTERM, SIGINT or SIGHUP ends its reads — in whichever
# threads they run — instead of leaving a bd queued on the lock behind it
# (fac-as77.141). A write never registers: `bd_write` and the other write callers
# pass track=False, and only a read is ever ended this way.
_RUNNING_READS = set()


_RUNNING_READS_LOCK = threading.Lock()


# Set the moment a stop signal arrives. A thread starting a read after that
# moment starts none, the handler that set it ends the reads running then,
# and a handler re-entered by a second signal returns at once instead of
# acting twice. `_STOPPING_SIGNUM` holds the first signal's number, which the
# thread finishing the stop exits with.
_STOPPING = threading.Event()


_STOPPING_SIGNUM = 0


def bd_folder(command):
    """The folder to run a command in when it names a project for bd: that project's own.

    bd takes the caller's role (`beads.role`) from the repo it is called in, not from the one -C
    names, and where that repo sets none its lists may answer from another store. A `bd -C <repo>`
    called from such a clone would then miss the project's Beads without a word.
    """
    return command[2] if command[:2] == ["bd", "-C"] and os.path.isdir(command[2]) else None


# How long a command ended for its process group may run on after SIGTERM before SIGKILL:
# two seconds, so a program asked to stop has time to end what it started itself (fac-as77.230.15).
GROUP_TERM_GRACE_SECONDS = 2.0


def _spawn(command, cwd, env=None, stdin=None, process_group=False):
    """Starts one read or write with its output captured as text, under `env` where one is given.

    With `stdin` given the command's standard input is a pipe for run_bounded to feed; without it the command inherits its caller's, as every read before did. With `process_group`,
    the command leads a process group of its own, so ending it at the limit can ask the
    whole group to stop and then kill it, children included.
    """
    return subprocess.Popen(command, cwd=cwd or bd_folder(command), stdin=subprocess.PIPE if stdin is not None else None, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env, start_new_session=process_group)


def _launch_read(command, cwd, env=None, stdin=None, process_group=False):
    """Starts one bounded read and registers it, as one step a stop signal cannot break into.

    Checking the stopping flag, spawning the read and registering it happen
    here, under `_RUNNING_READS_LOCK`, and the steps after the lock — checking
    the flag again and finishing the stop if it was set meanwhile — are what
    make that one step whole. While this thread holds the lock, a stop signal
    interrupts the main thread, but the handler only sets the flag and steps
    aside: taking the lock there would wait on a lock the interrupted thread
    itself holds, so the handler never blocks on it. This thread, once its
    read is registered and the lock released, sees the flag and finishes the
    stop the handler deferred: every running read ended, then the command
    exits. A signal arriving before the step is taken likewise ends the
    command from here, starting no read. The handler's own snapshot therefore
    never falls inside the step: it is taken either before the flag check,
    with no read started, or after the registration, with this read in it.
    Returns the process. When a stop signal had already arrived it starts none
    and never returns, because finishing the stop exits the command.
    """
    with _RUNNING_READS_LOCK:
        process = None
        if not _STOPPING.is_set():
            process = _spawn(command, cwd, env, stdin, process_group)
            _RUNNING_READS.add(process)
    if _STOPPING.is_set():
        _finish_stop()
    return process


def _unregister_running_read(process):
    """Drops a finished read from the running reads.

    A stop signal that arrived while this thread held the lock for the
    discard set the flag and stepped aside, so this thread finishes that stop
    here, after releasing the lock, as `_launch_read` does after a start.
    """
    with _RUNNING_READS_LOCK:
        _RUNNING_READS.discard(process)
    if _STOPPING.is_set():
        _finish_stop()


def _finish_stop():
    """Ends every running read, then exits with 128 plus the stop signal's number.

    Called by the signal handler when the lock is free, and otherwise by the
    thread the handler left the stop to: one that has just started or
    unregistered a read under the lock and found the stopping flag set once it
    let go. The reads are copied under the lock, which waits for a read another
    thread is still starting, so that one is ended too.
    """
    with _RUNNING_READS_LOCK:
        running = list(_RUNNING_READS)
    _end_running_reads(running)
    os._exit(128 + _STOPPING_SIGNUM)


def _still_running_after_a_second(running):
    """The reads in `running` that have not ended after waiting up to a second for them."""
    # Bounded by iteration, not by the monotonic clock: a caller that has replaced
    # this module's clock (the quiet tests' step clock) must not spin here forever.
    for _ in range(100):
        running = [process for process in running if process.poll() is None]
        if not running:
            break
        time.sleep(0.01)
    return running


def _end_running_reads(running):
    """Asks every read in `running` to end, and kills one that has not ended within a second."""
    for process in running:
        try:
            process.terminate()
        except (OSError, ValueError):
            pass
    stubborn = _still_running_after_a_second(running)
    for process in stubborn:
        try:
            process.kill()
        except (OSError, ValueError):
            pass
    _still_running_after_a_second(stubborn)


def _stop_reads_on_signal(signum, _frame):
    """Ends every running read, then exits with 128 plus the signal's number.

    Sets the stopping flag first, so no thread starts another read from that
    moment. It then finishes the stop only if it can take the lock at once:
    a thread starting a read holds that lock across the spawn and the
    registration, and — when the signal interrupts the main thread in the
    middle of that step — the lock is held by this very thread, so waiting
    for it here would deadlock against itself. When the lock is held the
    handler steps aside and returns; the thread holding the lock finishes
    the stop once it lets go (`_launch_read`, `_unregister_running_read`),
    with the new read already registered and ended with the rest. Signals
    are never blocked around a spawn, so no child inherits a blocked mask.
    """
    global _STOPPING_SIGNUM
    if _STOPPING.is_set():
        return
    _STOPPING_SIGNUM = signum
    _STOPPING.set()
    if not _RUNNING_READS_LOCK.acquire(blocking=False):
        return
    _RUNNING_READS_LOCK.release()
    _finish_stop()


def stop_reads_when_signalled():
    """Makes SIGTERM, SIGINT and SIGHUP end this command's running reads first.

    Installed by the commands that look up what waits on the person — `factory
    asks`, `factory out-of-work` and the quiet check, whose reads run in threads —
    so stopping the command leaves no bd behind it (fac-as77.141). The handlers
    stay installed for the life of the process: each of these commands is the
    process, and a caller that loads this module without running one installs
    nothing. Outside the main thread there is no handler to install, and reads
    keep the limits they already had.
    """
    try:
        for signum in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
            signal.signal(signum, _stop_reads_on_signal)
    except (AttributeError, OSError, ValueError):
        pass


def _group_alive(group):
    """Whether any process still stands in the group `group` leads."""
    try:
        os.killpg(group, 0)
    except ProcessLookupError:
        return False
    except OSError:
        return True
    return True


def _end_process_group(process):
    """Ends a whole process group: SIGTERM to the group first, SIGKILL after the grace.

    The program gets its two seconds to end what it started itself (its own pi, say);
    a group still standing then is killed whole, so no child outlives the timed-out
    command. The leader is reaped before the group is judged empty, so a zombie leader
    does not count as a survivor.
    """
    try:
        group = os.getpgid(process.pid)
    except OSError:
        group = process.pid
    try:
        os.killpg(group, signal.SIGTERM)
    except OSError:
        try:
            process.terminate()
        except (OSError, ValueError):
            pass
    grace_ends = time.monotonic() + GROUP_TERM_GRACE_SECONDS
    while time.monotonic() < grace_ends:
        if process.poll() is not None and not _group_alive(group):
            return
        time.sleep(0.01)
    if process.poll() is None or _group_alive(group):
        try:
            os.killpg(group, signal.SIGKILL)
        except OSError:
            try:
                process.kill()
            except (OSError, ValueError):
                pass
    try:
        process.wait(timeout=GROUP_TERM_GRACE_SECONDS)
    except Exception:
        pass
    killed_ends = time.monotonic() + GROUP_TERM_GRACE_SECONDS
    while _group_alive(group) and time.monotonic() < killed_ends:
        time.sleep(0.01)


def end_process_group(process):
    """Ends a cut-off command's whole process group, as at a timeout: SIGTERM first, SIGKILL after the grace.

    For a caller that left a cut-off command standing (below) and must answer its reader
    before ending it: printing that answer first costs the reader nothing for a command
    slow to stop, and the command keeps its whole time until the limit.
    """
    _end_process_group(process)


def run_bounded(command, hard_deadline=None, cwd=None, default_timeout=None, limits=None, track=True, env=None, input=None, process_group=False, left_running=None):
    """Runs one external read, cut off at a hard deadline, or None when it does not answer.

    The one timeout plumbing every bounded read shares — a bd read, an Archon read, a
    Run's Bead read and a presence read alike: a deadline already passed answers None
    without starting the read, and a read still running at the deadline is cut off and
    answers None, a read that could not answer, instead of carrying its caller past
    pi-herdr-ding's 2-second kill (fac-as77.37.4). With no hard deadline, the read runs
    under `default_timeout` instead, and `default_timeout` is ignored when a hard
    deadline is given; `limits` (an AskReadLimits), when given, decides
    alone: the read runs under the smaller of its one-read and whole-command shares, and a cut-off read
    marks the limits, as a spent whole-command limit does without starting a read.
    A read cut off at its timeout is killed and waited for itself, and its output pipes are
    closed without waiting for anyone else, so no bd is left running behind it and a child
    the killed read left behind holding those pipes does not hold the read past its limit
    (fac-as77.141.8). While it runs it is registered, unless track=False, where
    `stop_reads_when_signalled` can end it: only reads register, never a bd write
    (fac-as77.141). `env`, where given, is the whole environment the command runs
    under. An OSError propagates: the caller words its own refusal for the
    command it ran. Given `input`, that text is fed to the command's standard input,
    the one way a command whose work arrives there — bin/review-findings reads the
    findings it answers from — can be run through this same plumbing instead of a second.
    With `process_group`, the command runs as the leader of its own process group and a
    cut-off command is ended whole: SIGTERM to the group, so the program can end what it
    started, and SIGKILL to the group after GROUP_TERM_GRACE_SECONDS, so nothing it
    started runs on behind it (fac-as77.230.15). Given a list as `left_running` with
    `process_group`, a cut-off command is instead appended there and left standing, its
    pipes closed: the caller answers its reader first and ends it afterwards with
    `end_process_group`, so the grace for ending it is not waited on by that reader and
    not taken from the command's time. A caller that does not end it leaves it running.
    """
    if limits is not None:
        timeout = limits.timeout()
        if timeout is None:
            return None
    elif hard_deadline is not None:
        timeout = hard_deadline - time.monotonic()
        if timeout <= 0:
            return None
    else:
        timeout = default_timeout
    process = _launch_read(command, cwd, env, input, process_group) if track else _spawn(command, cwd, env, input, process_group)
    try:
        stdout, stderr = process.communicate(input=input, timeout=timeout)
    except subprocess.TimeoutExpired:
        if limits is not None:
            limits.note_cutoff()
        if process_group and left_running is not None:
            left_running.append(process)
        elif process_group:
            _end_process_group(process)
        else:
            process.kill()
            # Wait for the killed process itself, then close its pipes: waiting on the
            # pipes (a second communicate) would wait until every holder of them closes
            # them, including a child the killed read left behind still sleeping.
            try:
                process.wait()
            except Exception:
                pass
        for pipe in (process.stdin, process.stdout, process.stderr):
            if pipe is None:
                continue
            try:
                pipe.close()
            except Exception:
                pass
        return None
    finally:
        if track:
            _unregister_running_read(process)
    return subprocess.CompletedProcess(command, process.returncode, stdout, stderr)


def run_bd(*args, timeout=None, track=True):
    """Runs the Beads CLI in the current folder and hands back what it answered.

    A read cut off at its timeout hands back a failure with nothing answered, the same
    shape as a refusal, so callers that read JSON report a bd that could not answer.
    A write passes track=False, so a signal stopping the command ends only its reads.
    """
    result = run_bounded(["bd", *args], default_timeout=timeout, track=track)
    if result is None:
        return subprocess.CompletedProcess(["bd", *args], 1, "", "")
    return result


def bd_write(bead, *args):
    """Runs a bd write on the Bead, passing bd's message on.

    bd refuses a mistyped Bead id or a folder with no Beads; that is an ordinary refusal,
    not a crash, so the command ends with a factory: line naming the Bead.
    """
    result = run_bd(*args, track=False)
    if result.returncode != 0:
        sys.stderr.write(result.stderr)
        sys.exit(f"factory: could not write to {bead}: bd {' '.join(args[:2])} failed")


def bd_json(*args, hard_deadline=None, limits=None):
    """Runs the Beads CLI and reads its JSON, or None when it could not answer.

    bd may refuse, or print something other than its JSON on stdout (a warning, say). Both
    are a bd that could not answer, so the caller reports and skips that project. A
    `hard_deadline` already passed answers None without starting the read, and a read the
    hard deadline cuts off is None too (fac-as77.37.4). Given `limits`, the read runs under
    them instead, and one cut off at them is None too and marks the limits.
    """
    result = run_bounded(["bd", *args], hard_deadline=hard_deadline, limits=limits)
    if result is None:
        return None
    if result.returncode != 0:
        sys.stderr.write(result.stderr)
        return None
    try:
        return json.loads(result.stdout)
    except json.JSONDecodeError:
        return None


def archon_json(repo, *args, hard_deadline=None, limits=None):
    """Runs the Archon CLI in the project's folder and reads its JSON, or None.

    Archon answers `workflow attention <run-id>` with ok false when the id names no Run,
    so the caller reads `ok` rather than the exit status; a command that answered plain
    text (an install with no project, say) is not JSON and is None. A `hard_deadline`
    already passed answers None without starting the read, and a read the hard deadline
    cuts off is None too (fac-as77.37.4).
    """
    try:
        result = run_bounded(["archon", *args], hard_deadline=hard_deadline, cwd=repo, limits=limits)
    except OSError as error:
        sys.stderr.write(f"factory: could not run archon: {error}\n")
        return None
    if result is None:
        return None
    try:
        return json.loads(result.stdout)
    except json.JSONDecodeError:
        if result.stderr:
            sys.stderr.write(result.stderr)
        return None


def archon_list(repo, key, *args, hard_deadline=None, limits=None):
    """The list one Archon read answered with, or None when it could not answer.

    Archon puts its lists inside an object, the attention queue's waits under `items` and
    the Runs under `runs`, so the caller names the key. A read that failed, or that answered
    another shape, is None: a caller may treat it as no answer, never as an empty list.
    """
    answer = archon_json(repo, *args, hard_deadline=hard_deadline, limits=limits)
    listed = answer.get(key) if isinstance(answer, dict) else None
    return listed if isinstance(listed, list) else None


def local_date(stamp):
    """An Archon timestamp, such as 2026-11-18T18:51:09.649Z, as a local date and time.

    Archon reports pausedAt in UTC; the list shows when the Human was asked in the same
    local terms as the Asks held on Beads.
    """
    try:
        return datetime.fromisoformat(stamp.replace("Z", "+00:00")).astimezone().strftime("%Y-%m-%d %H:%M")
    except (AttributeError, ValueError):
        return stamp or ""


def text_or_none(value):
    """The value when it is a piece of text, or None when it is not or is empty."""
    return value if isinstance(value, str) and value else None


def run_command(args, cwd):
    """Runs one command, returning its output and no error, or no output and its error."""
    try:
        done = subprocess.run(args, cwd=cwd, capture_output=True, text=True)
    except OSError as failure:
        return None, str(failure)
    if done.returncode != 0:
        return None, (done.stderr or done.stdout).strip() or f"exit status {done.returncode}"
    return done.stdout, None


def run_or_stop(folder, what, args):
    """One command a new project needs. A failure stops the command and names what failed."""
    out, error = run_command(args, folder)
    if error is not None:
        sys.exit(f"factory: could not {what}: {error}")
    return out


def git_at(repo, *args, timeout=None):
    """Runs git in a repo and hands back (exit status, stdout), or (None, '') unreadable.

    Git is cut off at a timeout, where one is given, and then counts as unreadable. Only reads take one, since run_bounded lets a signal end what it runs.
    """
    command = ["git", "-C", repo, *args]
    try:
        if timeout is None:
            done = subprocess.run(command, capture_output=True, text=True)
        else:
            done = run_bounded(command, default_timeout=timeout)
    except OSError:
        return None, ""
    if done is None:
        return None, ""
    return done.returncode, done.stdout.strip()


def object_id(repo, revision):
    """The id of the object a revision names, or '' where it names none."""
    status, found = git_at(repo, "rev-parse", "--verify", "-q", revision)
    return found if status == 0 else ""


def branch_head(repo, branch):
    """The head sha of a branch where the repo names it locally or on origin, or ''."""
    for ref in (f"refs/heads/{branch}", f"refs/remotes/origin/{branch}"):
        head = object_id(repo, ref)
        if head:
            return head
    return ""


def has_branch(repo, branch):
    """True when the repo names the branch locally or on origin."""
    return bool(branch_head(repo, branch))


def is_ancestor(repo, ancestor, descendant):
    """True when ancestor is descendant's history or the same commit, so descendant fast-forwards from it."""
    status, _ = git_at(repo, "merge-base", "--is-ancestor", ancestor, descendant)
    return status == 0


def find_herdr():
    """The herdr command, on PATH or in the person's own bin folder, or None."""
    import shutil  # loaded where it is used, because every factory command would pay for it

    found = shutil.which("herdr")
    if found:
        return found
    local = os.path.join(os.path.expanduser("~"), ".local", "bin", "herdr")
    return local if os.path.isfile(local) and os.access(local, os.X_OK) else None
