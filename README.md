# codewiki-mcp

Servidor **MCP (Model Context Protocol)** que integra o [Google Code Wiki](https://codewiki.dev) com clientes compatíveis com MCP (VS Code Copilot, GitHub Copilot, Kiro, Claude Desktop, entre outros). Permite que assistentes de IA analisem repositórios GitHub diretamente no chat, sem necessidade de clonar o código.

---

## Índice

- [Visão geral](#visão-geral)
- [Ferramentas disponíveis](#ferramentas-disponíveis)
  - [analyze\_repo](#analyze_repo)
  - [ask\_repo](#ask_repo)
  - [search\_in\_repo](#search_in_repo)
  - [summarize\_architecture](#summarize_architecture)
- [Arquitetura interna](#arquitetura-interna)
- [Variáveis de ambiente](#variáveis-de-ambiente)
- [Configuração do mcp.json](#configuração-do-mcpjson)
  - [VS Code / GitHub Copilot](#vs-code--github-copilot)
  - [Kiro](#kiro)
  - [Claude Desktop](#claude-desktop)
  - [Via Docker](#via-docker-qualquer-cliente)
- [Instalação e execução](#instalação-e-execução)
- [Docker](#docker)
- [Desenvolvimento](#desenvolvimento)
- [Testes](#testes)
- [Estrutura do projeto](#estrutura-do-projeto)
- [Licença](#licença)

---

## Visão geral

\`\`\`
Cliente MCP (VS Code / Kiro / Claude)
        │  stdio (JSON-RPC)
        ▼
  codewiki-mcp server
        │
        ├── GitHubService    → GitHub REST API + Code Search API
        ├── CodeWikiService  → codewiki.dev (documentação gerada por IA)
        ├── StackDetector    → detecta frameworks a partir de arquivos de dependência
        ├── ParserService    → parseia HTML retornado pelo Code Wiki
        └── ResponseCache    → cache em memória com TTL configurável
\`\`\`

O servidor comunica com o cliente via **transporte stdio** (padrão MCP), emitindo logs estruturados JSON exclusivamente no **stderr**.

---

## Ferramentas disponíveis

### analyze_repo

Analisa a estrutura de um repositório GitHub: stack tecnológica, módulos principais e visão geral da arquitetura.

**Parâmetros de entrada:**

| Campo | Tipo | Obrigatório | Descrição |
|---|---|---|---|
| `repoUrl` | `string` (URL) | Sim | URL do repositório no formato `https://github.com/{owner}/{repo}` |

**Resposta (`AnalyzeRepoResponse`):**

\`\`\`jsonc
{
  "repoUrl": "https://github.com/owner/repo",
  "stack": {
    "frameworks": [{ "name": "React", "version": "18.2.0" }],
    "languages": ["TypeScript"],
    "warnings": []
  },
  "modules": [
    { "name": "src", "path": "src", "description": "Top-level module: src" }
  ],
  "architectureOverview": "Resumo da arquitetura extraído do Code Wiki...",
  "directoryTree": [
    { "name": "src", "type": "directory", "children": [] }
  ],
  "metadata": {
    "owner": "owner",
    "repo": "repo",
    "description": "Descrição do repositório",
    "defaultBranch": "main",
    "languages": { "TypeScript": 85432 }
  },
  "durationMs": 1240
}
\`\`\`

**Comportamento:**
- Detecta stack a partir de `package.json`, `requirements.txt`, `go.mod`, `Cargo.toml`, `pom.xml` e `build.gradle`
- Identifica módulos principais como diretórios de nível raiz com arquivos de código-fonte
- Busca documentação de arquitetura no Code Wiki como fallback
- Resultados são cacheados pelo TTL configurado

---

### ask_repo

Responde perguntas sobre um repositório com base na documentação gerada pelo Code Wiki.

**Parâmetros de entrada:**

| Campo | Tipo | Obrigatório | Restrições | Descrição |
|---|---|---|---|---|
| `repoUrl` | `string` (URL) | Sim | — | URL do repositório (`https://github.com/{owner}/{repo}`) |
| `question` | `string` | Sim | 1–1000 caracteres | Pergunta em linguagem natural |

**Resposta (`AskRepoResponse`):**

\`\`\`jsonc
{
  "answer": "O sistema de autenticação usa JWT com refresh token...",
  "relevantFiles": [
    "https://codewiki.dev/owner/repo/auth-service"
  ],
  "explanation": "Encontradas 3 seção(ões) relevante(s) correspondendo à sua pergunta..."
}
\`\`\`

**Comportamento:**
- Realiza busca semântica na documentação do Code Wiki usando a pergunta como query
- Retorna até 5 resultados mais relevantes mesclados em uma resposta coesa
- Inclui URLs das seções de documentação consultadas

---

### search_in_repo

Busca termos específicos dentro de um repositório — código e documentação.

**Parâmetros de entrada:**

| Campo | Tipo | Obrigatório | Restrições | Descrição |
|---|---|---|---|---|
| `repoUrl` | `string` (URL) | Sim | — | URL do repositório |
| `query` | `string` | Sim | 1–500 caracteres | Termo ou expressão a buscar |

**Resposta (`SearchInRepoResponse`):**

\`\`\`jsonc
{
  "results": [
    {
      "title": "src/auth/jwt.ts",
      "snippet": "...export function verifyToken(token: string)...",
      "url": "https://github.com/owner/repo/blob/main/src/auth/jwt.ts",
      "relevance": 0.95
    }
  ],
  "totalResults": 7,
  "query": "verifyToken",
  "source": "github"
}
\`\`\`

**Estratégia de busca (fallback em cascata):**

1. **Primário — GitHub Code Search API**: retorna resultados de código-fonte. Requer `GITHUB_TOKEN` para repositórios privados ou para evitar rate-limit.
2. **Fallback — CodeWiki**: usado quando a API do GitHub não está disponível ou não retorna resultados. Busca na documentação gerada.

**Limites:** máximo 20 resultados, snippets truncados em 500 caracteres.

---

### summarize_architecture

Gera um resumo detalhado da arquitetura do repositório, incluindo dependências externas, módulos internos, serviços e fluxo do sistema.

**Parâmetros de entrada:**

| Campo | Tipo | Obrigatório | Descrição |
|---|---|---|---|
| `repoUrl` | `string` (URL) | Sim | URL do repositório (`https://github.com/{owner}/{repo}`) |

**Resposta (`SummarizeArchitectureResponse`):**

\`\`\`jsonc
{
  "overview": "Visão geral da arquitetura...",
  "externalDependencies": [
    { "name": "express", "version": "4.18.2" },
    { "name": "zod", "version": "3.23.8" }
  ],
  "internalModules": ["api", "auth", "database"],
  "services": ["AuthService", "UserService"],
  "systemFlow": "Descrição do fluxo de dados...",
  "stack": {
    "frameworks": [{ "name": "Express", "version": "4.18.2" }],
    "languages": ["TypeScript"],
    "warnings": []
  },
  "durationMs": 2100
}
\`\`\`

**Dependências analisadas:**

| Arquivo | Ecossistema |
|---|---|
| `package.json` | Node.js / JavaScript / TypeScript |
| `requirements.txt` | Python |
| `go.mod` | Go |
| `Cargo.toml` | Rust |
| `pom.xml` | Java (Maven) |
| `build.gradle` | Java / Kotlin (Gradle) |

---

## Arquitetura interna

### Serviços

| Serviço | Responsabilidade |
|---|---|
| `GitHubService` | Metadados do repositório, árvore de diretórios, conteúdo de arquivos, busca de código via GitHub API |
| `CodeWikiService` | Documentação, busca e informações de arquitetura via `codewiki.dev` |
| `StackDetector` | Detecta frameworks e linguagens a partir de arquivos de dependência |
| `ParserService` | Parseia HTML retornado pelo Code Wiki, extrai seções, headings e blocos de código |
| `ResponseCache` | Cache em memória com TTL e limite de entradas, compartilhado entre todas as ferramentas |

### Cache

O cache é compartilhado entre todas as ferramentas. A chave é composta pelo nome da ferramenta + parâmetros de entrada (hash). Entradas expiram após `CACHE_TTL` segundos.

### Retry e timeout

O `GitHubService` e o `CodeWikiService` utilizam retry com backoff exponencial configurável:

| Parâmetro | Valor padrão |
|---|---|
| Base delay | 1000 ms |
| Multiplicador | 2× |
| Delay máximo | 8000 ms |
| Status HTTP com retry | 500, 502, 503, 504 |
| Erros de rede com retry | `ECONNREFUSED`, `ETIMEDOUT`, `ECONNRESET`, `AbortError` |

---

## Variáveis de ambiente

| Variável | Descrição | Padrão | Intervalo válido |
|---|---|---|---|
| `LOG_LEVEL` | Nível de log emitido no stderr (JSON estruturado) | `info` | `debug` \| `info` \| `warn` \| `error` |
| `CACHE_TTL` | Tempo de vida das entradas de cache em segundos | `300` | `0`–`86400` |
| `REQUEST_TIMEOUT` | Timeout das requisições HTTP em milissegundos | `30000` | `1000`–`120000` |
| `MAX_RETRIES` | Número máximo de tentativas para falhas HTTP transitórias | `3` | `0`–`10` |
| `GITHUB_TOKEN` | Token de acesso pessoal do GitHub (PAT) | — | Opcional |
| `CODEWIKI_BASE_URL` | URL base do serviço Code Wiki | `https://codewiki.dev` | Opcional |

> **Nota sobre `GITHUB_TOKEN`**: sem token, apenas repositórios públicos são acessíveis e o rate-limit da GitHub API é de 60 req/hora por IP. Com token (escopo `repo` para privados ou `public_repo` para públicos), o limite sobe para 5000 req/hora.

### Arquivo `.env`

O servidor carrega automaticamente um arquivo `.env` localizado na raiz do projeto. Variáveis já definidas no ambiente têm prioridade (não são sobrescritas).

\`\`\`ini
# .env — exemplo de configuração local
LOG_LEVEL=debug
CACHE_TTL=600
REQUEST_TIMEOUT=15000
MAX_RETRIES=5
GITHUB_TOKEN=ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
\`\`\`

---

## Configuração do mcp.json

O servidor utiliza **transporte stdio** — o cliente MCP inicia o processo e se comunica via stdin/stdout.

### VS Code / GitHub Copilot

Crie ou edite `.vscode/mcp.json` na raiz do workspace:

\`\`\`json
{
  "servers": {
    "codewiki": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/dist/index.js"],
      "env": {
        "GITHUB_TOKEN": "${env:GITHUB_TOKEN}",
        "LOG_LEVEL": "info",
        "CACHE_TTL": "300"
      }
    }
  }
}
\`\`\`

> O VS Code expande variáveis de ambiente do sistema com a sintaxe `${env:NOME}`. Defina `GITHUB_TOKEN` nas variáveis de ambiente do sistema ou substitua diretamente pelo valor.

**Verificar a conexão no VS Code:**
1. Abra a paleta de comandos (`Ctrl+Shift+P`)
2. Execute **"MCP: List Servers"** — o servidor `codewiki` deve aparecer como `running`
3. No GitHub Copilot Chat (modo Agent), as ferramentas `analyze_repo`, `ask_repo`, `search_in_repo` e `summarize_architecture` estarão disponíveis automaticamente

---

### Kiro

Crie ou edite `.kiro/settings/mcp.json`:

\`\`\`json
{
  "mcpServers": {
    "codewiki": {
      "command": "node",
      "args": ["/caminho/absoluto/para/code-wiki/dist/index.js"],
      "env": {
        "GITHUB_TOKEN": "ghp_xxxxxxxxxxxxxxxxxxxx",
        "LOG_LEVEL": "info"
      },
      "disabled": false,
      "autoApprove": [
        "analyze_repo",
        "ask_repo",
        "search_in_repo",
        "summarize_architecture"
      ]
    }
  }
}
\`\`\`

> `autoApprove` evita confirmação manual a cada chamada de ferramenta. Recomendado para uso no dia a dia.

---

### Claude Desktop

Edite o arquivo de configuração do Claude Desktop:

- **macOS**: `~/Library/Application Support/Claude/claude_desktop_config.json`
- **Windows**: `%APPDATA%\Claude\claude_desktop_config.json`
- **Linux**: `~/.config/Claude/claude_desktop_config.json`

\`\`\`json
{
  "mcpServers": {
    "codewiki": {
      "command": "node",
      "args": ["/caminho/absoluto/para/code-wiki/dist/index.js"],
      "env": {
        "GITHUB_TOKEN": "ghp_xxxxxxxxxxxxxxxxxxxx",
        "LOG_LEVEL": "info",
        "CACHE_TTL": "300"
      }
    }
  }
}
\`\`\`

Reinicie o Claude Desktop após salvar. As ferramentas aparecerão com o ícone de martelo (🔨) nas conversas.

---

### Via Docker (qualquer cliente)

Para usar a imagem Docker como servidor MCP:

\`\`\`json
{
  "mcpServers": {
    "codewiki": {
      "command": "docker",
      "args": [
        "run", "--rm", "-i",
        "-e", "GITHUB_TOKEN=ghp_xxxxxxxxxxxxxxxxxxxx",
        "-e", "LOG_LEVEL=info",
        "codewiki-mcp:latest"
      ]
    }
  }
}
\`\`\`

---

## Instalação e execução

**Pré-requisitos:** Node.js >= 20, npm

\`\`\`bash
# 1. Clonar o repositório
git clone https://github.com/seu-usuario/code-wiki.git
cd code-wiki

# 2. Instalar dependências
npm install

# 3. Compilar TypeScript
npm run build

# 4. (Opcional) Configurar variáveis de ambiente
cp .env.example .env
# Edite .env com suas configurações

# 5. Executar o servidor manualmente (para teste)
node dist/index.js
\`\`\`

O servidor não produz saída no stdout durante a inicialização (apenas no stderr). Para verificar que está rodando, conecte um cliente MCP ou execute:

\`\`\`bash
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' | node dist/index.js
\`\`\`

---

## Docker

### Build

\`\`\`bash
docker build -t codewiki-mcp:latest .
\`\`\`

### Execução standalone (teste)

\`\`\`bash
docker run --rm -i \
  -e GITHUB_TOKEN=ghp_xxxxxxxxxxxxxxxxxxxx \
  -e LOG_LEVEL=debug \
  codewiki-mcp:latest
\`\`\`

### Detalhes da imagem

A imagem usa **multi-stage build** com `node:20-alpine`:

| Stage | Descrição |
|---|---|
| `builder` | Instala todas as dependências e compila TypeScript |
| `production` | Copia apenas `dist/` e dependências de produção (`npm ci --omit=dev`) |

---

## Desenvolvimento

\`\`\`bash
# Compilar
npm run build

# Compilar em modo watch (recompila ao salvar)
npm run dev

# Verificar tipos sem gerar output
npm run lint
\`\`\`

---

## Testes

O projeto possui três camadas de testes executadas com **Vitest**:

| Camada | Diretório | Descrição |
|---|---|---|
| Unit | `tests/unit/` | Testa cada módulo isoladamente com mocks |
| Integration | `tests/integration/` | Testa o servidor MCP de ponta a ponta via stdio |
| Property-based | `tests/properties/` | Usa `fast-check` para validar invariantes com dados aleatórios |

\`\`\`bash
# Rodar todos os testes
npm test
\`\`\`

**Testes de propriedade cobertos:**

| Arquivo | Invariantes verificadas |
|---|---|
| `cache.prop.test.ts` | TTL, evição e consistência do cache |
| `config.prop.test.ts` | Validação de env vars com valores arbitrários |
| `directoryTree.prop.test.ts` | Estrutura da árvore de diretórios |
| `githubAuth.prop.test.ts` | Comportamento com/sem token do GitHub |
| `logging.prop.test.ts` | Formato e níveis do logger |
| `parser.prop.test.ts` | Parsing de HTML com documentos arbitrários |
| `protocol.prop.test.ts` | Conformidade com o protocolo MCP |
| `searchConstraints.prop.test.ts` | Limites de busca (tamanho de query, número de resultados) |
| `stackDetector.prop.test.ts` | Detecção de stack com arquivos de dependência variados |
| `validation.prop.test.ts` | Schemas Zod para todos os inputs das ferramentas |

---

## Estrutura do projeto

\`\`\`
code-wiki/
├── src/
│   ├── index.ts                      # Entry point — bootstrap do servidor MCP
│   ├── config.ts                     # Carregamento e validação de env vars (Zod)
│   ├── validators.ts                 # Schemas Zod reutilizáveis para inputs das ferramentas
│   ├── services/
│   │   ├── codewiki.ts               # Cliente HTTP para codewiki.dev
│   │   ├── github.ts                 # Cliente para GitHub REST + Code Search API
│   │   ├── parser.ts                 # Parser de HTML com cheerio
│   │   └── stackDetector.ts          # Detecção de frameworks/linguagens
│   ├── tools/
│   │   ├── analyzeRepo.ts            # Ferramenta analyze_repo
│   │   ├── askRepo.ts                # Ferramenta ask_repo
│   │   ├── searchInRepo.ts           # Ferramenta search_in_repo
│   │   └── summarizeArchitecture.ts  # Ferramenta summarize_architecture
│   ├── types/
│   │   └── index.ts                  # Interfaces e tipos TypeScript compartilhados
│   └── utils/
│       ├── cache.ts                  # Cache em memória com TTL
│       └── logger.ts                 # Logger estruturado JSON → stderr
├── tests/
│   ├── unit/                         # Testes unitários por módulo
│   ├── integration/                  # Teste de integração do servidor MCP
│   └── properties/                   # Testes de propriedade com fast-check
├── Dockerfile                        # Build multi-stage (node:20-alpine)
├── package.json
├── tsconfig.json
└── vitest.config.ts
\`\`\`

---

## Licença

MIT
