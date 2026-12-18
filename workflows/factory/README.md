# Factory Workflows

The core Workflows, which ship with the Factory core: this folder in the Factory's repo,
`workflows/factory/`, copied into the Workflow library (`$LIBRARY/factory/`) by install, which
replaces the group whole. The core Workflows are part of the installed Factory and are never
edited in place: changing one is the maintainer's work in the Factory's repo. A Workflow of
the person's own, or a fork of a core one for one Mac or one project, goes in a group of the
person's own in the library, which install never writes to.

A Project Manager reads this page, then opens only the Workflow it picks. Each Workflow is a
folder holding one YAML file and its `fixtures/`; the folder and the file carry the Workflow's
name, so `factory-build` is `factory-build/factory-build.yaml`. Archon refuses a library in
which two groups hold the same YAML file name, so a core Workflow's name carries its `factory-`
prefix into its folder and file: a person's own `build.yaml` beside it loads fine (fac-8jx). A
fork sits beside its parent: its folder's name starts with the parent's, it is listed under the
parent below, and its line says how it differs.

## Choosing

- Pick the Workflow whose line fits the Bead and run it as it is.
- Not every Bead is code, and a review is worth its cost only for work that will be built on. When one node can do the Bead and a review would add nothing, pick `factory-task`.
- A problem particular to one project gets the nearest Workflow here, not a new one.
- A Workflow every project should have belongs here in the core: add its folder with its line below, in the Factory's repo, and install. Anything narrower, one project, one Mac or one client, goes in a group of the person's own in the library; fork a core Workflow there rather than changing this group.

## Nodes

`NODES.md`, beside this page, is the node library: every kind of node the core Workflows
use, with its prompt, role, tools, Flows file and a YAML snippet to paste into a Workflow of
your own. Read it when you build or fork one. An AI node names a role, never a model, and
each role runs on its own Chain (`bin/archon-roles` names them all, in one place): `@work`
for the work and task nodes, `@spec-review` and `@standards-review` for the two reviews,
`@demo` for the gated build's demo node, and `@scout` for every node of `factory-research`,
which shares its Chain with the Scouts a Manager sends. The tiers, Archon's default and
`@reviewer` stay on the work Chain, as a fallback where an alias is missing.

## Workflows

- **factory-build**: builds one Bead in one pass. Work and checks; a spec review that only reads, and ends the Run with its findings on the Bead when it withholds; then a standards review that fixes what it finds inside the diff and commits it, the checks again, and the landing the Mac's Profile chooses: a pull request and its squash merge, or the commits squashed onto the base branch, checked again and pushed (`bin/land`). A landed Run then writes its Run record on the Bead as a comment and closes it, unless the Bead carries the `after-landing` label, which leaves it open for the steps the Project Manager has after the landing (`bin/close-bead`). Pick it when the checks and the reviews can judge the result alone. Started with `--adopt <withheld run id>`, it makes a second pass on a withheld Run's commits and findings, as "Continuing a withheld Run" below says.
  - **factory-build-gated**: the same single pass, but it holds the landing before the base branch moves, records a demo video of the change and waits at a Human gate for taste and fit. A demo that leaves no video ends the Run with a Notice saying the demo failed, rather than opening the gate. An approved landing closes the Bead the same way, unless the Bead carries `after-landing`. Pick it only when a person judges the change by looking at it: a screen, a page, or text a person reads. Data, numbers, schemas, file formats and pipelines take `factory-build`, since the checks and reviews judge them and a video of them gives the Human nothing to decide. Both builds take `--input check_command='<command>'` as the Bead's scoped check — for a Bead whose honest check is narrower than the project's, and, on a project with a slow full check, for every build Run: the work node's Flow check and the checks node run that scoped check when one is given and the full `FACTORY_CHECK` when not, while recheck and the landing always run `FACTORY_CHECK`, never the scoped check. A Run given no `check_command` runs the full check everywhere, as before. Every run of the full check — that unscoped checks node, recheck, and the landing's squash check — goes through `bin/full-check`, which holds one of the Mac's full-check slots while it runs: at most the Profile's `FULL_CHECKS` (two by default) full checks run at once on the Mac, and a check waiting for a slot says it is waiting and for whom, with its waited time recorded apart from its run time, and in a Run records that wait as it happens in `full-check-events` in the Run's artifacts — a `waiting` JSON line naming the node, label, Run, project and the time the wait began, and an `ended` line naming the node, label, both wait times, the check's end, the seconds waited and run apart, and whether it passed or failed (fac-as77.73.1, format in `NODES.md`); a scoped check takes no slot. Every check a Run runs saves its whole output in the Run's artifacts under a name for its step (`checks-output`, `recheck-output`, and `squash-check-output` for the landing's squash check), and the step shows only its last forty lines with a line naming that file (fac-as77.67.1). A passed full check records its tree and command in the Run's artifacts — and records nothing while uncommitted or untracked work stands in the folder it ran, since that work is not in the tree the record names — and a landing whose squash tree and check command are exactly that pass skips its squash check, saying so in its landing note, while any other squash runs the full check as before (fac-as77.44.3). Both builds continue a withheld Run when started with `--adopt <withheld run id>`.
- **factory-epic-review**: reviews a whole Epic as one change before it lands. It takes an Epic id, resolves the Epic branch and the base branch the Project Manager names with `--base`, joins that base and the Epic head with `git merge-tree --write-tree` without moving any branch, and reviews the joined tree the Epic makes against that base (a conflicting join records a failure on the Epic and approves nothing): a spec review against the Epic's Spec and every Bead under it in its own node, then a standards review in another, as `factory-build` runs them. A withheld review puts its findings on the Epic and ends the Run; the Project Manager sends them back to the Epic Manager as a Notice for rework. On both approvals and a passing check it records one verdict comment on the Epic naming the Run, the base branch and commit, the Epic head, the joined tree, the check result and both verdicts, labels the Epic `epic-review-approved:<head>` (with `epic-review-approved-on:<base branch>:<head>` naming the head and base together), and lands the Epic through `factory land <epic id> --onto <base branch>`, on the base it judged, which closes the Epic Bead and the Epic Manager's tab, and removes its worktree only when it holds no uncommitted or untracked file and no commit origin does not have — holding any, it keeps the worktree and names it with what it holds in its one sentence, the Epic and tab still closed (fac-as77.71.2). When every open child Bead carries `after-landing`, it leaves the Epic open with a comment naming those children and still closes the tab and removes the worktree only when it is clean the same way (fac-mre8.49, fac-as77.71.2). `factory land` runs `bin/epic-ready` before any branch moves and refuses by name, by id, title and status, each child still in the way, leaving the approval unused — the same check the Epic Manager runs before its ready-to-land Notice, which it sends only on a pass, asking its Project Manager about a deferred or unwanted child (fac-as77.70.1). The Epic's pull request and squash commit are titled `Epic <id>: <title>, landed by Archon Run <run id>`; a Bead's own landing keeps its current title. When the base it judged is one its `PROTECTED_TARGETS` protects, the Run instead records that verdict and approval and lands nothing: no branch moves, nothing is pushed and no pull request opens, its Run ends as a recorded verdict rather than a failed landing, and its Notice says the reviews approved or withheld, that nothing was landed, and names the base commit, the Epic head and the joined tree. `factory land <epic id>` with no destination lands on the project's landing branch (its `FACTORY_LANDING_BRANCH` where it names one, else develop where it has one, else main), for a landing run by hand, while `factory land <epic id> --onto <branch>` lands a reviewed Epic by hand only where its recorded approval compared the Epic with that branch at its current head, refusing a branch the approval did not compare against, a head it did not review, and a branch the Profile protects, leaving the approval unused. Pick it when an Epic Manager says its Epic is ready to land, naming the landing branch as the landing target, and start it with `--from <epic branch> --base <landing target>`: no landing Ask is put to the Human for an Epic, because each piece's demo approval already approved that piece. It takes `--input check_command='<command>'` for a check narrower than the project's, as the builds and `factory-task` do, and every check it runs and the landing then use that command in place of `FACTORY_CHECK`; its checks and recheck go through `bin/full-check`, holding a full-check slot while they run and each saving the check's whole output in the Run's artifacts for its step; its recheck skips the full check when tree and command match the checks node's recorded pass in the same Run, and its landing node names that pass to `factory land` so the squash check there skips on the same match, giving the joined tree one full check and not three (fac-as77.44.3). Its landing goes through `factory land`, which gives its bin/land call this Run's artifacts folder, so the landing's squash check saves its whole output there as `squash-check-output`, at the path its refusal names if it fails (fac-as77.67.2). A promotion of develop onto main is not this Workflow's: it keeps its landing Ask on the root Bead and `factory land --promote`.
- **factory-task**: one node does the Bead, with no review. It either answers (research, a brainstorm, a plan, an explanation), and the answer is its output in `archon workflow get`, or makes a change the Bead spells out exactly, which the checks gate before the landing. Pick it for anything one careful step can finish. It takes `--input check_command='<command>'` for a Bead whose honest check is narrower than the project's, as both builds do; `factory-task` keeps its one check, where a scoped command stands in at its checks and its landing alike; its checks node goes through `bin/full-check`, holding a full-check slot while it runs, saving the check's whole output in the Run's artifacts and showing only its last forty lines with a line naming that file.
- **factory-research**: two nodes look into one question in parallel, and a third combines their findings into one file that opens with a short answer. Pick it when a question needs long reading that would fill your own context.
- **factory-register**: registers a repo with Archon from its main checkout, with one shell node and no model. Not for a Bead: `bin/archon-register` runs it when an EM starts in its Epic's worktree, because Archon finds a worktree's project only through the main checkout's registration.

## Continuing a withheld Run

A build whose review withholds approval leaves the Run's commits on its branch and the
review's findings as a comment on the Bead. To make a second pass, start the same Workflow
again with `--adopt` and the withheld Run's id, and the same message the first Run used:

```bash
archon workflow run factory-build --adopt <withheld run id> --detach "$FACTORY_PM_AGENT · <bead id>"
```

Archon reuses the withheld Run's worktree, or checks out its branch when the worktree is
gone, so the second pass starts from the commits that already stand; it also sets
`ADOPTED_RUN_DIR` to the earlier Run's artifacts folder. The Run's `prompts` node sees that
and adds `prompts/second-pass.md` to the work prompt: the work agent reads the withholding
review in the Bead's comments before it changes anything, fixes each finding that holds, says
why in a Bead comment and its final message for a finding it judges wrong (never keeping that
reason for a commit message), and does not redo work that stands. Everything
after the work node is the same build, so the second pass gets the same reviews and the
same landing. A Run started without `--adopt` gets the work prompt exactly as before.

Two things to know. `--adopt` cannot be combined with `--base`, `--branch`, `--from`,
`--no-worktree` or `--resume`, because adoption resolves its own lane from the earlier
Run, so an EM that leads a worktree drops its usual `--base` for this Run;
`bin/land` still lands it on the branch the chain of adopted Runs started from, which it
reads with `bin/base` (fac-02k). And the work node's `changed-files` check still needs a
change to the tree, so a second pass that fixes anything makes a new commit; one whose
findings all prove wrong changes nothing, so its Run ends at work-finished with the
agent's reasons on the Bead for the Project Manager to judge.

## Checks

Each AI node can be held to checks that run when its agent tries to finish; a failing check sends the agent back with its message, at most twice (Flows, fac-qpv.3). A Workflow lists a node's checks in `flows/<name>` beside its YAML, one per line, and the node's prompt begins with `$prompts.output.marker_<name>`, which the `prompts` node prints when given the Workflow's folder; that key spells the file's dashes as underscores, so `flows/look-a` is `marker_look_a`. That node reads the Workflow's YAML and fails, naming the file, when a flows file names no node or a prompt asks for a marker no flows file produces, so a mismatch stops the Run before an unchecked agent starts (fac-wtw). The checks, each one job with no conditions: `changed-files`, `no-changes`, `file-exists <path>` (worktree, or relative to the Run's artifacts), `check-passes`, `closing-account`. Assign only the checks that fit the node: a build's work node `changed-files`, `check-passes`, `closing-account`; a research node its findings file and `no-changes`. A build runs `work-finished` after its checks, so failed checks end the Run before the reviews. A Workflow is the one place a node's checks live: when a Bead's definition of done differs from its Workflow's checks, fork the Workflow with that node's `flows/` file and start the Run on the fork; a Bead never restates them.
