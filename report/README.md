# Artigo Científico SBC e Pipeline de Dados

[![LaTeX / TinyTeX 2026.04](https://img.shields.io/badge/TinyTeX-2026.04-008080.svg?logo=latex)](https://www.latex-project.org/)
[![LuaLaTeX + PGFPlots](https://img.shields.io/badge/LuaLaTeX-PGFPlots-008080.svg?logo=latex)](https://ctan.org/pkg/pgfplots)
[![Python 3.14 + Pygments](https://img.shields.io/badge/Python-Pygments-3776ab.svg?logo=python)](https://pygments.org/)
[![uv](https://img.shields.io/badge/uv-0.11.6-de5fe9.svg?logo=uv)](https://docs.astral.sh/uv/)
[![AWK](https://img.shields.io/badge/GNU_AWK-macros.awk-4b8bbe.svg?logo=gnu)](https://www.gnu.org/software/gawk/)

Este diretório reúne o artigo científico em português formatado no modelo da
Sociedade Brasileira de Computação ([sbc-template.sty](sbc-template.sty) e
[sbc.bst](sbc.bst)), os gráficos vetoriais nativos em PGFPlots
([figures/fig_calibration_m.tex](figures/fig_calibration_m.tex) e
[figures/fig_scaling_tp.tex](figures/fig_scaling_tp.tex)), a família tipográfica
monoespaçada Iosevka, o lexer Pygments customizado para a linguagem `.qs` e o
script [macros.awk](macros.awk), que injeta os resultados empíricos dos arquivos
CSV diretamente no texto do manuscrito.

## Compilação Reproduzível do Artigo

Na raiz do repositório, o alvo `mise run report` (ou `make report`) orquestra
todo o pipeline sem intervenção manual. Quando executado via `mise`, as tarefas
`report:setup-tex` (incluindo atualização do `tlmgr` e instalação dos pacotes
TeX Live no TinyTeX) e `report:setup-venv` (criação de `report/.venv` com
Pygments e o lexer `.qs`) são provisionadas automaticamente antes da geração dos
dados. O fluxo compila o binário principal, executa as quatro baterias canônicas
([calibration_m.qs](../simulations/calibration_m.qs),
[tp_official.qs](../simulations/tp_official.qs),
[extensions_pdq.qs](../simulations/extensions_pdq.qs) e
[jit_assembly.qs](../simulations/jit_assembly.qs)) e grava os respectivos
arquivos CSV junto aos descritores de hardware produzidos por `--sysinfo-csv` e
`--sysinfo-tex` — incluindo a tabela compacta `host_info.tex` emitida por
[src/sysinfo.c](../src/sysinfo.c) com as flags exatas de compilação. Em seguida,
extrai as listagens assembly Intel x86-64 via Clang, processa os CSVs com
[macros.awk](macros.awk) para gerar as macros numéricas em LaTeX e compila
[main.tex](main.tex) com LuaLaTeX via `latexmk` sob `-shell-escape`. O PDF
gerado incorpora inclusive os próprios arquivos [main.tex](main.tex) e
[references.bib](references.bib) como anexos internos por meio do pacote
`embedfile`.

## Instalação do Pygments e do Lexer Customizado para o Minted

O realce de sintaxe das listagens de código em C, assembly e `.qs` no artigo é
feito pelo pacote LaTeX `minted`, que depende de `-shell-escape` e do executável
`pygmentize` acessível no `PATH`. Durante a compilação via `make report`, o
[Makefile](../Makefile) antepõe automaticamente o diretório binário do ambiente
virtual local ao `PATH` antes de invocar o `latexmk`. Para que os blocos
escritos na linguagem `.qs` sejam destacados corretamente, o pacote em
[pygments_qs/pyproject.toml](pygments_qs/pyproject.toml) registra a classe
`QsLexer` ([pygments_qs/qs_lexer.py](pygments_qs/qs_lexer.py)) no ponto de
entrada `pygments.lexers`.

O ambiente virtual local é criado automaticamente ao executar `mise run report`;
caso prefira invocar `make report` diretamente sem `mise`, basta prepará-lo a
partir de [requirements.txt](requirements.txt) com uv (abordagem recomendada) ou
com o par padrão venv e pip.

```bash
# Com uv (recomendado)
uv venv report/.venv
uv pip install --python report/.venv/bin/python -r report/requirements.txt

# Alternativa com python3 e pip
python3 -m venv report/.venv
report/.venv/bin/pip install -r report/requirements.txt
```

Após a instalação, a disponibilidade do lexer customizado pode ser confirmada
por meio da lista de lexers registrados pelo `pygmentize` do ambiente virtual.

```bash
report/.venv/bin/pygmentize -L lexers | grep -i quicksort
```

## Como Funciona o Script AWK sobre os CSVs

Para eliminar transcrições manuais de médias, desvios-padrão, acelerações e
contadores microarquiteturais entre os dados experimentais e o texto do artigo,
o script [macros.awk](macros.awk) lê em sequência os cinco arquivos CSV gerados
em tempo de execução (informações do hospedeiro, calibração de M, matriz oficial
do trabalho, extensões avançadas e estudo de JIT/assembly) e produz um arquivo
de definições LaTeX importado no preâmbulo de [main.tex](main.tex).

Ao percorrer cada arquivo de entrada, regras condicionadas pelo nome do arquivo
distinguem a tabela de hardware do hospedeiro e cada bateria experimental para
acumular tempos, contagens de comparações, trocas, movimentações de elementos,
taxas de erros de predição de desvios, valores de IPC, acelerações, eficiência
paralela e estatísticas de integridade da ordenação. Para garantir aderência
estrita à tipografia científica em português sem conflitar com o modo matemático
nem com as colunas do `siunitx`, as funções internas de formatação aplicam
separadores de milhares `\,` e vírgula decimal protegida `{,}`. Por fim, no
bloco `END`, o script emite dezenas de comandos `\newcommand` para a memória RAM
detectada, o total de configurações, o percentual de ordenação validada, o
tamanho do buffer de expurgo de cache e cada métrica comparativa (inclusive
trocas, movimentações e escalonamento paralelo na `Tabela 2`), de modo que
qualquer nova execução das simulações atualiza automaticamente tanto os gráficos
e tabelas quanto cada número citado na prosa do artigo.
