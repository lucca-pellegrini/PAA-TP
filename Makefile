CC := clang
RAW_CC := $(CC)
LEX := flex
YACC := bison

# Disable built-in yacc/lex -> .c rules so Make never clobbers src/parser.c
%.c: %.y
%.c: %.l

override CFLAGS += -std=c23 -Wall -Wextra -Wpedantic -O3 -D_GNU_SOURCE -fPIC
override CPPFLAGS += -Iinclude -Ibuild/gen -DQS_SOURCE_ROOT=\"$(CURDIR)\"
override LDFLAGS += -flto=full -lm -ldl -lpthread -rdynamic

ifneq ($(shell command -v ccache 2>/dev/null),)
        CC := ccache $(CC)
endif

TARGET := quicksort
BUILD_DIR := build
OBJ_DIR := $(BUILD_DIR)/obj
DEP_DIR := $(BUILD_DIR)/dep
GEN_DIR := $(BUILD_DIR)/gen
JIT_DIR := $(BUILD_DIR)/jit

LEX_SRC := $(wildcard src/*.l)
YACC_SRC := $(wildcard src/*.y)

GEN_C := $(patsubst src/%.l,$(GEN_DIR)/%.lex.c,$(LEX_SRC)) \
         $(patsubst src/%.y,$(GEN_DIR)/%.tab.c,$(YACC_SRC))
GEN_H := $(patsubst src/%.l,$(GEN_DIR)/%.lex.h,$(LEX_SRC)) \
         $(patsubst src/%.y,$(GEN_DIR)/%.tab.h,$(YACC_SRC))

SRCS := $(wildcard src/*.c)
OBJS := $(patsubst src/%.c,$(OBJ_DIR)/%.o,$(SRCS)) \
        $(patsubst $(GEN_DIR)/%.c,$(OBJ_DIR)/%.o,$(GEN_C))
DEPS := $(patsubst $(OBJ_DIR)/%.o,$(DEP_DIR)/%.d,$(OBJS))

JSON_FRAGMENTS := $(patsubst $(OBJ_DIR)/%.o,$(BUILD_DIR)/%.json,$(OBJS))

.PHONY: all help clean distclean format compiledb pgo test cov coverage tui demo present presentation report

all: $(TARGET)

help:
	@echo "Quicksort Experimental Benchmark Suite — Makefile"
	@echo
	@echo "Usage: make [<OPTION>=<VALUE>...] [<TARGET>]"
	@echo
	@echo "Possible targets:"
	@echo "  help          Display this help page."
	@echo "  all           Build the benchmark binary at ‘./$(TARGET)’."
	@echo "                  Requires a C23-capable compiler, Flex, and GNU Bison."
	@echo "                  This is the default target if none is specified."
	@echo "  tui           Build the optional OpenTUI plugin at ‘$(BUILD_DIR)/libqs_tui.so’."
	@echo "                  Requires ‘bun’ and ‘zig’."
	@echo "  demo          Build the C bridge and launch the interactive 60fps OpenTUI"
	@echo "                  Quicksort visualizer (optional: ‘SIM=<file.qs>’)."
	@echo "                  Requires ‘bun’."
	@echo "  present       Launch the animated 60fps OpenTUI presentation (pt-BR) with"
	@echo "                  embedded live demo handoff (optional: ‘SLIDE=<1..14>’)."
	@echo "                  Requires ‘bun’."
	@echo "  test          Run the Zig unit and fuzz test suite in ‘tests/’."
	@echo "                  Requires ‘zig’."
	@echo "  cov, coverage Run code coverage over the unit tests and all simulations in"
	@echo "                  ‘simulations/’. Requires ‘kcov’ and ‘zig’."
	@echo "  pgo           Rebuild ‘./$(TARGET)’ with LLVM profile-guided optimization"
	@echo "                  trained on ‘simulations/0*.qs’ and ‘simulations/1*.qs’."
	@echo "                  Requires ‘llvm-profdata’."
	@echo "  report        Run the canonical report suites and compile ‘report/main.tex’"
	@echo "                  via ‘latexmk -pdflua’."
	@echo "  compiledb     Generate ‘compile_commands.json’ using ‘clang -MJ’."
	@echo "  format        Format all C sources and headers with ‘clang-format’."
	@echo "  clean         Remove ‘$(BUILD_DIR)/’, ‘./$(TARGET)’, ‘compile_commands.json’,"
	@echo "                  and PGO profile data."
	@echo "  distclean     Remove everything generated, including Zig caches, ‘report/data/’,"
	@echo "                  and LaTeX outputs (keeps ‘tui/node_modules’ and ‘report/.venv’)."
	@echo
	@echo "Options:"
	@echo "  CC            C compiler to use. Defaults to ‘clang’ (uses ‘ccache’ if found)."
	@echo "  LEX           Lexical analyzer generator to use. Defaults to ‘flex’."
	@echo "  YACC          Parser generator to use. Defaults to ‘bison’."
	@echo "  CFLAGS        Extra C compiler flags appended to the default C23 flags."
	@echo "  LDFLAGS       Extra linker flags appended to the default linker flags."
	@echo "  TARGET        Output binary path. Defaults to ‘quicksort’."
	@echo "  BUILD_DIR     Directory where build artifacts are stored. Defaults to ‘build’."
	@echo "  SIM           Optional ‘.qs’ file passed to ‘make demo’."
	@echo "  DEMO_ARGS     Optional extra flags passed to ‘make demo’ (e.g. ‘--single’)."

$(TARGET): $(GEN_H) $(OBJS)
	$(CC) $(CFLAGS) $(OBJS) -o $@ $(LDFLAGS)

$(GEN_DIR)/%.tab.c $(GEN_DIR)/%.tab.h: src/%.y | $(GEN_DIR)
	$(YACC) -d -o $(GEN_DIR)/$*.tab.c $<

$(GEN_DIR)/%.lex.c $(GEN_DIR)/%.lex.h: src/%.l $(GEN_DIR)/%.tab.h | $(GEN_DIR)
	$(LEX) --header-file=$(GEN_DIR)/$*.lex.h -o $(GEN_DIR)/$*.lex.c $<

$(OBJ_DIR)/%.o: src/%.c $(GEN_H) | $(OBJ_DIR) $(DEP_DIR)
	$(CC) $(CPPFLAGS) $(CFLAGS) -MMD -MP -MF $(DEP_DIR)/$*.d -c $< -o $@

$(OBJ_DIR)/%.o: $(GEN_DIR)/%.c $(GEN_H) | $(OBJ_DIR) $(DEP_DIR)
	$(CC) $(CPPFLAGS) $(CFLAGS) -Wno-unused-function -Wno-sign-compare -Wno-unused-parameter -Wno-unused-but-set-variable -MMD -MP -MF $(DEP_DIR)/$*.d -c $< -o $@

$(OBJ_DIR) $(DEP_DIR) $(GEN_DIR) $(JIT_DIR) $(BUILD_DIR)/stamps report/data $(BUILD_DIR):
	mkdir -p $@

$(BUILD_DIR)/libqs_tui.so: | $(BUILD_DIR)
	cd tui && bun install && zig build -Drelease
	cp -f tui/zig-out/lib/libqs_tui.so $@

tui: $(BUILD_DIR)/libqs_tui.so

DEMO_BRIDGE_OBJS := $(OBJ_DIR)/parser.o $(OBJ_DIR)/parser.lex.o $(OBJ_DIR)/parser.tab.o \
                    $(OBJ_DIR)/vec.o $(OBJ_DIR)/quicksort_kernel.o $(OBJ_DIR)/jit.o \
                    $(OBJ_DIR)/threadpool.o

$(BUILD_DIR)/libqs_demo_bridge.so: tui/demo/bridge.c $(GEN_H) $(DEMO_BRIDGE_OBJS) | $(BUILD_DIR)
	$(CC) $(CPPFLAGS) $(CFLAGS) -shared tui/demo/bridge.c $(DEMO_BRIDGE_OBJS) -o $@ -lm -ldl -lpthread

demo: $(BUILD_DIR)/libqs_demo_bridge.so
	@if [ ! -d tui/node_modules/@opentui/core ]; then cd tui && bun install; fi
	bun tui/demo/index.ts $(DEMO_ARGS) $(SIM)

present presentation: $(BUILD_DIR)/libqs_demo_bridge.so
	@if [ ! -d tui/node_modules/@opentui/core ]; then cd tui && bun install; fi
	bun tui/presentation/index.ts $(if $(SLIDE),--slide $(SLIDE)) $(PRESENT_ARGS)

test: $(GEN_H) $(GEN_C)
	zig build --build-file tests/build.zig test --summary all

COV_DIR := $(BUILD_DIR)/coverage
COV_SIM_DIR := $(BUILD_DIR)/cov-sim
KCOV_FLAGS := --include-path=$(CURDIR)/src,$(CURDIR)/include \
	--exclude-pattern=.zig,parser.y,parser.l,.tab.,.lex.
COV_SIMS := $(sort $(wildcard simulations/*.qs))
COV_SIM_OUT := $(patsubst simulations/%.qs,$(COV_DIR)/sim-%,$(COV_SIMS))

# Simulations run from a sandbox cwd so their output_csv files never overwrite report/data.
cov coverage: $(GEN_H) $(GEN_C)
	zig build --build-file tests/build.zig test-exe
	rm -rf $(COV_DIR)
	mkdir -p $(COV_DIR)/sandbox
	__QS_PARSER_SHUT_UP=1 __QS_UI_SHUT_UP=1 kcov $(KCOV_FLAGS) \
		$(COV_DIR)/tests ./tests/zig-out/bin/test_runner
	$(MAKE) BUILD_DIR=$(COV_SIM_DIR) TARGET=$(COV_SIM_DIR)/quicksort CFLAGS=-g
	@for sim in $(COV_SIMS); do \
		n=$$(basename $$sim .qs); \
		(cd $(COV_DIR)/sandbox && __QS_PARSER_SHUT_UP=1 __QS_UI_SHUT_UP=1 kcov $(KCOV_FLAGS) \
			$(CURDIR)/$(COV_DIR)/sim-$$n $(CURDIR)/$(COV_SIM_DIR)/quicksort --no-tui $(CURDIR)/$$sim >/dev/null) || exit 1; \
	done
	kcov --merge $(COV_DIR)/simulator $(COV_SIM_OUT)
	kcov --merge $(COV_DIR)/merged $(COV_DIR)/tests $(COV_DIR)/simulator

compiledb: $(GEN_H) $(GEN_C) | $(BUILD_DIR)
	@rm -f $(BUILD_DIR)/*.json
	@$(MAKE) $(JSON_FRAGMENTS)
	@sed -e '1s/^/[\n/' -e '$$s/,$$/\n]/' $(JSON_FRAGMENTS) > compile_commands.json
	@rm -f $(JSON_FRAGMENTS)

$(BUILD_DIR)/%.json: src/%.c $(GEN_H) | $(BUILD_DIR)
	$(RAW_CC) $(CPPFLAGS) $(CFLAGS) -MJ $@ -c $< -o /dev/null

$(BUILD_DIR)/%.json: $(GEN_DIR)/%.c $(GEN_H) | $(BUILD_DIR)
	$(RAW_CC) $(CPPFLAGS) $(CFLAGS) -Wno-unused-function -Wno-sign-compare -Wno-unused-parameter -Wno-unused-but-set-variable -MJ $@ -c $< -o /dev/null

pgo:
	$(MAKE) clean
	$(MAKE) CFLAGS="-fprofile-generate" LDFLAGS="-fprofile-generate"
	mkdir -p $(BUILD_DIR)/pgo-sandbox
	rm -f pgo-train.log
	@for sim in simulations/0*.qs simulations/1*.qs; do \
		[ -f "$$sim" ] && (cd $(BUILD_DIR)/pgo-sandbox && LLVM_PROFILE_FILE="$(CURDIR)/pgo_%p.profraw" __QS_UI_SHUT_UP=1 $(CURDIR)/$(TARGET) --no-tui "$(CURDIR)/$$sim" >/dev/null 2>>$(CURDIR)/pgo-train.log) || true; \
	done
	@echo "PGO training stderr: pgo-train.log ($$(grep -c 'warning:' pgo-train.log || true) warnings)"
	llvm-profdata merge -output=default.profdata pgo_*.profraw
	rm -f pgo_*.profraw
	$(MAKE) clean-KeepProf
	$(MAKE) CFLAGS="-fprofile-use=default.profdata" LDFLAGS="-fprofile-use=default.profdata"
	rm -f default.profdata

STAMP_DIR := $(BUILD_DIR)/stamps
CANONICAL_SIMS := calibration_m tp_official extensions_pdq jit_assembly
SIM_STAMPS := $(patsubst %,$(STAMP_DIR)/%.stamp,$(CANONICAL_SIMS))

REPORT_CSVS = report/data/host_info.csv \
              report/data/calibration_m.csv \
              report/data/tp_official.csv \
              report/data/extensions_pdq.csv \
              report/data/jit_assembly.csv

report/data/%.csv $(STAMP_DIR)/%.stamp: simulations/%.qs $(TARGET) | $(STAMP_DIR) report/data
	@rm -f report/data/$*.csv $(STAMP_DIR)/$*.stamp
	./$(TARGET) $<
	@touch $(STAMP_DIR)/$*.stamp

report/data/host_info.csv report/data/host_info.tex: $(TARGET) | report/data
	./$(TARGET) --sysinfo-tex report/data/host_info.tex --sysinfo-csv report/data/host_info.csv

report/data/kernel_scalar.s: ./src/quicksort_kernel.c include/quicksort.h | report/data
	clang -std=c23 -D_GNU_SOURCE -S -masm=intel -fverbose-asm -I./include -O3 -march=native $< -o $@

report/data/kernel_unroll4.s: ./src/quicksort_kernel.c include/quicksort.h | report/data
	clang -std=c23 -D_GNU_SOURCE -S -masm=intel -fverbose-asm -I./include -O3 -march=native -funroll-loops -DQS_PRAGMA_UNROLL_COUNT=4 $< -o $@

report/data/values.tex: $(REPORT_CSVS) report/macros.awk | report/data
	awk -f report/macros.awk $(REPORT_CSVS) > $@

report: $(TARGET) $(SIM_STAMPS) $(REPORT_CSVS) report/data/host_info.tex report/data/kernel_scalar.s report/data/kernel_unroll4.s report/data/values.tex
	cd report && PATH=$(CURDIR)/report/.venv/bin:$$PATH latexmk -pdflua -quiet -interaction=nonstopmode -shell-escape main.tex

clean-KeepProf:
	rm -rf $(BUILD_DIR) $(TARGET)

clean: clean-KeepProf
	rm -f compile_commands.json default.profdata default.profraw

# Everything generated (build, Zig caches, campaign data, LaTeX output); keeps tui/node_modules and report/.venv
distclean: clean
	rm -rf tests/.zig-cache tests/zig-out tui/.zig-cache tui/zig-out
	rm -rf report/data
	cd report && latexmk -quiet -C main.tex >/dev/null 2>&1 || true
	rm -f report/main.aux report/main.bbl report/main.blg report/main.fdb_latexmk report/main.fls report/main.out report/main.log report/main.pdf

format:
	find src include -type f \( -name '*.c' -o -name '*.h' \) -exec clang-format -i {} +

-include $(DEPS)