# Nodes

The node library: every kind of node the core Workflows use, so a Project Manager can build a
Workflow of its own by pasting what it needs. Read it beside the `archon` skill, which has the full
syntax. An agent's prompt text lives in the Factory's `prompts/` folder,
`~/.local/share/factory/prompts/`, which the `prompts` node prints; this page names it only.

Paste a snippet into the `nodes:` list of a Workflow folder, beside its `fixtures/`, then run
`archon workflow test <name>`. An AI node names a role, never a model: its `model:` is a
preference list that keeps the role first and ends in a tier, such as `model: ["@work", medium]`,
`["@spec-review", large]`, `["@standards-review", large]`, `["@demo", medium]` or
`["@scout", medium]` — the form `archon validate workflows` accepts for a global Workflow, where a bare `@alias` is not portable. On a Factory Mac the role
alias resolves first, so the role's Chain still sets the model and thinking level (the Human,
2026-11-06); the tier only applies where the alias is missing, and install binds every tier to
the work Chain (`bin/archon-roles`), so `@work`'s `medium` and the reviews' `large` fall back to
that Chain. Write no `effort:` and no seat. Its prompt starts with `$prompts.output.<prompt>` for
its kind; a checked
node's also starts with `$prompts.output.marker_<node>`, which finds its file in the Workflow's
`flows/`, while a review node has none, since Archon holds it to its `output_format`. A checked
node also carries `pi: {interactive: true}`: its Flow checks run after its agent's last message,
outside any tool call, so the Factory's flow-check-heartbeat extension reports them as activity
while they run, and Archon's pi provider turns that report into a watchdog reset only on an
interactive node -- without it, a check longer than the node's idle timeout times the node out
and Archon retries finished work (fac-as77.95). Every other node keeps Archon's default.

## The AI nodes

### The work agent (`work`)

Builds a Bead test first, at the seam it names, checks it and commits. This is the node a build is
built around. Prompt `work` (`prompts/work.md`); role `@work`; tools: all of pi's; Flows
`flows/work`: `changed-files`, `check-passes`, `closing-account`. On a Run started with `--adopt`
on a withheld Run, `bin/node-prompts` adds `prompts/second-pass.md` to that prompt, so the agent
reads the withholding review in the Bead's comments first and does not redo work that stands (see
"Continuing a withheld Run" in the router). Its `idle_timeout` is 20 minutes, not the five the
other checked nodes keep, because its check runs silently after the agent's last message and a
loaded full check has taken longer than five (fac-ppq).

```yaml
  - id: work
    depends_on: [bead, prompts]
    model: ["@work", medium]
    pi:
      interactive: true
    idle_timeout: 1200000
    prompt: |
      $prompts.output.marker_work
      $prompts.output.work

      $bead.output
```

### The task agent (`task`)

Does a Bead in one step, with no review: gives the answer the Bead asks for as its last message, or
makes the change the Bead spells out and commits it. For a research answer, a brainstorm, a plan, or
work one careful step can finish. Prompt `task` (`prompts/task.md`); role `@work`; tools: all of
pi's; Flows `flows/task`: `closing-account`.

```yaml
  - id: task
    depends_on: [bead, prompts]
    model: ["@work", medium]
    pi:
      interactive: true
    idle_timeout: 300000
    prompt: |
      $prompts.output.marker_task
      $prompts.output.task

      $bead.output
```

### The spec review agent (`spec`)

Reads the diff and judges only whether it does what the Bead and its Epic's Spec asked, no less and
no more, and whether anything ends in an error. It withholds only for an unmet criterion, a crash or
error a person can reach inside the Bead's scope, or a test that does not test what it claims, and
classes every finding. It changes nothing. Prompt `review_spec`
(`prompts/review_spec.md`); role `@spec-review`, whose Chain is its own because this review matters
most; tools: read and bash; no Flows file. Its `output_format` is the review verdict the nodes after
it read. Every AI node after the first says `context: fresh`: Archon otherwise continues the
previous AI node's session, and a review inside the work agent's session is not independent.

```yaml
  - id: spec
    depends_on: [work-finished, code-map]
    context: fresh
    model: ["@spec-review", large]
    idle_timeout: 300000
    allowed_tools: [read, bash]
    prompt: |
      $prompts.output.review_spec

      The diff is `git diff $BASE_BRANCH...HEAD`; the commits are `git log --oneline $BASE_BRANCH..HEAD`.

      $bead.output

      $checks.output
    output_format:
      type: object
      properties:
        approved: {type: boolean}
        feedback: {type: string}
        findings:
          type: array
          items:
            type: object
            properties:
              class: {type: string, enum: [unmet_criterion, reachable_error, false_test, document, note]}
              needs_manager: {type: boolean}
              text: {type: string}
            required: [class, needs_manager, text]
      required: [approved, feedback, findings]
```

### The document findings (`document-findings`)

Turns the spec review's findings into readable lines through `bin/review-findings`, keeping only the
`document` findings: a false or incomplete sentence in a document or a comment, each with its file and
line. The standards review's prompt splices its output in as `$document-findings.output`, and corrects
every line, even in a file the diff does not touch (`fac-as77.47.1`).

```yaml
  - id: document-findings
    depends_on: [spec]
    when: "$spec.output.approved == true"
    bash: |
      findings=$spec.output.findings
      printf '%s' "$findings" | "$HOME/.local/share/factory/bin/review-findings" document
```

### The spec review's notes (`spec-notes`)

On an approved spec review, turns only its `note` findings into readable lines through
`bin/review-findings` and leaves them on the Bead as one comment — on the Epic, in
`factory-epic-review`, which uses these same two nodes — so its Epic Owner can decide
whether each note becomes a new Bead with its own requirement (its Project Manager when the Epic
has no Owner) (fac-as77.47.2, fac-as77.47.4). It runs before the standards review, which depends on it, so the
comment is on the Bead even when that review then withholds. Only after the comment lands does
it write how many notes there are to the `spec-notes` note, which `bin/finish` names, with the
Bead or Epic, in the landed Notice (in a review-only approved final review, in its ending
Notice too); with no notes there is no comment and no count, and the Notice reads as it did
before this node existed. The count is taken from the findings JSON
itself, not from the printed lines, so a note whose text spans lines or quotes a line that
starts a note still counts once.

```yaml
  - id: spec-notes
    depends_on: [spec]
    when: "$spec.output.approved == true"
    bash: |
      findings=$spec.output.findings
      lines=$(printf '%s' "$findings" | "$HOME/.local/share/factory/bin/review-findings" note) || exit $?
      if [ -z "$lines" ]; then
        rm -f "$ARTIFACTS_DIR/spec-notes"
        exit 0
      fi
      bd comments add "$("$HOME/.local/share/factory/bin/bead" --id "$ARGUMENTS")" "Spec review notes in Run $WORKFLOW_ID; the spec review approved the Run, and these notes do not withhold approval:
      $lines" || exit $?
      count=$(printf '%s' "$findings" | "$HOME/.local/share/factory/bin/review-findings" count note) || exit $?
      printf '%s\n' "$count" >"$ARTIFACTS_DIR/spec-notes"
```

### The standards review agent (`standards`)

Judges whether the change follows the repo's coding standards and avoids a baseline of code smells,
fixing inside the diff what it finds and committing, and correcting every document finding the spec
review handed it, even in a file the diff does not touch; it withholds only for a defect it cannot fix
there or a document finding it cannot correct. Prompt `review_standards` (`prompts/review_standards.md`); role `@standards-review` (its own
Chain, `chain/standards-review`); tools: all of pi's; no Flows file; the same verdict.

```yaml
  - id: standards
    depends_on: [spec, document-findings, spec-notes]
    when: "$spec.output.approved == true"
    context: fresh
    model: ["@standards-review", large]
    idle_timeout: 300000
    prompt: |
      $prompts.output.review_standards

      The diff is `git diff $BASE_BRANCH...HEAD`; the commits are `git log --oneline $BASE_BRANCH..HEAD`.

      The spec review's document findings are below, each with its file and line; when
      there are none, the lines below that heading are empty. Correct every one, even in a
      file the diff does not touch, and withhold approval if you cannot correct one:

      $document-findings.output

      $bead.output
    output_format: {type: object, properties: {approved: {type: boolean}, feedback: {type: string}}, required: [approved, feedback]}
```

### The demo agent (`demo`)

Records a video of the change working for a Human gate, following the `record-demo` skill, and
changes nothing in the repo. Role `@demo` (its own Chain, `chain/demo`); tools: read, bash and
write; prompt: written into the node; no Flows file, because the gate reads the video's file.

```yaml
  - id: demo
    context: fresh
    depends_on: [land-hold]
    model: ["@demo", medium]
    idle_timeout: 300000
    allowed_tools: [read, bash, write]
    prompt: |
      Record a demo video of this Bead's change working, for the Human's taste-and-fit
      check. Read ~/.local/share/factory/skills/record-demo/SKILL.md and follow it. Save
      the video as "$FACTORY_DEMOS/$WORKFLOW_ID.mp4" (FACTORY_DEMOS is in your
      environment). Do not change, commit or push any file in this repo. Never run
      `rm -rf` on a folder you did not create, including the folder
      `$FACTORY_DEMOS` names: remove only the files you made, by exact path.

      $bead.output
```

### The scout agents (`look-a`, `look-b`)

Two independent looks at one question, in parallel, each writing its findings and evidence to a file
in the Run's artifacts, so the Project Manager's context stays free. Role `@scout` (its own
Chain, `chain/scout`, shared with the Scouts a Manager sends); tools: read and
bash; prompt: written into the node; Flows `flows/look-a` and `flows/look-b`: `file-exists
findings-a.md` and `file-exists findings-b.md`, each with `no-changes`.

```yaml
  - id: look-a
    depends_on: [prompts]
    model: ["@scout", medium]
    pi:
      interactive: true
    idle_timeout: 300000
    allowed_tools: [read, bash]
    prompt: |
      $prompts.output.marker_look_a
      Research this question for a Project Manager who will act on the answer.
      The message starts with the Project Manager's pane and " · "; the question follows:
      $ARGUMENTS

      Read the repo, its docs and anything installed. To look up the web, search the web with
      the `web_search` tool, read pages with `fetch_content` or `curl`, and cite each result's
      URL; when search is unavailable or fails, say so in your answer and never present your own
      knowledge as a search result; and never put personal details (a person's name, an email
      address, a private project's name or code) in a search query, because queries go to a third
      party.
      Do not change any file in the repo. Write your findings, with the evidence for
      each (file paths, URLs, command output), to $ARTIFACTS_DIR/findings-a.md.

  - id: look-b
    depends_on: [prompts]
    model: ["@scout", medium]
    pi:
      interactive: true
    idle_timeout: 300000
    allowed_tools: [read, bash]
    prompt: |
      $prompts.output.marker_look_b
      Research this question for a Project Manager who will act on the answer.
      The message starts with the Project Manager's pane and " · "; the question follows:
      $ARGUMENTS

      Read the repo, its docs and anything installed. To look up the web, search the web with
      the `web_search` tool, read pages with `fetch_content` or `curl`, and cite each result's
      URL; when search is unavailable or fails, say so in your answer and never present your own
      knowledge as a search result; and never put personal details (a person's name, an email
      address, a private project's name or code) in a search query, because queries go to a third
      party.
      Do not change any file in the repo. Write your findings, with the evidence for
      each (file paths, URLs, command output), to $ARTIFACTS_DIR/findings-b.md.
```

### The combined findings node (`combine`)

Reads the two research files and writes one combined account: the answer in at most five sentences,
then where they agree, where they disagree and what is unknown. Role `@scout`; tools: read and write;
prompt: written into the node; Flows `flows/combine`: `file-exists findings.md`, `no-changes`.

```yaml
  - id: combine
    depends_on: [look-a, look-b]
    model: ["@scout", medium]
    pi:
      interactive: true
    idle_timeout: 300000
    allowed_tools: [read, write]
    prompt: |
      $prompts.output.marker_combine
      The Run's message starts with the Project Manager's pane and " · "; the question follows: $ARGUMENTS
      Two scouts answered it. Their findings are in $ARTIFACTS_DIR/findings-a.md and $ARTIFACTS_DIR/findings-b.md.
      Write one combined account to $ARTIFACTS_DIR/findings.md. Begin it with the answer
      in at most five sentences, then where they agree, where they disagree and which
      evidence is stronger, and what is still unknown.
```

## The shell nodes

### The Bead and the prompts (`bead`, `prompts`)

`bead` first records the repo's shared git config (`bin/git-config-guard record`, fac-as77.3),
and fails the node when that record fails, so the Run stops before any work is spent on a
guard that never ran; then it prints the Bead from the end of the Run's message, so each later node takes it from
`$bead.output`. `prompts` prints the Factory's prompts as JSON and one Flows marker for each file in
the Workflow's `flows/`, and fails, naming the file, when a Flows file names no node or a prompt
asks for a marker no Flows file produces. It also appends `prompts/second-pass.md` to the `work`
convention when Archon started the Run with `--adopt`, which sets `ADOPTED_RUN_DIR`; without
`--adopt` the conventions print as they are. Every Workflow with an AI node has it; the last word is
this Workflow's folder, so change it to yours.

```yaml
  - id: bead
    bash: |
      "$HOME/.local/share/factory/bin/git-config-guard" record || exit 1
      "$HOME/.local/share/factory/bin/bead" "$ARGUMENTS"

  - id: prompts
    bash: 'FACTORY_CHECK="${INPUTS_CHECK_COMMAND:-$FACTORY_CHECK}" "$HOME/.local/share/factory/bin/node-prompts" "${LIBRARY:-$ARCHON_HOME/workflows}/factory/factory-build"'
```

### The shared git config (`git-config`)

A Run's worktree shares the main checkout's git config, so a `git config` write in the work or
task node would rewrite the live repo. The `bead` node (`bin/git-config-guard record`) copies that
shared config into the Run's artifacts before any agent node; this node, immediately after the
work or task node, restores the guarded keys that changed and names them in
`git-config-changed.txt` in the artifacts. A guarded key is every key outside the `branch.*` and
`remote.*` sections: landing's `git push -u`, `archon complete` and parallel Runs own those
sections and write them in the same shared file during this Run's window, so the guard restores
only the keys that changed, by `git config` set or unset, never by copying the whole file back.
With no guarded change it writes nothing. A build's `work-finished` names the changed keys on the
Bead and `bin/finish` names them in the Notice — the only place a task Run, which has no
`work-finished` node, tells the Manager that started it (fac-as77.3, fac-as77.81.7).

```yaml
  - id: git-config
    depends_on: [work]
    bash: '"$HOME/.local/share/factory/bin/git-config-guard" restore'
```

### The checks (`checks`)

Runs the Run's check and prints its last forty lines under `CHECKS PASSED`, `CHECKS FAILED` or, when a signal stops the full check while it waits or runs, `CHECKS STOPPED` (fac-9d33). In
the builds it is the Bead's scoped check: the Run's `check_command` input when one is given, and
the project's full `FACTORY_CHECK` from the project's `.archon/.env` when not — the same command
the work agent was held to by its Flows file's `check-passes` while it worked, which this node
runs again in a shell node after the agent has finished and the shared git config has been
restored (`git-config` above), for the spec review to read. Recheck after the standards review
and the landing through `bin/land` are different: they always run the full `FACTORY_CHECK`,
never a scoped check, so a build Run given a scoped check still lands only on the full check
(fac-as77.44.1). A Node project's dependencies are prepared through the shared-install
helper (`~/.local/share/factory/bin/shared-deps`) when the project has a root
`package-lock.json` beside its root `package.json`, in a scoped check as in the full check:
the helper links the worktree's `node_modules` to the one shared install built for those
pins, builds it once, and rekeys to a new shared install when the lockfile changes, so the
checks node, recheck and the landing reuse the link instead of installing privately in every
worktree. No check runs `npm ci` or another installer over a `node_modules` link the helper
made: an installer over the link empties the shared install every worktree reads. Where the
helper does not fit (no root lockfile, or it steps aside with no link), the check keeps its
own install step as today.

Every run of the full check goes through `bin/full-check`, which holds one
of the Mac's full-check slots while the check runs — two at once unless the Profile's
`FULL_CHECKS` names another number, across every project on the Mac (fac-as77.44.2): in the
builds that is this node when no scoped check is given, recheck, and `bin/land`'s squash
check at the landing. A scoped check takes no slot, so the builds' checks node above runs it
directly. Either way the check's whole output stands in the Run's artifacts as
`checks-output` — `bin/full-check` writes it on the full path and the node itself on
the scoped path — and the lines shown end with one naming that file, so a failing
test printed early is still on record for the reviews (fac-as77.67.1). `factory-task` keeps
its one check instead: its checks node and its landing run the scoped command when given, as
its snippet shows, and its checks node goes through
`bin/full-check` like the epic review's checks and recheck do.

Every run of the full check in a Run also records its wait for a slot as it happens in
`full-check-events` in the Run's artifacts folder, one JSON object per line, for a screen
watching Runs — the archon-bar Runs menu and the status page — to read while the wait
lasts (fac-as77.73.1). `bin/full-check` writes a `waiting` line the moment it finds no
free slot and an `ended` line when the check ends, and the human-readable
`full-check-timings` line stays as it is. A check stopped by a signal while it waited or ran still writes its `ended` line, marked `result: "stopped"`, saves what output it has in its step's output file, and says in its last line that it was stopped rather than that it failed, so a review can tell a stopped check from a failing one (fac-9d33). A stopped helper exits 128 plus the signal it received, whatever its check exited with (a check that traps the signal and exits 0 or 1 was still stopped), and its last line always begins `full-check: stopped`. The checks nodes above report that ending as `CHECKS STOPPED` and save `STOPPED` where they save a result, and a recheck node's own output begins with that line before its exit status, so neither wait leaves a review with the waiting line alone. They read the stop from that last line, never from a range of exit codes: a check killed by a signal of its own also exits 128 plus that signal (137 for SIGKILL, say), so a status range would call a crashed check stopped. The two lines a waited check leaves are:

```json
{"event": "waiting", "node": "recheck", "label": "recheck", "run": "<run id>", "project": "<project>", "wait_began": "2026-12-18T01:23:45.123Z"}
{"event": "ended", "node": "recheck", "label": "recheck", "run": "<run id>", "project": "<project>", "wait_began": "2026-12-18T01:23:45.123Z", "wait_ended": "2026-12-18T01:25:01.456Z", "check_ended": "2026-12-18T01:26:00.789Z", "seconds_waited": 76.333, "seconds_run": 59.333, "result": "passed"}
```

`node` is the Archon node the check runs in, the one its caller names through the
`FULL_CHECK_NODE` environment variable: each `checks` and `recheck` node names itself,
and a landing node names itself (`land`, `land-hold` or `land-epic`) so its squash check
records that node with the label `squash check`; a check whose caller names no node
records `node` empty rather than guessing. `run` is the Run's `WORKFLOW_ID` and
`project` the folder of the repository's main checkout, each empty when the helper can
name none. A landing whose squash check was stopped refuses in stopped words — the check was stopped before it finished on the squashed tree, so the base is not pushed — rather than saying the check failed (fac-9d33). A `land-epic` squash check's lines always carry `run` empty, because
`factory land` removes `WORKFLOW_ID` before it calls `bin/land`; the file still stands
in that Run's artifacts folder, which names the Run. Every time is ISO 8601 in UTC. A
check that found a slot at once writes only its `ended` line, with `wait_began` and
`wait_ended` null and `seconds_waited` 0. A
check outside any Run names no artifacts folder and writes no `full-check-events` at
all. Nothing in the Factory reads this file back except tests.

An empty check command fails a node
that runs the check, naming the missing `FACTORY_CHECK` (and, where a scoped check could fill
it, the missing `check_command`), rather than passing a check that never ran: `sh -c ""` exits 0.

```yaml
  - id: checks
    depends_on: [git-config]
    bash: |
      FACTORY_CHECK="${INPUTS_CHECK_COMMAND:-$FACTORY_CHECK}"
      if [ -z "$FACTORY_CHECK" ]; then echo "CHECKS FAILED: the project has no FACTORY_CHECK in .archon/.env and the Run was given no check_command" >&2; exit 1; fi
      if [ -n "${INPUTS_CHECK_COMMAND:-}" ]; then
        if out=$(sh -c "$FACTORY_CHECK" 2>&1); then r=PASSED; else r=FAILED; fi
        printf '%s\n' "$out" >"$ARTIFACTS_DIR/checks-output"
        out=$(printf '%s\n%s\n' "$(printf '%s\n' "$out" | tail -40)" "The whole output is saved at $ARTIFACTS_DIR/checks-output")
      else
        trap '' TERM INT HUP
        out=$(FULL_CHECK_NODE=checks "$HOME/.local/share/factory/bin/full-check" checks "$FACTORY_CHECK" 2>&1); status=$?
        trap - TERM INT HUP
        if [ $status -eq 0 ]; then r=PASSED; elif printf '%s\n' "$out" | tail -n 1 | grep -q '^full-check: stopped'; then r=STOPPED; else r=FAILED; fi
      fi
      printf 'CHECKS %s\n%s\n' "$r" "$out"
```

The node ignores the termination signals around its full-check call only: a signal that
ends the Run then reaches `bin/full-check`, which records the check stopped and exits 128
plus the signal, while the node shell lives to report it; and the trap is reset after the
call, so the scoped check, a plain command, keeps the signals a Run's shell gives it
(fac-9d33).

A Workflow whose node may answer instead of commit has no check to run: it marks the Run so the
landing skips, and the answer is the node's last message. This is how `factory-task` tells a
research answer from a change.

```yaml
  - id: checks
    depends_on: [git-config]
    bash: |
      FACTORY_CHECK="${INPUTS_CHECK_COMMAND:-$FACTORY_CHECK}"
      if [ -z "$(git log --oneline "$BASE_BRANCH..HEAD")" ]; then
        touch "$ARTIFACTS_DIR/no-commits"; echo "CHECKS SKIPPED: the Run made no commits"
      else
        if [ -z "$FACTORY_CHECK" ]; then echo "the project has no FACTORY_CHECK in .archon/.env and the Run was given no check_command" >&2; exit 1; fi
        trap '' TERM INT HUP
        out=$(FULL_CHECK_NODE=checks "$HOME/.local/share/factory/bin/full-check" checks "$FACTORY_CHECK" 2>&1); status=$?
        trap - TERM INT HUP
        if printf '%s\n' "$out" | tail -n 1 | grep -q '^full-check: stopped'; then printf 'CHECKS STOPPED\n'; fi
        printf '%s\n' "$out"
        exit $status
      fi
```

### The checks after the work (`work-finished`, `recheck`)

`work-finished` reads the Flows failures the work agent finished with, and when there are any it
comments them on the Bead and fails, so neither review runs and no usage is spent reviewing
unfinished work. One failure it spends instead (fac-as77.103): when this Run adopts an earlier
one, the branch already differs from its base, and the work standing on that branch was
never reviewed — no Run in the chain ever ran a review, or HEAD differs from the commit
the latest review in the chain started on (`execution.invocation.checkoutStart.commit`) —
a `changed-files` failure alone passes, because that check compares the tree with where
this pass's work node started, not with the Run's base, and the reviews run on the work
as committed. A withheld Run's adopting pass whose findings all prove wrong, whose HEAD
still equals the commit the latest review started on, still ends here, as it always has. `recheck` runs the full check (`FACTORY_CHECK`, never the Run's scoped
check_command) again after the standards review, which may have changed files, and fails the
node, and so stops the landing, when it fails. It is the one full run of a build given a scoped
check, and a Run given no scoped check behaves exactly as today: the full check everywhere.
It runs through `bin/full-check`, holding one of the Mac's full-check slots while it runs,
so it waits — saying so, and for whom — when the Mac's slots are all taken (fac-as77.44.2).

```yaml
  - id: work-finished
    depends_on: [checks]
    bash: '"$HOME/.local/share/factory/bin/work-finished" "$("$HOME/.local/share/factory/bin/bead" --id "$ARGUMENTS")"'

  - id: recheck
    depends_on: [standards]
    when: "$standards.output.approved == true"
    bash: |
      if [ -z "$FACTORY_CHECK" ]; then echo "the project has no FACTORY_CHECK in .archon/.env" >&2; exit 1; fi
      trap '' TERM INT HUP
      out=$(FULL_CHECK_NODE=recheck "$HOME/.local/share/factory/bin/full-check" recheck "$FACTORY_CHECK" 2>&1); status=$?
      trap - TERM INT HUP
      if printf '%s\n' "$out" | tail -n 1 | grep -q '^full-check: stopped'; then printf 'CHECKS STOPPED\n'; fi
      printf '%s\n' "$out"
      exit $status
```

### The code map (`code-map`)

Rebuilds code-review-graph's map in the Run's worktree and prints its `detect-changes`
report for the Run's diff against the base branch, which the standards review prompt
splices in as `$code-map.output` and which is also written to the Run's artifacts as
`code-map.md`. The spec review depends on it, so the map that review queries is built
before that review starts, and it never fails: a Mac without the tool, or a build the
tool cannot finish, leaves a one-line note in both places instead, so the Run always
reaches the review, which then judges from the diff alone (`bin/code-map`).

```yaml
  - id: code-map
    depends_on: [work-finished]
    bash: '"$HOME/.local/share/factory/bin/code-map"'
```

### The withheld review (`spec-withheld`, `standards-withheld`)

A withheld review's findings go on the Bead as a comment, so its Epic Owner can decide (its Project Manager when the Epic has no Owner), and the
landing does not run. A spec review's findings are turned into readable lines by `bin/review-findings`, so the comment holds the verdict and
every finding with its class and its `needs_manager` value. Once the comment lands, the node writes a `withheld` note naming the review, and
`bin/finish` turns it into a Notice about a review stop rather than a node that failed.

```yaml
  - id: spec-withheld
    depends_on: [spec]
    when: "$spec.output.approved == false"
    bash: |
      feedback=$spec.output.feedback
      findings=$spec.output.findings
      lines=$(printf '%s' "$findings" | "$HOME/.local/share/factory/bin/review-findings") || exit $?
      bd comments add "$("$HOME/.local/share/factory/bin/bead" --id "$ARGUMENTS")" "Spec review withheld approval in Run $WORKFLOW_ID; the commits stay on its branch:
      $feedback
      $lines
      The whole output of the checks step is saved at $ARTIFACTS_DIR/checks-output." || exit $?
      printf '%s\n' "the spec review" >"$ARTIFACTS_DIR/withheld"

  - id: standards-withheld
    depends_on: [standards]
    when: "$standards.output.approved == false"
    bash: |
      feedback=$standards.output.feedback
      bd comments add "$("$HOME/.local/share/factory/bin/bead" --id "$ARGUMENTS")" "Standards review withheld approval in Run $WORKFLOW_ID; the commits stay on its branch:
      $feedback
      The whole output of the checks step is saved at $ARTIFACTS_DIR/checks-output." || exit $?
      printf '%s\n' "the standards review" >"$ARTIFACTS_DIR/withheld"
```

### The landing (`land`)

Lands the Run's commits the way the Mac's Profile says: a pull request into the base branch and its
squash merge, or the commits squashed onto the base branch, checked again on that tree
(unless this Run's recheck already passed it, as above) and pushed. It refuses a
protected target before any git command moves a branch, and is the pull request, the merge and the
push in one node. A build's landing node gives it only the ambient `FACTORY_CHECK`, never the
Run's scoped check_command, so the squash it checks is judged by the full check even on a Run
scoped for the work and reviews. That squash check runs through `bin/full-check` inside
`bin/land`, holding one of the Mac's full-check slots like every other full check
(fac-as77.44.2), and saves its whole output as `squash-check-output`, named in the
refusal when it fails (fac-as77.67.1); the landing node also names itself through
`FULL_CHECK_NODE`, so that squash check's lines in `full-check-events` record the
`land`, `land-hold` or `land-epic` node it ran in (fac-as77.73.1). Around that call only,
`bin/land` ignores the termination signals, so a signal that ends the Run reaches the
helper, which records the check stopped, while `bin/land` lives to refuse in stopped words
(the check was stopped before it finished on the squashed tree, so the base is not
pushed) rather than saying it failed (fac-9d33); the trap is reset right after, so its
steps before and after keep the signals a person's Ctrl-C gives them. A passed full check records the tree it passed and the command it ran in
the Run's artifacts through `bin/full-check-record`, the one holder of that record's format
and match, so when the squash tree and the check command are
exactly the tree and command this Run's recheck already passed — the base has not moved
since — `bin/land` skips the squash check and its landing note says it skipped it for that
reason; any other squash tree is checked in full as before, refusing on failure, so nothing
lands unchecked (fac-as77.44.3). A passed check records nothing while uncommitted or
untracked work stands in the folder it ran in, since that work is not in the tree a record
would name; such a Run's squash is therefore still checked in full. The epic review's
recheck follows the same rule against its checks node's pass, its standards node may commit fixes on the joined commit, and
its landing node names that same pass record to `factory land`, which gives
its `bin/land` call this Run's folder, so `bin/land` reads the record where it stands there
and its squash check then skips on the same match — so where its check left
nothing standing, an unfixed joined tree gets one full check and not two, not
three, while a fixed one gets its second at the recheck and its landing skips
on that pass; where its check left files, no pass was recorded, the recheck
runs the check again, and the landing checks the squash in full. The base is `--base`, or, when the Run adopts an earlier one, the base the chain
of adopted Runs started from, read with `bin/base`, and otherwise `$BASE_BRANCH`: Archon refuses
`--base` with `--adopt`, so an adopting Run's own `$BASE_BRANCH` is the project's default branch
(fac-02k).

```yaml
  - id: land
    depends_on: [recheck]
    bash: 'FULL_CHECK_NODE=land "$HOME/.local/share/factory/bin/land"'
```

A Workflow with a Human gate holds it before the base branch moves: `--hold` opens the pull request,
or squashes the commits and checks the squashed tree, then stops and leaves a `held` note naming
what it holds, which the gate quotes.

```yaml
  - id: land-hold
    depends_on: [recheck]
    bash: 'FULL_CHECK_NODE=land-hold "$HOME/.local/share/factory/bin/land" --hold'
```

### The Epic's target, approval, verdict, restore and landing (`epic-target`, `stand-on-joined`, `save-worktree-before-standards`, `approve-epic`, `restore-worktree`, `record-verdict`, `land-epic`)

`factory-epic-review` takes an Epic id, because the Run reviews a whole Epic branch, not one Bead's
commits on a branch of its own. `epic-target` resolves the Epic branch from its `epic-branch:` label,
fetches that branch from origin through `bin/epic-branch-fetch`, the one fetch `bin/epic-ready`
also makes, and takes origin's tip as the Epic head, the base branch the Run
was started with (`$BASE_BRANCH` from `--base`) and that base's commit (origin's tip where the repo
has an origin, so a stale local branch is never joined by mistake), then joins the base commit
and the Epic head with `git merge-tree --write-tree`, makes a local commit of the joined tree
that no branch names, and stands the Run's worktree on it detached, so the checks and both
reviews judge the tree the Epic makes once joined with its base; the join itself moves no branch
and no remote ref. A local Epic branch only behind origin is no failure, and one holding
commits origin lacks fails the node before any review runs, with one plain sentence naming the
branch and the unpushed commits and saying to push, commented on the Epic in the same words
(fac-as77.75). When origin could not be fetched, it likewise fails before any review runs, with one
plain sentence saying origin could not be fetched, commented on the Epic in the same words
(fac-as77.75.2). The local branch is the head only where the repo has no origin remote at all:
with an origin, an Epic branch origin does not hold fails the same way, naming the commits no
remote holds. It writes the branch, base, base commit, Epic head,
joined tree and joined commit to the Run's artifacts for the verdict nodes and prints all of it for the
reviews' prompts. `stand-on-joined` then stands the worktree in the right place before
both reviews, on every pass: it runs with `always_run: true`, so Archon reruns it on
every resumed pass instead of counting it done from an earlier one, and the spec and
standards reviews depend on it, so it finishes before a resumed review starts. The
epic review's `checks` node depends on it too, so a resumed check never starts on
the tree `restore-worktree` left while this node checks out the joined commit under it. It
leaves HEAD alone when HEAD already descends from the joined commit and from any saved
fix commit — a Run stopped dead after the standards review committed, before anything
saved that commit, keeps it — and otherwise checks out the saved fix commit, or the
joined commit when none is saved, failing with one plain sentence when it cannot, so a
resumed review never judges the starting branch's tree `restore-worktree` left it on.
The fix commit is saved in one place, `bin/epic-review-save-fix`, which the epic
review's `git-config` node and `restore-worktree` both call: it saves HEAD only when
HEAD differs from the joined commit, descends from it, and descends from any fix
commit already saved, so a saved fix only ever moves forward to a commit containing
it, and `restore-worktree` calls it before leaving the commit, so a standards review
that committed a fix and then failed keeps it saved. Between the spec review and
the standards review, `save-worktree-before-standards` saves a list of everything
that differs from HEAD in the worktree — tracked files changed against HEAD and
untracked files git does not ignore, each with a hash of its content, the code
map node's `.code-review-graph` folder left out — through
`bin/epic-review-worktree-state`, the one helper that makes the list. It is
taken after the spec review because that review may run tests that leave files
too, and it is not `always_run`, so a resumed Run keeps the list saved before
its first standards review. The epic review's `git-config`
node refuses with one plain sentence when HEAD is neither the joined commit nor a
descendant of it — a resumed pass finds the worktree back on the starting branch, or still on
the joined or fix commit when files left here blocked `restore-worktree`'s checkout, and
must never overwrite a saved fix with that branch's head — and works out its
`standards-left-changes` note afresh on each pass, clearing any old one first, by
making the same list through the same helper and keeping the note only for a
line the saved list does not hold: a new file, or a file whose content changed
again. A saved line that is gone is no reason to stop, so files a project's own
check or the spec review left stop nothing, and are never deleted or reset; a
resumed Run still charges a failed standards review's edits to it, unless the
resumed review commits or removes them. A branch the repo cannot name fails the node, and a join that conflicts records
the failure on the Epic naming the base commit, the Epic head and the conflicting paths, approves
nothing and fails the node before any review. Its recheck stands on the saved fix commit, or the
saved joined commit when there is none, before it reads the tree, so a resumed pass — which finds
the worktree restored to its starting branch, or still on the saved commit when files left here
blocked that checkout — checks the version the reviews judged and never
approves a fix from a check run on the restored HEAD, and clears any refused reason and any
earlier `recheck-result` and `recheck-passed-commit` note at its start, so no pass reports or reads the last pass's reason or
result as its own. When its check passes, and when it skips on a matching pass
record, it saves the commit it stood on in that note. `approve-epic` runs only after both reviews approve
and the check passes again: where the standards review committed fixes on the joined commit and
the recheck passed on them, and the recheck's `recheck-passed-commit` note names
that fix commit, it first moves the Epic branch to the fix commit through
`bin/epic-branch-move` — fast-forwarding the worktree holding the branch (the Epic Manager's) with
`git merge --ff-only` first, so git's own refusal of that fast-forward (a rename over uncommitted
edits, an unfinished merge, an untracked file in the way) leaves origin untouched, or moving only the
local branch in the same order where no worktree holds it and the repo has no origin moving only
that branch — and then pushing with a lease insisting origin still stands at the reviewed head,
putting the worktree back to its earlier head (`git reset --keep`) when that push is refused —
and labels that fix commit; it moves and labels
nothing, leaving one plain sentence in the `refused` artifact `record-verdict` reads, when
origin moved, the Profile protects the Epic branch, that worktree cannot take the
fast-forward, the push is refused, the recheck's note does not name the fix commit, or
the fix commit does not descend from the joined commit. With no fix commit, as a
backstop, it approves the reviewed head only when that note names the joined
commit, and otherwise labels nothing — the note, not this Run's pass record
(`bin/full-check-record`), which rightly records nothing while files a project's
own check left stand in the worktree, so no fix is pushed whose own check did not
pass. It labels the Epic `epic-review-approved:<head>` with the head
`epic-target` saved for the reviews and `epic-review-approved-on:<base branch>:<head>` naming the
head and its base together for `factory land --onto` to read back, and fails when the Epic branch
head has moved since, reckoned by `bin/epic-review-moved-head`, the one reckoning `approve-epic`
and `record-verdict` share — origin's tip differing from the saved head, or a local branch
holding commits the saved head does not have, a local branch only behind it not counting as
moved (fac-as77.75, fac-as77.75.2) — so a commit made during the reviews is never landed by their approval; it
takes the `landing-used` mark of an earlier landing off as a fresh landing Ask does, so
`factory land <epic id>` can prove the head it lands is the head that was reviewed, against the
base it was reviewed against, and refuses any other; once both labels stand it also leaves an
`approved` note, which only this Run could have written; at a fix commit it names that commit, and `record-verdict`'s comment then names the reviewed head and the fix commit approved, together with the whole message of each commit from the joined commit to the fix commit, oldest first, each under its short commit id with the files it changed on the line after its message, read from git — or — at every ending that does not approve, a withheld review, a standards review that did not finish after committing a fix, a failed or stopped recheck, a refused move and uncommitted leftovers alike — whenever a fix commit exists and is not already on origin's Epic branch, the kept fix commit and the command that brings it onto the Epic branch in the Epic Manager's worktree, appended in that one place to whichever conclusion the ending takes. `epic-target` saves the branch the
Run's worktree stood on when it began, and `restore-worktree` puts the worktree back on it once
the checks and both reviews have read the joined tree, before `record-verdict` and
`tell-project-manager`: left detached on the joined commit, Archon's completed-Run cleanup
counts that commit as unpushed work and keeps the worktree, and `bin/finish` drops its removal
line for a detached HEAD, so every review would leak its worktree. When that checkout fails, for
whatever reason, it never fails the Run over it: going back to the starting branch is tidying,
approval is already settled when it runs, the nodes after it work from the detached commit, and
a resumed pass stands on its own commit through `stand-on-joined`. It says so in one plain
sentence — the worktree stays on the commit it stands on, checking out the starting branch
failed, and nothing was deleted or reset — followed by git's own output unchanged, which names
the files or directories in the way, and exits 0, so the verdict, the landing and a resumed pass
all work from that commit. A project's check rewriting a file the Epic changed is the case this
node exists for, but it recognises no wording of git's: any failed checkout, including one with
nothing uncommitted standing here, takes this same path. The one failure that still fails the
node is `bin/epic-review-save-fix`'s, because that one can lose a fix. It runs with
`trigger_rule: all_done` after `approve-epic` and the withheld nodes, so it runs on every ending
that reached the reviews, and with `always_run: true`, so Archon reruns it on every resumed pass
too instead of counting it done from the pass that failed or stopped. Before it leaves
the commit the reviews stood on, it calls `bin/epic-review-save-fix`, the one saver the
`git-config` node also calls, so a fix a failed or stopped standards review committed
stays saved. `record-verdict` then comments the pass's verdict
on the Epic, naming the Run, the base branch and commit, the Epic head, the joined tree, the check
result and both reviews' verdicts. It runs with `trigger_rule: all_done` after `restore-worktree`,
`approve-epic` and the withheld nodes, so Archon runs it on every ending that approved in both reviews: the approval
itself, `approve-epic`'s moved-head failure, a check that failed after the reviews, and a
git-config node that failed so the recheck never ran. It also runs with `always_run: true`, so Archon
reruns it on every resumed pass instead of counting it done from an earlier pass, and a resumed pass
reports its own ending rather than the silence an earlier pass left. It saves the last comment it
wrote in this Run as `verdict-comment` in the Run's artifacts and writes a pass's comment only when
it differs from that saved one, so a resume that ends the same way adds no second copy and one that
ends differently is reported. Once the saved comment says the Epic is approved it stands down first,
before it reads any branch, because a landing may already have deleted the Epic branch on origin.
A head `bin/epic-review-moved-head` reckons moved whose current head is this Run's saved fix
commit is told apart before the moved branch: only when this pass's `recheck-result` is `PASSED`
and the fix commit stands on origin's Epic branch (on the local Epic branch when there is no
origin) does `record-verdict` record that ending — `approve-epic` pushed the fix after the
recheck passed on it and before its labelling failed, so the fix passed the check and is on the
Epic branch, the approval was not fully recorded, nothing was landed, and resuming this Run
completes the approval, with the exact resume command. When the branch stands at this Run's own
fix commit but the recheck did not pass, or origin does not have the fix — an Epic Manager who
ran the named bring-onto command after a failed recheck and then resumed a still-failing check
leaves the branch exactly there — the stopped, failed, passed or never-ran sentence for this
pass's check result stands instead, never the moved one, and the recheck clears any earlier
`recheck-result` when it starts so no pass reads an old result as its own. The moved sentence
stands for any other head.
It has no `when` of its own, because on the
spec-withheld ending the standards review is skipped and Archon refuses to read a skipped node's
output; instead it stands down when a `withheld` note is present (the withheld nodes already
commented that ending, and depending on them makes the note reliable). When the git-config node's
`standards-finished` note is missing it stands down only when no saved fix commit names a kept fix
either: a standards review that committed a fix and then did not finish left a saved fix
`restore-worktree` kept, and this node comments that ending — the standards review did not finish,
with the same fix note the other endings use, and a verdict prefix naming the standards verdict
"did not finish" rather than approved — while with no saved fix and no standards verdict it still
writes nothing, because no verdict was reached to record. That note is
written before the restore, so it stands beside a git-config failure. It reads only the saved
artifacts and the `approved` note `approve-epic` wrote in this Run, never the approval labels
an earlier Run on the same head and base may have left standing, and never a failed node's
output, which Archon refuses to splice. `land-epic` first asks
`bin/protected-target`, the one owner of the Profile's `PROTECTED_TARGETS` rule, whether
the Profile protects `epic-target`'s base for this repo. The owner reads the Profile the way
`bin/land` sources it, so the last `PROTECTED_TARGETS` assignment wins; a bare repo name
protects no branch, and `<repo>:<branch>,<branch>` names the branches it protects. When the
base is protected, the review lands nothing: it writes the reason to the `review-only` note
`bin/finish` reads, prints that nothing was landed, and exits 0 so the Run completes
review-only, with the approval labels and verdict comment `approve-epic` and
`record-verdict` already wrote left standing and no branch moved, nothing pushed and no
pull request opened. Otherwise `land-epic` lands the Epic through
`factory land <epic id> --onto <base branch>`, on the base `epic-target` saved and the
reviews judged — so a review started with `--base main` lands on main, never on factory
land's by-hand landing-branch choice — which closes the Epic Bead and the Epic's whole tab (its Epic Owner's and Epic Manager's panes together, where the Epic has an
Owner), and removes its worktree only
when it holds no uncommitted or untracked file and no commit origin does not have —
holding any, it keeps the worktree and names it with what it holds in its one
sentence, the Epic and tab still closed (fac-as77.71.2). When every open child Bead carries `after-landing`, `factory land` leaves the Epic open with a comment naming those children and still closes the tab and removes the worktree only when it is clean the same way (fac-mre8.49, fac-as77.71.2). Its last line, without its `factory:` prefix, is left in the `landing`
note `bin/finish` reads, since `factory land`'s own line is the one that names the landing —
its reason, the outcome and every step left for the Manager that started the review, the merged branch left
on origin included, so the Notice carries them all and the Project Manager finishes those steps from the Notice, a landed Owner-started review's Notice going to the Project Manager's pane whether or not the Owner's tab closed (fac-as77.77, fac-as77.81.7, fac-as77.81.8);
`factory land` gives its `bin/land` call this Run's artifacts folder, so a failing squash
check there saves its whole output as `squash-check-output` in this Run's artifacts, at the
path its refusal names (fac-as77.67.2). When `bin/land` refuses the landing, `land-epic` exits before
it writes that note, so the refusal `bin/land` left in the `landing` note stands there and
`bin/finish` carries that refusal reason in the Run's Notice instead of saying only that the
Run ended without a landing. No landing Ask is put to the Human for an Epic (fac-mre8.28).

```yaml
  - id: epic-target
    depends_on: [bead]
    bash: |
      epic_id=$("$HOME/.local/share/factory/bin/bead" --id "$ARGUMENTS")
      printf '%s\n' "$(git branch --show-current)" >"$ARTIFACTS_DIR/run-branch"
      epic_branch=$(bd label list "$epic_id" | sed -n 's/^ *- *epic-branch://p' | head -1)
      [ -n "$epic_branch" ] || { echo "factory-epic-review: $epic_id names no Epic branch, so there is nothing to review" >&2; exit 1; }
      resolve_head() { git rev-parse --verify -q "refs/heads/$1" 2>/dev/null || git rev-parse --verify -q "refs/remotes/origin/$1" 2>/dev/null; }
      base_branch=${BASE_BRANCH:-main}
      has_origin=
      if git remote get-url origin >/dev/null 2>&1; then
        has_origin=1
        if ! "$HOME/.local/share/factory/bin/epic-branch-fetch" "$epic_branch"; then
          fetch_sentence="Origin could not be fetched, so Epic branch $epic_branch could not be checked against origin before the Epic review can run."
          bd comments add "$epic_id" "$fetch_sentence" || true
          echo "factory-epic-review: $fetch_sentence" >&2
          exit 1
        fi
      fi
      local_epic_head=$(git rev-parse --verify -q "refs/heads/$epic_branch" 2>/dev/null || true)
      origin_epic_head=$(git rev-parse --verify -q "refs/remotes/origin/$epic_branch" 2>/dev/null || true)
      if [ -n "$has_origin" ] && [ -n "$local_epic_head" ]; then
        if [ -n "$origin_epic_head" ]; then
          unpushed_commits=$(git rev-list "refs/remotes/origin/$epic_branch..refs/heads/$epic_branch" 2>/dev/null || true)
        else
          unpushed_commits=$(git rev-list "$local_epic_head" --not --remotes 2>/dev/null || true)
          [ -n "$unpushed_commits" ] || unpushed_commits=$local_epic_head
        fi
        if [ -n "$unpushed_commits" ]; then
          unpushed_list=$(printf '%s\n' "$unpushed_commits" | awk '{printf "%s%s", sep, $0; sep=", "}')
          unpushed_sentence="The Epic branch $epic_branch has unpushed commits $unpushed_list that origin does not have, so push $epic_branch to origin before the Epic review can run."
          bd comments add "$epic_id" "$unpushed_sentence" || true
          echo "factory-epic-review: $unpushed_sentence" >&2
          exit 1
        fi
      fi
      epic_head=${origin_epic_head:-$local_epic_head}
      [ -n "$epic_head" ] || { echo "factory-epic-review: $epic_id names Epic branch $epic_branch, which this repo cannot name, so there is nothing to review" >&2; exit 1; }
      base_commit=$(git rev-parse --verify -q "refs/remotes/origin/$base_branch" 2>/dev/null || resolve_head "$base_branch")
      [ -n "$base_commit" ] || { echo "factory-epic-review: $epic_id names base branch $base_branch, which this repo cannot name, so there is nothing to join the Epic with" >&2; exit 1; }
      paths=""
      join_failed() {
        bd comments add "$epic_id" "Epic review could not join Epic branch $epic_branch (head $epic_head) with base branch $base_branch (commit $base_commit) in Run $WORKFLOW_ID: $1. Conflicting paths: ${paths:-none that git named}. The Epic stays unapproved, no review ran on a join that does not exist, and nothing was landed." || true
        echo "factory-epic-review: Epic branch $epic_branch at $epic_head does not join cleanly with base branch $base_branch at $base_commit; the comment on $epic_id names the conflicting paths" >&2
        exit 1
      }
      if merge_out=$(git merge-tree --write-tree "$base_commit" "$epic_head" 2>&1); then
        joined_tree=$(printf '%s\n' "$merge_out" | head -1)
      else
        paths=$(printf '%s\n' "$merge_out" | awk 'NR==1{next} /^$/{exit} {p=index($0, "\t"); if (p) print substr($0, p+1)}' | sort -u | awk '{printf "%s%s", sep, $0; sep=", "}')
        join_failed "git merge-tree could not produce the joined tree"
      fi
      joined_commit=$(printf 'Epic review joined tree %s of base %s and Epic head %s\n' "$joined_tree" "$base_commit" "$epic_head" | git commit-tree "$joined_tree" -p "$base_commit" -p "$epic_head") || join_failed "git could not make a local commit of the joined tree"
      git checkout -q "$joined_commit" || join_failed "the Run's worktree could not stand on the joined tree"
      printf '%s\n' "$epic_branch" >"$ARTIFACTS_DIR/epic-branch"
      printf '%s\n' "$base_branch" >"$ARTIFACTS_DIR/epic-target"
      printf '%s\n' "$epic_head" >"$ARTIFACTS_DIR/epic-head"
      printf '%s\n' "$base_commit" >"$ARTIFACTS_DIR/epic-base-commit"
      printf '%s\n' "$joined_tree" >"$ARTIFACTS_DIR/epic-joined-tree"
      printf '%s\n' "$joined_commit" >"$ARTIFACTS_DIR/epic-joined-commit"
      printf 'Epic: %s\nEpic branch: %s\nBase branch: %s\nBase commit: %s\nEpic branch head: %s\nJoined tree: %s\n' "$epic_id" "$epic_branch" "$base_branch" "$base_commit" "$epic_head" "$joined_tree"
```

```yaml
  - id: stand-on-joined
    depends_on: [epic-target]
    always_run: true
    bash: |
      joined_commit=$("$HOME/.local/share/factory/bin/epic-review-artifact" epic-joined-commit)
      saved_fix=$("$HOME/.local/share/factory/bin/epic-review-artifact" fix-commit)
      head_commit=$(git rev-parse HEAD)
      if [ -n "$joined_commit" ] && git merge-base --is-ancestor "$joined_commit" "$head_commit" 2>/dev/null && { [ -z "$saved_fix" ] || git merge-base --is-ancestor "$saved_fix" "$head_commit" 2>/dev/null; }; then exit 0; fi
      target_commit=${saved_fix:-$joined_commit}
      if [ -z "$target_commit" ] || ! git checkout -q "$target_commit" 2>/dev/null; then
        echo "factory-epic-review: this Run's worktree could not stand on the joined commit or a commit built on it, so no review ran here and nothing was pushed, labelled or landed" >&2
        exit 1
      fi
```

```yaml
  - id: save-worktree-before-standards
    depends_on: [spec]
    bash: |
      "$HOME/.local/share/factory/bin/epic-review-worktree-state" >"$ARTIFACTS_DIR/worktree-before-standards" || exit $?
```


```yaml
  - id: approve-epic
    depends_on: [recheck]
    bash: |
      rm -f "$ARTIFACTS_DIR/refused"
      epic_id=$("$HOME/.local/share/factory/bin/bead" --id "$ARGUMENTS")
      artifact=$HOME/.local/share/factory/bin/epic-review-artifact
      epic_branch=$("$artifact" epic-branch)
      reviewed_head=$("$artifact" epic-head)
      [ -n "$reviewed_head" ] || { echo "factory-epic-review: no Epic branch head was saved for the reviews to approve, so nothing is labelled" >&2; exit 1; }
      approved_head=$reviewed_head
      # refuse <sentence>: leave the reason for record-verdict and fail this node.
      refuse() {
        printf '%s\n' "$1" >"$ARTIFACTS_DIR/refused"
        echo "factory-epic-review: $1" >&2
        exit 1
      }
      # The commit the recheck stood on when its check passed, or when it skipped
      # on a matching pass record; empty when this pass's recheck wrote no note.
      passed_commit=$("$artifact" recheck-passed-commit)
      fix_commit=$("$artifact" fix-commit)
      if [ -n "$fix_commit" ] && [ "$fix_commit" != "$reviewed_head" ]; then
        joined_commit=$("$artifact" epic-joined-commit)
        if [ -z "$joined_commit" ] || ! git merge-base --is-ancestor "$joined_commit" "$fix_commit" 2>/dev/null; then
          refuse "Fix commit $fix_commit does not descend from the joined commit $joined_commit, so it was not pushed to Epic branch $epic_branch and nothing was labelled or landed."
        fi
        [ "$passed_commit" = "$fix_commit" ] || refuse "The check has not passed on fix commit $fix_commit in this Run, so it was not pushed to Epic branch $epic_branch and nothing was labelled or landed."
        refusal=$("$HOME/.local/share/factory/bin/epic-branch-move" "$epic_branch" "$reviewed_head" "$fix_commit") || refuse "$refusal"
        approved_head=$fix_commit
      else
        moved_info=$("$HOME/.local/share/factory/bin/epic-review-moved-head" "$epic_branch" "$reviewed_head")
        moved=$(printf '%s\n' "$moved_info" | sed -n 's/^moved=//p')
        [ "$moved" != moved ] || { echo "factory-epic-review: Epic branch $epic_branch moved since the reviews approved head $reviewed_head, so that approval does not label it; a fresh epic review must approve the new head" >&2; exit 1; }
        joined_commit=$("$artifact" epic-joined-commit)
        [ -n "$passed_commit" ] && [ "$passed_commit" = "$joined_commit" ] || refuse "The check has not passed on the joined commit in this Run, so nothing was labelled or landed."
      fi
      base_branch=$("$artifact" epic-target)
      bd label remove "$epic_id" landing-used || true
      bd label add "$epic_id" "epic-review-approved:$approved_head" || exit $?
      bd label add "$epic_id" "epic-review-approved-on:$base_branch:$approved_head" || exit $?
      printf '%s\n' "$approved_head" >"$ARTIFACTS_DIR/approved"
      printf 'epic-review-approved:%s\n' "$approved_head"
```

```yaml
  - id: restore-worktree
    depends_on: [approve-epic, spec-withheld, standards-withheld]
    trigger_rule: all_done
    always_run: true
    bash: |
      "$HOME/.local/share/factory/bin/epic-review-save-fix" || exit $?
      run_branch=$("$HOME/.local/share/factory/bin/epic-review-artifact" run-branch)
      [ -n "$run_branch" ] || exit 0
      if restore_out=$(git checkout -q "$run_branch" 2>&1); then exit 0; fi
      printf 'factory-epic-review: this worktree stays on the commit it stands on because checking out %s failed, and nothing was deleted or reset\n' "$run_branch"
      printf '%s\n' "$restore_out"
      exit 0
```

```yaml
  - id: record-verdict
    depends_on: [restore-worktree, approve-epic, spec-withheld, standards-withheld]
    trigger_rule: all_done
    always_run: true
    bash: |
      if [ -s "$ARTIFACTS_DIR/verdict-comment" ] && grep -q "the Epic is approved" "$ARTIFACTS_DIR/verdict-comment"; then exit 0; fi
      if [ -s "$ARTIFACTS_DIR/withheld" ]; then exit 0; fi
      epic_id=$("$HOME/.local/share/factory/bin/bead" --id "$ARGUMENTS")
      artifact=$HOME/.local/share/factory/bin/epic-review-artifact
      epic_branch=$("$artifact" epic-branch)
      reviewed_head=$("$artifact" epic-head)
      recheck_result=$("$artifact" recheck-result)
      fix_commit=$("$artifact" fix-commit)
      refused=$("$artifact" refused)
      # Every non-approval ending below names a kept fix commit through bin/epic-review-fix-note,
      # the one place that sentence is stated: whenever a fix commit exists and is not already
      # on origin's Epic branch (or, with no origin, on the local Epic branch), its sentence
      # and the command that brings it onto the Epic branch are appended to whichever
      # conclusion this ending takes — refused, moved, failed or stopped recheck and the rest
      # alike — never per ending. fix_on_branch records that same reckoning for the
      # pushed-fix ending below.
      kept_fix=
      if [ -n "$fix_commit" ] && [ "$fix_commit" != "$reviewed_head" ]; then kept_fix=$fix_commit; fi
      fix_note=
      fix_on_branch=
      if [ -n "$kept_fix" ]; then
        branch_head=
        if git remote get-url origin >/dev/null 2>&1; then
          "$HOME/.local/share/factory/bin/epic-branch-fetch" "$epic_branch" >/dev/null 2>&1 || true
          branch_head=$(git rev-parse --verify -q "refs/remotes/origin/$epic_branch" 2>/dev/null || true)
        else
          branch_head=$(git rev-parse --verify -q "refs/heads/$epic_branch" 2>/dev/null || true)
        fi
        if [ -n "$branch_head" ] && git merge-base --is-ancestor "$fix_commit" "$branch_head" 2>/dev/null; then
          fix_on_branch=1
        else
          fix_note=" $("$HOME/.local/share/factory/bin/epic-review-fix-note" "$fix_commit" "$epic_branch")"
        fi
      fi
      if [ ! -s "$ARTIFACTS_DIR/standards-finished" ] && [ -z "$fix_note" ]; then exit 0; fi
      moved_info=$("$HOME/.local/share/factory/bin/epic-review-moved-head" "$epic_branch" "$reviewed_head")
      moved=$(printf '%s\n' "$moved_info" | sed -n 's/^moved=//p')
      current_head=$(printf '%s\n' "$moved_info" | sed -n 's/^current=//p')
      own_fix_head=
      if [ -n "$kept_fix" ] && [ "$current_head" = "$kept_fix" ]; then own_fix_head=1; fi
      if [ ! -s "$ARTIFACTS_DIR/standards-finished" ]; then
        conclusion="The standards review did not finish, so the Epic is not approved at this head against this base and nothing was pushed, labelled or landed."
      elif [ -s "$ARTIFACTS_DIR/approved" ]; then
        if [ -n "$kept_fix" ]; then
          conclusion="Both reviews approved the joined tree and the check passed, so the Epic is approved at fix commit $fix_commit against this base; the reviewed head was $reviewed_head."
          joined_commit=$("$artifact" epic-joined-commit)
          fix_detail=
          if [ -n "$joined_commit" ]; then
            for commit in $(git rev-list --reverse "$joined_commit..$fix_commit" 2>/dev/null); do
              commit_short=$(git rev-parse --short "$commit")
              commit_message=$(git log -1 --format=%B "$commit")
              commit_files=$(git diff-tree --no-commit-id --name-only -r --root "$commit" | awk '{printf "%s%s", sep, $0; sep=", "}')
              [ -n "$commit_files" ] || commit_files="no files"
              printf -v commit_detail -- '- %s: %s\n  Changed files: %s' "$commit_short" "$commit_message" "$commit_files"
              if [ -n "$fix_detail" ]; then printf -v fix_detail -- '%s\n%s' "$fix_detail" "$commit_detail"; else fix_detail=$commit_detail; fi
            done
          fi
          if [ -n "$fix_detail" ]; then printf -v conclusion -- '%s The standards review'\''s fixes were:\n%s' "$conclusion" "$fix_detail"; fi
        else
          conclusion="Both reviews approved the joined tree and the check passed, so the Epic is approved at this head against this base."
        fi
      elif [ -n "$refused" ]; then
        conclusion="$refused"
      elif [ -n "$own_fix_head" ] && [ "$recheck_result" = "PASSED" ] && [ -n "$fix_on_branch" ]; then
        conclusion="Both reviews approved the joined tree, and fix commit $fix_commit passed the check after the reviews and is on Epic branch $epic_branch, but the approval was not fully recorded, so the Epic is not approved at fix commit $fix_commit against this base and nothing was landed; resuming this Run completes the approval: run 'archon workflow resume $WORKFLOW_ID --detach'."
      elif [ "$moved" = moved ] && [ -z "$own_fix_head" ]; then
        conclusion="Both reviews approved the joined tree, but the Epic branch moved since the reviews approved head $reviewed_head (it now stands at ${current_head:-no commit git can name}), so that approval labels nothing; a fresh epic review must approve the new head."
      elif [ "$recheck_result" = "STOPPED" ]; then
        conclusion="Both reviews approved the joined tree, but the check after the reviews was stopped before it finished, so the check never ran to a result and the Epic is not approved at this head against this base and nothing was landed. The whole output of the check after the reviews is saved at $ARTIFACTS_DIR/recheck-output."
      elif [ "$recheck_result" = "FAILED" ]; then
        conclusion="Both reviews approved the joined tree, but the check after the reviews failed, so the Epic is not approved at this head against this base and nothing was landed. The whole output of the check after the reviews is saved at $ARTIFACTS_DIR/recheck-output."
      elif [ "$recheck_result" = "PASSED" ]; then
        conclusion="Both reviews approved the joined tree and the check after the reviews passed, but the approval was not fully recorded, so the Epic is not approved at this head against this base and nothing was landed."
      else
        conclusion="Both reviews approved the joined tree, but the git-config node failed, so the check after the reviews never ran and the Epic is not approved at this head against this base and nothing was landed."
      fi
      if [ ! -s "$ARTIFACTS_DIR/approved" ]; then conclusion="$conclusion$fix_note"; fi
      if [ ! -s "$ARTIFACTS_DIR/standards-finished" ]; then
        prefix=$("$HOME/.local/share/factory/bin/epic-review-verdict-prefix" approved "did not finish")
      else
        prefix=$("$HOME/.local/share/factory/bin/epic-review-verdict-prefix" approved approved)
      fi
      comment="$prefix $conclusion"
      if [ -f "$ARTIFACTS_DIR/verdict-comment" ] && [ "$(cat "$ARTIFACTS_DIR/verdict-comment")" = "$comment" ]; then exit 0; fi
      bd comments add "$epic_id" "$comment" || exit $?
      printf '%s\n' "$comment" >"$ARTIFACTS_DIR/verdict-comment"
```

```yaml
  - id: land-epic
    depends_on: [approve-epic, record-verdict]
    bash: |
      export FACTORY_CHECK="${INPUTS_CHECK_COMMAND:-$FACTORY_CHECK}"
      export FULL_CHECK_NODE=land-epic
      epic_id=$("$HOME/.local/share/factory/bin/bead" --id "$ARGUMENTS")
      base_branch=$("$HOME/.local/share/factory/bin/epic-review-artifact" epic-target)
      protected_base=
      repo_name=
      common=$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)
      if [ -n "$common" ]; then
        repo_name=$(basename "$(dirname "$common")")
        protected_status=0
        "$HOME/.local/share/factory/bin/protected-target" "$repo_name" "$base_branch" || protected_status=$?
        if [ "$protected_status" -eq 0 ]; then
          protected_base=1
        elif [ "$protected_status" -ne 1 ]; then
          echo "factory-epic-review: bin/protected-target could not check whether the Profile protects $repo_name's $base_branch, so nothing was landed" >&2
          exit 1
        fi
      fi
      if [ -n "$protected_base" ]; then
        reason="the Profile protects $repo_name's $base_branch in PROTECTED_TARGETS"
        printf '%s\n' "$reason" >"$ARTIFACTS_DIR/review-only"
        printf 'factory-epic-review: review-only ending: %s, so no factory land runs and nothing was landed\n' "$reason"
        exit 0
      fi
      out=$("$HOME/.local/share/factory/bin/factory" land "$epic_id" --onto "$base_branch") || exit $?
      printf '%s\n' "$out" | tail -1 | sed 's/^factory: //' >"$ARTIFACTS_DIR/landing"
      printf '%s\n' "$out"
```

### The Bead's close (`close-bead`)

Writes the Run's record on the Bead as one comment (the Run id, the Workflow's name and the
landing as `bin/land` wrote it) and closes the Bead, so a clean landing needs no Epic Manager
judgment and the result is in state before any Notice exists. A Bead whose Epic Manager has
steps after the landing — installing it, a live check, a live config change, starting a dependent
Bead — carries the `after-landing` label, and the node leaves it open for them. The labels are
read with `bd show --json`, so no model decides; the node leaves a `bead-state` note for
`bin/finish`, so the Notice says the Bead was closed or left open. Archon skips the node when the
landing failed, so a Bead never closes on a landing that did not happen. Its last argument is the
Workflow's name.

```yaml
  - id: close-bead
    depends_on: [land]
    bash: '"$HOME/.local/share/factory/bin/close-bead" "$("$HOME/.local/share/factory/bin/bead" --id "$ARGUMENTS")" factory-build'
```

## The Human gate

### The question and the wait (`ask-human`, `taste`)

`ask-human` tells the Epic Manager's pane that the Run waits at the Human's taste-and-fit check,
naming what the landing holds and the demo video: the private tailnet link the Mac's Profile
`DEMOS_URL` names, so any screen that shows text can play it, or else the video's path, which the question quotes as a file to open (fac-3mz.7). It reads the video from its file, not from `$demo.output`, and
`trigger_rule: all_done` still reaches it when the demo failed. With a video it tells the Epic
Manager the Run waits; with none it leaves the `demo-failed` note and fails, so the Run ends and no
`taste` wait opens with nothing for the Human to judge (fac-fse). `taste` holds the Run for the
answer, written as `wait: {attention: ..., form: approval}`; the deprecated `approval:` gate is
never used. The question is taste and fit only: how the new piece looks and feels, and whether it
fits the Idea; an error is never a taste question.

```yaml
  - id: ask-human
    depends_on: [demo]
    trigger_rule: all_done
    bash: |
      held=$(cat "$ARTIFACTS_DIR/held" 2>/dev/null) || exit 1
      demo="$FACTORY_DEMOS/$WORKFLOW_ID.mp4"
      # The Human judges from the video alone, and approving it approves the landing, so a
      # link to the change goes to the Human only when there is no video. A Mac whose
      # Profile names DEMOS_URL reaches the video at a private tailnet link, which any
      # screen that shows text can play; without it the message names the file (fac-3mz.7).
      link=$("$HOME/.local/share/factory/bin/demos-link" "$WORKFLOW_ID" "$FACTORY_DEMOS")
      if [ -n "$link" ]; then video="Watch the demo video at $link and do not open a link to the change."; elif [ -s "$demo" ]; then video="Open the demo video at $demo and judge from it, without opening a link to the change."; else
        printf '%s\n' "the demo node failed to record a video" >"$ARTIFACTS_DIR/demo-failed"
        exit 1
      fi
      "$HOME/.local/share/factory/bin/tell-pm" --known "${ARGUMENTS%% · *}" "Run $WORKFLOW_ID (factory-build-gated) for Bead $("$HOME/.local/share/factory/bin/bead" --id "$ARGUMENTS") waits for the Human's taste-and-fit check of $held. $video Then answer with factory answer $WORKFLOW_ID approve, or factory answer $WORKFLOW_ID reject '<the Human's words>'."

  - id: taste
    depends_on: [ask-human]
    wait:
      attention: "Taste and fit for this Run: does $land-hold.output look and feel right, and does it fit the Idea?"
      form: approval
```

### The gate's answer (`rejected`)

`rejected` writes the Human's reason from the gate's output to the Run's artifacts as the `rejected`
note, run only when the answer is reject. Without it the notes a rejected Run leaves are the ones
`bin/land --hold` wrote before the gate, and `bin/finish` would report a landing the gate never
made. The gated Workflow's notice node adds `rejected` to its `depends_on`, so the note is written
before `bin/finish` composes the Notice. It splices the gate's text through a quoted heredoc, so the
Human's backticks and dollar signs stay text.

```yaml
  - id: rejected
    depends_on: [taste]
    when: "$taste.output.decision == 'reject'"
    bash: |
      cat >"$ARTIFACTS_DIR/rejected" <<'REASON'
      $taste.output.text
      REASON
```

### The registration and the notice (`registered`, `tell-project-manager`)

`registered` registers a repo with Archon from its main checkout: one shell node, no model, no Bead.

```yaml
  - id: registered
    bash: echo "registered $(pwd)"
```

The notice is the last node of every Workflow, marked `all_done` so it runs however the Run ended.
`always_run: true` is what makes Archon rerun it on every resume of the Run instead of counting it
done from an earlier pass, so a resumed Run sends its Notice for each ending like any other (a
cancelled Run excepted: Archon runs no further node once it is cancelled, so it sends no Notice), and
when the resumed pass failed at a node the Notice names that node as the resumed pass (fac-as77.69.1).
It reads the Run's notes, never a node's output, because Archon refuses to splice a failed node's output, which
would stop the notice when it is most needed. Its argument is that Workflow's name.

```yaml
  - id: tell-project-manager
    depends_on: [land, close-bead, work-finished, spec-withheld, standards-withheld]
    trigger_rule: all_done
    always_run: true
    bash: '"$HOME/.local/share/factory/bin/finish" factory-build'
```

