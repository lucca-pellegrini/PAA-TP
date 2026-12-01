CC     := clang
RAW_CC := $(CC)
LEX    := flex
YACC   := bison
AR     ?= $(if $(shell llvm-ar --version >/dev/null 2>&1 && echo ok),llvm-ar,ar)
OPT    ?= -O3
LTO    ?= -flto=full

# Disable built-in yacc/lex -> .c rules so Make never clobbers src/parser.c
%.c: %.y
%.c: %.l

ifeq ($(shell ld.lld --version >/dev/null 2>&1 && echo ok),ok)
        LD_USE_LLD := -fuse-ld=lld
endif

override CFLAGS   += -std=c23 -Wall -Wextra -Wpedantic $(OPT) $(LTO) -D_GNU_SOURCE -fPIC
override CPPFLAGS += -Iinclude -I$(GEN_DIR) -DQS_SOURCE_ROOT=\"$(CURDIR)\"
override LDFLAGS  += $(LD_USE_LLD) $(LTO) -lm -ldl -lpthread -rdynamic

ifeq ($(shell ccache --version >/dev/null 2>&1 && echo ok),ok)
        CC := ccache $(CC)
endif

TARGET    := quicksort
BUILD_DIR := build
OBJ_DIR   := $(BUILD_DIR)/obj
DEP_DIR   := $(BUILD_DIR)/dep
GEN_DIR   := $(BUILD_DIR)/gen
JIT_DIR   := $(BUILD_DIR)/jit

LEX_SRC  := $(wildcard src/*.l)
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
LIB_OBJS       := $(filter-out $(OBJ_DIR)/main.o,$(OBJS))

.PHONY: all help clean distclean fmt compiledb gen test tui demo present \
	presentation report demo-bridge report-data

all: $(TARGET)

help:
	@echo "Quicksort Experimental Benchmark Suite — Makefile"
	@echo
	@echo "Usage: make [<OPTION>=<VALUE>...] [<TARGET>]"
	@echo
	@echo "Possible targets:"
	@echo "  help                  Display this help page."
	@echo "  all                   Build the benchmark binary at ‘./$(TARGET)’."
	@echo "                          Requires a C23-capable compiler, Flex, and GNU Bison."
	@echo "                          This is the default target if none is specified."
	@echo "  gen                   Generate Flex/Bison C sources and headers in ‘$(GEN_DIR)/’."
	@echo "  tui                   Build the optional TUI plugin at ‘$(BUILD_DIR)/libqs_tui.so’"
	@echo "                          (progress dashboard + ‘--summary’ interactive explorer)."
	@echo "                          Requires ‘bun’ and ‘zig’."
	@echo "  demo-bridge           Build the C shared library ‘$(BUILD_DIR)/libqs_demo_bridge.so’"
	@echo "                          used by ‘demo’ and ‘present’."
	@echo "  demo                  Build the C bridge and launch the interactive 60fps OpenTUI"
	@echo "                          Quicksort visualizer (optional: ‘SIM=<file.qs>’)."
	@echo "                          Requires ‘bun’."
	@echo "  present, presentation Build the C bridge and launch the animated 60fps OpenTUI"
	@echo "                          presentation (pt-BR) with embedded live demo handoff"
	@echo "                          (optional: ‘SLIDE=<1..14>’). Requires ‘bun’."
	@echo "  test                  Run the Zig unit and fuzz test suite in ‘tests/’."
	@echo "                          Requires ‘zig’."
	@echo "  report-data           Run the canonical report suites, export host sysinfo,"
	@echo "                          generate assembly listings, and emit ‘report/data/values.tex’."
	@echo "  report                Run ‘report-data’ and compile ‘report/main.tex’ via"
	@echo "                          ‘latexmk -pdflua’."
	@echo "  compiledb             Generate ‘compile_commands.json’ using ‘clang -MJ’."
	@echo "  fmt                   Format all C sources and headers with ‘clang-format’."
	@echo "  clean                 Remove ‘$(BUILD_DIR)/’, ‘./$(TARGET)’, and PGO profile data."
	@echo "  distclean             Remove everything generated, including ‘compile_commands.json’,"
	@echo "                          Zig caches, ‘report/data/’, and LaTeX outputs"
	@echo "                          (keeps ‘tui/node_modules’ and ‘report/.venv’)."
	@echo
	@echo "Additional Mise tasks (run ‘mise tasks’ for full list):"
	@echo "  mise run qs <file.qs> Run ‘./$(TARGET) --summary’ with interactive TUI summary."
	@echo "  mise run cov          Run Clang/LLVM source-based coverage over tests and simulations."
	@echo "  mise run pgo          Rebuild ‘./$(TARGET)’ with LLVM profile-guided optimization."
	@echo
	@echo "Options:"
	@echo "  CC                    C compiler to use. Defaults to ‘clang’ (uses ‘ccache’ if found)."
	@echo "  AR                    Archiver to use. Defaults to ‘llvm-ar’ (fallback: ‘ar’)."
	@echo "  LEX                   Lexical analyzer generator to use. Defaults to ‘flex’."
	@echo "  YACC                  Parser generator to use. Defaults to ‘bison’."
	@echo "  OPT                   Optimization level. Defaults to ‘-O3’."
	@echo "  LTO                   Link-time optimization flag. Defaults to ‘-flto=full’."
	@echo "  CFLAGS                Extra C compiler flags appended to the default C23 flags."
	@echo "  LDFLAGS               Extra linker flags appended to the default linker flags."
	@echo "  TARGET                Output binary path. Defaults to ‘quicksort’."
	@echo "  BUILD_DIR             Directory where build artifacts are stored. Defaults to ‘build’."
	@echo "  SIM                   Optional ‘.qs’ file passed to ‘make demo’."
	@echo "  DEMO_ARGS             Optional extra flags passed to ‘make demo’ (e.g. ‘--single’)."
	@echo "  SLIDE                 Optional starting slide (‘1..14’) passed to ‘make present’."
	@echo "  PRESENT_ARGS          Optional extra flags passed to ‘make present’."

$(TARGET): $(GEN_H) $(OBJS)
	$(CC) $(OPT) $(OBJS) -o $@ $(LDFLAGS)

$(BUILD_DIR)/libqs.a: $(GEN_H) $(LIB_OBJS) | $(BUILD_DIR)
	rm -f $@
	$(AR) rcs $@ $(LIB_OBJS)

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

gen: $(GEN_H) $(GEN_C)

tui: $(BUILD_DIR)/libqs_tui.so

DEMO_BRIDGE_OBJS := $(OBJ_DIR)/parser.o $(OBJ_DIR)/parser.lex.o $(OBJ_DIR)/parser.tab.o \
                    $(OBJ_DIR)/vec.o $(OBJ_DIR)/quicksort_kernel.o $(OBJ_DIR)/jit.o \
                    $(OBJ_DIR)/threadpool.o

$(BUILD_DIR)/libqs_demo_bridge.so: tui/demo/bridge.c $(GEN_H) $(DEMO_BRIDGE_OBJS) | $(BUILD_DIR)
	$(CC) $(CPPFLAGS) $(CFLAGS) -shared tui/demo/bridge.c $(DEMO_BRIDGE_OBJS) -o $@ $(LD_USE_LLD) $(LTO) -lm -ldl -lpthread

demo-bridge: $(BUILD_DIR)/libqs_demo_bridge.so

demo: demo-bridge
	@if [ ! -d tui/node_modules/@opentui/core ]; then cd tui && bun install; fi
	bun tui/demo/index.ts $(DEMO_ARGS) $(SIM)

present presentation: $(BUILD_DIR)/libqs_demo_bridge.so
	@if [ ! -d tui/node_modules/@opentui/core ]; then cd tui && bun install; fi
	bun tui/presentation/index.ts $(if $(SLIDE),--slide $(SLIDE)) $(PRESENT_ARGS)

test: $(GEN_H) $(GEN_C)
	zig build --build-file tests/build.zig test --summary all

compiledb: $(GEN_H) $(GEN_C) | $(BUILD_DIR)
	@rm -f $(BUILD_DIR)/*.json
	@$(MAKE) $(JSON_FRAGMENTS)
	@sed -e '1s/^/[\n/' -e '$$s/,$$/\n]/' $(JSON_FRAGMENTS) > compile_commands.json
	@rm -f $(JSON_FRAGMENTS)

$(BUILD_DIR)/%.json: src/%.c $(GEN_H) | $(BUILD_DIR)
	$(RAW_CC) $(CPPFLAGS) $(CFLAGS) -MJ $@ -c $< -o /dev/null

$(BUILD_DIR)/%.json: $(GEN_DIR)/%.c $(GEN_H) | $(BUILD_DIR)
	$(RAW_CC) $(CPPFLAGS) $(CFLAGS) -Wno-unused-function -Wno-sign-compare -Wno-unused-parameter -Wno-unused-but-set-variable -MJ $@ -c $< -o /dev/null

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

report-data: $(TARGET) $(SIM_STAMPS) $(REPORT_CSVS) \
	report/data/host_info.tex report/data/kernel_scalar.s \
	report/data/kernel_unroll4.s report/data/values.tex

report: report-data
	cd report && PATH=$(CURDIR)/report/.venv/bin:$$PATH latexmk -pdflua -quiet -interaction=nonstopmode -shell-escape main.tex

clean-KeepProf:
	rm -rf $(BUILD_DIR) $(TARGET)

clean: clean-KeepProf
	rm -f default.profdata default.profraw

# Everything generated (build, compile_commands.json, Zig caches, campaign data, LaTeX output); keeps tui/node_modules and report/.venv
distclean: clean
	rm -f compile_commands.json
	rm -rf tests/.zig-cache tests/zig-out tui/.zig-cache tui/zig-out
	rm -rf report/data
	cd report && latexmk -quiet -C main.tex >/dev/null 2>&1 || true
	rm -f report/main.aux report/main.bbl report/main.blg report/main.fdb_latexmk report/main.fls report/main.out report/main.log report/main.pdf

fmt:
	find src include -type f \( -name '*.c' -o -name '*.h' \) -exec clang-format -i {} +

-include $(DEPS)