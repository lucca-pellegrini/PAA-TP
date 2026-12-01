#!/usr/bin/env bash
#MISE description = "Run Clang/LLVM source-based coverage over Zig unit tests and numbered simulations (0*.qs, 1*.qs)"
#MISE alias       = "coverage"
#MISE tools       = { "conda:bash" = "5.3.0", "zig" = "0.17.1", "conda:make" = "4.4.1", "conda:flex" = "2.6.4", "conda:bison" = "3.8.2", "conda:clang" = "23.1.5", "conda:ccache" = "4.14.3", "conda:lld" = "23.1.5", "conda:llvm" = "23.1.5", "conda:compiler-rt" = "23.1.5" }
set -euo pipefail

root="$PWD"
cov_dir="build/coverage"
cov_build_dir="build/cov"
ignore_re='(\.tab\.|\.lex\.|/build/|/tests/)'

source "${MISE_PROJECT_ROOT:-$PWD}/.config/mise/lib/profile-rt.sh"
profile_rt="$(find_profile_rt)"

make BUILD_DIR="$cov_build_dir" TARGET="${cov_build_dir}/quicksort" \
	OPT=-O0 LTO= \
	CFLAGS="-g -fprofile-instr-generate -fcoverage-mapping" \
	LDFLAGS="-Wl,-u,__llvm_profile_runtime ${profile_rt}" \
	"${cov_build_dir}/quicksort" "${cov_build_dir}/libqs.a"

zig build --build-file tests/build.zig test-exe \
	-Dcov-lib="${root}/${cov_build_dir}/libqs.a" \
	-Dprofile-rt="$profile_rt"

rm -rf "$cov_dir"
mkdir -p "$cov_dir/raw/tests" "$cov_dir/raw/sim" "$cov_dir/sandbox"

env LLVM_PROFILE_FILE="${root}/${cov_dir}/raw/tests/test_%p_%m.profraw" \
	__QS_PARSER_SHUT_UP=1 __QS_UI_SHUT_UP=1 \
	./tests/zig-out/bin/test_runner

for sim in simulations/0*.qs simulations/1*.qs; do
	n="$(basename "$sim" .qs)"
	(
		cd "$cov_dir/sandbox"
		env LLVM_PROFILE_FILE="${root}/${cov_dir}/raw/sim/${n}_%p_%m.profraw" \
			__QS_PARSER_SHUT_UP=1 __QS_UI_SHUT_UP=1 \
			"${root}/${cov_build_dir}/quicksort" --no-tui "${root}/${sim}" >/dev/null
	)
done

llvm-profdata merge -sparse "$cov_dir"/raw/tests/*.profraw -o "$cov_dir/tests.profdata"
llvm-profdata merge -sparse "$cov_dir"/raw/sim/*.profraw -o "$cov_dir/simulator.profdata"
llvm-profdata merge -sparse "$cov_dir/tests.profdata" "$cov_dir/simulator.profdata" -o "$cov_dir/merged.profdata"

llvm-cov show ./tests/zig-out/bin/test_runner \
	-instr-profile="$cov_dir/tests.profdata" \
	-ignore-filename-regex="$ignore_re" \
	-show-branches=count -format=html -output-dir="$cov_dir/tests"

llvm-cov show "${cov_build_dir}/quicksort" \
	-instr-profile="$cov_dir/simulator.profdata" \
	-ignore-filename-regex="$ignore_re" \
	-show-branches=count -format=html -output-dir="$cov_dir/simulator"

llvm-cov show "${cov_build_dir}/quicksort" -object=./tests/zig-out/bin/test_runner \
	-instr-profile="$cov_dir/merged.profdata" \
	-ignore-filename-regex="$ignore_re" \
	-show-branches=count -format=html -output-dir="$cov_dir/merged"

llvm-cov report "${cov_build_dir}/quicksort" -object=./tests/zig-out/bin/test_runner \
	-instr-profile="$cov_dir/merged.profdata" \
	-ignore-filename-regex="$ignore_re"

echo "HTML report: ${cov_dir}/merged/index.html"