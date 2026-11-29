#!/usr/bin/env bash
#MISE description = "Rebuild ./quicksort with LLVM profile-guided optimization"
#MISE tools       = { "conda:bash" = "5.3.0", "conda:make" = "4.4.1", "conda:flex" = "2.6.4", "conda:bison" = "3.8.2", "conda:clang" = "23.1.5", "conda:ccache" = "4.14.3", "conda:lld" = "23.1.5", "conda:llvm" = "23.1.5", "conda:compiler-rt" = "23.1.5" }
set -euo pipefail

root="$PWD"
source "${MISE_PROJECT_ROOT:-$root}/.config/mise/lib/profile-rt.sh"
profile_rt="$(find_profile_rt)"

make clean
make CFLAGS="-fprofile-generate" LDFLAGS="-Wl,-u,__llvm_profile_runtime ${profile_rt}"

mkdir -p build/pgo-sandbox
rm -f pgo-train.log

for sim in simulations/0*.qs simulations/1*.qs; do
	[[ -f "$sim" ]] || continue
	(
		cd build/pgo-sandbox
		env LLVM_PROFILE_FILE="${root}/pgo_%p.profraw" __QS_UI_SHUT_UP=1 \
			"${root}/quicksort" --no-tui "${root}/${sim}" >/dev/null 2>>"${root}/pgo-train.log"
	) || true
done

echo "PGO training stderr: pgo-train.log ($(grep -c 'warning:' pgo-train.log || true) warnings)"

llvm-profdata merge -output=default.profdata pgo_*.profraw
rm -f pgo_*.profraw

make clean-KeepProf
make CFLAGS="-fprofile-use=default.profdata" LDFLAGS="-fprofile-use=default.profdata"
rm -f default.profdata