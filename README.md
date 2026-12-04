# Conector Freedcamp para o Claude (MCP)

[![Testes](https://github.com/rafaeltavaressouto/freedcamp-mcp-claude/actions/workflows/ci.yml/badge.svg)](https://github.com/rafaeltavaressouto/freedcamp-mcp-claude/actions/workflows/ci.yml)
![Licença MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-blue)
![Node 22+](https://img.shields.io/badge/node-22%2B-green)

> **English summary:** a remote MCP server (Cloudflare Worker) that lets Claude manage Freedcamp projects: create a client project from a template, add phases and tasks, track due dates and overdue work. Messages are in Brazilian Portuguese. Setup steps below work on Windows, macOS and Linux.

Conector que permite gerenciar projetos do **Freedcamp** conversando com o **Claude**: criar o projeto de um cliente a partir de um modelo, distribuir tarefas, acompanhar prazos e atrasos, tudo em linguagem natural.

Criado por **Rafael Tavares Souto** para a rotina de consultoria em sistemas de gestão (implantação de ISO, LGPD e boas práticas), em que cada cliente segue o mesmo roteiro de fases e precisa acompanhar o próprio andamento.

## Por que existe
- **Menos trabalho manual:** "cria o projeto da Metalúrgica Silva a partir do modelo ISO" gera o projeto com todas as fases e tarefas padrão em segundos.
- **Mais barato que automação pelo navegador:** cada ação é uma chamada direta à API, sem capturas de tela.
- **Enxuto de propósito:** só 7 ferramentas, pensadas para o fluxo de consultoria, o que reduz erros e consumo de tokens.

## Qualidade e segurança
- **Auditado e corrigido:** a versão 1.2 passou por uma auditoria com testes na conta real; as falhas encontradas estão documentadas no histórico de versões.
- **Testes automatizados de ponta a ponta** (`npm test`), rodados pelo GitHub a cada mudança, com uma API do Freedcamp simulada: paginação, erros do servidor, entradas inválidas, ambiguidades.
- **Validação antes de gravar:** datas impossíveis, fases duplicadas e nomes ambíguos são barrados com mensagens claras em português.
- **Menor privilégio:** o conector não apaga nada e não convida usuários.
- **Segredos fora do código:** chave e secret da API ficam nos segredos da Cloudflare; a autenticação usa HMAC-SHA1 e o secret nunca trafega.

## Ferramentas

| Ferramenta | O que faz |
|---|---|
| `listar_projetos` | Lista grupos e projetos (com filtro opcional) |
| `criar_projeto` | Cria um projeto num grupo (cria o grupo se precisar). Opcionalmente copia fases e tarefas de outro projeto usado como modelo |
| `status_projeto` | Mostra as fases, tarefas, responsáveis, prazos e o que está atrasado |
| `criar_fase` | Cria uma fase (lista de tarefas) num projeto |
| `criar_tarefa` | Cria uma tarefa, com fase, responsável, prazo e prioridade |
| `atualizar_tarefa` | Muda status, título, responsável, prazo ou prioridade |
| `comentar` | Comenta numa tarefa |

Ele **não convida usuários e não apaga nada**. Convites e exclusões continuam sendo feitos por você no Freedcamp.

Os projetos são encontrados pelo nome ou pelo id, sem diferenciar maiúsculas e acentos. Se o nome for ambíguo, o Claude recebe as opções e pergunta qual é.

Exemplos de pedido no Claude:
- "Cria no grupo Metalúrgica Silva o projeto Implantação ISO 9001 usando o MODELO como base"
- "Como está o projeto da Metalúrgica? Só pendências"
- "Cria na fase 3 a tarefa 'Revisar procedimento de compras' para a Joana, prazo 20/12"
- "Marca a tarefa 1234 como concluída"

---

## Instalação (uns 20 minutos, uma vez só)

Você precisa de:
- **Node.js 22 ou mais novo** ([nodejs.org](https://nodejs.org), versão LTS);
- uma **conta gratuita na Cloudflare** ([cloudflare.com](https://cloudflare.com)); o plano gratuito basta;
- uma conta no Freedcamp com acesso à API.

### 1. Gerar a chave da API no Freedcamp
1. No Freedcamp, vá em **My Account → Integrations → API**.
2. Gere uma chave do tipo **secured** (com secret).
3. Guarde a **API key** e o **API secret**. O secret é como uma senha: não mande para ninguém.

### 2. Baixar o projeto
Clone este repositório ou baixe o zip pelo botão **Code → Download ZIP** e descompacte.

### Atalho no Windows
Dê dois cliques em **`INSTALAR.bat`**. Ele confere o Node, instala, roda os testes, abre o login da Cloudflare, pede a API key e o secret, gera sozinho o token de proteção e publica. No final mostra o endereço para colar no Claude. Depois disso, pule para o passo 6.

### 3. Instalar (Windows, macOS ou Linux)
Abra o terminal dentro da pasta do projeto e rode:

```bash
npm ci
npm test             # roda os testes com uma API simulada
npx wrangler login   # abre o navegador para entrar na Cloudflare
```

### 4. Cadastrar os segredos na Cloudflare
Gere um token aleatório para proteger o endereço do conector:

```bash
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
```

Guarde o resultado. Depois rode cada comando abaixo e cole o valor quando ele pedir:

```bash
npx wrangler secret put FREEDCAMP_API_KEY      # sua API key
npx wrangler secret put FREEDCAMP_API_SECRET   # seu API secret
npx wrangler secret put MCP_TOKEN              # o token que você acabou de gerar
```

### 5. Publicar
```bash
npm run deploy
```

No final aparece um endereço do tipo `https://freedcamp-mcp.SEU-SUBDOMINIO.workers.dev`.

### 6. Adicionar no Claude
No Claude, em **Configurações → Conectores**, adicione um **conector personalizado** com este endereço:

```
https://freedcamp-mcp.SEU-SUBDOMINIO.workers.dev/mcp/SEU_MCP_TOKEN
```

Deixe os campos de OAuth em branco.

**Esse endereço completo funciona como senha.** Quem tiver ele consegue mexer no seu Freedcamp, então não compartilhe. Se vazar, gere um token novo e rode de novo `npx wrangler secret put MCP_TOKEN`. Veja também o [SECURITY.md](SECURITY.md).

### Fuso horário
Para saber se uma tarefa está atrasada, o conector usa o fuso `America/Sao_Paulo`. Para trocar, edite `TIMEZONE` no `wrangler.toml` (lista de fusos IANA, ex.: `America/Manaus`, `Europe/Lisbon`) e publique de novo.

### Atualizar para uma versão nova
Baixe a versão nova (ou `git pull`) e rode `npm ci && npm test && npm run deploy`. No Windows, dois cliques em `ATUALIZAR.bat`. Os segredos continuam cadastrados.

---

## Modelos

Qualquer projeto pode servir de modelo: é só dizer qual no pedido. Uma boa prática é manter seus projetos-base num grupo próprio, por exemplo "MODELOS", com um projeto por tipo de serviço (ISO, LGPD, boas práticas...). Na cópia, os responsáveis e os prazos não são levados.

## Primeiro teste
Peça ao Claude: **"liste meus projetos do Freedcamp"**. Se der erro de autenticação, confira a API key e o secret e se a chave é do tipo *secured*.

O conector foi validado na API real do Freedcamp e tem testes automatizados com uma API simulada. Se algum campo da API mudar, o erro aparece claro no Claude e o ajuste fica em `src/freedcamp.ts`.

## Problemas comuns

| Sintoma | Causa provável e solução |
|---|---|
| Claude diz que não conseguiu conectar / erro 404 | Endereço incompleto ou token errado. Confira se termina em `/mcp/SEU_MCP_TOKEN`, sem espaço nem barra no final. |
| "Freedcamp recusou a autenticação" (401) | API key ou secret errados, ou chave que não é do tipo *secured*. Cadastre de novo com `npx wrangler secret put`. |
| "Sem permissão no Freedcamp" (403) | Sua conta não tem acesso àquele projeto no Freedcamp. |
| "Limite de requisições" (429) | Limite de uso da API do Freedcamp. Espere um minuto e tente de novo. |
| Tarefa aparece como atrasada um dia antes ou depois | Ajuste o `TIMEZONE` no `wrangler.toml` e publique de novo. |
| `npm ci` ou `wrangler` reclamam da versão do Node | Instale o Node.js 22 LTS ou mais novo. |
| Mudei o código e nada mudou no Claude | Falta publicar: `npm run deploy`. A versão nova leva até um minuto para valer em todos os servidores. |

## Limitações conhecidas
- Não apaga nada e não convida usuários (de propósito).
- Projetos novos criados pela API vêm com uma lista vazia "Lista padrão" (comportamento do Freedcamp).
- Mensagens só em português do Brasil.
- Um conector atende uma conta do Freedcamp. Para outra conta, publique outro Worker com outro nome em `wrangler.toml`.

## Estrutura
- `src/freedcamp.ts`: chamadas à API do Freedcamp (autenticação HMAC-SHA1)
- `src/tools.ts`: as 7 ferramentas
- `src/index.ts`: o servidor HTTP do conector (Cloudflare Worker)
- `test/test.ts`: testes de ponta a ponta com API simulada
- `.github/workflows/ci.yml`: roda checagem de tipos e testes a cada mudança
- `INSTALAR.bat` / `ATUALIZAR.bat`: atalhos para Windows

## Histórico de versões

**1.2.2 (04/12/2026)**: "atrasada" calculada no fuso configurável (padrão São Paulo) em vez de UTC; conversão de prazo robusta a qualquer fuso; instalador para Windows que gera o token sozinho; testes automáticos no GitHub.

**1.2.1 (04/12/2026)**: mensagens de validação em português (id inválido e comentário vazio) e testes de paginação, erros do servidor e responsável ambíguo.

**1.2.0 (04/12/2026)**, correções da auditoria:
- Prazo lido do campo certo da API (`due_ts`): o status agora mostra prazo, prioridade e conta as atrasadas.
- Datas impossíveis (ex.: 31/02) são recusadas antes de chegar ao Freedcamp.
- Não deixa criar fase com nome repetido; fase ambígua devolve as opções em vez de escolher sozinha.
- Confirmações mostram tudo o que o Freedcamp gravou e avisam se algo enviado não foi aplicado.
- Textos e erros em português ("sem responsável", "Lista padrão", erros da API traduzidos).

## Contribuir
Sugestões e correções são bem-vindas por *issue* ou *pull request*. Rode `npm run check` e `npm test` antes de enviar.

## Licença
MIT. Veja o arquivo `LICENSE`.
