# omp-track-usage

Extensão do GNOME Shell 50 para acompanhar o consumo do OMP (`omp`) na barra superior do GNOME.

## Sobre o projeto

O `omp-track-usage` integra o CLI do OMP ao GNOME Shell sem armazenar credenciais: consulta `omp usage --json`, exibe o percentual de uso dos provedores na barra superior e oferece um menu com detalhes por conta, janelas de cota, resets salvos e preferências. A extensão não substitui o `omp`; ela apenas lê os dados que o CLI já fornece.

![Barra superior e menu do OMP Usage com uso por provedor, janelas de cota e resets salvos](pictures/1.png)

## Recursos

- **Barra superior**: ícone e percentual da janela atual (5h) de cada provedor reportado pelo `omp` (Claude, Codex, Go e demais provedores), com cor de aviso a partir de 80% e crítica a partir de 95%. Provedores personalizados sem ícone mapeado usam um ícone genérico.
- **Menu**:
  - janela atual (5h), semanal e mensal de cada conta, com barra de progresso, `% usado`, `% restante`, contagem regressiva para o reset e horário local do reset;
  - plano, organização, idade dos dados por conta e capacidade por janela (`0.04/1 conta usada (0.96× restante)`);
  - resets salvos: título, expiração, janelas que zera, botão **Usar reset…**;
  - política por conta (`priority`, `reserve`, estado), contas sem dados de uso, credenciais desativadas e contas bloqueadas pela organização;
  - rolagem quando o conteúdo passa de 70% da área útil da tela.
- **Atualização**: a cada 60 s por padrão (configurável de 30 a 3600 s); o botão do cabeçalho força atualização (`omp usage invalidate` + nova consulta). Abrir o menu com dados com mais de 30 s também atualiza.
- **Notificações**: ao cruzar 80% e 95% de qualquer janela, e quando um reset salvo tem menos de 24 h para expirar.
- **Usar reset salvo**: botão disponível somente quando o `omp` indica um reset utilizável. Mostra um diálogo de confirmação com conta, reset, expiração, janelas que serão zeradas, uso atual e aviso de que a ação é irreversível. Só então executa `omp usage reset <provedor>/<credencial>:<reset>`. Cancelar não gasta nada.
- **Preferências**: intervalo de atualização, idioma (Sistema / English / Português), posição na barra superior (esquerda, centro ou direita), caminho do executável `omp` e ativar/desativar notificações.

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
   A barra superior deve mostrar o logo de cada provedor com o percentual da janela atual (5h). Clique no indicador para abrir o menu de detalhes.

O `omp` é procurado em `~/.local/bin/omp`, `~/.bun/bin/omp` e no `PATH` (o `PATH` do GNOME Shell não inclui `~/.local/bin`). Se o executável estiver em outro lugar, informe o caminho completo em **Preferências**; a mesma tela permite ajustar o intervalo de atualização, o idioma e as notificações.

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

Testes da lógica pura (sem GNOME Shell):

```bash
gjs -m tests/model.test.js
```
