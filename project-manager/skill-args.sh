# Names each skill a Manager loads with --skill. start and gm source this after setting skill_role.
# pi starts with --no-skills, so it finds none by itself, and bin/manager-skills prints which this role
# loads, from the lowest precedence to the highest. The loop puts each in front of the last, so pi
# meets the highest first. A checkout with nothing installed names none, and starts all the same.
if [ -x "$factory/bin/manager-skills" ]; then
	while IFS= read -r skill; do
		[ -n "$skill" ] || continue
		set -- --skill "$skill" "$@"
	done <<EOF
$("$factory/bin/manager-skills" "$PI_CODING_AGENT_DIR" "$PWD" "$HOME" "$skill_role" 2>/dev/null || true)
EOF
fi
set -- --no-skills "$@"
