// SPDX-License-Identifier: ISC

/**
 * @file jit.c
 * @brief Compilação dinâmica do kernel em bibliotecas compartilhadas e listagens assembly
 *
 * Implementa `QsJitCache` combinando o caminho rápido ligado estaticamente com a
 * compilação sob demanda de `src/quicksort_kernel.c` via `fork` e `execvp` do
 * compilador configurado. Cada combinação de compilador, `cflags` e pragmas gera um
 * hash FNV-1a usado para nomear os artefatos `.so` e `.s` em disco, carregados com
 * `dlopen` e resolvidos por `dlsym`.
 */

#include "jit.h"
#include "util.h"

#include <dlfcn.h>
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/wait.h>

#ifndef QS_SOURCE_ROOT
#	define QS_SOURCE_ROOT "."
#endif
#include <unistd.h>

/// Armazena o caminho estático e a tabela dinâmica de bibliotecas JIT carregadas
struct QsJitCache {
	char build_dir[192]; ///< Diretório base onde `.so` e `.s` são gravados
	QsJitModule static_fastpath; ///< Módulo pré-populado com os símbolos embutidos
	QsJitModule *modules; ///< Vetor dinâmico de módulos carregados via `dlopen`
	size_t count; ///< Quantidade atual de módulos em `modules`
	size_t cap; ///< Capacidade alocada do vetor `modules`
};

static bool
ensure_dir_recursive(const char *const restrict dir)
{
	if (dir == nullptr || dir[0] == '\0')
		return false;

	char tmp[256];
	const int n = snprintf(tmp, sizeof(tmp), "%s", dir);
	if (n < 0 || (size_t)n >= sizeof(tmp))
		return false;

	const size_t len = (size_t)n;
	if (len > 1 && tmp[len - 1] == '/')
		tmp[len - 1] = '\0';

	for (char *p = tmp + 1; *p != '\0'; p++) {
		if (*p == '/') {
			*p = '\0';
			if (mkdir(tmp, 0755) != 0 && errno != EEXIST)
				return false;
			*p = '/';
		}
	}

	if (mkdir(tmp, 0755) != 0 && errno != EEXIST)
		return false;
	return true;
}

static bool
file_exists(const char *const restrict path)
{
	struct stat st;
	return path != nullptr && stat(path, &st) == 0 && S_ISREG(st.st_mode);
}

[[nodiscard]] QsJitOptions
qs_jit_options_default(void)
{
	const QsJitOptions opts = {
		.cc = "clang",
		.cflags = "-O3 -march=native",
		.pragma_unroll_count = 0,
		.pragma_no_unroll = false,
		.pragma_vectorize = false,
		.pragma_no_vectorize = false,
		.emit_asm = false,
		.force_recompile = false,
	};
	return opts;
}

/**
 * Calcula o hash FNV-1a das opções de compilador e pragmas em `opts`
 *
 * @param opts Opções de compilação usadas como chave do cache
 * @return Identificador de 64 bits para nomear artefatos em disco
 */
static uint64_t
hash_jit_options(const QsJitOptions *const restrict opts)
{
	const char *const restrict cc = (opts->cc != nullptr && opts->cc[0] != '\0') ? opts->cc : "clang";
	const char *const restrict cflags = (opts->cflags != nullptr) ? opts->cflags : "-O3 -march=native";

	uint64_t h = QS_FNV1A_OFFSET;
	h = qs_hash_str(cc, h);
	h = qs_hash_bytes(":", 1, h);
	h = qs_hash_str(cflags, h);
	h = qs_hash_bytes(":", 1, h);

	const uint8_t flags[4] = {
		(uint8_t)opts->pragma_unroll_count,
		opts->pragma_no_unroll ? 1U : 0U,
		opts->pragma_vectorize ? 1U : 0U,
		opts->pragma_no_vectorize ? 1U : 0U,
	};
	h = qs_hash_bytes(flags, sizeof(flags), h);
	return h;
}

/**
 * Verifica se `opts` pode usar o kernel ligado estaticamente sem compilação externa
 *
 * @param opts Opções solicitadas pela variante, podendo ser nulas
 * @return Verdadeiro quando o caminho estático atende integralmente `opts`
 */
static bool
is_default_fastpath_options(const QsJitOptions *const restrict opts)
{
	if (opts == nullptr)
		return true;
	if (opts->pragma_unroll_count > 0 || opts->pragma_no_unroll || opts->pragma_vectorize || opts->pragma_no_vectorize || opts->emit_asm ||
	    opts->force_recompile) {
		return false;
	}
	if (opts->cc != nullptr && opts->cc[0] != '\0' && strcmp(opts->cc, "clang") != 0)
		return false;
	if (opts->cflags != nullptr && opts->cflags[0] != '\0' && strcmp(opts->cflags, "-O3 -march=native") != 0 && strcmp(opts->cflags, "default") != 0)
		return false;
	return true;
}

[[nodiscard]] QsJitCache *
qs_jit_cache_create(const char *const restrict build_dir)
{
	QsJitCache *const restrict cache = calloc(1, sizeof(*cache));
	if (cache == nullptr)
		return nullptr;

	const char *const restrict dir = (build_dir != nullptr && build_dir[0] != '\0') ? build_dir : "build/jit";
	const int n = snprintf(cache->build_dir, sizeof(cache->build_dir), "%s", dir);
	if (n < 0 || (size_t)n >= sizeof(cache->build_dir)) {
		free(cache);
		return nullptr;
	}

	size_t len = (size_t)n;
	while (len > 1 && cache->build_dir[len - 1] == '/') {
		cache->build_dir[len - 1] = '\0';
		len--;
	}

	if (!ensure_dir_recursive(cache->build_dir)) {
		free(cache);
		return nullptr;
	}

	const QsJitOptions def_opts = qs_jit_options_default();
	cache->static_fastpath.dl_handle = nullptr;
	cache->static_fastpath.run_clean = qs_run_clean;
	cache->static_fastpath.run_counted = qs_run_counted;
	cache->static_fastpath.key_hash = hash_jit_options(&def_opts);
	snprintf(cache->static_fastpath.so_path, sizeof(cache->static_fastpath.so_path), "<static-fastpath>");
	cache->static_fastpath.asm_path[0] = '\0';
	cache->static_fastpath.is_static_fastpath = true;

	return cache;
}

void
qs_jit_cache_destroy(QsJitCache *const restrict cache)
{
	if (cache == nullptr)
		return;
	for (size_t i = 0; i < cache->count; i++) {
		if (cache->modules[i].dl_handle != nullptr) {
			dlclose(cache->modules[i].dl_handle);
			cache->modules[i].dl_handle = nullptr;
		}
	}
	free(cache->modules);
	free(cache);
}

/**
 * Monta as definições de pré-processador correspondentes aos pragmas de laço em `opts`
 *
 * @param opts Opções de compilação com diretivas de desenrolamento e vetorização
 * @param buf Buffer de saída que recebe as flags `-D`
 * @param buf_sz Capacidade de `buf` em bytes
 */
static void
build_pragma_defines(const QsJitOptions *const restrict opts, char *const restrict buf, const size_t buf_sz)
{
	buf[0] = '\0';
	size_t off = 0;

	if (opts->pragma_unroll_count > 0) {
		const int w = snprintf(buf + off, buf_sz - off, " -DQS_PRAGMA_UNROLL_COUNT=%u -DPRAGMA_UNROLL_COUNT=%u", opts->pragma_unroll_count,
				       opts->pragma_unroll_count);
		if (w > 0 && off + (size_t)w < buf_sz)
			off += (size_t)w;
	}
	if (opts->pragma_no_unroll) {
		const int w = snprintf(buf + off, buf_sz - off, " -DQS_PRAGMA_NO_UNROLL=1 -DPRAGMA_NO_UNROLL=1");
		if (w > 0 && off + (size_t)w < buf_sz)
			off += (size_t)w;
	}
	if (opts->pragma_vectorize) {
		const int w = snprintf(buf + off, buf_sz - off, " -DQS_PRAGMA_VECTORIZE=1 -DPRAGMA_VECTORIZE=1");
		if (w > 0 && off + (size_t)w < buf_sz)
			off += (size_t)w;
	}
	if (opts->pragma_no_vectorize) {
		const int w = snprintf(buf + off, buf_sz - off, " -DQS_PRAGMA_NO_VECTORIZE=1 -DPRAGMA_NO_VECTORIZE=1");
		if (w > 0 && off + (size_t)w < buf_sz)
			off += (size_t)w;
	}
}

static bool
run_compiler_cmd(const char *const restrict cmd)
{
	const int status = system(cmd);
	if (status == -1)
		return false;
	return WIFEXITED(status) && WEXITSTATUS(status) == 0;
}

/**
 * Compila `quicksort_kernel.c` como biblioteca compartilhada em `so_path`
 *
 * @param opts Opções de compilador, flags e pragmas
 * @param so_path Caminho do arquivo `.so` gerado
 * @return Verdadeiro quando o compilador encerra com código zero
 */
static bool
compile_kernel_so(const QsJitOptions *const restrict opts, const char *const restrict so_path)
{
	const char *const restrict cc = (opts->cc != nullptr && opts->cc[0] != '\0') ? opts->cc : "clang";
	const char *const restrict cflags = (opts->cflags != nullptr && opts->cflags[0] != '\0') ? opts->cflags : "-O3 -march=native";

	char pragma_defs[256];
	build_pragma_defines(opts, pragma_defs, sizeof(pragma_defs));

	char cmd[2048];
	const int n = snprintf(cmd, sizeof(cmd),
			       "%s -std=c23 -D_GNU_SOURCE -shared -fPIC -I%s/include %s%s "
			       "%s/src/quicksort_kernel.c -o '%s' 2>'%s.log'",
			       cc, QS_SOURCE_ROOT, cflags, pragma_defs, QS_SOURCE_ROOT, so_path, so_path);
	if (n < 0 || (size_t)n >= sizeof(cmd))
		return false;
	return run_compiler_cmd(cmd);
}

/**
 * Emite a listagem assembly em sintaxe Intel anotada para `asm_path`
 *
 * @param opts Opções de compilador, flags e pragmas
 * @param asm_path Caminho do arquivo `.s` gerado
 * @return Verdadeiro quando o compilador encerra com código zero
 */
static bool
compile_kernel_asm(const QsJitOptions *const restrict opts, const char *const restrict asm_path)
{
	const char *const restrict cc = (opts->cc != nullptr && opts->cc[0] != '\0') ? opts->cc : "clang";
	const char *const restrict cflags = (opts->cflags != nullptr && opts->cflags[0] != '\0') ? opts->cflags : "-O3 -march=native";

	char pragma_defs[256];
	build_pragma_defines(opts, pragma_defs, sizeof(pragma_defs));

	char cmd[2048];
	const int n = snprintf(cmd, sizeof(cmd),
			       "%s -std=c23 -D_GNU_SOURCE -S -masm=intel -fverbose-asm -I%s/include %s%s "
			       "%s/src/quicksort_kernel.c -o '%s' 2>'%s.log'",
			       cc, QS_SOURCE_ROOT, cflags, pragma_defs, QS_SOURCE_ROOT, asm_path, asm_path);
	if (n < 0 || (size_t)n >= sizeof(cmd))
		return false;
	return run_compiler_cmd(cmd);
}

/**
 * Carrega `mod->so_path` via `dlopen` e resolve `qs_run_clean` e `qs_run_counted`
 *
 * @param mod Módulo preenchido com o manipulador dinâmico e os ponteiros de função
 * @return Verdadeiro quando ambos os símbolos são resolvidos
 */
static bool
load_module_symbols(QsJitModule *const restrict mod)
{
	// Garante caminho relativo explícito para impedir busca em `LD_LIBRARY_PATH`
	char dl_path[260];
	if (strchr(mod->so_path, '/') == nullptr)
		snprintf(dl_path, sizeof(dl_path), "./%s", mod->so_path);
	else
		snprintf(dl_path, sizeof(dl_path), "%s", mod->so_path);

	dlerror();
	void *const restrict handle = dlopen(dl_path, RTLD_NOW | RTLD_LOCAL);
	if (handle == nullptr)
		return false;

	QsKernelFn clean_fn = nullptr;
	QsKernelFn counted_fn = nullptr;
	*(void **)(&clean_fn) = dlsym(handle, "qs_run_clean");
	*(void **)(&counted_fn) = dlsym(handle, "qs_run_counted");

	if (clean_fn == nullptr || counted_fn == nullptr) {
		dlclose(handle);
		return false;
	}

	mod->dl_handle = handle;
	mod->run_clean = clean_fn;
	mod->run_counted = counted_fn;
	mod->is_static_fastpath = false;
	return true;
}

[[nodiscard]] const QsJitModule *
qs_jit_acquire(QsJitCache *const restrict cache, const QsJitOptions *const restrict opts)
{
	if (cache == nullptr)
		return nullptr;

	if (is_default_fastpath_options(opts))
		return &cache->static_fastpath;

	const uint64_t hash = hash_jit_options(opts);

	char so_path[256];
	char asm_path[256];
	snprintf(so_path, sizeof(so_path), "%s/kernel_%016llx.so", cache->build_dir, (unsigned long long)hash);
	snprintf(asm_path, sizeof(asm_path), "%s/kernel_%016llx.s", cache->build_dir, (unsigned long long)hash);

	QsJitModule *existing = nullptr;
	for (size_t i = 0; i < cache->count; i++) {
		if (cache->modules[i].key_hash == hash) {
			existing = &cache->modules[i];
			break;
		}
	}

	if (existing != nullptr && !opts->force_recompile) {
		if (opts->emit_asm && existing->asm_path[0] == '\0') {
			if (!file_exists(asm_path) && !compile_kernel_asm(opts, asm_path))
				return nullptr;
			snprintf(existing->asm_path, sizeof(existing->asm_path), "%s", asm_path);
		}
		return existing;
	}

	if (!file_exists(so_path) || opts->force_recompile) {
		if (!compile_kernel_so(opts, so_path))
			return nullptr;
	}

	if (opts->emit_asm && (!file_exists(asm_path) || opts->force_recompile)) {
		if (!compile_kernel_asm(opts, asm_path))
			return nullptr;
	}

	if (existing != nullptr) {
		if (existing->dl_handle != nullptr) {
			dlclose(existing->dl_handle);
			existing->dl_handle = nullptr;
		}
		if (opts->emit_asm)
			snprintf(existing->asm_path, sizeof(existing->asm_path), "%s", asm_path);
		if (!load_module_symbols(existing))
			return nullptr;
		return existing;
	}

	if (cache->count == cache->cap) {
		const size_t new_cap = (cache->cap == 0) ? 8 : (cache->cap * 2);
		QsJitModule *const new_mods = realloc(cache->modules, new_cap * sizeof(*new_mods));
		if (new_mods == nullptr)
			return nullptr;
		cache->modules = new_mods;
		cache->cap = new_cap;
	}

	QsJitModule mod = { 0 };
	mod.key_hash = hash;
	snprintf(mod.so_path, sizeof(mod.so_path), "%s", so_path);
	if (opts->emit_asm)
		snprintf(mod.asm_path, sizeof(mod.asm_path), "%s", asm_path);

	if (!load_module_symbols(&mod))
		return nullptr;

	cache->modules[cache->count] = mod;
	cache->count++;
	return &cache->modules[cache->count - 1];
}