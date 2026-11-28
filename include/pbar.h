// SPDX-License-Identifier: ISC

/**
 * @file pbar.h
 * @brief Barra de progresso Unicode em `stderr` usada como fallback sem OpenTUI
 *
 * Declara `QsPbar` e suas operações de inicialização, atualização com limitação de
 * taxa e encerramento. Fornece acompanhamento visual leve diretamente no terminal
 * quando `libqs_tui.so` não está disponível ou o modo `--no-tui` é selecionado.
 */

#pragma once

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

/// Estado da barra de progresso Unicode renderizada em `stderr`
typedef struct {
	size_t total; ///< Quantidade total de passos previstos
	size_t current; ///< Passo atual alcançado
	uint64_t start_ns; ///< Instante monotônico de início em nanossegundos
	uint64_t last_render_ns; ///< Instante monotônico da última renderização
	uint32_t width; ///< Largura útil da barra em colunas
	bool enabled; ///< Habilita ou suprime a escrita em `stderr`
} QsPbar;

/**
 * Inicializa o estado da barra de progresso `pb`
 *
 * @param pb Estrutura da barra a inicializar
 * @param total Quantidade total de passos previstos
 * @param width Largura da barra em colunas, usando valor padrão quando zero
 * @param enabled Ativa a renderização em `stderr` quando verdadeiro
 */
void qs_pbar_init(QsPbar *restrict pb, size_t total, uint32_t width, bool enabled);

/**
 * Atualiza o progresso em `pb` e redesenha com limitação de taxa
 *
 * @param pb Estrutura da barra
 * @param current Passo atual concluído
 * @param status_label Rótulo curto exibido ao lado da barra
 * @param last_ns Duração da última repetição em nanossegundos
 */
void qs_pbar_update(QsPbar *restrict pb, size_t current, const char *restrict status_label, double last_ns);

/**
 * Renderiza o estado final de conclusão da barra `pb`
 *
 * @param pb Estrutura da barra
 * @param summary_label Mensagem final de resumo, ou nulo para rótulo padrão
 */
void qs_pbar_finish(QsPbar *restrict pb, const char *restrict summary_label);