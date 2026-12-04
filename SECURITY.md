# Segurança

## Como o conector protege sua conta
- A **API key** e o **API secret** do Freedcamp ficam só nos segredos da Cloudflare (`wrangler secret put`). Nunca vão para o código nem para este repositório.
- As chamadas ao Freedcamp usam a autenticação *secured* (HMAC-SHA1): o secret nunca trafega.
- O endereço do conector só responde em `/mcp/<MCP_TOKEN>`. A comparação do token é feita em tempo constante e tokens com menos de 24 caracteres são recusados.
- O conector **não apaga nada e não convida usuários**.

## Cuidados de quem instala
- **O endereço completo do conector funciona como senha.** Não publique em prints, e-mails ou repositórios.
- Se o endereço vazar, gere outro token e rode `npx wrangler secret put MCP_TOKEN`. O endereço antigo para de funcionar na hora.
- Se a API key ou o secret vazarem, revogue a chave no Freedcamp, gere outra e cadastre de novo com `wrangler secret put`.
- Nunca faça commit de um arquivo `.dev.vars` (ele já está no `.gitignore`).

## Como relatar uma falha
Não abra uma *issue* pública para falhas de segurança. Use a aba **Security → Report a vulnerability** deste repositório no GitHub (relato privado). Respondo assim que possível.
