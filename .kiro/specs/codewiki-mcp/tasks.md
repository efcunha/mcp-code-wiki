# Implementation Plan: Bugfix - Autenticação GitHub no CodeWiki MCP

## Overview

Este plano implementa o fix para autenticação GitHub no servidor CodeWiki MCP seguindo a metodologia de bug condition: (1) explorar o bug com testes que falham no código não corrigido, (2) escrever testes de preservação que passam no código não corrigido, (3) implementar o fix, (4) validar que o bug foi corrigido e que o comportamento existente foi preservado.

## Tasks

- [x] 1. Escrever teste exploratório da bug condition
  - **Property 1: Bug Condition** - Header de Autenticação Ausente
  - **CRITICAL**: Este teste DEVE FALHAR no código não corrigido — a falha confirma que o bug existe
  - **NÃO tente corrigir o teste ou o código quando ele falhar**
  - **NOTE**: Este teste codifica o comportamento esperado — ele validará o fix quando passar após a implementação
  - **GOAL**: Surfar counterexamples que demonstram que o bug existe
  - **Scoped PBT Approach**: Para qualquer token não vazio, `getHeaders()` deve incluir `Authorization: Bearer <token>` — mas no código atual isso falha
  - Criar arquivo `tests/properties/githubAuth.prop.test.ts`
  - Usar `fast-check` para gerar tokens aleatórios (strings não vazias, formato `ghp_*` ou strings arbitrárias)
  - Bug Condition do design: `isBugCondition(input) = input.token IS NOT EMPTY AND request.headers NOT CONTAINS "Authorization"`
  - Instanciar `createGitHubService({ requestTimeout: 30000, maxRetries: 3, serverVersion: "1.0.0", token: "<generated>" })`
  - Verificar que os headers retornados contêm `Authorization: Bearer <token>` (vai FALHAR no código não corrigido porque `GitHubServiceConfig` não aceita `token` e `getHeaders()` não inclui Authorization)
  - Executar teste no código NÃO CORRIGIDO
  - **EXPECTED OUTCOME**: Teste FALHA (isso é correto — prova que o bug existe)
  - Documentar counterexamples encontrados (ex: "getHeaders() retorna apenas Accept e User-Agent, sem Authorization")
  - Marcar tarefa como completa quando o teste estiver escrito, executado, e a falha documentada
  - _Requirements: 1.1, 1.3_

- [x] 2. Escrever testes de preservação baseados em propriedades (ANTES de implementar o fix)
  - **Property 2: Preservation** - Comportamento Sem Token Inalterado
  - **IMPORTANT**: Seguir metodologia observation-first
  - Criar testes no mesmo arquivo `tests/properties/githubAuth.prop.test.ts`
  - Observar: `getHeaders()` sem token retorna `{ Accept: "application/vnd.github.v3+json", "User-Agent": "codewiki-mcp/<version>" }` no código não corrigido
  - Observar: `createGitHubService({ requestTimeout: 30000, maxRetries: 3, serverVersion: "1.0.0" })` funciona sem token
  - Escrever teste baseado em propriedade: para qualquer `serverVersion` (string não vazia), quando nenhum token é fornecido, `getHeaders()` retorna exatamente `{ Accept: "application/vnd.github.v3+json", "User-Agent": "codewiki-mcp/${serverVersion}" }` sem campo Authorization
  - Escrever teste baseado em propriedade: para qualquer configuração válida sem token, a validação do `envSchema` continua aceitando as variáveis existentes (`LOG_LEVEL`, `CACHE_TTL`, `REQUEST_TIMEOUT`, `MAX_RETRIES`) sem erro
  - Verificar que testes PASSAM no código NÃO CORRIGIDO
  - **EXPECTED OUTCOME**: Testes PASSAM (confirma o comportamento baseline a preservar)
  - Marcar tarefa como completa quando testes estiverem escritos, executados, e passando no código não corrigido
  - _Requirements: 3.1, 3.2, 3.4, 3.5_

- [x] 3. Fix para autenticação GitHub no CodeWiki MCP

  - [x] 3.1 Implementar o fix
    - **Arquivo `src/config.ts`**: Adicionar `GITHUB_TOKEN: z.string().optional()` ao `envSchema`, adicionar campo `githubToken?: string` à interface `ServerConfig`, propagar `GITHUB_TOKEN` em `loadConfig()`
    - **Arquivo `src/services/github.ts`**: Adicionar `token?: string` à interface `GitHubServiceConfig`, modificar `getHeaders()` para incluir `Authorization: Bearer ${token}` condicionalmente, adicionar mensagens de erro específicas para 401/403
    - **Arquivo `src/index.ts`**: Adicionar `token: config.githubToken` ao objeto de configuração passado para `createGitHubService()`
    - **Arquivo `.env.example`**: Adicionar seção documentando `GITHUB_TOKEN`
    - _Bug_Condition: isBugCondition(input) where token IS NOT EMPTY AND headers NOT CONTAINS "Authorization"_
    - _Expected_Behavior: getHeaders() inclui "Authorization: Bearer <token>" quando token configurado_
    - _Preservation: Sem token → headers idênticos ao comportamento original (apenas Accept e User-Agent)_
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 3.1, 3.2, 3.3, 3.4, 3.5_

  - [x] 3.2 Verificar que o teste exploratório da bug condition agora passa
    - **Property 1: Expected Behavior** - Header de Autenticação Incluído
    - **IMPORTANT**: Re-executar o MESMO teste da tarefa 1 — NÃO escrever um novo teste
    - O teste da tarefa 1 codifica o comportamento esperado
    - Quando este teste passa, confirma que o comportamento esperado está satisfeito
    - Executar teste exploratório da bug condition do passo 1
    - **EXPECTED OUTCOME**: Teste PASSA (confirma que o bug foi corrigido)
    - _Requirements: 2.1, 2.4_

  - [x] 3.3 Verificar que os testes de preservação ainda passam
    - **Property 2: Preservation** - Comportamento Sem Token Inalterado
    - **IMPORTANT**: Re-executar os MESMOS testes da tarefa 2 — NÃO escrever novos testes
    - Executar testes de preservação baseados em propriedades do passo 2
    - **EXPECTED OUTCOME**: Testes PASSAM (confirma que não há regressões)
    - Confirmar que todos os testes ainda passam após o fix (sem regressões)

- [x] 4. Checkpoint - Garantir que todos os testes passam
  - Executar suite completa de testes: `npx vitest --run`
  - Garantir que todos os testes passam, perguntar ao usuário se surgirem dúvidas.

## Notes

- Testes de exploração (tarefa 1) devem ser escritos e executados ANTES de implementar o fix
- Testes de preservação (tarefa 2) devem PASSAR no código não corrigido — isso confirma o baseline
- O fix é minimal: adicionar propagação de token e inclusão condicional no header Authorization
- Testes baseados em propriedades usam `fast-check` para gerar inputs aleatórios e garantir cobertura ampla
- A metodologia observation-first garante que os testes de preservação capturam comportamento real, não assumido
- Após o fix, o teste exploratório deve PASSAR (confirmando que o bug foi resolvido) e os testes de preservação devem continuar PASSANDO (confirmando que não há regressões)

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1", "2"] },
    { "id": 1, "tasks": ["3.1"] },
    { "id": 2, "tasks": ["3.2", "3.3"] },
    { "id": 3, "tasks": ["4"] }
  ]
}
```
