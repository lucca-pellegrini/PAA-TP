find_profile_rt() {
	local rt=""
	rt="$(find "$(clang --print-resource-dir 2>/dev/null)" -name 'libclang_rt.profile*.a' 2>/dev/null | head -n 1 || true)"
	if [[ -z "$rt" ]]; then
		local cr
		cr="$(mise where conda:compiler-rt 2>/dev/null || true)"
		if [[ -n "$cr" ]]; then
			rt="$(find "$cr" -name 'libclang_rt.profile*.a' 2>/dev/null | head -n 1 || true)"
		fi
	fi
	if [[ -z "$rt" ]]; then
		echo "error: could not locate libclang_rt.profile*.a" >&2
		return 1
	fi
	printf '%s\n' "$rt"
}