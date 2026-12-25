# omp-track-usage

Extensão do GNOME Shell 50 para acompanhar o consumo do OMP (`omp`) na barra superior do GNOME.

## Sobre o projeto

O `omp-track-usage` integra o CLI do OMP ao GNOME Shell sem armazenar credenciais: exibe o percentual de uso dos provedores na barra superior, oferece um menu com **Visão geral**, **Limites** e **Análise**, e lê estatísticas locais de tokens e custo equivalente em API. A extensão não substitui o `omp`; ela apenas lê os dados que o CLI já fornece.

![Visão geral com tokens, custo estimado e consumo por provider](pictures/overview.png)

| Limites (detalhes recolhíveis) | Análise por provider e modelo |
| --- | --- |
| ![Limites compactos com contas anonimizadas](pictures/limits-details.png) | ![Análise de tokens e custos por provider e modelo](pictures/analytics.png) |

## Recursos

- **Barra superior**: ícone, nome e percentual da janela atual (5h) de cada provedor reportado pelo `omp` (Claude, Codex, Go e demais provedores), com ícone de aviso a partir de 80% e crítico a partir de 95%. Opcionalmente mostra o total de tokens e o custo equivalente em API de todo o período (ambos desligados por padrão; estilo ícone ou texto).
- **Visão geral**: tokens, custo equivalente em API em USD (valor estimado, não é cobrança da assinatura), taxa de cache, requisições, gráfico compacto e resumo por provider, com período em 24h, 7d, 30d ou todo o período.
- **Limites**:
  - contas recolhíveis com janela atual (5h), semanal e mensal, barra de progresso, percentual, ícone semântico e contagem regressiva; detalhes expandem `% restante`, horário local do reset, plano, organização, idade dos dados, notas e política;
  - resets salvos: título, expiração, janelas que zera e botão **Usar reset…**;
  - capacidade por janela, contas sem dados de uso, credenciais desativadas e contas bloqueadas pela organização em seções recolhíveis;
  - opção para ocultar identificadores das contas no pop-up, diálogos e notificações.
- **Análise**: entrada, saída, leitura/escrita de cache, economia estimada pelo cache e detalhamento por provider e modelo com custos; modelos sem preço conhecido aparecem com `—` e não são contados como custo zero.
- **Atualização**: limites a cada 60 s e estatísticas a cada 300 s por padrão (configuráveis); o botão do cabeçalho força a atualização de ambos. Abrir o menu atualiza dados com mais de 30 s (limites) ou 60 s (estatísticas).
- **Notificações**: ao cruzar 80% e 95% de qualquer janela, e quando um reset salvo tem menos de 24 h para expirar.
- **Usar reset salvo**: botão disponível somente quando o `omp` indica um reset utilizável. Mostra um diálogo de confirmação com conta, reset, expiração, janelas que serão zeradas, uso atual e aviso de que a ação é irreversível. Só então executa `omp usage reset <provedor>/<credencial>:<reset>`. Cancelar não gasta nada.
- **Preferências**: páginas **Aparência** (posição, indicadores da barra superior, estilo, números compactos, ocultar identificadores), **Análise** (habilitar, período padrão, intervalo, detalhamento por modelo, providers visíveis) e **Geral** (intervalo dos limites, idioma, caminho do `omp`, notificações).
- **Privacidade**: o cache de estatísticas guarda apenas providers, modelos e totais, nunca e-mails, credenciais ou caminhos de projeto.

## Setup

### Pré-requisitos

- GNOME Shell 50 em sessão Wayland ou X11.
- `omp` instalado e com os provedores autenticados (`omp login` ou o login do provedor desejado). Confirme que o CLI responde:
  ```bash
  omp usage --json
  ```
  Provedores sem relatório de uso não aparecem na barra.
- `gnome-extensions` e `glib-compile-schemas` disponíveis no `PATH` (usados pelo instalador).

### Instalação e ativação

1. Clone o repositório e entre na pasta:
   ```bash
   git clone https://github.com/marcelocampanelli/omp-track-usage.git
   cd omp-track-usage
   ```
2. Instale a extensão:
   ```bash
   ./install.sh
   ```
3. No Wayland, o GNOME Shell só carrega extensões novas ou atualizadas depois de reiniciar a sessão. Saia da sessão e entre novamente.
4. Ative a extensão e abra as preferências:
   ```bash
   gnome-extensions enable omp-usage@campanelli
   gnome-extensions prefs omp-usage@campanelli
   ```
5. Confira o estado e o uso:
   ```bash
   gnome-extensions info omp-usage@campanelli
   omp usage
   ```
   A barra superior deve mostrar o logo de cada provedor com o percentual da janela atual (5h). Clique no indicador para abrir o menu de detalhes. As estatísticas usam `omp stats --json` para sincronizar `~/.omp/stats.db` e leem o banco local via `omp read`; não há servidor HTTP nem acesso à rede.

O `omp` é procurado em `~/.local/bin/omp`, `~/.bun/bin/omp` e no `PATH` (o `PATH` do GNOME Shell não inclui `~/.local/bin`). Se o executável estiver em outro lugar, informe o caminho completo em **Preferências**; a mesma tela permite ajustar o intervalo de atualização, o idioma, a posição na barra, os indicadores de tokens/custo e o restante das opções.

### Se algo não aparecer

- Rode `omp usage --json` no terminal e verifique se há relatórios com limites para os provedores esperados.
- Confirme que a extensão está ativa com `gnome-extensions info omp-usage@campanelli` e que o caminho do `omp` está correto nas preferências.
- No Wayland, reinstalar não atualiza o código já carregado: saia da sessão e entre novamente.
- Use o botão de atualizar no cabeçalho do menu para forçar uma nova consulta ao `omp`.

## Desenvolvimento

```bash
sudo apt install mutter-dev-bin gjs jq

dbus-run-session -- gnome-shell --devkit --wayland
```

Testes da lógica pura e do schema (sem GNOME Shell):

```bash
for t in tests/*.test.js; do gjs -m "$t"; done
python3 tests/snapshot_sql_test.py
```

Teste visual headless (HOME e dconf temporários, sem tocar na sessão real):

```bash
tests/shell/run.sh light ok pictures/overview.png tab=overview
```
