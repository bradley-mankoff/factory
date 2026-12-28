"""Making a project, publishing it, and giving it its develop branch.

`factory new <name>` makes a project: its folder under the Profile's `PROJECTS_DIR`, git with a first commit on `main` that names it and a `develop` branch pushed beside it, the main checkout standing on `develop` so the project's Epics start from and land there, a Beads database and its registration, then a blank Project Manager in a herdr workspace that takes no focus. With GitHub connected the repo is a private GitHub repo pushed from that first commit and the project lands by pull request; without GitHub the repo is a bare remote folder on this Mac, the project lands by squash, and `factory publish` later moves it to GitHub and switches it to pull requests (fac-amz.5). Inside a Run against the person's default herdr server it refuses before anything is made, through bin/herdr-default-guard (fac-as77.90.1), as does factory's own Manager start before it opens a space; what `factory answer` does then stands at the top of bin/factory_core/answers.py.

`factory develop [<name>]` gives an existing project the develop branch its Epics start
from and land on, so every project lands on develop: the branch is cut from origin's main
and pushed, or where a project already has one, a local develop behind origin's is
fast-forwarded to it where that can be done, a local develop ahead of origin's is left
unpushed with a sentence saying local develop holds commits origin lacks, and a
diverged pair is left as it stands with a sentence saying so, and the project's main
checkout is moved onto it when that checkout is clean. A
checkout holding uncommitted or untracked work stays where it is, with one sentence saying
so, and the branch is made and pushed all the same. It refuses, in one sentence and before
anything is made, a develop branch the Profile's `PROTECTED_TARGETS` protects for the repo,
and a project whose `.archon/.env` names another landing branch as
`FACTORY_LANDING_BRANCH`, because that project has chosen its own branch. Run it in the
project or name it, as `factory publish` is run. Once develop stands, `bin/landing-branch`
names it, so `em` cuts Epics from it and `factory land` lands on it.
"""
import json
import os
import re
import shutil
import sys

from factory_core.reads import (
    _deadline_seconds_from_env, git_at, is_ancestor, object_id, run_bounded, run_command, run_or_stop,
)
from factory_core import settings
from factory_core.place import (
    DEVELOP_USAGE, FACTORY_ROOT, NEW_USAGE, PUBLISH_USAGE, SETUP_COMMAND,
    file_value,
)
from factory_core.projects import main_checkout, project_name
from factory_core.managers import (
    FIRST_SESSION_TIMEOUT, ManagerNotStarted, ManagerStartedNotReady, label_for, open_in_new_space, refusal_inside_a_run,
)
from factory_core.landing import protected_for


# A project's name is also its GitHub repo's name and its folder's: letters, digits, dots,
# dashes and underscores, starting with a letter or a digit.
NAME_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")


# The check a new project starts with, since the project has none yet. A build Run that reaches
# its check fails and says why, until the Project Manager sets FACTORY_CHECK to the project's own
# command; a check that passes by default would show a project as tested when it is not.
NO_CHECK_YET = "echo no check command yet: set FACTORY_CHECK in .archon/.env >&2; exit 1"


# How long one read of GitHub may take before it counts as not answered.
GITHUB_READ_SECONDS = 60


# What gh says when GitHub answers that no repo has the name, as against a read that failed.
NO_SUCH_REPO = "Could not resolve to a Repository"


def projects_folder():
    """The folder new projects go in: the Profile's PROJECTS_DIR, or ~/Projects when it names none.

    Read through the settings list, so a mistyped folder keeps its last good
    value and the default above is the setting's own (fac-as77.145.2)."""
    value = settings.get_value("PROJECTS_DIR") or "~/Projects"
    return os.path.expandvars(os.path.expanduser(value))


def remotes_folder():
    """The folder this Mac's local project remotes live in: bare repos, one per local project."""
    return os.path.join(FACTORY_ROOT, "remotes")


def keep_settings_out_of_git(folder):
    """Keeps a project's `.archon/.env` out of git, as `setup_project` in scripts/install.sh does:
    one line, added once, in the exclude file of the git folder every worktree shares,
    so that no `.gitignore` changes and the checkout stays clean."""
    common = run_or_stop(folder, "find the project's git folder", ["git", "rev-parse", "--path-format=absolute", "--git-common-dir"]).strip()
    exclude = os.path.join(common, "info", "exclude")
    held = open(exclude).read() if os.path.exists(exclude) else ""
    if ".archon/.env" in held.splitlines():
        return
    os.makedirs(os.path.dirname(exclude), exist_ok=True)
    with open(exclude, "a") as handle:
        if held and not held.endswith("\n"):
            handle.write("\n")
        handle.write(".archon/.env\n")


def set_landing(folder, landing):
    """The project's landing, as its `.archon/.env` names it for bin/land to prefer over the Profile.

    A project made by hand has no `.archon/` folder yet, so this makes it."""
    os.makedirs(os.path.join(folder, ".archon"), exist_ok=True)
    keep_settings_out_of_git(folder)
    path = os.path.join(folder, ".archon", ".env")
    lines = open(path).read().splitlines() if os.path.exists(path) else []
    landing_at = [i for i, line in enumerate(lines) if line.startswith("FACTORY_LANDING=")]
    if landing_at:
        lines[landing_at[0]] = "FACTORY_LANDING=" + landing
    else:
        lines.append("FACTORY_LANDING=" + landing)
    with open(path, "w") as handle:
        handle.write("\n".join(lines) + "\n")


def write_landing(folder, landing):
    """The project's first landing, kept when the project already names one."""
    path = os.path.join(folder, ".archon", ".env")
    lines = open(path).read().splitlines() if os.path.exists(path) else []
    # A landing the project already names stays, so a publish that already switched
    # never flips back; a project set up before per-project landings gains one now.
    if any(line.startswith("FACTORY_LANDING=") for line in lines):
        return
    set_landing(folder, landing)


def ensure_protected(repo):
    """Names a squash-landing repo in the Profile's PROTECTED_TARGETS, so bin/land reaches it.

    Through the settings list, as every Profile value is read and written
    here (fac-as77.145.2): the named repos are read in use, and the one line
    that names them is rewritten only when this repo is not already there.
    Best effort, as it was: no Profile, or a Profile no change may touch,
    names nothing and says nothing here, and the landing that follows
    refuses a repo the Profile does not name in its own words."""
    if not os.path.isfile(settings.profile_path()):
        return
    try:
        current = settings.get_value("PROTECTED_TARGETS")
        if repo in current.split():
            return
        names = (current.split() if current else []) + [repo]
        settings.set_value("PROTECTED_TARGETS", " ".join(names))
    except settings.Refused:
        return


def github_connected():
    """Whether gh has a sign-in, the one GitHub connection the Factory uses for repos and pushing."""
    _, error = run_command(["gh", "auth", "status"], os.path.expanduser("~"))
    return error is None


def read_github(folder, *args):
    """One gh read: what gh answered and no error, or nothing and why it did not answer."""
    try:
        done = run_bounded(["gh", *args], cwd=folder, default_timeout=GITHUB_READ_SECONDS)
    except OSError as failure:
        return None, str(failure)
    if done is None:
        return None, f"no answer within {GITHUB_READ_SECONDS} seconds"
    if done.returncode != 0:
        return None, done.stderr.strip() or f"exit status {done.returncode}"
    return done.stdout.strip(), None


def github_repo(folder, name):
    """(url, is_private) of this account's GitHub repo named `name`, or None when GitHub says there is none.

    gh follows GitHub's redirects, so an old name answers with the repo it was renamed or
    transferred to. That is another repo, so it counts only when GitHub answers with the
    owner and name asked for. A read that failed stops the command, because it does not say
    whether the repo is there."""
    login, error = read_github(folder, "api", "user", "--jq", ".login")
    if error is None:
        wanted = f"{login}/{name}"
        out, error = read_github(folder, "repo", "view", wanted, "--json", "url,isPrivate,nameWithOwner")
    if error is not None:
        if NO_SUCH_REPO in error:
            return None
        sys.exit(f"factory: could not read whether GitHub holds {name}, so nothing was published: {error}")
    repo = json.loads(out)
    if repo["nameWithOwner"].lower() != wanted.lower():
        return None
    return repo["url"], repo["isPrivate"]


def remote_heads(folder, address):
    """Each branch the repo at `address` holds with its tip, or None when it cannot be read."""
    status, listed = git_at(folder, "ls-remote", "--heads", address, timeout=GITHUB_READ_SECONDS)
    if status != 0:
        return None
    return {ref.removeprefix("refs/heads/"): tip for tip, ref in (line.split() for line in listed.splitlines())}


def refuse_another_repo(folder, name, url, is_private):
    """Stops a publish into a GitHub repo of the project's name that may be public or hold other work.

    The repo an earlier publish made before it stopped passes: it is private, and it is
    empty or its branches stand at this project's own commits."""
    held = f"factory: {name} already exists on GitHub at {url}"
    if not is_private:
        sys.exit(f"{held} and is public, so nothing was published")
    heads = remote_heads(folder, url)
    if heads is None:
        sys.exit(f"{held}, but its branches could not be read, so nothing was published")
    for branch, tip in heads.items():
        if not object_id(folder, f"{tip}^{{commit}}"):
            sys.exit(f"{held} holding {branch} at a commit this project does not have, so nothing was published")


def open_manager(folder, name):
    """Opens a new project's Project Manager. The project exists without herdr, so a failure names
    the command that starts the Manager by hand."""
    start = os.path.join(FACTORY_ROOT, "project-manager", "start")
    label = label_for(folder)
    try:
        if not label:
            raise ManagerNotStarted("bin/pm-pane named no pane for it")
        open_in_new_space(folder, label, start, "factory new", _deadline_seconds_from_env("FACTORY_NEW_START_SECONDS", FIRST_SESSION_TIMEOUT))
    except ManagerStartedNotReady as failure:
        # The Manager was started in its pane and has not come up yet, so starting it by
        # hand would start a second one there: say where it stands and to look there.
        sys.exit(f"factory: the project is made, and its Project Manager was started but is not ready ({failure}).")
    except ManagerNotStarted as failure:
        sys.exit(f"factory: the project is made, but its Project Manager did not open: {failure}\nStart it by hand: cd {folder} && {start}")


def make_repo(folder, name, author, email):
    """The project's folder, its git on main, its first commit and its Beads database.

    The first commits are made on main; `make_develop` then cuts develop from them,
    pushes it and stands the checkout on it, so the project starts life landing
    its Epics on develop (fac-as77.92.4).
    """
    if os.path.exists(folder):
        sys.exit(f"factory: {folder} already exists, so nothing was made")
    os.makedirs(folder)
    run_or_stop(folder, "make the git repo", ["git", "init", "-q", "-b", "main"])
    if author and email:
        # The identity is set before the first commit, which needs it; the project's own
        # setup sets it again. Without a Profile identity git keeps the Mac's own, so a
        # local start never blocks on GitHub's sign-in; publishing later sets the safe one.
        run_or_stop(folder, "set the commit identity", ["git", "config", "user.name", author])
        run_or_stop(folder, "set the commit identity", ["git", "config", "user.email", email])
    # The first commit is the project's own, with a README that names it, so the project has a
    # file to start from. bd init then makes its own commit of the Beads files, so the first
    # commit is never Beads' (the Beads commit follows it).
    with open(os.path.join(folder, "README.md"), "w") as readme:
        readme.write(f"# {name}\n")
    run_or_stop(folder, "make the first commit", ["git", "add", "README.md"])
    run_or_stop(folder, "make the first commit", ["git", "commit", "-q", "-m", f"Start {name}"])
    run_or_stop(folder, "make the Beads database", ["bd", "init", "--non-interactive", "--quiet"])


def make_develop(folder):
    """Gives a new project its develop branch: cut at its first commits' tip, pushed, and checked out.

    Every project lands its Epics on develop (fac-as77.92.4), so a project has one from its
    start: the branch is made after the project's own first commits, pushed to origin, and
    the main checkout stands on it, so its Project Manager and every Epic it opens begin
    there. The folder is new, so no develop branch can already stand there.
    """
    run_or_stop(folder, "make the develop branch", ["git", "branch", "develop"])
    run_or_stop(folder, "push the develop branch", ["git", "push", "-q", "-u", "origin", "develop"])
    run_or_stop(folder, "stand the checkout on develop", ["git", "checkout", "-q", "develop"])


def new(argv):
    """Makes a project with one name: its folder, git, Beads and its registration, then a blank
    Project Manager in herdr (fac-amz.4, fac-amz.5). With GitHub connected the repo is a private
    GitHub repo and the project lands by pull request; without GitHub the repo is a bare remote
    folder on this Mac and the project lands by squash until `factory publish` moves it.

    Inside a Run against the person's default herdr server it refuses before anything is
    made, with bin/herdr-default-guard's one sentence (fac-as77.90.1): its Manager would
    open in that server, where the guard in project-manager/start never reaches it.
    """
    refusal = refusal_inside_a_run("factory new")
    if refusal:
        sys.exit(refusal)
    if len(argv) != 1 or not NAME_PATTERN.fullmatch(argv[0]):
        sys.exit(f"factory: a project's name is one word of letters, digits, dots, dashes and underscores\n{NEW_USAGE}")
    name = argv[0]
    connected = github_connected()
    # Through the settings list, as a shell sourcing the Profile would leave
    # the saved name: an apostrophe in it reads back exactly (fac-as77.145.2).
    author = settings.get_value("GIT_NAME")
    email = settings.get_value("GIT_EMAIL")
    if connected and (not author or not email):
        sys.exit(f"factory: the Profile names no commit identity, which GitHub's sign-in sets. Run {SETUP_COMMAND} github --yes first.")
    if author and email:
        # Git reads these variables before any config, so a shell that exports the Mac's own identity
        # would put it on every commit below; they carry the Profile's identity for this command only.
        os.environ.update(GIT_AUTHOR_NAME=author, GIT_COMMITTER_NAME=author, GIT_AUTHOR_EMAIL=email, GIT_COMMITTER_EMAIL=email)
    folder = os.path.join(projects_folder(), name)
    bare = os.path.join(remotes_folder(), f"{name}.git")
    if not connected and os.path.exists(bare):
        sys.exit(f"factory: {bare} already exists, so nothing was made")
    folder_existed = os.path.exists(folder)
    bare_existed = os.path.exists(bare)
    try:
        make_repo(folder, name, author, email)
        if connected:
            url = run_or_stop(folder, "make the private GitHub repo", ["gh", "repo", "create", name, "--private", "--source", ".", "--remote", "origin", "--push"]).strip()
        else:
            os.makedirs(remotes_folder(), exist_ok=True)
            run_or_stop(folder, "make the Mac's remote", ["git", "init", "-q", "--bare", bare])
            run_or_stop(folder, "point the project at the Mac's remote", ["git", "remote", "add", "origin", bare])
            run_or_stop(folder, "push the first commits to the Mac's remote", ["git", "push", "-q", "-u", "origin", "main"])
        make_develop(folder)
        run_or_stop(folder, "set the project up for the Factory", ["sh", os.path.join(FACTORY_ROOT, "scripts", "install.sh"), folder, NO_CHECK_YET])
        write_landing(folder, "pull-request" if connected else "squash")
        if not connected:
            ensure_protected(name)
    except BaseException:
        # The project never reached its Manager, so nothing reads it: remove what this
        # command made, so a later run starts over instead of meeting a half-made folder.
        # A folder that was already there is left alone, as make_repo refused it.
        if not folder_existed:
            shutil.rmtree(folder, ignore_errors=True)
            if not connected and not bare_existed:
                shutil.rmtree(bare, ignore_errors=True)
            sys.stderr.write(f"factory: removed the half-made project at {folder}, so another factory new starts over.\n")
        raise
    open_manager(folder, name)
    if connected:
        print(f"factory: {name} is at {folder}, private on GitHub at {url}. Its Project Manager is in herdr, in the workspace {name}.")
    else:
        print(f"factory: {name} is at {folder}, on this Mac at {bare} with squash landing. Connect GitHub later with {SETUP_COMMAND} github --yes, then run factory publish {name}.")


def publish(argv):
    """Moves a local project to a private GitHub repo and switches it to pull requests (fac-amz.5).

    Run it in the project or name it: `factory publish` or `factory publish <name>`. The project
    keeps its folder, its git history and its Beads; only its remote moves, from the Mac's
    remote folder to GitHub, and its landing switches from squash to pull requests. It does
    not set the project up for Runs, which needs a check command only the project can name.
    What it will push is worked out before anything is made or changed: main, develop and the
    landing branch the project names. A project with no main and no named landing branch is refused with both ways forward. GitHub
    receives each of them at whichever of the local branch and the old origin
    holds the newer tip, because a promotion landed while this checkout stood on develop
    left origin's main ahead of the local one; where the two have diverged, the command
    refuses and deletes nothing, leaving the person to settle them (fac-as77.92.4). The
    branches go to GitHub first, the landing is written next, and origin moves last, so a
    publish that stops at a push leaves the project working against its old remote, and
    running the command again finishes it. A repo GitHub already holds under the project's
    name is used only when it is private and every branch it holds stands at a commit this
    project has; any other is refused before anything is pushed or changed. The old remote
    folder is kept, never deleted, and the command says where it stands and names every
    branch there whose tip GitHub does not hold, because only main and develop are pushed
    and another branch, an Epic branch standing only there, would otherwise be lost with
    no word.
    """
    if len(argv) > 1:
        sys.exit(f"factory: publish names one project at most\n{PUBLISH_USAGE}")
    if argv:
        candidate = argv[0]
        folder = candidate if os.path.isdir(candidate) else os.path.join(projects_folder(), candidate)
        name = os.path.basename(os.path.normpath(folder))
    else:
        folder = os.getcwd()
        name = os.path.basename(os.path.normpath(folder))
    if not NAME_PATTERN.fullmatch(name):
        sys.exit(f"factory: a project's name is one word of letters, digits, dots, dashes and underscores\n{PUBLISH_USAGE}")
    if not (os.path.isdir(os.path.join(folder, ".git")) and os.path.isdir(os.path.join(folder, ".beads"))):
        sys.exit(f"factory: {folder} is not a project, so nothing was published")
    if not github_connected():
        sys.exit(f"factory: GitHub is not connected, so the project cannot move there yet. Run {SETUP_COMMAND} github --yes, then this command again.")
    author = settings.get_value("GIT_NAME")
    email = settings.get_value("GIT_EMAIL")
    if not author or not email:
        sys.exit(f"factory: the Profile names no commit identity, which GitHub's sign-in sets. Run {SETUP_COMMAND} github --yes first.")
    address, error = run_command(["git", "remote", "get-url", "origin"], folder)
    if error is None and "github.com" in (address or ""):
        sys.exit(f"factory: {name} is already on GitHub at {(address or '').strip()}, so nothing was published")
    # Before the remote moves, read the tips the old origin holds as well as the local
    # branches': a promotion landed while this checkout stood on develop leaves origin's
    # main ahead of the local main, and publishing only the local branches would put the
    # older history on GitHub and leave the promotion only on the old remote.
    # Each branch is published at whichever tip descends from the other; where neither
    # descends from the other, the two have diverged and nothing is published.
    if error is None:
        _, fetch_error = run_command(["git", "fetch", "-q", "--prune", "origin"], folder)
        if fetch_error is not None:
            sys.exit(f"factory: could not fetch {name}'s origin before publishing: {fetch_error}, so nothing was published")
    # Every branch the old origin holds and its tip, read before the remote moves: the
    # folder is kept at the end, and the branches GitHub lacks are named from this.
    old_tips = {}
    if error is None:
        _, listed_old = git_at(folder, "for-each-ref", "--format=%(objectname) %(refname)", "refs/remotes/origin")
        for line in listed_old.splitlines():
            parts = line.split(None, 1)
            if len(parts) == 2 and parts[1].strip().startswith("refs/remotes/origin/"):
                branch = parts[1].strip()[len("refs/remotes/origin/"):]
                if branch and branch != "HEAD":
                    old_tips[branch] = parts[0]
    tips = []
    named = file_value(os.path.join(folder, ".archon", ".env"), "FACTORY_LANDING_BRANCH")
    for branch in dict.fromkeys(["main", "develop", *([named] if named else [])]):
        local_status, local_head = git_at(folder, "rev-parse", "--verify", "-q", f"refs/heads/{branch}")
        remote_status, remote_head = git_at(folder, "rev-parse", "--verify", "-q", f"refs/remotes/origin/{branch}")
        if local_status != 0:
            local_head = ""
        if remote_status != 0:
            remote_head = ""
        if local_head and remote_head:
            if local_head == remote_head or is_ancestor(folder, remote_head, local_head):
                tips.append((branch, local_head, branch))
            elif is_ancestor(folder, local_head, remote_head):
                tips.append((branch, remote_head, f"refs/remotes/origin/{branch}:refs/heads/{branch}"))
            else:
                sys.exit(f"factory: {name}'s {branch} and origin's {branch} have diverged, so nothing was published")
        elif local_head:
            tips.append((branch, local_head, branch))
        elif remote_head:
            tips.append((branch, remote_head, f"refs/remotes/origin/{branch}:refs/heads/{branch}"))
    if not any(branch in ("main", named) for branch, _, _ in tips):
        _, on = git_at(folder, "branch", "--show-current")
        sys.exit(
            f"factory: {name} has no main branch{f' and is on {on}' if on else ''}, so nothing was published. "
            f"Rename its branch (git branch -m {on or '<its branch>'} main), or name it as FACTORY_LANDING_BRANCH in {folder}/.archon/.env, then run this again."
        )
    found = github_repo(folder, name)
    if found is not None:
        refuse_another_repo(folder, name, *found)
    else:
        run_or_stop(folder, "make the private GitHub repo", ["gh", "repo", "create", name, "--private"])
        found = github_repo(folder, name)
        if found is None:
            sys.exit(f"factory: could not read the GitHub repo's address for {name}, so nothing was published")
    # The address is the one GitHub gave, never one this command guessed.
    url, _ = found
    os.environ.update(GIT_AUTHOR_NAME=author, GIT_COMMITTER_NAME=author, GIT_AUTHOR_EMAIL=email, GIT_COMMITTER_EMAIL=email)
    run_or_stop(folder, "set the commit identity", ["git", "config", "user.name", author])
    run_or_stop(folder, "set the commit identity", ["git", "config", "user.email", email])
    # Each branch is pushed at the tip read above, local or origin's, so GitHub receives
    # the newest history either side holds. develop, and a landing branch the project names
    # itself, move with main: a project published without its landing branch would land on a
    # branch GitHub does not hold (fac-as77.92.4). They go to GitHub's
    # address and not through origin, which moves only once all have arrived.
    for branch, _, refspec in tips:
        run_or_stop(folder, f"push {branch} to GitHub", ["git", "push", "-q", url, refspec])
    set_landing(folder, "pull-request")
    if error is None:
        run_or_stop(folder, "point the project at GitHub", ["git", "remote", "set-url", "origin", url])
    else:
        # A project with no remote at all gains one, so a hand-made repo still publishes.
        run_or_stop(folder, "point the project at GitHub", ["git", "remote", "add", "origin", url])
    # Each local branch follows its branch on origin. This is written into git's config
    # rather than with `git branch -u`, which needs the tracking refs of the fetch below:
    # were that fetch to fail, the project would follow nothing and a second run is refused.
    for branch, _, _ in tips:
        local_status, _ = git_at(folder, "rev-parse", "--verify", "-q", f"refs/heads/{branch}")
        if local_status == 0:
            git_at(folder, "config", f"branch.{branch}.remote", "origin")
            git_at(folder, "config", f"branch.{branch}.merge", f"refs/heads/{branch}")
    run_command(["git", "fetch", "-q", "--prune", "origin"], folder)
    message = f"factory: {name} is now private on GitHub at {url} with pull-request landing."
    old_bare = os.path.join(remotes_folder(), f"{name}.git")
    if error is None and (address or "").strip() == old_bare:
        # The old remote folder is kept, never deleted: only main and develop were
        # pushed, so a branch standing only there (an Epic branch ahead of its local
        # branch) would be destroyed by deleting it. It stays where it always stood,
        # and the branches GitHub lacks are named, so nothing is lost unmentioned.
        message += f" The old remote folder was kept at {old_bare}"
        github_heads = remote_heads(folder, url)
        if github_heads is not None:
            lacks = [
                branch
                for branch, tip in old_tips.items()
                if not any(is_ancestor(folder, tip, held) for held in github_heads.values())
            ]
            if lacks:
                message += f"; GitHub lacks its branch(es) {', '.join(lacks)}"
        else:
            message += "; GitHub's branches could not be read"
        message += "."
    print(message)


def develop(argv):
    """Gives one existing project a develop branch, and stands its main checkout on it.

    Run it in the project or name it: `factory develop` or `factory develop <name>`. Where
    develop stands nowhere yet, it is cut from origin's main and pushed; where only origin
    holds it, a local tracking branch is taken from it, and where only this checkout holds
    it, it is pushed. Where both hold it, a local develop behind origin's is
    fast-forwarded to origin's where that can be done; a local develop ahead of
    origin's is never pushed onto it, because landings go through review, a full
    check and the queue, so the sentence says plainly that local develop holds
    commits origin lacks; and where the two have diverged neither is moved and
    the sentence says so for the person to settle by hand. The fetch prunes, so a develop
    deleted on origin is made and pushed again rather than reported from this checkout's
    stale record of it. The main checkout is
    moved onto it when that checkout is clean; a checkout holding uncommitted or untracked
    work stays where it is and one sentence says so. It refuses, in one sentence and before
    anything is made, a develop branch the Profile's PROTECTED_TARGETS protects for the
    repo, and a project whose .archon/.env names another landing branch as
    FACTORY_LANDING_BRANCH, because that project has chosen its own branch (fac-as77.92.4).
    """
    if len(argv) > 1:
        sys.exit(f"factory: develop names one project at most\n{DEVELOP_USAGE}")
    if argv:
        candidate = argv[0]
        folder = candidate if os.path.isdir(candidate) else os.path.join(projects_folder(), candidate)
    else:
        folder = os.getcwd()
    if not os.path.exists(os.path.join(folder, ".git")):
        sys.exit(f"factory: {folder} is not a git repo, so it was not given a develop branch")
    main = main_checkout(folder)
    project = project_name(main)
    named_landing_branch = file_value(os.path.join(main, ".archon", ".env"), "FACTORY_LANDING_BRANCH")
    if named_landing_branch and named_landing_branch != "develop":
        sys.exit(
            f"factory: {project} names {named_landing_branch} as its landing branch (FACTORY_LANDING_BRANCH), "
            "so it was not given a develop branch."
        )
    protected, reason = protected_for(project, "develop")
    if protected is None:
        sys.exit(f"factory: could not check whether the Profile protects {project}'s develop: {reason}")
    if protected:
        sys.exit(
            f"factory: the Profile protects {project}'s develop (PROTECTED_TARGETS), "
            "so it was not given a develop branch."
        )
    # --prune, so a develop deleted on origin stops counting here from a stale record:
    # without it this command would report a develop origin no longer has as already there.
    status, _ = git_at(main, "fetch", "-q", "--prune", "origin")
    if status != 0:
        sys.exit(f"factory: could not fetch origin for {project}, so it was not given a develop branch")
    status, main_tip = git_at(main, "rev-parse", "--verify", "-q", "origin/main")
    if status != 0 or not main_tip:
        sys.exit(f"factory: origin names no main for {project}, so it was not given a develop branch")
    local_status, local_head = git_at(main, "rev-parse", "--verify", "-q", "refs/heads/develop")
    remote_status, remote_head = git_at(main, "rev-parse", "--verify", "-q", "refs/remotes/origin/develop")
    if local_status != 0 and remote_status != 0:
        run_or_stop(main, "make the develop branch", ["git", "branch", "develop", main_tip])
        run_or_stop(main, "push the develop branch", ["git", "push", "-q", "-u", "origin", "develop"])
        develop_head = main_tip
        develop_source = "cut from origin's main"
    elif local_status != 0:
        run_or_stop(main, "make the local develop branch", ["git", "branch", "--track", "develop", "origin/develop"])
        develop_head = remote_head
        develop_source = "taken from origin"
    elif remote_status != 0:
        run_or_stop(main, "push the develop branch", ["git", "push", "-q", "-u", "origin", "develop"])
        develop_head = local_head
        develop_source = "pushed from the local branch"
    else:
        # Both sides have develop, but not necessarily the same one: local may stand
        # behind origin's (a landing origin received while this checkout stood still),
        # ahead of it (work made here and never pushed), or diverged from it. A local
        # develop behind origin's is fast-forwarded to it where that can be done; a
        # local develop ahead of origin's is never pushed onto origin, because
        # landings reach origin's develop only through review, a full check and the
        # queue; where they have diverged, move neither and say so.
        if local_head == remote_head:
            develop_head = local_head
            develop_source = "already there"
        elif is_ancestor(main, local_head, remote_head):
            _, standing_on = git_at(main, "branch", "--show-current")
            if standing_on == "develop":
                # The checkout stands on develop itself, so its working tree must move
                # with the branch: a fast-forward merge does both, where moving the
                # branch ref alone would leave the files behind the commit they name.
                read_status, dirty = git_at(main, "status", "--porcelain")
                if read_status != 0:
                    sys.exit(
                        f"factory: {project} has develop, but its main checkout's work could not be read, "
                        "so it was not fast-forwarded to origin's"
                    )
                if dirty:
                    develop_head = local_head
                    develop_source = (
                        "behind origin's, and the checkout's uncommitted or untracked work "
                        "kept it from being fast-forwarded to origin's"
                    )
                else:
                    run_or_stop(main, "fast-forward the develop branch to origin's", ["git", "merge", "--ff-only", "-q", "origin/develop"])
                    develop_head = remote_head
                    develop_source = "fast-forwarded to origin's"
            else:
                moved_status, _ = git_at(main, "branch", "-f", "develop", "origin/develop")
                if moved_status == 0:
                    develop_head = remote_head
                    develop_source = "fast-forwarded to origin's"
                else:
                    develop_head = local_head
                    develop_source = "behind origin's, and could not be fast-forwarded to it"
        elif is_ancestor(main, remote_head, local_head):
            develop_head = local_head
            develop_source = "local develop holds commits origin lacks, so nothing was pushed onto origin"
        else:
            develop_head = local_head
            develop_source = "local and origin have diverged, so neither was moved"
    has_develop = f"factory: {project} has develop at {develop_head} ({develop_source}), "
    _, branch = git_at(main, "branch", "--show-current")
    if branch == "develop":
        print(f"{has_develop}and its main checkout stands on it.")
        return
    status, dirty = git_at(main, "status", "--porcelain")
    if status != 0:
        sys.exit(
            f"factory: {project} has develop, but its main checkout's work could not be read, so it was not moved onto it"
        )
    if dirty:
        print(
            f"{has_develop}but its main checkout "
            f"stays on {branch or 'no branch'}: it holds uncommitted or untracked work."
        )
        return
    run_or_stop(main, "move the main checkout onto develop", ["git", "checkout", "-q", "develop"])
    print(f"{has_develop}and its main checkout now stands on it.")
