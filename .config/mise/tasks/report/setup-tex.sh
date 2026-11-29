#!/usr/bin/env bash
#MISE description = "Survey report/*.tex and report/*.sty for missing packages and install them via tlmgr"
#MISE tools       = { "conda:bash" = "5.3.0", "tinytex" = "2026.04", perl = "5.42.2" }
#MISE hide        = true
set -euo pipefail

pkgs=()
for sty in $(grep -rhE '\\(usepackage|RequirePackage)(\[[^]]*\])?\{[^}]+\}' report/ 2>/dev/null \
	| sed -E 's/.*\{([^}]+)\}.*/\1/'                                                        \
	| tr ',' '\n'                                                                           \
	| tr -d ' '                                                                             \
	| sort -u)
do
	[[ "$sty" == "sbc-template" ]] && continue
	if ! kpsewhich "${sty}.sty" >/dev/null 2>&1; then
		echo "Missing ${sty}.sty, searching tlmgr..."
		found=$(tlmgr search --global --file "/${sty}.sty" | awk '/^[^ \t].*:$/{gsub(":", "", $1); print $1}' | head -n 1)
		if [[ -n "$found" ]]; then
			pkgs+=("$found")
		else
			pkgs+=("$sty")
		fi
	fi
done

for extra in              \
	babel-portuges    \
	hyphen-portuguese \
	pgfplots          \
	siunitx           \
	booktabs          \
	newtx             \
	microtype         \
	cleveref          \
	embedfile         \
	latexmk           \
	minted            \
	tex-gyre          \
	tex-gyre-math
do
	if ! tlmgr info --only-installed "$extra" 2>/dev/null | grep -q "installed: Yes"; then
		pkgs+=("$extra")
	fi
done

if [[ -n "${pkgs[*]:-}" ]]; then
	mapfile -t unique_pkgs < <(printf "%s\n" "${pkgs[@]}" | sort -u)
	echo "Installing TeX packages: ${unique_pkgs[*]}"
	tlmgr update --self
	tlmgr install "${unique_pkgs[@]}"
	fmtutil-user --all >/dev/null 2>&1 || true
else
	echo "All required TeX packages are already installed."
fi