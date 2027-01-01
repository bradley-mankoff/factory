/**
 * The stand-in `archon` at the edge for bin/finish's one question: `workflow logs` prints the
 * transcript a test wrote at $HOME/transcript.jsonl, and nothing where it wrote none, as an
 * Archon with no such run does. One copy for every test file that runs bin/finish: AGENTS.md
 * gives `archon` a stand-in that lives in tests/ once for all tests.
 */
export const archonAnsweringWorkflowLogs =
	'#!/bin/sh\n[ "$1 $2" = "workflow logs" ] && cat "$HOME/transcript.jsonl" 2>/dev/null\n';
