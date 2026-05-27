# Documento de Requisitos do Bugfix

## Introdução

O servidor MCP CodeWiki não consegue acessar repositórios privados do GitHub. Quando um usuário fornece a URL de um repositório privado, a API do GitHub retorna erros 401 (Unauthorized) ou 403 (Forbidden) porque nenhum token de autenticação é enviado nas requisições HTTP. Isso impede completamente o uso da ferramenta com repositórios que não são públicos, limitando significativamente sua utilidade para desenvolvedores que trabalham com código proprietário.

## Bug Analysis

### Current Behavior (Defect)

1.1 WHEN um token `GITHUB_TOKEN` é configurado no ambiente E uma requisição é feita a um repositório privado THEN o sistema retorna erro 401/403 porque o header `Authorization` não é incluído nas requisições à API do GitHub

1.2 WHEN a API do GitHub retorna status 401 (Unauthorized) ou 403 (Forbidden) por falta de autenticação THEN o sistema lança um `GitHubApiError` genérico sem indicar que o problema é relacionado à autenticação ou que um token pode resolver o problema

1.3 WHEN o usuário tenta configurar um `GITHUB_TOKEN` via variável de ambiente THEN o sistema ignora completamente essa variável porque ela não existe no schema de configuração (`envSchema` em `src/config.ts`)

### Expected Behavior (Correct)

2.1 WHEN um `GITHUB_TOKEN` é configurado via variável de ambiente E uma requisição é feita a um repositório (público ou privado) THEN o sistema SHALL incluir o header `Authorization: Bearer <token>` em todas as requisições à API do GitHub

2.2 WHEN a API do GitHub retorna status 401 ou 403 THEN o sistema SHALL fornecer uma mensagem de erro específica indicando que o problema é de autenticação e sugerindo verificar o token configurado

2.3 WHEN nenhum `GITHUB_TOKEN` é configurado (variável ausente ou vazia) E uma requisição é feita a um repositório público THEN o sistema SHALL continuar funcionando normalmente sem header de autenticação (comportamento atual para repos públicos)

2.4 WHEN o `GITHUB_TOKEN` é configurado via variável de ambiente THEN o sistema SHALL validar e aceitar essa variável como uma string opcional no schema de configuração

### Unchanged Behavior (Regression Prevention)

3.1 WHEN nenhum `GITHUB_TOKEN` é configurado E uma requisição é feita a um repositório público THEN o sistema SHALL CONTINUE TO acessar o repositório com sucesso sem autenticação

3.2 WHEN ocorre um erro de servidor (5xx) ou erro de rede (timeout, connection refused) THEN o sistema SHALL CONTINUE TO realizar retry com backoff exponencial conforme configurado

3.3 WHEN ocorre um erro 404 (Not Found) ao buscar arquivos de dependência THEN o sistema SHALL CONTINUE TO tratar silenciosamente como arquivo inexistente sem propagar o erro

3.4 WHEN as variáveis de ambiente `LOG_LEVEL`, `CACHE_TTL`, `REQUEST_TIMEOUT` e `MAX_RETRIES` são configuradas THEN o sistema SHALL CONTINUE TO validar e aplicar essas configurações corretamente

3.5 WHEN o header `User-Agent` e `Accept` são enviados nas requisições THEN o sistema SHALL CONTINUE TO incluir esses headers em todas as requisições à API do GitHub
