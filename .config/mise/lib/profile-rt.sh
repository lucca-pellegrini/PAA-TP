find_profile_rt() {
	local arch rt=""
	arch="$(uname -m)"

	for name in "libclang_rt.profile.a" "libclang_rt.profile-${arch}.a"; do
		rt="$(clang --print-file-name="$name" 2>/dev/null || true)"
		if [[ -f "$rt" ]]; then
			printf '%s\n' "$rt"
			return 0
		fi
	done

	local rt_dir
	rt_dir="$(clang --print-runtime-dir 2>/dev/null || true)"
	if [[ -d "$rt_dir" ]]; then
		for name in "libclang_rt.profile.a" "libclang_rt.profile-${arch}.a"; do
			if [[ -f "${rt_dir}/${name}" ]]; then
				printf '%s\n' "${rt_dir}/${name}"
				return 0
			fi
		done
	fi

	local cr
	cr="$(mise where conda:compiler-rt 2>/dev/null || true)"
	if [[ -n "$cr" ]]; then
		rt="$(find "$cr" \( -name "libclang_rt.profile.a" -o -name "libclang_rt.profile-${arch}.a" \) 2>/dev/null | head -n 1 || true)"
		if [[ -f "$rt" ]]; then
			printf '%s\n' "$rt"
			return 0
		fi
	fi

	echo "error: could not locate libclang_rt.profile.a for ${arch}" >&2
	return 1
}