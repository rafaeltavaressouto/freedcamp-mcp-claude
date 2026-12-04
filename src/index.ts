import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { buildServer, type Env } from "./tools.js";

// Comparação em tempo constante para o token da URL.
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function handle(request: Request, env: Env, fetchImpl?: typeof fetch): Promise<Response> {
  const url = new URL(request.url);
  // O conector responde só em /mcp/<MCP_TOKEN>. Qualquer outro caminho devolve 404.
  const m = url.pathname.match(/^\/mcp\/([^/]+)\/?$/);
  if (!env.MCP_TOKEN || env.MCP_TOKEN.length < 24 || !m || !safeEqual(m[1], env.MCP_TOKEN)) {
    return new Response("Not found", { status: 404 });
  }
  if (!env.FREEDCAMP_API_KEY || !env.FREEDCAMP_API_SECRET) {
    return new Response("Servidor sem credenciais do Freedcamp configuradas.", { status: 500 });
  }

  // Modo sem sessão: um servidor novo por requisição, resposta em JSON.
  const server = buildServer(env, fetchImpl);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  return transport.handleRequest(request);
}

export default {
  fetch: (request: Request, env: Env) => handle(request, env),
};
