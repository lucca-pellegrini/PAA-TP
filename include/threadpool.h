// SPDX-License-Identifier: ISC

/**
 * @file threadpool.h
 * @brief Pool de threads C23 com fila de tarefas e afinidade de núcleos
 *
 * Declara o manipulador opaco `QsThreadPool`, o ponteiro de tarefa `QsTaskFn` e a
 * fixação de afinidade via `qs_pin_current_thread`. Permite que o modo paralelo do
 * kernel distribua subpartições entre núcleos físicos pré-alocados e sincronize o
 * término por barreira explícita.
 */

#pragma once

#include <stddef.h>

/// Contexto opaco do pool de threads operárias
typedef struct QsThreadPool QsThreadPool;

/// Assinatura de uma tarefa enfileirada no pool de threads
typedef void (*QsTaskFn)(void *arg);

/**
 * Fixa a thread atual ao núcleo lógico `cpu_id` via `sched_setaffinity`
 *
 * @param cpu_id Identificador do núcleo lógico, negativo para ignorar
 * @return Verdadeiro em sucesso, falso em falha ou identificador inválido
 */
bool qs_pin_current_thread(int cpu_id);

/**
 * Cria um pool com `num_threads` operárias e afinidade opcional definida por `pin_cpus`
 *
 * @param num_threads Quantidade de threads operárias a iniciar
 * @param pin_cpus Lista opcional de núcleos para afinidade cíclica
 * @param num_pin_cpus Quantidade de entradas em `pin_cpus`
 * @return Ponteiro para o pool criado, ou nulo em falha
 */
[[nodiscard]] QsThreadPool *qs_threadpool_create(size_t num_threads, const int *restrict pin_cpus, size_t num_pin_cpus);
void qs_threadpool_destroy(QsThreadPool *restrict pool);

/**
 * Enfileira a tarefa `fn` com argumento `arg` para execução em `pool`
 *
 * @param pool Pool de destino
 * @param fn Função executada por uma thread operária
 * @param arg Contexto opaco repassado a `fn`
 * @return Verdadeiro quando enfileirada, falso em erro ou encerramento
 */
bool qs_threadpool_submit(QsThreadPool *restrict pool, QsTaskFn fn, void *restrict arg);

/**
 * Bloqueia a thread chamadora até todas as tarefas pendentes e ativas concluírem
 *
 * @param pool Pool aguardado
 */
void qs_threadpool_wait_all(QsThreadPool *restrict pool);

[[nodiscard]] size_t qs_threadpool_num_threads(const QsThreadPool *restrict pool);
[[nodiscard]] size_t qs_threadpool_pending_tasks(const QsThreadPool *restrict pool);
[[nodiscard]] int qs_threadpool_worker_cpu(const QsThreadPool *restrict pool, size_t worker_idx);