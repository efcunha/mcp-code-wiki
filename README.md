# codewiki-mcp

Servidor MCP (Model Context Protocol) que integra o Google Code Wiki com clientes compatíveis com MCP, como o **Kiro**.

## O que faz

O `codewiki-mcp` expõe 4 ferramentas via protocolo MCP:

| Ferramenta | Descrição |
|---|---|
| `analyze_repo` | Analisa a estrutura de um repositório GitHub — stack, módulos e visão geral da arquitetura |
| `ask_repo` | Responde perguntas sobre um repositório com base na documentação do Code Wiki |
| `search_in_repo` | Busca termos específicos na documentação do repositório |
| `summarize_architecture` | Resume a arquitetura do repositório incluindo dependências, módulos e serviços |

## Pré-requisitos

- Node.js >= 20
- npm

## Instalação

```bash
git clone <url-do-repositorio>
cd code-wiki
npm install
npm run build
```

## Configuração no VS Code

Este repositório já inclui a configuração do servidor MCP em [.vscode/mcp.json](.vscode/mcp.json). Abra o projeto no VS Code, execute `npm install` e `npm run build` uma vez para gerar `dist/index.js`; depois o servidor aparece automaticamente na visão de MCP.

Se preferir ajustar manualmente, o mesmo arquivo usa `node` com `cwd` apontando para o workspace e `args` em `./dist/index.js`.

Também há uma configuração de debug em [.vscode/launch.json](.vscode/launch.json), acessível como "Debug codewiki-mcp" no painel Run and Debug.

Para desenvolvimento contínuo, use o task "watch" em [.vscode/tasks.json](.vscode/tasks.json) para manter o TypeScript em compilação incremental.

## Configuração no Kiro

Se você também usar o Kiro, copie a mesma definição para `.kiro/settings/mcp.json`, ajustando apenas o caminho de execução se necessário.

## Variáveis de Ambiente

| Variável | Descrição | Padrão | Faixa |
|---|---|---|---|
| `LOG_LEVEL` | Nível de log (stderr, formato JSON) | `info` | `debug`, `info`, `warn`, `error` |
| `CACHE_TTL` | TTL do cache em segundos | `300` | 0–86400 |
| `REQUEST_TIMEOUT` | Timeout de requisições HTTP em ms | `30000` | 1000–120000 |
| `MAX_RETRIES` | Tentativas de retry para falhas HTTP transitórias | `3` | 0–10 |

Copie `.env.example` para `.env` para configurar localmente:

```bash
cp .env.example .env
```

## Verificando a conexão

Após configurar o `mcp.json`:

1. Abra o painel de comandos no Kiro (Ctrl+Shift+P)
2. Busque por **"MCP"** para ver os comandos disponíveis
3. O servidor aparecerá na view **MCP Servers** no painel lateral do Kiro
4. Se o servidor não conectar, ele reconecta automaticamente ao salvar alterações no `mcp.json`

## Usando as ferramentas no chat

Uma vez conectado, as ferramentas ficam disponíveis automaticamente no chat do Kiro. Exemplos de uso:

```
Analise o repositório https://github.com/owner/repo

Qual é a arquitetura do projeto https://github.com/owner/repo?

Busque por "authentication" no repositório https://github.com/owner/repo

Como funciona o sistema de cache em https://github.com/owner/repo?
```

O Kiro vai invocar a ferramenta MCP apropriada e retornar os resultados.

## Auto-aprovação de ferramentas

Para evitar confirmação manual a cada chamada, adicione os nomes das ferramentas em `autoApprove`:

```json
{
  "mcpServers": {
    "codewiki": {
      "command": "node",
      "args": ["dist/index.js"],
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
```

## Desenvolvimento

```bash
# Compilar
npm run build

# Compilar em modo watch
npm run dev

# Rodar testes
npm test

# Verificar tipos
npm run lint
```

## Estrutura do projeto

```
src/
├── index.ts              # Entry point — bootstrap do servidor MCP
├── config.ts             # Validação de variáveis de ambiente
├── validators.ts         # Schemas Zod para input das ferramentas
├── services/
│   ├── codewiki.ts       # Cliente do Google Code Wiki
│   ├── github.ts         # Cliente da API do GitHub
│   ├── parser.ts         # Parser de documentação
│   └── stackDetector.ts  # Detecção de stack tecnológica
├── tools/
│   ├── analyzeRepo.ts    # Ferramenta analyze_repo
│   ├── askRepo.ts        # Ferramenta ask_repo
│   ├── searchInRepo.ts   # Ferramenta search_in_repo
│   └── summarizeArchitecture.ts  # Ferramenta summarize_architecture
├── types/
│   └── index.ts          # Tipos TypeScript compartilhados
└── utils/
    ├── cache.ts          # Cache em memória com TTL
    └── logger.ts         # Logger estruturado (JSON para stderr)
```

## Licença

MIT
# mcp-code-wiki
