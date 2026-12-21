This is a second pass: the branch already holds the earlier attempt, and a review
withheld approval of it. Before you change anything, read that review in the comments on
the Bead below. Fix each finding that holds. The convention above asks for a wrong
finding's reason in the commit message; on a second pass there may be no commit to carry
it, so say why in a comment on the Bead (`bd comments add <bead id>`) and in your final
message instead. When every finding is wrong, change no files and say so: the changed-files
check then fails, the Run ends at work-finished, and that ending goes to its Epic Owner to judge from your reasons
on the Bead — its Project Manager when the Epic has no Owner. Do not redo work that already stands.
When the work standing on the branch was never reviewed — no Run in the chain ever ran a
review, or HEAD has moved past the commit the latest review in the chain started on, as when
an earlier Run timed out in its work node's own check with the work committed (fac-as77.24.7,
fac-as77.103) — there is no review of that work to read: change no files, say the work stands
as committed, and the changed-files failure is spent at work-finished because the branch
already differs from its base, so the reviews run on that work.
