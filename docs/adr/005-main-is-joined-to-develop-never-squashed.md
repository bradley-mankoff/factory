# ADR 005: Main is joined to develop, never squashed onto

Status: decided on 2026-12-26 by the Epic Owner of fac-as77.92, on the Human's rule of 2026-12-19 that develop is always stable and that moving it to main is the release.

## What was wrong

Moving develop onto main squashed it into one new commit on main, as an Epic's landing does. A squash leaves no record in git that main now holds develop's work. Measured in a scratch repo on 2026-12-26: right after a first move, develop still counted one commit that main lacked although the files were the same, and a second move conflicted as soon as it touched a line the first had changed. So the question "does develop hold something new?" had no honest answer, and the second move would have needed a repair.

## Decision

1. Where develop already contains everything main has, main moves to develop's own commit. Nothing new is made, so what runs on main is exactly what ran on develop.
2. Where main holds commits develop lacks, main is merged into develop first, the full check runs on the result, and both branches move to it together. A merge that conflicts moves neither.
3. An Epic still lands on develop as one squashed commit, so main's history stays one commit for each Epic, with a merge commit only where the two branches had gone apart.

## The alternative passed over

Keep the squash, and merge main back into develop after each move. That is two pushes where one does, and the merge back is a step that can fail after main has moved.

## What it costs

In a project that lands by pull request, moving main is a push and opens no pull request. A repo whose rules refuse a direct push to main refuses the move, with git's own reason.
