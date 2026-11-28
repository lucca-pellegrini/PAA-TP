// SPDX-License-Identifier: ISC

/**
 * @file parser_internal.h
 * @brief Ponte interna entre Flex, Bison, diagnósticos posicionais e alocação de nós AST
 *
 * Compartilha `QsParseContext`, os macros de emissão de erros e avisos com
 * localização `QS_YYLTYPE` e o ciclo de vida dos nós `QsVecExpr` entre `parser.l`,
 * `parser.y` e `parser.c`. Mantém esses detalhes fora da interface pública em
 * `parser.h` para isolar a dependência dos cabeçalhos gerados pelo Flex e Bison.
 */

#pragma once

#include <stdbool.h>

#include "parser.h"

/// Estado compartilhado entre o lexer Flex, o parser Bison e os emissores de diagnóstico
typedef struct QsParseContext {
	const char *filename; ///< Nome do arquivo exibido nos diagnósticos
	const char *source_buf; ///< Buffer integral do código fonte para recorte de trechos
	QsSimPlan *plan; ///< Plano de simulação preenchido durante a análise
	bool quiet; ///< Suprime a impressão de diagnósticos em `stderr`
	int errors; ///< Contagem acumulada de erros léxicos e sintáticos
	int warnings; ///< Contagem acumulada de avisos semânticos
} QsParseContext;

struct QS_YYLTYPE;

/**
 * Emite erro de análise com trecho destacado do código fonte em `loc`
 *
 * @param ctx Contexto de análise cujo contador `errors` é incrementado
 * @param loc Localização de linha e coluna no texto original
 * @param fmt Formato `printf` da mensagem de erro
 */
void qs_parse_error_at(QsParseContext *restrict ctx, const struct QS_YYLTYPE *restrict loc, const char *restrict fmt, ...)
	__attribute__((format(printf, 3, 4)));

/**
 * Emite aviso de análise com trecho destacado do código fonte em `loc`
 *
 * @param ctx Contexto de análise cujo contador `warnings` é incrementado
 * @param loc Localização de linha e coluna no texto original
 * @param fmt Formato `printf` da mensagem de aviso
 */
void qs_parse_warning_at(QsParseContext *restrict ctx, const struct QS_YYLTYPE *restrict loc, const char *restrict fmt, ...)
	__attribute__((format(printf, 3, 4)));

#define qs_parse_error(ctx, loc, ...) qs_parse_error_at((ctx), &(loc), __VA_ARGS__)
#define qs_parse_warning(ctx, loc, ...) qs_parse_warning_at((ctx), &(loc), __VA_ARGS__)

/**
 * Aloca um nó `QsVecExpr` inicializado com valores padrão para `kind`
 *
 * @param kind Tipo da expressão vetorial
 * @return Ponteiro para o nó alocado, ou nulo em falha de memória
 */
[[nodiscard]]
QsVecExpr *qs_vexpr_alloc(QsVecExprKind kind);
void qs_vexpr_free(QsVecExpr *restrict expr);