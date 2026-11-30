// SPDX-License-Identifier: ISC

/**
 * @file ui.c
 * @brief Despacho polimórfico da interface entre plugin OpenTUI, barra `pbar` e modo silencioso
 *
 * Resolve dinamicamente `libqs_tui.so` por `dlopen` e `dlsym` quando a saída padrão
 * de erro está conectada a um TTY e o usuário permite TUI. Na ausência da biblioteca
 * ou de seus símbolos obrigatórios, registra um aviso único em `stderr` e reverte
 * automaticamente para `QsPbar` ou para o backend silencioso sem afetar a execução.
 */

#include <dlfcn.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>

#include "pbar.h"
#include "ui.h"

typedef void (*ui_vtable_update_fn)(void *impl, const QsUiTelemetry *telemetry);
typedef void (*ui_vtable_log_fn)(void *impl, const char *msg);
typedef void (*ui_vtable_finish_fn)(void *impl, const char *summary);
typedef void (*ui_vtable_destroy_fn)(void *impl);

/// Tabela virtual de despacho que desacopla `QsUi` do backend ativo
struct QsUi {
	QsUiBackend backend; ///< Identificador do backend selecionado na criação
	ui_vtable_update_fn update; ///< Função de atualização de telemetria do backend
	ui_vtable_log_fn log; ///< Função de registro de mensagens do backend
	ui_vtable_finish_fn finish; ///< Função de encerramento visual do backend
	ui_vtable_destroy_fn destroy; ///< Função de liberação de recursos do backend
	void *impl; ///< Estado privado pertencente ao backend ativo
};

/// Manipulador da biblioteca OpenTUI carregada via `dlopen` e seus símbolos resolvidos
typedef struct {
	void *dl_handle; ///< Manipulador retornado por `dlopen` para `libqs_tui.so`
	void *ctx; ///< Contexto opaco devolvido por `init` no plugin
	init_fn init; ///< Símbolo de inicialização do plugin OpenTUI
	update_fn update; ///< Símbolo de atualização de telemetria do plugin
	log_fn log; ///< Símbolo de registro de log do plugin
	finish_fn finish; ///< Símbolo de resumo final do plugin
	destroy_fn destroy; ///< Símbolo de liberação do contexto do plugin
	summary_fn summary; ///< Símbolo opcional do explorador interativo de resultados
} QsTuiImpl;

static void *
resolve_sym(void *const restrict handle, const char *const restrict primary, const char *const restrict fallback)
{
	void *sym = dlsym(handle, primary);
	if (sym == nullptr && fallback != nullptr)
		sym = dlsym(handle, fallback);
	return sym;
}

static void
tui_backend_update(void *const restrict impl, const QsUiTelemetry *const restrict telemetry)
{
	const QsTuiImpl *const restrict tui = impl;
	if (tui != nullptr && tui->update != nullptr)
		tui->update(tui->ctx, telemetry);
}

static void
tui_backend_log(void *const restrict impl, const char *const restrict msg)
{
	const QsTuiImpl *const restrict tui = impl;
	if (tui != nullptr && tui->log != nullptr)
		tui->log(tui->ctx, msg);
}

static void
tui_backend_finish(void *const restrict impl, const char *const restrict summary)
{
	const QsTuiImpl *const restrict tui = impl;
	if (tui != nullptr && tui->finish != nullptr)
		tui->finish(tui->ctx, summary);
}

static void
tui_backend_destroy(void *const restrict impl)
{
	QsTuiImpl *const restrict tui = impl;
	if (tui == nullptr)
		return;
	if (tui->destroy != nullptr && tui->ctx != nullptr)
		tui->destroy(tui->ctx);
	if (tui->dl_handle != nullptr)
		dlclose(tui->dl_handle);
	free(tui);
}

static void
pbar_backend_update(void *const restrict impl, const QsUiTelemetry *const restrict telemetry)
{
	QsPbar *const restrict pb = impl;
	if (pb == nullptr || telemetry == nullptr)
		return;
	if (telemetry->total_steps > 0)
		pb->total = telemetry->total_steps;

	char label[128];
	const char *const bench = telemetry->benchmark_name != nullptr ? telemetry->benchmark_name : "qs";
	const char *const var = telemetry->variant_name != nullptr ? telemetry->variant_name : "default";
	const char *const ds = telemetry->dataset_name != nullptr ? telemetry->dataset_name : "data";
	snprintf(label, sizeof(label), "%s:%s/%s (n=%zu)", bench, var, ds, telemetry->array_size);

	qs_pbar_update(pb, telemetry->current_step, label, telemetry->last_time_ns);
}

static void
pbar_backend_log(void *const restrict impl, const char *const restrict msg)
{
	QsPbar *const restrict pb = impl;
	if (pb == nullptr || !pb->enabled || msg == nullptr)
		return;
	fprintf(stderr, "\r\033[K[qs] %s\n", msg);
	pb->last_render_ns = 0;
}

static void
pbar_backend_finish(void *const restrict impl, const char *const restrict summary)
{
	QsPbar *const restrict pb = impl;
	qs_pbar_finish(pb, summary);
}

static void
pbar_backend_destroy(void *const restrict impl)
{
	free(impl);
}

static void
headless_backend_update([[maybe_unused]] void *const restrict impl, [[maybe_unused]] const QsUiTelemetry *const restrict telemetry)
{
}

static void
headless_backend_log([[maybe_unused]] void *const restrict impl, [[maybe_unused]] const char *const restrict msg)
{
}

static void
headless_backend_finish([[maybe_unused]] void *const restrict impl, [[maybe_unused]] const char *const restrict summary)
{
}

static void
headless_backend_destroy(void *const restrict impl)
{
	free(impl);
}

/**
 * Carrega a biblioteca compartilhada OpenTUI e inicializa seu contexto de renderização
 *
 * @param total_steps Total de passos informado ao plugin
 * @param so_path Caminho da biblioteca compartilhada, ou nulo para usar `build/libqs_tui.so`
 * @param err_out Recebe descrição textual da causa em caso de falha
 * @return Implementação carregada, ou nulo se `dlopen`, símbolos ou `init` falharem
 */
static QsTuiImpl *
try_load_tui(const size_t total_steps, const char *const restrict so_path, const char **const restrict err_out)
{
	const char *const restrict path = (so_path != nullptr && so_path[0] != '\0') ? so_path : "build/libqs_tui.so";
	dlerror();
	void *const restrict handle = dlopen(path, RTLD_NOW | RTLD_LOCAL);
	if (handle == nullptr) {
		const char *const dl_err = dlerror();
		*err_out = dl_err != nullptr ? dl_err : "dlopen failed";
		return nullptr;
	}

	QsTuiImpl *const restrict tui = calloc(1, sizeof(*tui));
	if (tui == nullptr) {
		*err_out = "out of memory";
		dlclose(handle);
		return nullptr;
	}
	tui->dl_handle = handle;

	*(void **)(&tui->init) = resolve_sym(handle, "qs_tui_init", "init_fn");
	*(void **)(&tui->update) = resolve_sym(handle, "qs_tui_update", "update_fn");
	*(void **)(&tui->log) = resolve_sym(handle, "qs_tui_log", "log_fn");
	*(void **)(&tui->finish) = resolve_sym(handle, "qs_tui_finish", "finish_fn");
	*(void **)(&tui->destroy) = resolve_sym(handle, "qs_tui_destroy", "destroy_fn");
	*(void **)(&tui->summary) = resolve_sym(handle, "qs_tui_summary", "summary_fn");

	if (tui->init == nullptr || tui->update == nullptr || tui->log == nullptr || tui->finish == nullptr || tui->destroy == nullptr) {
		const char *const dl_err = dlerror();
		*err_out = dl_err != nullptr ? dl_err : "missing required TUI symbols";
		dlclose(handle);
		free(tui);
		return nullptr;
	}

	tui->ctx = tui->init(total_steps);
	if (tui->ctx == nullptr) {
		*err_out = "qs_tui_init returned nullptr";
		dlclose(handle);
		free(tui);
		return nullptr;
	}

	return tui;
}

[[nodiscard("Using UI requires holding its opaque handle")]]
QsUi *
qs_ui_create(const size_t total_steps, const bool prefer_tui, const char *const restrict so_path)
{
	QsUi *const restrict ui = calloc(1, sizeof(*ui));
	if (ui == nullptr)
		return nullptr;

	// Permite suprimir toda saída interativa durante testes automatizados via variável de ambiente
	const char *const quiet_env = getenv("__QS_UI_SHUT_UP");
	const bool quiet = (quiet_env != nullptr && quiet_env[0] != '\0' && quiet_env[0] != '0');
	const bool is_tty = (isatty(STDERR_FILENO) != 0);

	if (quiet) {
		ui->backend = QS_UI_BACKEND_HEADLESS;
		ui->update = headless_backend_update;
		ui->log = headless_backend_log;
		ui->finish = headless_backend_finish;
		ui->destroy = headless_backend_destroy;
		ui->impl = nullptr;
		return ui;
	}

	if (prefer_tui && (is_tty || so_path != nullptr)) {
		const char *err_msg = "unknown error";
		QsTuiImpl *const restrict tui = try_load_tui(total_steps, so_path, &err_msg);
		if (tui != nullptr) {
			ui->backend = QS_UI_BACKEND_TUI;
			ui->update = tui_backend_update;
			ui->log = tui_backend_log;
			ui->finish = tui_backend_finish;
			ui->destroy = tui_backend_destroy;
			ui->impl = tui;
			return ui;
		}
		fprintf(stderr, "[ui] OpenTUI plugin unavailable (%s); falling back to pbar.\n", err_msg);
	}

	if (!is_tty) {
		ui->backend = QS_UI_BACKEND_HEADLESS;
		ui->update = headless_backend_update;
		ui->log = headless_backend_log;
		ui->finish = headless_backend_finish;
		ui->destroy = headless_backend_destroy;
		ui->impl = nullptr;
		return ui;
	}

	QsPbar *const restrict pb = calloc(1, sizeof(*pb));
	if (pb == nullptr) {
		free(ui);
		return nullptr;
	}
	qs_pbar_init(pb, total_steps, 36U, true);

	ui->backend = QS_UI_BACKEND_PBAR;
	ui->update = pbar_backend_update;
	ui->log = pbar_backend_log;
	ui->finish = pbar_backend_finish;
	ui->destroy = pbar_backend_destroy;
	ui->impl = pb;
	return ui;
}

void
qs_ui_update(QsUi *const restrict ui, const QsUiTelemetry *const restrict telemetry)
{
	if (ui != nullptr && ui->update != nullptr)
		ui->update(ui->impl, telemetry);
}

void
qs_ui_log(QsUi *const restrict ui, const char *const restrict fmt, ...)
{
	if (ui == nullptr || ui->log == nullptr || fmt == nullptr)
		return;

	char buf[512];
	va_list args;
	va_start(args, fmt);
	vsnprintf(buf, sizeof(buf), fmt, args);
	va_end(args);

	ui->log(ui->impl, buf);
}

void
qs_ui_finish(QsUi *const restrict ui, const char *const restrict summary)
{
	if (ui != nullptr && ui->finish != nullptr)
		ui->finish(ui->impl, summary);
}

bool
qs_ui_show_summary(QsUi *const restrict ui, const QsUiSummaryRow *const restrict rows, const size_t count)
{
	if (ui == nullptr || ui->backend != QS_UI_BACKEND_TUI || ui->impl == nullptr || rows == nullptr || count == 0)
		return false;
	const QsTuiImpl *const restrict tui = ui->impl;
	if (tui->summary == nullptr || tui->ctx == nullptr)
		return false;
	return tui->summary(tui->ctx, rows, count);
}

void
qs_ui_destroy(QsUi *const restrict ui)
{
	if (ui == nullptr)
		return;
	if (ui->destroy != nullptr)
		ui->destroy(ui->impl);
	free(ui);
}

[[nodiscard]]
bool
qs_ui_is_tui(const QsUi *const restrict ui)
{
	return ui != nullptr && ui->backend == QS_UI_BACKEND_TUI;
}
