# CodeWiki MCP - Autenticação GitHub - Bugfix Design

## Overview

O servidor CodeWiki MCP não consegue acessar repositórios privados do GitHub porque a função `getHeaders()` em `src/services/github.ts` não inclui o header `Authorization`. O fix consiste em: (1) aceitar um `GITHUB_TOKEN` opcional via variáveis de ambiente, (2) propagá-lo até o `GitHubService`, (3) incluí-lo condicionalmente como `Authorization: Bearer <token>` nos headers das requisições, e (4) fornecer mensagens de erro específicas para falhas de autenticação (401/403).

## Glossary

- **Bug_Condition (C)**: A condição que dispara o bug — quando um `GITHUB_TOKEN` está configurado mas não é enviado nas requisições, resultando em 401/403 ao acessar repos privados
- **Property (P)**: O comportamento desejado — quando um token está configurado, ele deve ser incluído como header `Authorization: Bearer <token>` em todas as requisições
- **Preservation**: O comportamento existente para repositórios públicos sem token, retry logic, tratamento de 404, e headers `Accept`/`User-Agent` devem permanecer inalterados
- **getHeaders()**: Função interna em `src/services/github.ts` que retorna os headers HTTP para requisições à API do GitHub
- **GitHubServiceConfig**: Interface de configuração passada para `createGitHubService()` que atualmente contém `requestTimeout`, `maxRetries` e `serverVersion`
- **envSchema**: Schema Zod em `src/config.ts` que valida variáveis de ambiente — atualmente não inclui `GITHUB_TOKEN`
- **ServerConfig**: Interface em `src/config.ts` que define a configuração do servidor

## Bug Details

### Bug Condition

O bug se manifesta quando um usuário configura um `GITHUB_TOKEN` no ambiente e tenta acessar um repositório privado. A função `getHeaders()` dentro de `createGitHubService()` retorna apenas os headers `Accept` e `User-Agent`, ignorando completamente qualquer token de autenticação. Além disso, o `envSchema` não reconhece a variável `GITHUB_TOKEN`, então mesmo que ela exista no ambiente, nunca é lida pela aplicação.

**Formal Specification:**
```
FUNCTION isBugCondition(input)
  INPUT: input of type GitHubApiRequest
  OUTPUT: boolean
  
  RETURN input.targetRepository.isPrivate = true
         AND environment.GITHUB_TOKEN IS NOT EMPTY
         AND request.headers NOT CONTAINS "Authorization"
END FUNCTION
```

### Examples

- **Repo privado com token configurado**: `GITHUB_TOKEN=ghp_abc123` está no ambiente, usuário chama `getRepoMetadata("org", "private-repo")` → API retorna 401 Unauthorized porque o header Authorization não é enviado
- **Repo privado sem token**: Usuário chama `getFileContent("org", "private-repo", "README.md")` sem `GITHUB_TOKEN` → API retorna 404 ou 401, erro genérico sem orientação sobre autenticação
- **Repo privado com token, múltiplas chamadas**: `getDirectoryTree` faz chamada interna a `getRepoMetadata` + chamada à Trees API → ambas falham com 401 porque nenhuma inclui o token
- **Erro 403 rate limit vs auth**: API retorna 403 por falta de autenticação → mensagem de erro não distingue entre rate limit e falta de token

## Expected Behavior

### Preservation Requirements

**Unchanged Behaviors:**
- Requisições a repositórios públicos sem `GITHUB_TOKEN` configurado devem continuar funcionando sem header de autenticação
- Retry com backoff exponencial para erros 5xx e erros de rede deve continuar funcionando exatamente como antes
- Tratamento silencioso de 404 ao buscar arquivos de dependência deve permanecer inalterado
- Validação das variáveis `LOG_LEVEL`, `CACHE_TTL`, `REQUEST_TIMEOUT` e `MAX_RETRIES` deve continuar funcionando
- Headers `Accept: application/vnd.github.v3+json` e `User-Agent: codewiki-mcp/<version>` devem continuar presentes em todas as requisições

**Scope:**
Todos os inputs que NÃO envolvem autenticação (repos públicos sem token, erros de rede, erros de servidor) devem ser completamente não afetados pelo fix. Isso inclui:
- Chamadas a repos públicos sem token configurado
- Comportamento de retry para erros 5xx e timeout
- Tratamento de erros 404 em `getDependencyFiles`
- Validação de configuração existente
- Formato dos headers `Accept` e `User-Agent`

## Hypothesized Root Cause

Com base na análise do código, as causas raiz são:

1. **`envSchema` não reconhece `GITHUB_TOKEN`**: O schema Zod em `src/config.ts` não inclui a variável `GITHUB_TOKEN`, então ela nunca é lida do ambiente mesmo que esteja configurada.

2. **`ServerConfig` não tem campo para token**: A interface `ServerConfig` não possui um campo `token` ou `githubToken`, então não há como propagar o valor pela aplicação.

3. **`GitHubServiceConfig` não aceita token**: A interface de configuração do serviço GitHub não tem campo para token, então `createGitHubService()` não recebe essa informação.

4. **`getHeaders()` é estática**: A função `getHeaders()` dentro de `createGitHubService()` retorna um objeto fixo com apenas `Accept` e `User-Agent`, sem lógica condicional para incluir `Authorization`.

5. **Mensagens de erro genéricas para 401/403**: O `GitHubApiError` é lançado com mensagem genérica `"GitHub API error: {status} {statusText}"` sem indicar que o problema pode ser resolvido com autenticação.

## Correctness Properties

Property 1: Bug Condition - Header de Autenticação Incluído

_For any_ requisição à API do GitHub onde um `GITHUB_TOKEN` está configurado no ambiente (não vazio), a função `getHeaders()` corrigida SHALL incluir o header `Authorization: Bearer <token>` junto com os headers existentes `Accept` e `User-Agent`.

**Validates: Requirements 2.1, 2.4**

Property 2: Preservation - Comportamento Sem Token Inalterado

_For any_ requisição à API do GitHub onde NENHUM `GITHUB_TOKEN` está configurado (variável ausente ou vazia), a função `getHeaders()` corrigida SHALL produzir exatamente os mesmos headers que a função original (apenas `Accept` e `User-Agent`), preservando o comportamento existente para repositórios públicos.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5**

## Fix Implementation

### Changes Required

Assumindo que nossa análise de causa raiz está correta:

**Arquivo**: `src/config.ts`

1. **Adicionar `GITHUB_TOKEN` ao `envSchema`**: Incluir campo opcional que aceita string ou undefined
   - `GITHUB_TOKEN: z.string().optional()`
   - Não deve ter valor default (ausência é válida)

2. **Adicionar campo `githubToken` à interface `ServerConfig`**:
   - `githubToken?: string` — campo opcional

3. **Propagar token em `loadConfig()`**: Ler `process.env.GITHUB_TOKEN` e incluir no objeto retornado

**Arquivo**: `src/services/github.ts`

4. **Adicionar `token?` à interface `GitHubServiceConfig`**:
   - `token?: string` — campo opcional

5. **Modificar `getHeaders()` para incluir Authorization condicionalmente**:
   - Se `token` está presente e não vazio, adicionar `'Authorization': 'Bearer ${token}'`
   - Se `token` está ausente ou vazio, manter comportamento atual (sem header Authorization)

6. **Adicionar mensagens de erro específicas para 401/403**:
   - Quando status é 401: mensagem indicando "Unauthorized - verifique se o GITHUB_TOKEN está configurado corretamente"
   - Quando status é 403: mensagem indicando "Forbidden - o token pode não ter permissões suficientes para este repositório"

**Arquivo**: `src/index.ts`

7. **Passar token para `createGitHubService()`**:
   - Adicionar `token: config.githubToken` ao objeto de configuração passado para `createGitHubService()`

**Arquivo**: `.env.example`

8. **Documentar `GITHUB_TOKEN`**:
   - Adicionar seção explicando a variável, seu formato e quando é necessária

## Testing Strategy

### Validation Approach

A estratégia de testes segue uma abordagem em duas fases: primeiro, surfar counterexamples que demonstram o bug no código não corrigido, depois verificar que o fix funciona corretamente e preserva o comportamento existente.

### Exploratory Bug Condition Checking

**Goal**: Surfar counterexamples que demonstram o bug ANTES de implementar o fix. Confirmar ou refutar a análise de causa raiz.

**Test Plan**: Criar um `GitHubService` com token configurado e verificar que os headers retornados por `getHeaders()` NÃO contêm `Authorization`. Executar no código NÃO CORRIGIDO para observar falhas.

**Test Cases**:
1. **Token presente, header ausente**: Configurar `GITHUB_TOKEN`, criar service, verificar que `Authorization` não está nos headers (vai falhar no código não corrigido — confirma o bug)
2. **Config não aceita token**: Tentar passar `token` para `GitHubServiceConfig` — TypeScript rejeita (confirma que a interface não suporta)
3. **envSchema ignora GITHUB_TOKEN**: Parsear env com `GITHUB_TOKEN` definido, verificar que o valor não aparece no resultado (confirma que schema não reconhece)
4. **Erro 401 sem mensagem útil**: Simular resposta 401, verificar que mensagem de erro não menciona autenticação (confirma mensagem genérica)

**Expected Counterexamples**:
- `getHeaders()` retorna objeto sem chave `Authorization` mesmo com token configurado
- `envSchema.parse({ GITHUB_TOKEN: "ghp_test" })` não inclui o token no resultado
- `GitHubApiError` para status 401 tem mensagem genérica sem orientação

### Fix Checking

**Goal**: Verificar que para todos os inputs onde a bug condition é verdadeira, a função corrigida produz o comportamento esperado.

**Pseudocode:**
```
FOR ALL input WHERE isBugCondition(input) DO
  headers := getHeaders_fixed(input.token)
  ASSERT headers CONTAINS "Authorization"
  ASSERT headers["Authorization"] = "Bearer " + input.token
  ASSERT headers CONTAINS "Accept"
  ASSERT headers CONTAINS "User-Agent"
END FOR
```

### Preservation Checking

**Goal**: Verificar que para todos os inputs onde a bug condition NÃO é verdadeira, a função corrigida produz o mesmo resultado que a função original.

**Pseudocode:**
```
FOR ALL input WHERE NOT isBugCondition(input) DO
  ASSERT getHeaders_original(input) = getHeaders_fixed(input)
END FOR
```

**Testing Approach**: Testes baseados em propriedades são recomendados para preservation checking porque:
- Geram muitos casos de teste automaticamente no domínio de input
- Capturam edge cases que testes unitários manuais podem perder
- Fornecem garantias fortes de que o comportamento não mudou para inputs não-buggy

**Test Plan**: Observar comportamento no código NÃO CORRIGIDO para chamadas sem token, depois escrever testes baseados em propriedades capturando esse comportamento.

**Test Cases**:
1. **Headers sem token preservados**: Verificar que `getHeaders()` sem token retorna exatamente `{ Accept: "application/vnd.github.v3+json", "User-Agent": "codewiki-mcp/<version>" }`
2. **Retry logic preservada**: Verificar que erros 5xx continuam sendo retried com backoff exponencial
3. **404 handling preservado**: Verificar que `getDependencyFiles` continua tratando 404 silenciosamente
4. **Config validation preservada**: Verificar que `LOG_LEVEL`, `CACHE_TTL`, `REQUEST_TIMEOUT`, `MAX_RETRIES` continuam sendo validados corretamente

### Unit Tests

- Testar `getHeaders()` com token presente → deve incluir `Authorization: Bearer <token>`
- Testar `getHeaders()` sem token → deve retornar apenas `Accept` e `User-Agent`
- Testar `getHeaders()` com token vazio → deve se comportar como sem token
- Testar mensagem de erro para 401 → deve mencionar autenticação
- Testar mensagem de erro para 403 → deve mencionar permissões
- Testar `envSchema` com `GITHUB_TOKEN` → deve aceitar e retornar o valor
- Testar `envSchema` sem `GITHUB_TOKEN` → deve aceitar sem erro (campo opcional)

### Property-Based Tests

- Gerar tokens aleatórios (strings não vazias) e verificar que `getHeaders()` sempre inclui `Authorization: Bearer <token>` com o valor exato
- Gerar configurações aleatórias sem token e verificar que headers são idênticos ao comportamento original
- Gerar combinações de variáveis de ambiente e verificar que a presença/ausência de `GITHUB_TOKEN` não afeta a validação das outras variáveis

### Integration Tests

- Testar fluxo completo: `loadConfig()` → `createGitHubService()` → verificar que token é propagado corretamente
- Testar que servidor inicia corretamente com e sem `GITHUB_TOKEN` configurado
- Testar que erros 401/403 produzem mensagens informativas no log
