# The --skill naming loop every Manager launcher shares (fac-as77.31.2):
# project-manager/start and project-manager/gm source this file after setting
# skill_role (pm, em or gm). Pi starts with --no-skills, so it discovers no
# skill, and this loop names each skill the role loads with --skill: the role's
# own skills from the Managers' shared pi folder (where install links every
# skill a Manager can load, including a Mac's own skills from PM_SKILLS_DIR),
# the person's shared skills skipping every name a Factory skill or archon-cli
# owns, the working folder's own skills (each .agents/skills folder from the
# working folder up to a repo root, and its .pi/skills, skipping those same
# names), and the skills a pi package ships, where a package's skills load only from a
# local path, an npm: source or a git:github.com/<owner>/<repo> source. A plain file in one of those
# skills folders (a LICENSE) is not a skill and is never named, because pi
# warns on every one passed to it; a loose markdown file is named only where
# pi loads one itself, in the working folder's .pi/skills and in a package
# that names it in its manifest.
#
# bin/manager-skills prints every one of those paths, one a line from the
# lowest precedence to the highest, and the loop below puts each in front of
# what is already there, so pi meets the highest precedence first, the order
# its own discovery used. The arguments are named here, before the prompt
# files are put in front of them, so they stand after the glossary and before
# any message. The alternative passed over, a pi folder per role, would split
# the Managers' one folder of sessions, login and settings for the same
# loading. A folder with no such helper (a checkout with no install behind
# it) simply names none, and a start must go on without them.
if [ -x "$factory/bin/manager-skills" ]; then
	while IFS= read -r skill; do
		[ -n "$skill" ] || continue
		set -- --skill "$skill" "$@"
	done <<EOF
$("$factory/bin/manager-skills" "$PI_CODING_AGENT_DIR" "$PWD" "$HOME" "$skill_role" 2>/dev/null || true)
EOF
fi
set -- --no-skills "$@"
