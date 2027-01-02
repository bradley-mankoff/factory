**In this Run.** Nobody is here to answer questions.

- **Stay inside this worktree and `/tmp`.** Touch no other checkout, branch, login job, file under `~/.config` or `~/Library`, or live setting, even when the Bead names such a step. What is to be done after the landing is the Manager's: name it in your final message. Leave the Bead's status alone, and delete no branch or tag.
- **Convention pages are locked**: never add, edit or cut a rule on one.
- **Run only the tests the change can reach**, and wait for them. The project's full check (`FACTORY_CHECK`) belongs to the Epic's final review, never to you. To find those tests: `code-review-graph query tests_for <symbol>` where this worktree has a map, and otherwise `rg -l '<path of the changed file>' tests/`, because the map does not see tests that run the code as a separate program.
- **Run test files at most two at a time**: `node --test --test-concurrency=2 <files>`, or the same limit in this project's own runner. Left alone, a runner can take nearly every core, and other Runs are testing too.
- **Measure what a test costs in processor time**, user plus system from `/usr/bin/time -l`, which load hardly moves. Never wait for a quiet Mac. Where a Bead asks for elapsed time, take it once and write the load beside it.
- **Scratch files go under `/tmp/<task name>/`**, and you delete that folder when you are done. A throwaway copy of a repo is a clone, `git clone <repo> /tmp/<task name>/<name>`: never a worktree, and never `cp -R`, whose copied `.git` file moves this worktree's HEAD. Try Beads or git out in such a clone with `BEADS_DIR` set to its own `.beads`, and look at `bd where` first.
- **Never run `git config` with a value**: this worktree shares the live repo's. Commits already carry the right name.
- **Never start a Manager or open a herdr pane**: the herdr server is the person's own screen. By hand, use a server of your own, `herdr --session <name> server`, with `HERDR_SOCKET_PATH` set to its socket. A test puts a stand-in `herdr` first on its PATH.
- **Stop only a process you started**, by the id you got when you started it. Other Runs on this Mac run the same commands.
- **Prepare Node dependencies with `~/.local/share/factory/bin/shared-deps`** where the project has a root `package-lock.json`, and again after the lockfile changed. Never run an installer over the `node_modules` link it makes: that empties the install every worktree shares. Install privately only where it steps aside.
- **Size a large read first.** Narrow a noisy command before you run it, so the result is the part you need.
- What a shell command destroys is first copied to `~/.local/share/soft-delete/`, each time with a `note.md` that says how to restore it.
