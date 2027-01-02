"""Landing an Epic, and moving develop onto main.

    factory land <epic id> [--onto <branch>]
    factory land --promote [--release <version>]

An Epic lands on the project's landing branch (bin/landing-branch says which), or on the branch
named. Before any branch moves, each of these refuses it in one sentence and leaves its approval
unused:

- the final review has not approved this head of the Epic branch, for this destination;
- a question is open on the Epic or on a Bead under it;
- a child stands in the way (factory_core/epic_ready.py), or the Epic branch here and on origin differ;
- the Profile protects the destination.

No question goes to the Human for an Epic: the demos he approved were its pieces. One approval lands
once, so the next landing needs a new review.

The Epic Manager's worktree lands through bin/land, the way the project lands. A landing that does not
apply cleanly to the destination's newest tip is no failure: a factory-resolver Run starts on the Epic
branch, settles the clash and lands the Epic through this command again, and the approval waits. The
same happens when the two join cleanly, each passes the project's check, and the joined tree fails it.
Whether a side passes alone is read from the passes the project's Runs recorded: the final review's for
the Epic's approved head, and any Run's for the destination's tip, whose tree the landing before this
one checked. Only a side with no such record is checked here, after bin/land has left its queue.

After a landing the Epic Bead is closed with the landing as its reason, its tab is closed and its
worktree is removed. Two things are kept: an Epic whose open children all carry `after-landing` stays
open with a comment naming them, and a worktree that holds anything the landing did not take stays and
is named with what it holds. Each of these steps runs even when an earlier one failed, because the
landing has happened. The last line names the landing, the outcome and every step left over, and the
final review's Notice carries that line to the Manager who finishes them. A landing on main goes into
the news. An Epic on develop carries `carried-on-develop` until it reaches main.

`--promote` moves develop onto main, on the Human's marked yes to a landing question on the project's
root Bead, and names the Epics it carries. That yes, too, is good for once, and a refusal leaves it
unused. An answer typed in the person's own words carries no mark: the promotion is then refused,
showing his words and both readings (`factory answer --yes <bead id>` and `--no`), and the Manager
reads those words once as yes or no himself — no program looks for "yes" inside a sentence — or asks
again only where the words are neither a clear yes nor a clear no. A reading so written counts as
the mark here, as everywhere `ask_and_its_answer` is asked. How the two branches move is told at
the top of bin/land, under --promote. Where main holds a
release script, moving it also cuts its release from main and brings the other Mac to it where one
is named, as factory_core/release.py tells it; `--release <version>` names that version instead of
the next minor one.
"""
import glob
import json
import os
import subprocess
import sys
from typing import NamedTuple

from factory_core.reads import bd_json, branch_head, find_herdr, git_at, has_branch, is_ancestor, run_bounded
from factory_core.place import BIN, verb_usage
from factory_core.projects import (
    is_root_bead, main_checkout, project_landing_branch, project_name, root_beads,
)
from factory_core.epics import (
    BeadRecordUnreadable, CARRIED_ON_DEVELOP, LANDING_USED, after_landing_children, bead_record,
    bead_under_epic, close_bead, comment_bead, epic_branch_of, epics_carried, label_bead,
    require_epic_review_approved, require_epic_review_approved_on,
)
from factory_core.epic_ready import ready_to_land
from factory_core.runs import find_archon, going, run_message, waiting
from factory_core import news, plain
from factory_core.managers import label_for
from factory_core.asks import open_ask_beads, open_ask_kind
from factory_core.answers import landing_state
from factory_core.release import cut_and_deliver_release, keep_pending_titles, promotion_release_version, valid_release_version


def require_landing_approved(repo, bead):
    """Ends the command unless the Bead's latest landing Ask is answered with a plain yes, unused.

    This is the promotion gate: `factory land --promote` lands only on the Human's plain
    yes to a landing Ask on the root Bead, as it always has. An Epic's own landing takes
    the epic review's approval instead (require_epic_review_approved, fac-mre8.28).

    Every refusal is one plain sentence naming the state the Ask is in and what lands
    instead: nothing, because a strict gate stays strict (fac-as77.1.5). An approval a
    landing already used refuses too, however it still reads approved: main moves only
    on the Human's word, and a word already spent is not a new one.
    """
    state, answer = landing_state(repo, bead)
    if state == "approved":
        labels = bd_json("-C", repo, "label", "list", bead, "--json")
        if not isinstance(labels, list):
            sys.exit(f"factory: {bead}'s landing Ask could not be read, so nothing was landed.")
        if LANDING_USED in labels:
            sys.exit(
                f"factory: {bead}'s landing Ask was already used to land, so nothing was landed. "
                f"It lands only on a fresh plain yes: factory ask {bead} landing \"<the question>\" "
                "and the Human answers yes again."
            )
        return
    if state == "missing":
        sys.exit(
            f'factory: {bead} has no landing Ask, so nothing was landed. Put the landing to '
            f'the Human first: factory ask {bead} landing "<the question>".'
        )
    if state == "open":
        sys.exit(
            f"factory: {bead}'s landing Ask is still open, so nothing was landed. "
            "It lands only once the Human answers it yes or no in their own words."
        )
    if state == "rejected":
        sys.exit(f"factory: the Human rejected {bead}'s landing ({answer}), so nothing was landed.")
    if state == "other":
        sys.exit(
            f"factory: {bead}'s landing Ask was answered '{answer}', neither a yes nor a no, so nothing was landed. "
            f"Read it as yes or no: factory answer --yes {bead} or factory answer --no {bead}; "
            "ask again only where the words are neither a clear yes nor a clear no."
        )
    sys.exit(f"factory: {bead}'s landing Ask could not be read, so nothing was landed.")


def _protected_target_answer(*args):
    """(yes, warning, reason) for one bin/protected-target ask, under one time limit.

    yes is True or False where it answered, with warning holding any settings warning
    bin/protected-target put on stderr beside its answer ("" where it said none), and
    None where it could not — no answer within the limit included — with reason then
    saying why."""
    try:
        done = run_bounded([os.path.join(BIN, "protected-target"), *args], default_timeout=30)
    except OSError as failure:
        return None, "", str(failure)
    if done is None:
        return None, "", "bin/protected-target did not answer within 30 seconds"
    if done.returncode == 0:
        return True, done.stderr.strip(), ""
    if done.returncode == 1:
        return False, done.stderr.strip(), ""
    return None, "", done.stderr.strip()


def protected_for(project, branch):
    """Whether the Profile's PROTECTED_TARGETS protects branch for project: (protected, reason).

    protected is True or False when bin/protected-target, the one owner of that rule, could
    read the Profile, and None when it could not, with reason saying why. Callers make
    their own one sentence of it, so land and develop share the rule, not the words. A
    settings warning beside an answer is not handed back here: callers proceed on the
    answer, as landings have, on a last good value or the default.
    """
    protected, _warning, reason = _protected_target_answer(project, branch)
    return protected, reason


def named_in_protected_targets(project):
    """Whether the Profile's PROTECTED_TARGETS names project at all: (named, reason).

    named is True or False when bin/protected-target --named, the one owner of that rule,
    could read the Profile, and None when it could not, with reason saying why: a bare
    entry names its repo, as does one naming branches it protects, and a repo with no
    entry is not named. An answer carrying a settings warning counts as could not be
    read here — the value beside a warning is a last good one or a default, never
    taken as the answer, so a caller names its project as skipped instead of acting
    on it in silence. Callers make their own one sentence of it, as protected_for.
    """
    named, warning, reason = _protected_target_answer("--named", project)
    if warning:
        return None, warning
    return named, reason


def require_target_not_protected(repo, onto):
    """Ends the command when the Profile protects the branch --onto names for this repo.

    Whether the Profile's PROTECTED_TARGETS protects the branch is answered by
    bin/protected-target, the one owner of that rule, asked here before bin/land is called
    at all; bin/land's own check stands behind it. This gate keeps factory land's one
    sentence for the refusal.
    """
    project = project_name(repo)
    protected, reason = protected_for(project, onto)
    if protected is None:
        sys.exit(f"factory: bin/protected-target failed while reading PROTECTED_TARGETS: {reason}")
    if protected:
        sys.exit(f"factory: the Profile protects {project}'s {onto}, so nothing was landed onto {onto}.")


def require_no_open_ask(repo, epic):
    """Ends the command while an open Ask waits on the Epic or any Bead under it.

    The label is the Ask's state, read through open_ask_beads so a closed Bead's Ask still counts:
    landing closes the Epic, and an Ask it carried or a child carried must not vanish
    with that close unanswered (bar-kit-ssb.2, 2026-12-13). The refusal names each such
    Bead and its Ask kind, and lands nothing: it runs before any branch moves and before
    the epic review's approval is spent, so the same approval lands the Epic once the
    Manager settles each Ask (fac-as77.34.1). A read that cannot answer refuses too (a chain
    bd cannot read, or a waiting entry naming no Bead), the way the approval gate refuses
    rather than guess (fac-as77.34.2).
    """
    listed = open_ask_beads(repo)
    if listed is None:
        sys.exit(f"factory: {epic}'s open Asks could not be read, so nothing was landed.")
    waiting = []
    for bead in listed:
        bead_id = bead.get("id") if isinstance(bead, dict) else None
        if not isinstance(bead_id, str) or not bead_id:
            sys.exit(
                f"factory: {epic}'s waiting-on-human list holds an entry naming no Bead ({bead!r}), "
                "so whether an open Ask sits under the Epic could not be read and nothing was landed. "
                "The epic review's approval is unused."
            )
        try:
            under_epic = bead_under_epic(repo, bead_id, epic)
        except BeadRecordUnreadable as failure:
            sys.exit(
                f"factory: {bead_id} carries an open Ask, but whether it sits under {epic} could not be read "
                f"({failure}), so nothing was landed. The epic review's approval is unused."
            )
        if not under_epic:
            continue
        kind = open_ask_kind(repo, bead_id)
        waiting.append(f"{bead_id} ({kind} Ask)" if kind else bead_id)
    if waiting:
        sys.exit(
            f"factory: {epic} cannot land while an open Ask waits on it or a Bead under it: "
            f"{', '.join(waiting)}, so nothing was landed. Settle each open Ask first "
            '(factory answer <Bead> "<your answer>"), then land again on the same approval.'
        )


def require_epic_ready(repo, epic):
    """Ends the command unless factory_core.epic_ready passes for the Epic.

    The check is the one `bin/epic-ready` answers for an Epic Manager
    before its ready-to-land Notice, so the Manager's word and this landing
    cannot disagree about whether anything under the Epic still blocks closing
    it. It runs before any git command moves a branch and before the epic
    review's approval is spent: a failure prints the check's own lines naming
    each blocking child by id, title and status — or its one sentence when the
    Epic branch's local and origin tips differ, or its one sentence saying origin
    could not be fetched when its fetch from origin fails — and leaves the approval
    unused, so the same approval lands the Epic once those children are settled and
    the two tips match again (fac-as77.70.1, fac-as77.75, fac-as77.75.2).
    """
    if ready_to_land(repo, epic):
        return
    sys.exit(
        f"factory: {epic} is not ready to land, so nothing was landed. "
        "The epic review's approval is unused."
    )


def land_main_checkout():
    """The main checkout of the project factory land runs in, or the command ends."""
    try:
        top = subprocess.run(
            ["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True
        )
    except OSError:
        top = None
    if top is None or top.returncode != 0 or not top.stdout.strip():
        sys.exit("factory: land runs in a project, and this folder is not in a git repo, so nothing was landed")
    return main_checkout(top.stdout.strip())


# What bin/land exits with where the commits do not apply cleanly, where the check ran
# on the joined tree and failed, and where either a push's destination could not be
# read back from origin or a pull request's merge could not be checked at its commit,
# so whether the work landed could not be checked.
LAND_CLASH_STATUS = 76
LAND_CHECK_FAILED_STATUS = 77
LAND_COULD_NOT_BE_CHECKED_STATUS = 78


class Landing(NamedTuple):
    """How bin/land ended: its exit status, its own line on the landing, the steps it left, and its artifacts folder."""

    status: int
    note: str
    left_steps: list
    folder: str


def run_bin_land(worktree, base, arguments, extra=(), title=""):
    """Lands the worktree's branch on the base through bin/land, the project's way.

    The landing runs as bin/land's own caller, not as a Run: no Run id rides along, and
    the Bead the pull request or commit names is the one in the arguments. `--factory-land`
    says so to bin/land explicitly, so a real Run that lacks a workflow id keeps the
    refusal a pull-request landing owes it (fac-as77.1.5). bin/land reads
    the landing in force from the project's main checkout itself, so a copy the caller's
    shell carries decides nothing. bin/land leaves how a landing ended in
    one line in `$ARTIFACTS_DIR/landing`, the note a Run's last node reads back. When the
    caller names an artifacts folder that stands — the epic review's landing node,
    in its Run — bin/land is given that folder itself as its artifacts folder, so
    the squash check's whole output (`squash-check-output`, fac-as77.67.1) stands
    in the Run's artifacts at the path bin/land's refusal names, instead of in a
    folder of this command's own that this command then removed with the file
    still named in it. A caller naming no folder that stands, as a hand run does,
    gets a folder of this command's own for the note, removed once the landing
    ends — except that a refused landing which
    left a check's whole output there (`squash-check-output`, which every landing's
    check leaves) keeps that folder standing, at the path the refusal
    names, for the caller to read the failure from (fac-as77.67.2). This returns a
    Landing: that line — the merged pull request or the squash — with an empty note
    where bin/land refused, since nothing reads a refused landing's line off this
    result (a refusal that could not be checked is told apart by its status 78) —
    and the steps bin/land itself left after the landing
    (the merged branch left on origin when deleting it was refused, in bin/land's own
    sentence with git's reason).
    Its output is passed through to this
    command's own, so a caller reads the landing as bin/land told it.
    The note is the wording a Run's Bead record and an
    Epic's close reason share, read from the place bin/land writes it for a
    reader, not scraped from what it prints for a person. A caller that names a
    passed full check's record in `FULL_CHECK_PASSED_FILE` — the epic review's
    landing node, naming the pass its checks node recorded in that Run's
    artifacts — has the record placed into the folder given to bin/land by
    bin/full-check-record, the one holder of the record's name and format, unless
    that folder is already the record's own, so its squash check skips exactly as
    a Run's own landing does (fac-as77.44.3, fac-as77.44.5, fac-as77.67.2). A
    caller naming `title` titles the landing itself with it — an Epic's pull
    request and squash commit, as `land_epic` passes the Epic's own title — which
    bin/land reads as --title; no title leaves bin/land's own naming as it was,
    as a promotion's landing does (fac-as77.70.1).
    """
    import shutil  # loaded where it is used, because every factory command would pay for it
    import tempfile

    env = dict(os.environ)
    env.pop("WORKFLOW_ID", None)
    env["ARGUMENTS"] = arguments
    caller_artifacts = env.get("ARTIFACTS_DIR", "")
    if caller_artifacts:
        # Made absolute against this command's folder, since bin/land runs in the
        # worktree, where a caller's relative folder would name another place.
        caller_artifacts = os.path.abspath(caller_artifacts)
    own_folder = not (caller_artifacts and os.path.isdir(caller_artifacts))
    landing_artifacts_dir = tempfile.mkdtemp(prefix="factory-land-") if own_folder else caller_artifacts
    env["ARTIFACTS_DIR"] = landing_artifacts_dir
    # The caller's pass record, when one is named, is placed into bin/land's folder
    # by bin/full-check-record, the one holder of the record's name, rather than
    # bin/land learning a second place to look for it; the name itself does not ride
    # along. A record already standing in that folder, as the epic review's is when
    # the folder is the Run's own, needs no placing. A record that cannot be read
    # places nothing, and bin/land then checks the squash as it always did.
    passed_record = env.pop("FULL_CHECK_PASSED_FILE", "")
    if passed_record:
        destination = ""
        try:
            path_result = subprocess.run(
                [os.path.join(BIN, "full-check-record"), "path", landing_artifacts_dir],
                capture_output=True, text=True, timeout=10,
            )
            destination = path_result.stdout.strip()
        except (OSError, subprocess.TimeoutExpired):
            pass
        if not destination or os.path.realpath(destination) != os.path.realpath(passed_record):
            try:
                subprocess.run(
                    [os.path.join(BIN, "full-check-record"), "place", passed_record, landing_artifacts_dir],
                    capture_output=True, timeout=10,
                )
            except (OSError, subprocess.TimeoutExpired):
                pass
    land_args = [os.path.join(BIN, "land"), "--factory-land", "--base", base, *extra]
    if title:
        land_args += ["--title", title]
    refused = False
    try:
        # Captured so the steps bin/land left after the landing can ride into
        # `factory land`'s last line; passed through below, so the caller still
        # reads the landing as bin/land told it (fac-as77.77).
        # errors="replace", because bin/land prints a failing check's own output, which
        # can hold bytes that are not UTF-8: decoding them strictly would crash here,
        # before the refusal is recorded, and the finally below would then delete the
        # folder holding squash-check-output that the refusal keeps (fac-as77.77.2).
        done = subprocess.run(
            land_args,
            cwd=worktree,
            env=env,
            capture_output=True,
            text=True,
            errors="replace",
        )
        sys.stdout.write(done.stdout or "")
        sys.stdout.flush()
        sys.stderr.write(done.stderr or "")
        left_steps = []
        for line in (done.stdout or "").splitlines():
            if line.startswith("The merged branch ") and " was left on origin because deleting it failed" in line:
                sentence = line.rstrip().rstrip(".")
                left_steps.append(sentence[:1].lower() + sentence[1:])
        if done.returncode != 0:
            refused = True
            return Landing(done.returncode, "", [], landing_artifacts_dir)
        try:
            with open(os.path.join(landing_artifacts_dir, "landing")) as note:
                return Landing(0, note.read().strip(), left_steps, landing_artifacts_dir)
        except OSError:
            return Landing(0, "", left_steps, landing_artifacts_dir)
    finally:
        # The refusal named the file holding the check's whole output, so the folder
        # holding it must outlast the refusal.
        kept_for_check_output = refused and os.path.isfile(os.path.join(landing_artifacts_dir, "squash-check-output"))
        if own_folder and not kept_for_check_output:
            shutil.rmtree(landing_artifacts_dir, ignore_errors=True)


def first_line(path):
    """A note's first line, or "" where there is none."""
    try:
        with open(path, encoding="utf8") as note:
            return note.readline().strip()
    except OSError:
        return ""


def recorded_pass(main, commit, folder, check, approved=False):
    """Whether a Run of this project recorded that the commit passed the check.

    The records stand in the Runs' artifacts folders, which are the ones beside `folder` when a Run is
    landing. A landing by hand has a folder of its own and reads none. The pass is on the commit's own
    tree, or, for an `approved` head, the one its final review recorded on the tree it joined, in the
    Run whose `approved` note names that head. The approval's label alone would not do, because a review
    may have been given a narrower check. A record that could not be read counts as no pass, so its side
    is checked again.
    """
    if os.path.realpath(folder) != os.path.realpath(os.environ.get("ARTIFACTS_DIR") or os.devnull):
        return False

    def record_says(*question):
        answer = run_bounded([os.path.join(BIN, "full-check-record"), *question], default_timeout=30)
        return answer is not None and answer.returncode == 0

    _, tree = git_at(main, "rev-parse", f"{commit}^{{tree}}")
    runs = os.path.join(glob.escape(os.path.dirname(os.path.realpath(folder))), "*")
    for run in glob.glob(runs):
        if record_says("matches", run, tree, check):
            return True
        if approved and first_line(os.path.join(run, "approved")) == commit and record_says("ran", run, check):
            return True
    return False


def passes_alone(main, commit, label, check, env):
    """Runs the check on one side by itself, in a worktree of its own."""
    import shutil
    import tempfile

    tmp = tempfile.mkdtemp(prefix="factory-land-side-")
    tree = os.path.join(tmp, "tree")
    try:
        if git_at(main, "worktree", "add", "-q", "--detach", tree, commit)[0] != 0:
            sys.exit(f"factory: no worktree could stand on {commit} to check it by itself, so nothing was landed")
        done = subprocess.run(
            [os.path.join(BIN, "full-check"), label, check], cwd=tree, env=env,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace",
        )
        if done.returncode != 0:
            sys.stderr.write(done.stdout)
        return done.returncode == 0
    finally:
        remove_worktree(main, tree)
        shutil.rmtree(tmp, ignore_errors=True)


def failing_side(main, branch, head, target, folder):
    """The side that does not pass the check by itself, in words, or "" where only the two joined fail."""
    tip = first_line(os.path.join(folder, "failed-check-base"))
    epic_side = f"{branch} at {head}"
    # An Epic that already holds the tip is the joined tree, which has just failed.
    if is_ancestor(main, tip, head):
        return epic_side
    check = os.environ["FACTORY_CHECK"]
    # Each side is judged as what it changed since the two went apart.
    _, forked = git_at(main, "merge-base", tip, head)
    env = {**os.environ, "ARTIFACTS_DIR": folder, "FACTORY_BASE_BRANCH": target, "FACTORY_BASE_COMMIT": forked}
    for side, commit, label, approved in (
        (epic_side, head, "epic side check", True),
        (f"{target} at {tip}", tip, "destination side check", False),
    ):
        if not recorded_pass(main, commit, folder, check, approved) and not passes_alone(main, commit, label, check, env):
            return side
    return ""


def start_resolver(main, epic, branch, target, pane, follows=""):
    """Starts the factory-resolver Workflow on an Epic that does not fit its destination.

    The resolver merges the destination's latest tip into the Epic branch, resolves
    the clash and, on its review's approval, moves the Epic's approval to the resolved
    head and lands the Epic through this command again (fac-as77.92.2). It starts from
    the Epic branch against that destination, named the way an
    epic review starts, with the Epic Manager's pane and the Epic id as the Run's
    message, so bin/finish can compose its Notice. True only when Archon accepted the
    start or queued it; a start Archon refuses, or no Archon to ask, is False, and the
    caller reports the landing's own refusal instead of a start that never happened.

    With `follows` named, the start is the other kind (fac-as77.92.10): no Epic branch
    exists yet, because the landing branch `branch` follows `follows` and the two
    clash before a new Epic can be cut from the landing branch. The Run is cut from
    `origin/<branch>`, the landing branch as origin has it, so no local copy of it
    need stand or be current, and the `follows` input names the branch to merge into
    it. The resolver then asks for no Epic branch and no Epic approval; it lands the
    merged landing branch, and the Epic opens after it.
    """
    archon = find_archon()
    if not archon:
        return False
    message = run_message(pane, epic)
    arguments = [
        archon, "workflow", "run", "factory-resolver",
        "--from", f"origin/{branch}" if follows else branch, "--base", target,
    ]
    if follows:
        arguments += ["--input", f"follows={follows}"]
    arguments += ["--detach", message]
    try:
        done = subprocess.run(arguments, cwd=main, capture_output=True, text=True)
    except OSError:
        return False
    return done.returncode == 0


def resolver_under_way(project, follows):
    """Whether a landing-follows factory-resolver Run is already going or waiting to start.

    This clash belongs to the project's landing branch, not to any one Epic: a second
    em for another unopened Epic of the same project must start no second resolver on
    it, while an ordinary resolver for an already approved Epic (no `follows` input)
    settling that Epic against the landing branch is a different start and never
    counts here. A waiting start whose project is not known counts, because a second
    resolver costs more than a wait. None when Archon could not say which Runs go; a Mac
    with no Archon has none, so there it is False.
    """
    if any(
        entry["workflow"] == "factory-resolver" and entry["follows"] == follows and entry["project"] in ("", project)
        for entry in waiting()
    ):
        return True
    if not find_archon():
        return False
    found = going()
    if found is None:
        return None
    return any(run.workflow == "factory-resolver" and run.project == project and run.follows == follows for run in found)


def close_epic_tab(main, epic):
    """Closes the Epic's whole tab through herdr, or says plainly why it did not.

    The tab is the one whose panes carry the Epic Manager's or the Epic Owner's name, found in the one
    `herdr pane list` its launcher reads panes from: closing that tab closes both
    panes with it, so neither Manager is left standing over a landed Epic
    (fac-as77.81.6). Each distinct tab those panes name is closed once; a pane
    herdr named no tab for is closed itself. A tab already gone is no failure:
    the Epic has landed either way, and the line says so. Returns True when every tab
    or pane that stood was closed or was already gone, and False when no herdr was
    found, herdr's pane list could not be read, or herdr refused a close, so the
    caller names closing the tab as a step left (fac-as77.77.2). A pane list that
    cannot be read is not a tab already gone: herdr may hold the tab open still, so
    it is a failure like a refused close, never evidence the tab stands closed.
    """
    em_pane = label_for(main, epic)
    eo_pane = label_for(main, epic, "eo")
    wanted = [pane for pane in (em_pane, eo_pane) if pane]
    pane_names = ", ".join(wanted) or f"none bin/pm-pane could name for {epic}"
    herdr = find_herdr()
    if not herdr:
        print(f"factory: no herdr was found, so the Epic's tab ({pane_names}) was not closed.")
        return False
    panes = None
    try:
        listed = subprocess.run([herdr, "pane", "list"], capture_output=True, text=True)
        if listed.returncode == 0:
            data = json.loads(listed.stdout)
            result = data.get("result") if isinstance(data, dict) else None
            listed_panes = result.get("panes") if isinstance(result, dict) else None
            if not isinstance(listed_panes, list):
                listed_panes = data.get("panes") if isinstance(data, dict) else None
            if isinstance(listed_panes, list):
                panes = listed_panes
    except (OSError, ValueError):
        panes = None
    if panes is None:
        print(f"factory: herdr's pane list could not be read, so the Epic's tab ({pane_names}) was not closed.")
        return False
    found = {}
    for entry in panes:
        label = entry.get("label") if isinstance(entry, dict) else None
        if label in wanted and label not in found:
            found[label] = entry
    if not found:
        named = " or ".join(pane for pane in (eo_pane, em_pane) if pane) or f"for {epic} that bin/pm-pane could name"
        print(f"factory: no running Epic Owner or Epic Manager pane named {named}, so no tab was closed.")
        return True

    def close_one(kind, target, names):
        """Closes one pane or tab through herdr, saying plainly whether it closed."""
        try:
            closed = subprocess.run([herdr, kind, "close", str(target)], capture_output=True, text=True)
        except OSError:
            closed = None
        if closed is not None and closed.returncode == 0:
            print(f"factory: closed the Epic's {kind} {target} ({names}).")
            return True
        print(f"factory: closing the Epic's {kind} {target} ({names}) failed, so the {kind} stands open.")
        return False

    closed_all = True
    # A pane herdr named no tab for closes itself, before any tab close below, so
    # each pane that stands is closed once and no closed tab is asked to close it again.
    for label in wanted:
        entry = found.get(label)
        if entry is None or entry.get("tab_id"):
            continue
        pane_id = entry.get("pane_id")
        if not pane_id:
            print(f"factory: closing the Epic's pane ({label}) failed, so the pane stands open.")
            closed_all = False
            continue
        if not close_one("pane", pane_id, label):
            closed_all = False
    tabs = {}
    for label in wanted:
        entry = found.get(label)
        tab = entry.get("tab_id") if entry else None
        if tab:
            tabs.setdefault(tab, []).append(label)
    for tab, labels in tabs.items():
        if not close_one("tab", tab, ", ".join(labels)):
            closed_all = False
    return closed_all


def unsaved_files_in(worktree):
    """What a worktree holds that no landing took: its uncommitted and untracked files, each named plainly.

    The short script `git status --porcelain` in its strict `-z` form, the same reading
    bin/worktrees makes: one record per entry, a rename's second record (its old path)
    skipped. A worktree git cannot read holds what cannot be named, so it is reported
    as holding unsaved work rather than being called clean (fac-as77.71.2).
    """
    try:
        done = subprocess.run(
            ["git", "-C", worktree, "status", "--porcelain=v1", "-z", "--untracked-files=all"],
            capture_output=True,
            text=True,
        )
    except OSError:
        done = None
    if done is None or done.returncode != 0:
        return ["unsaved work git could not read"]
    unsaved_files = []
    skip_rename_old_path = False
    for record in done.stdout.split("\0"):
        if not record:
            continue
        if skip_rename_old_path:
            skip_rename_old_path = False
            continue
        code, path = record[:2], record[3:]
        if code == "??":
            unsaved_files.append(f"untracked file {path}")
        else:
            unsaved_files.append(f"uncommitted change to {path}")
        if "R" in code or "C" in code:
            skip_rename_old_path = True
    return unsaved_files


def commits_origin_does_not_have(worktree):
    """The commits on a worktree's branch that origin does not have, each named by its subject.

    Read before the landing runs: a pull-request landing pushes the branch to origin
    and then deletes it there, so read afterwards every landed commit would look
    unpushed and a clean worktree would be kept for work the landing just took
    (fac-as77.71.2). A branch git cannot read is reported as holding a commit, so
    the worktree is kept rather than called clean.
    """
    status, listed = git_at(worktree, "log", "--format=%s", "HEAD", "--not", "--remotes=origin")
    if status != 0:
        return ["a commit origin does not have that git could not read"]
    return [f"commit origin does not have: {subject}" for subject in listed.splitlines() if subject]


def remove_worktree(main, worktree):
    """Removes a worktree from the repo listing it, leaving the branch itself standing."""
    import shutil

    status, _ = git_at(main, "worktree", "remove", "--force", worktree)
    if status != 0 or os.path.exists(worktree):
        shutil.rmtree(worktree, ignore_errors=True)
        git_at(main, "worktree", "prune")
    return not os.path.exists(worktree)


def print_landing_line(summary, left_steps):
    """Prints a landing's last line, naming every step left after it.

    `factory land`'s last line is the one the epic review's land-epic node keeps
    for bin/finish, so a step the landing could not finish is named here, in
    that line and with the landing's reason and outcome, as left for the
    Manager that started the review -- and never turns a landing that happened
    into a failed command (fac-as77.77).
    """
    if left_steps:
        steps_word = "that step is" if len(left_steps) == 1 else "those steps are"
        summary += f", but {'; '.join(left_steps)}, so {steps_word} left for the Manager that started the review"
    print(summary + ".")


def land_epic(epic, onto=None):
    """`factory land <epic id>`: see the top of this module."""
    main = land_main_checkout()
    project = project_name(main)
    bead = bead_record(main, epic)
    if bead is None:
        sys.exit(f"factory: {epic} is not a Bead bd can show in {project}, so nothing was landed")
    if is_root_bead(bead):
        sys.exit(
            f"factory: {epic} is the root Bead of {project}, not an Epic to land. "
            "Move develop onto main with factory land --promote once its landing Ask is approved."
        )
    branch = epic_branch_of(bead)
    if not branch:
        sys.exit(
            f"factory: {epic} names no Epic branch, so nothing was landed. "
            f"Open its Epic Manager first: em {epic}."
        )
    # Before any git command moves a branch and before the epic review's approval is
    # spent: an open Ask on the Epic or a Bead under it refuses the landing, so the
    # Manager settles the question first (fac-as77.34.1).
    require_no_open_ask(main, epic)
    # Before any git command moves a branch and before the epic review's approval is
    # spent: the ready check refuses an Epic with a child still in the way, naming
    # each one, so a landing never half happens at the Epic's close (fac-as77.70.1).
    require_epic_ready(main, epic)
    git_at(main, "fetch", "-q", "origin")
    target = onto or project_landing_branch(main)
    # The approval gate reads the branch's head where the repo names it, before the
    # Epic Manager's worktree is consulted: a landing that already happened removed
    # that worktree, and the refusal for landing again on the spent approval must
    # still name the approval, not the missing worktree.
    head = branch_head(main, branch)
    if not head:
        sys.exit(f"factory: {epic}'s Epic branch {branch} could not be read, so nothing was landed.")
    if onto:
        require_epic_review_approved_on(epic, bead, head, onto)
        require_target_not_protected(main, onto)
    else:
        require_epic_review_approved(epic, bead, head)
    worktree = os.path.join(
        os.path.expanduser("~"), ".local", "share", "factory", "epics", project, epic
    )
    if not os.path.exists(os.path.join(worktree, ".git")):
        sys.exit(
            f"factory: approval is recorded, but {epic}'s Epic Manager worktree is gone at "
            f"{worktree}, so its branch {branch} cannot land from it and nothing was landed"
        )
    _, worktree_branch = git_at(worktree, "branch", "--show-current")
    if worktree_branch != branch:
        sys.exit(
            f"factory: {epic}'s worktree at {worktree} stands on {worktree_branch or 'no branch'}, "
            f"not its Epic branch {branch}, so nothing was landed"
        )
    # The landing is titled after the Epic itself, with the Run landing it where
    # the epic review's Run is the caller naming itself through WORKFLOW_ID, and
    # by factory land where a person runs this command: a Bead's own landing
    # keeps its title, because it passes no title here (fac-as77.70.1).
    epic_title = str(bead.get("title") or "").strip()
    run_id = os.environ.get("WORKFLOW_ID", "").strip()
    landing_title = ""
    if epic_title:
        landed_by = f"Archon Run {run_id}" if run_id else "factory land"
        landing_title = f"Epic {epic}: {epic_title}, landed by {landed_by}"
    # Read now, before bin/land moves origin's refs, and used after the landing
    # below: commits origin does not have then (fac-as77.71.2).
    unpushed = commits_origin_does_not_have(worktree)
    # The Run message bin/land reads the Bead from names the Epic Manager's pane before
    # the Epic; where bin/pm-pane names no pane it is the Epic alone.
    epic_manager_pane = label_for(main, epic)
    landing = run_bin_land(
        worktree, target, run_message(epic_manager_pane, epic), title=landing_title
    )
    if landing.status != 0:
        # A landing that does not apply cleanly to the destination's latest tip — the
        # squash landing's refusal, or the pull-request landing's same one for the
        # merge it tests before pushing or again after GitHub refuses it — is a
        # clash for the resolver agent, not a landing that failed: the resolver merges
        # that tip into the Epic branch and settles it, so no Epic Manager stops and no
        # person merges by hand. The approval stands unused and the Epic stays open
        # here; the resolver's approval moves it to the resolved head when it lands
        # the Epic through this command again (fac-as77.92.2). Two sides that pass the
        # check apart and fail it joined are the same case; the comment tells the resolver
        # which failure to settle. A start Archon refused falls through to the landing's
        # own refusal below.
        misfit = ""
        if landing.status == LAND_CLASH_STATUS:
            misfit = "did not apply cleanly"
        elif landing.status == LAND_CHECK_FAILED_STATUS:
            side = failing_side(main, branch, head, target, landing.folder)
            if side:
                sys.exit(f"factory: the check does not pass on {side} by itself, so nothing was landed")
            misfit = "failed the check, which each of the two passes by itself"
            comment_bead(main, epic, (
                f"factory land joined {branch} at {head} with {target} and the full check failed, though each "
                "of the two passes it by itself. The failing check's whole output is saved at "
                f"{os.path.join(landing.folder, 'squash-check-output')}"
            ))
        if misfit and start_resolver(main, epic, branch, target, epic_manager_pane):
            print(
                f"factory: {epic}'s branch onto {target} {misfit}, so factory land started "
                f"the factory-resolver Workflow on {branch} against {target}; the Epic stays open with "
                "its approval unused, and nothing was landed"
            )
            return
        if landing.status == LAND_COULD_NOT_BE_CHECKED_STATUS:
            # bin/land could not prove whether its push arrived or its pull
            # request merged, and has already said so in its own sentence above:
            # this command adding that nothing was landed would say what neither
            # knows (fac-as77.177.2, fac-as77.177.3).
            sys.exit(1)
        sys.exit(f"factory: bin/land refused to land {epic}'s branch {branch} on {target}, so nothing was landed")
    # The landing happened, so every step below runs even when an earlier one fails: a
    # failure is named in the last line as a step left for the Manager that started the review, and never
    # turns a landing that happened into a failed command, because the approval is already
    # spent and a retry would land the Epic twice. That last line is the one the epic
    # review's land-epic node keeps for bin/finish, so it carries every step left --
    # bin/land's own first (the merged branch left on origin), then these -- with the
    # landing's reason and the outcome (fac-as77.77).
    left_steps = list(landing.left_steps)
    # The approval is spent: mark it used on the Epic, and where it landed on develop,
    # record that develop carries the Epic until a promotion.
    if not label_bead(main, epic, LANDING_USED):
        left_steps.append(f"marking {epic}'s epic review approval used failed")
    if target == "develop" and not label_bead(main, epic, CARRIED_ON_DEVELOP):
        left_steps.append(f"marking {epic} carried-on-develop failed")
    # ...and the Epic itself is done: close it with the landing as its reason, the pull
    # request or the squash bin/land named.
    # A landing bin/land did not name still closes it, naming where it landed.
    reason = landing.note or f"landed on {target} by factory land"
    # An Epic whose every open child waits only for its after-landing steps cannot be
    # closed by this landing: bd refuses to close a parent while a child stands open,
    # and stopping there left the tab and worktree for a hand removal (fac-mre8.49).
    # The landing leaves such an Epic open with a comment naming the children it waits
    # on, and finishes the rest the same way, so the Manager that started the review
    # closes the Epic once those steps are done. Any other open child keeps the close
    # below, and bd's refusal where it must.
    waiting = after_landing_children(main, epic)
    waiting_names = ", ".join(waiting) if waiting else ""
    if waiting:
        comment = (
            f"factory land landed {epic} on {target} ({reason}), and left the Epic open "
            f"for its after-landing steps: it waits on {waiting_names}, each carrying the "
            "after-landing label."
        )
        if not comment_bead(main, epic, comment):
            left_steps.append(
                f"commenting the Epic Bead {epic} to name the after-landing children it waits on failed"
            )
        outcome = (
            f"left the Epic Bead open waiting on {waiting_names} "
            "for its after-landing steps"
        )
    elif not close_bead(main, epic, reason):
        left_steps.append(f"closing the Epic Bead {epic} failed")
        outcome = f"left the Epic Bead {epic} open"
    else:
        outcome = "closed the Epic Bead"
    if not close_epic_tab(main, epic):
        left_steps.append("closing the Epic's tab failed")
    # The landing took the Epic branch as landed; anything still only in this worktree
    # must not be deleted with it: the worktree stands and the landing's one sentence
    # names it and what it holds, for a person or a Manager to look before removing it
    # (fac-as77.71.2). A clean worktree is removed as before; one git cannot remove is
    # kept and named below as a step left (fac-as77.77).
    unsaved_work = unsaved_files_in(worktree) + unpushed
    if unsaved_work:
        worktree_part = f"kept its worktree at {worktree}, which holds {', '.join(unsaved_work)}"
    elif not remove_worktree(main, worktree):
        left_steps.append(f"removing its worktree at {worktree} failed")
        worktree_part = f"kept its worktree at {worktree}"
    else:
        worktree_part = f"removed its worktree at {worktree}"
    if target == "main":
        landed_text = f"Work reached main in {project}: {epic} landed on main ({reason})"
        # His version is made here, where the news is written, with the landed Epic's
        # Spec as its background: the feed keeps the text as written, and a failing
        # rewriter still tells the landing.
        plain.reword_text(landed_text, "news-landed", repo=main, background_beads=[epic])
        news.happened(news.LANDED, project, landed_text)
    summary = (
        f"factory: landed {epic} on {target} ({reason}), {outcome}, "
        f"and {worktree_part}"
    )
    print_landing_line(summary, left_steps)


def branch_worktree(main, branch):
    """A worktree standing on the branch, made fresh where none stands.

    Returns (folder, made_here): a folder a test or the caller already had standing on
    the branch is used as it stands, and one made here is the caller's to remove. A
    branch standing nowhere is first brought current with origin, then checked out in
    a temporary worktree, because bin/land lands the branch it runs on.
    """
    import shutil
    import tempfile

    status, listed = git_at(main, "worktree", "list", "--porcelain")
    folder = ""
    if status == 0:
        for line in listed.splitlines():
            if line.startswith("worktree "):
                folder = line[len("worktree ") :]
            elif line == f"branch refs/heads/{branch}" and folder:
                return folder, False
    git_at(main, "fetch", "-q", "origin")
    origin_status, _ = git_at(main, "rev-parse", "--verify", "-q", f"refs/remotes/origin/{branch}")
    if origin_status == 0:
        local_status, _ = git_at(main, "rev-parse", "--verify", "-q", f"refs/heads/{branch}")
        if local_status == 0:
            git_at(main, "branch", "-f", branch, f"origin/{branch}")
        else:
            git_at(main, "branch", branch, f"origin/{branch}")
    tmp = tempfile.mkdtemp(prefix="factory-promote-")
    made = os.path.join(tmp, "tree")
    status, _ = git_at(main, "worktree", "add", "-q", made, branch)
    if status != 0:
        shutil.rmtree(tmp, ignore_errors=True)
        sys.exit(f"factory: no worktree could stand on {branch} to promote it, so nothing was landed")
    return made, True


def land_promote(release_version=""):
    """Moves develop onto main after the root Bead's landing Ask is approved.

    The Epics develop carries are named first, so the Human's approval and this
    command's record say what main gains. The promotion lands through bin/land's
    --promote from a worktree on develop, and develop itself stays standing
    (fac-as77.1.5). Its last line names the landing's reason, the outcome and every
    step left, as land_epic's last line does (fac-as77.77). bin/land has already
    said why it refused, so this command adds no sentence of its own, and the
    approval is marked used only after a move that happened. The release comes last
    (factory_core/release.py): a failure there is a step left in the last line, never
    a move unhappened.
    """
    import shutil

    main = land_main_checkout()
    project = project_name(main)
    if not has_branch(main, "develop"):
        sys.exit(f"factory: {project} has no develop branch, so there is nothing to promote onto main")
    roots = root_beads(main)
    if not roots:
        sys.exit(f"factory: {project} has no root Bead, so no promotion landing Ask can be approved and nothing was landed")
    root_id = str(roots[0].get("id", ""))
    require_landing_approved(main, root_id)
    git_at(main, "fetch", "-q", "origin")
    carried = epics_carried(main)
    if carried:
        print("factory: develop carries these Epics onto main:")
        for epic_id, title in carried:
            print(f"- {epic_id} {title}" if title else f"- {epic_id}")
    else:
        print("factory: develop carries no landed Epic onto main.")
    # Both before main moves: a version that cannot be cut ends the command with the yes unused,
    # and `factory release` finds the titles even where the push stood but could not be read back.
    version = promotion_release_version(main, release_version)
    titles = keep_pending_titles(main, [title for _epic_id, title in carried]) if version else []
    worktree, made_here = branch_worktree(main, "develop")
    try:
        pm_pane = label_for(main)
        landing = run_bin_land(
            worktree, "main", run_message(pm_pane, root_id), ("--promote",)
        )
    finally:
        if made_here:
            remove_worktree(main, worktree)
            shutil.rmtree(os.path.dirname(worktree), ignore_errors=True)
    if landing.status != 0:
        sys.exit(1)
    # The promotion happened, so its approval is spent, and the Epics it carried are
    # main's now: take their carried-on-develop labels off (fac-as77.1.5). As after an
    # Epic's landing, each of these steps runs even when an earlier one fails, and a
    # failure is named in the last line as left rather than failing a promotion that
    # already happened (fac-as77.77).
    left_steps = list(landing.left_steps)
    if not label_bead(main, root_id, LANDING_USED):
        left_steps.append(f"marking {root_id}'s promotion approval used failed")
    for epic_id, _title in carried:
        if not label_bead(main, epic_id, CARRIED_ON_DEVELOP, "remove"):
            left_steps.append(f"taking {epic_id}'s carried-on-develop label off failed")
    carried_part = f" carrying {', '.join(epic_id for epic_id, _title in carried)}" if carried else ""
    landed_text = (
        f"Work reached main in {project}: develop promoted onto main{carried_part} "
        f"({landing.note or 'promoted by factory land --promote'})"
    )
    # His version is made here, where the news is written, with every carried Epic's
    # Spec as its background: the feed keeps the text as written, and a failing
    # rewriter still tells the promotion.
    plain.reword_text(
        landed_text, "news-landed", repo=main,
        background_beads=[epic_id for epic_id, _title in carried if epic_id],
    )
    news.happened(news.LANDED, project, landed_text)
    # After the labels, so a release that fails leaves neither the yes unused nor an Epic marked.
    clause, release_left = cut_and_deliver_release(main, version, titles) if version else ("", [])
    left_steps.extend(release_left)
    release_part = f" and {clause}" if clause else ""
    reason_part = f" ({landing.note})" if landing.note else ""
    summary = f"factory: promoted develop onto main for {project}{reason_part}{carried_part}{release_part}"
    print_landing_line(summary, left_steps)


def land(argv):
    """Lands an approved Epic, on --onto's branch where one is named, or promotes with --promote."""
    promote = False
    epic = None
    onto = None
    release_version = None
    index = 0
    while index < len(argv):
        arg = argv[index]
        if arg == "--promote":
            promote = True
        elif arg == "--release" or arg.startswith("--release="):
            if release_version is not None:
                sys.exit(f"factory: land names one --release version at most\n{verb_usage('land')}")
            if arg == "--release":
                if index + 1 >= len(argv) or not argv[index + 1]:
                    sys.exit(f"factory: land --release needs a version\n{verb_usage('land')}")
                release_version = argv[index + 1]
                index += 1
            else:
                release_version = arg[len("--release="):]
                if not release_version:
                    sys.exit(f"factory: land --release needs a version\n{verb_usage('land')}")
            # The version names a tag and a release file, so it is one word like 0.16.0
            # and never a flag: a leading dash is refused here, before anything moves.
            if not valid_release_version(release_version):
                sys.exit(f"factory: land --release '{release_version}' is not a version\n{verb_usage('land')}")
        elif arg == "--onto" or arg.startswith("--onto="):
            if onto is not None:
                sys.exit(f"factory: land names one --onto branch at most\n{verb_usage('land')}")
            if arg == "--onto":
                if index + 1 >= len(argv) or not argv[index + 1]:
                    sys.exit(f"factory: land --onto needs a branch\n{verb_usage('land')}")
                onto = argv[index + 1]
                index += 1
            else:
                onto = arg[len("--onto=") :]
                if not onto:
                    sys.exit(f"factory: land --onto needs a branch\n{verb_usage('land')}")
        elif arg.startswith("-"):
            sys.exit(f"factory: land does not take '{arg}'\n{verb_usage('land')}")
        elif epic is None:
            epic = arg
        else:
            sys.exit(f"factory: land names one Epic at most\n{verb_usage('land')}")
        index += 1
    if promote and onto is not None:
        sys.exit(f"factory: land --promote takes no --onto branch\n{verb_usage('land')}")
    if promote and epic is not None:
        sys.exit(f"factory: land --promote takes no Epic id\n{verb_usage('land')}")
    if release_version is not None and not promote:
        sys.exit(f"factory: land --release goes with --promote, where the release is cut\n{verb_usage('land')}")
    if promote:
        land_promote(release_version or "")
    elif epic is not None:
        land_epic(epic, onto)
    else:
        sys.exit(f"factory: land needs an Epic id, or --promote\n{verb_usage('land')}")
