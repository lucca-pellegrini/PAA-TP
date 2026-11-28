// SPDX-License-Identifier: ISC

/**
 * @file threadpool.c
 * @brief Pool de tarefas em C23 com fila circular, afinidade por núcleo e auxílio na espera
 *
 * Implementa `QsThreadPool` sobre `<threads.h>` e `<stdatomic.h>` mantendo uma fila
 * circular de capacidade fixa sincronizada por mutex e duas variáveis de condição.
 * Cada thread operária pode ser fixada a um núcleo lógico com `sched_setaffinity`, e
 * tanto `qs_threadpool_submit` sob fila cheia quanto `qs_threadpool_wait_all` drenam
 * tarefas localmente na thread chamadora para evitar deadlock em chamadas aninhadas.
 */

#include "threadpool.h"
#include "util.h"

#include <sched.h>
#include <stdatomic.h>
#include <stdlib.h>
#include <string.h>
#include <threads.h>

/// Capacidade fixa da fila circular de tarefas do pool
constexpr size_t QS_TASK_QUEUE_CAP = 8192;

/// Entrada individual da fila de tarefas contendo função e contexto
typedef struct {
	QsTaskFn fn; ///< Função de trabalho executada pela thread operária
	void *arg; ///< Ponteiro opaco entregue a `fn`
} QsTask;

/// Descritor de uma thread operária e seu núcleo de afinidade
typedef struct {
	QsThreadPool *pool; ///< Ponteiro de retorno para o pool proprietário
	thrd_t thread; ///< Identificador da thread C23
	int cpu_id; ///< Núcleo lógico alvo da afinidade, negativo se livre
	bool started; ///< Indica se `thrd_create` iniciou a thread com sucesso
} QsWorker;

/// Estado interno do pool com fila circular, mutex e variáveis de condição C23
struct QsThreadPool {
	QsWorker *workers; ///< Vetor de descritores das threads operárias
	size_t num_threads; ///< Quantidade de operárias criadas em `workers`
	QsTask *queue; ///< Buffer circular de tarefas aguardando execução
	size_t cap; ///< Capacidade máxima de `queue`
	size_t head; ///< Índice de retirada na fila circular
	size_t tail; ///< Índice de inserção na fila circular
	size_t count; ///< Quantidade atual de tarefas enfileiradas
	atomic_size_t pending; ///< Espelho atômico de tarefas pendentes na fila
	atomic_size_t in_flight; ///< Soma de tarefas na fila e em execução ativa
	mtx_t mtx; ///< Mutex que protege fila, índices e sinalização de parada
	cnd_t work_cv; ///< Variável de condição que acorda operárias quando há trabalho
	cnd_t done_cv; ///< Variável de condição sinalizada quando `in_flight` chega a zero
	bool stop; ///< Solicita o encerramento das operárias após drenar a fila
};

bool
qs_pin_current_thread(const int cpu_id)
{
	if (cpu_id < 0 || cpu_id >= CPU_SETSIZE)
		return false;
	cpu_set_t cpuset;
	CPU_ZERO(&cpuset);
	CPU_SET((size_t)cpu_id, &cpuset);
	return sched_setaffinity(0, sizeof(cpu_set_t), &cpuset) == 0;
}

/**
 * Retira a próxima tarefa da fila circular com `pool->mtx` já adquirido
 *
 * @param pool Pool de threads bloqueado pelo chamador
 * @param out Estrutura que recebe a tarefa retirada
 * @return Verdadeiro quando uma tarefa é removida, falso se a fila está vazia
 */
static bool
pop_task_locked(QsThreadPool *const restrict pool, QsTask *const restrict out)
{
	if (pool->count == 0)
		return false;
	*out = pool->queue[pool->head];
	pool->head = (pool->head + 1) % pool->cap;
	pool->count--;
	atomic_store_explicit(&pool->pending, pool->count, memory_order_relaxed);
	return true;
}

/**
 * Decrementa `in_flight` e acorda threads em `done_cv` quando a última tarefa termina
 *
 * @param pool Pool associado à tarefa concluída
 */
static void
finish_task(QsThreadPool *const restrict pool)
{
	if (atomic_fetch_sub_explicit(&pool->in_flight, 1, memory_order_acq_rel) == 1) {
		mtx_lock(&pool->mtx);
		cnd_broadcast(&pool->done_cv);
		mtx_unlock(&pool->mtx);
	}
}

/**
 * Laço principal de cada thread operária do pool
 *
 * @param arg Ponteiro para a estrutura `QsWorker` correspondente
 * @return Zero ao encerrar normalmente
 */
static int
worker_main(void *const restrict arg)
{
	const QsWorker *const restrict worker = (const QsWorker *)arg;
	QsThreadPool *const restrict pool = worker->pool;

	if (worker->cpu_id >= 0)
		(void)qs_pin_current_thread(worker->cpu_id);

	for (;;) {
		QsTask task = { 0 };
		mtx_lock(&pool->mtx);
		while (pool->count == 0 && !pool->stop)
			cnd_wait(&pool->work_cv, &pool->mtx);
		if (pool->count == 0 && pool->stop) {
			mtx_unlock(&pool->mtx);
			break;
		}
		(void)pop_task_locked(pool, &task);
		mtx_unlock(&pool->mtx);

		task.fn(task.arg);
		finish_task(pool);
	}
	return 0;
}

QsThreadPool *
qs_threadpool_create(const size_t num_threads, const int *const restrict pin_cpus, const size_t num_pin_cpus)
{
	ERRNOCHECK(num_threads == 0, EINVAL, err_null);

	QsThreadPool *const restrict pool = calloc(1, sizeof(*pool));
	ERRNOCHECK(pool == nullptr, ENOMEM, err_null);

	pool->num_threads = num_threads;
	pool->cap = QS_TASK_QUEUE_CAP;
	pool->workers = calloc(num_threads, sizeof(*pool->workers));
	ERRNOCHECK(pool->workers == nullptr, ENOMEM, err_pool);

	pool->queue = calloc(pool->cap, sizeof(*pool->queue));
	ERRNOCHECK(pool->queue == nullptr, ENOMEM, err_workers);

	ERRNOCHECK(mtx_init(&pool->mtx, mtx_plain) != thrd_success, EAGAIN, err_queue);
	ERRNOCHECK(cnd_init(&pool->work_cv) != thrd_success, EAGAIN, err_mtx);
	ERRNOCHECK(cnd_init(&pool->done_cv) != thrd_success, EAGAIN, err_work_cv);

	for (size_t i = 0; i < num_threads; i++) {
		pool->workers[i].pool = pool;
		pool->workers[i].cpu_id = (pin_cpus != nullptr && num_pin_cpus > 0) ? pin_cpus[i % num_pin_cpus] : -1;
		if (thrd_create(&pool->workers[i].thread, worker_main, &pool->workers[i]) != thrd_success) {
			errno = EAGAIN;
			goto err_threads;
		}
		pool->workers[i].started = true;
	}

	return pool;

err_threads:
	mtx_lock(&pool->mtx);
	pool->stop = true;
	cnd_broadcast(&pool->work_cv);
	mtx_unlock(&pool->mtx);
	for (size_t i = 0; i < num_threads; i++)
		if (pool->workers[i].started)
			thrd_join(pool->workers[i].thread, nullptr);
	cnd_destroy(&pool->done_cv);
err_work_cv:
	cnd_destroy(&pool->work_cv);
err_mtx:
	mtx_destroy(&pool->mtx);
err_queue:
	free(pool->queue);
err_workers:
	free(pool->workers);
err_pool:
	free(pool);
err_null:
	return nullptr;
}

void
qs_threadpool_destroy(QsThreadPool *const restrict pool)
{
	if (pool == nullptr)
		return;

	qs_threadpool_wait_all(pool);

	mtx_lock(&pool->mtx);
	pool->stop = true;
	cnd_broadcast(&pool->work_cv);
	mtx_unlock(&pool->mtx);

	for (size_t i = 0; i < pool->num_threads; i++)
		if (pool->workers[i].started)
			thrd_join(pool->workers[i].thread, nullptr);

	cnd_destroy(&pool->done_cv);
	cnd_destroy(&pool->work_cv);
	mtx_destroy(&pool->mtx);
	free(pool->queue);
	free(pool->workers);
	free(pool);
}

bool
qs_threadpool_submit(QsThreadPool *const restrict pool, const QsTaskFn fn, void *const restrict arg)
{
	if (fn == nullptr)
		return false;
	if (pool == nullptr) {
		fn(arg);
		return true;
	}

	mtx_lock(&pool->mtx);
	if (pool->stop) {
		mtx_unlock(&pool->mtx);
		return false;
	}

	atomic_fetch_add_explicit(&pool->in_flight, 1, memory_order_release);

	if (pool->count < pool->cap) {
		pool->queue[pool->tail] = (QsTask){ .fn = fn, .arg = arg };
		pool->tail = (pool->tail + 1) % pool->cap;
		pool->count++;
		atomic_store_explicit(&pool->pending, pool->count, memory_order_relaxed);
		cnd_signal(&pool->work_cv);
		cnd_broadcast(&pool->done_cv);
		mtx_unlock(&pool->mtx);
		return true;
	}

	// Executa diretamente na thread chamadora quando a fila atinge a capacidade máxima
	mtx_unlock(&pool->mtx);
	fn(arg);
	finish_task(pool);
	return true;
}

void
qs_threadpool_wait_all(QsThreadPool *const restrict pool)
{
	if (pool == nullptr)
		return;

	mtx_lock(&pool->mtx);
	// A thread chamadora auxilia drenando tarefas pendentes para evitar deadlock em chamadas aninhadas
	while (atomic_load_explicit(&pool->in_flight, memory_order_acquire) > 0) {
		QsTask task = { 0 };
		if (pop_task_locked(pool, &task)) {
			mtx_unlock(&pool->mtx);
			task.fn(task.arg);
			finish_task(pool);
			mtx_lock(&pool->mtx);
		} else {
			cnd_wait(&pool->done_cv, &pool->mtx);
		}
	}
	mtx_unlock(&pool->mtx);
}

size_t
qs_threadpool_num_threads(const QsThreadPool *const restrict pool)
{
	return pool != nullptr ? pool->num_threads : 0;
}

size_t
qs_threadpool_pending_tasks(const QsThreadPool *const restrict pool)
{
	return pool != nullptr ? atomic_load_explicit(&pool->pending, memory_order_relaxed) : 0;
}

int
qs_threadpool_worker_cpu(const QsThreadPool *const restrict pool, const size_t worker_idx)
{
	if (pool == nullptr || worker_idx >= pool->num_threads)
		return -1;
	return pool->workers[worker_idx].cpu_id;
}