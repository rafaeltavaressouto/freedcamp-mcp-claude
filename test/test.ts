// Teste de ponta a ponta com uma API do Freedcamp simulada em memória.
// Roda com: npm test
import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
import { handle } from "../src/index.js";
import { todayIn } from "../src/tools.js";
import { tsToDate } from "../src/freedcamp.js";

const KEY = "chave-teste";
const SECRET = "segredo-teste";
const TOKEN = "t".repeat(32);

// ---------- API simulada ----------
let nextId = 1000;
const db = {
  users: [
    { user_id: "1", full_name: "Ana Consultora", email: "ana@exemplo.com" },
    { user_id: "2", full_name: "Joana Cliente", email: "joana@cliente-exemplo.com" },
  ],
  projects: [{ id: "1000001", project_name: "MODELO - Implantação ISO", group_name: "MODELOS", group_id: "10" }] as any[],
  lists: [
    { id: "1", project_id: "1000001", title: "1. Diagnóstico inicial", description: "Kick-off", order: 1 },
    { id: "2", project_id: "1000001", title: "2. Planejamento", description: "", order: 2 },
    { id: "3", project_id: "1000001", title: "3. Documentação", description: "", order: 3 },
  ] as any[],
  tasks: [
    { id: "50", project_id: "1000001", task_group_id: "1", title: "Reunião de kick-off", status: 0, priority: 2 },
  ] as any[],
  comments: [] as any[],
};
let calls: string[] = [];
// Como a API real: grava due_date (AAAA-MM-DD), mas devolve due_ts (segundos) e "Unassigned".
const toApi = (t: any) => {
  const { due_date, ...rest } = t;
  return {
    ...rest,
    due_ts: due_date ? Date.parse(due_date + "T03:00:00Z") / 1000 : null,
    assigned_to_fullname: !t.assigned_to_id || t.assigned_to_id === "0" ? "Unassigned" : t.assigned_to_fullname,
  };
};

const fakeFetch = (async (input: any, init?: any) => {
  const url = new URL(String(input));
  const ts = url.searchParams.get("timestamp")!;
  const expected = createHmac("sha1", SECRET).update(KEY + ts).digest("hex");
  assert.equal(url.searchParams.get("api_key"), KEY);
  assert.equal(url.searchParams.get("hash"), expected, "hash HMAC incorreto");
  const method = init?.method ?? "GET";
  const body = init?.body ? JSON.parse(init.body) : {};
  const path = url.pathname.replace("/api/v1", "");
  calls.push(`${method} ${path}`);
  const ok = (data: any) => new Response(JSON.stringify({ http_code: 200, msg: "", data }), { status: 200 });
  const q = (k: string) => url.searchParams.get(k);

  if (method === "GET" && path === "/sessions/current") return ok({ projects: db.projects, users: db.users });
  if (method === "GET" && path === "/lists/2") return ok({ lists: db.lists.filter((l) => l.project_id === q("project_id")) });
  if (method === "GET" && path === "/tasks/")
  {
    const all = db.tasks.filter((t) => t.project_id === q("project_id"));
    const off = Number(q("offset") ?? 0), lim = Number(q("limit") ?? 200);
    return ok({ tasks: all.slice(off, off + lim).map(toApi), meta: { has_more: off + lim < all.length } });
  }
  if (method === "POST" && path === "/projects") {
    const g = body.group_id
      ? db.projects.find((p) => p.group_id === body.group_id)
      : { group_id: String(nextId++), group_name: body.group_name };
    const p = { id: String(nextId++), project_name: body.project_name, group_name: g.group_name, group_id: g.group_id };
    db.projects.push(p);
    return ok({ projects: [p] });
  }
  if (method === "POST" && path === "/lists/2") {
    const l = { id: String(nextId++), project_id: body.project_id, title: body.title, description: body.description, order: nextId };
    db.lists.push(l);
    return ok({ lists: [l] });
  }
  if (method === "POST" && path === "/tasks") {
    const u = db.users.find((x) => x.user_id === body.assigned_to_id);
    const t = {
      id: String(nextId++), project_id: body.project_id, task_group_id: body.task_group_id, title: body.title,
      status: 0, assigned_to_id: body.assigned_to_id, assigned_to_fullname: u?.full_name ?? "",
      due_date: body.due_date, priority: body.priority,
    };
    db.tasks.push(t);
    return ok({ tasks: [toApi(t)] });
  }
  const upd = path.match(/^\/tasks\/(\d+)$/);
  if (method === "POST" && upd) {
    const t = db.tasks.find((x) => x.id === upd[1]);
    if (!t) return new Response(JSON.stringify({ http_code: 404, msg: "task not found" }), { status: 404 });
    if (body.status !== undefined) t.status = body.status;
    if (body.title !== undefined) t.title = body.title;
    if (body.due_date !== undefined) t.due_date = body.due_date;
    if (body.priority !== undefined) t.priority = body.priority;
    if (body.assigned_to_id !== undefined) {
      t.assigned_to_id = body.assigned_to_id;
      t.assigned_to_fullname = db.users.find((x) => x.user_id === body.assigned_to_id)?.full_name ?? "";
    }
    return ok({ tasks: [toApi(t)] });
  }
  if (method === "POST" && path === "/comments") {
    const c = { id: String(nextId++), ...body };
    db.comments.push(c);
    return ok({ comments: [c] });
  }
  return new Response(JSON.stringify({ http_code: 404, msg: "rota inexistente" }), { status: 404 });
}) as typeof fetch;

// ---------- cliente MCP mínimo ----------
const env = { FREEDCAMP_API_KEY: KEY, FREEDCAMP_API_SECRET: SECRET, MCP_TOKEN: TOKEN };
let rpcId = 1;
async function rpc(method: string, params: any = {}, path = `/mcp/${TOKEN}`) {
  const res = await handle(
    new Request("https://x.workers.dev" + path, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params }),
    }),
    env as any,
    fakeFetch,
  );
  return res;
}
async function call(name: string, args: any = {}) {
  const res = await rpc("tools/call", { name, arguments: args });
  const j: any = await res.json();
  if (j.error) throw new Error(JSON.stringify(j.error));
  return { text: j.result.content[0].text as string, isError: !!j.result.isError };
}

// ---------- testes ----------
// 1. token errado => 404
assert.equal((await rpc("tools/list", {}, "/mcp/errado")).status, 404);
assert.equal((await rpc("tools/list", {}, "/")).status, 404);

// 2. initialize + tools/list
const init: any = await (await rpc("initialize", {
  protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "teste", version: "1" },
})).json();
assert.equal(init.result.serverInfo.name, "freedcamp");
const list: any = await (await rpc("tools/list")).json();
const names = list.result.tools.map((t: any) => t.name).sort();
assert.deepEqual(names, ["atualizar_tarefa", "comentar", "criar_fase", "criar_projeto", "criar_tarefa", "listar_projetos", "status_projeto"]);
const toolsJson = JSON.stringify(list.result.tools);
console.log(`tools/list: ${names.length} ferramentas, ${toolsJson.length} caracteres de definição`);

// 3. listar mostra todos os grupos
let r = await call("listar_projetos");
assert.match(r.text, /MODELOS\n  - MODELO - Implantação ISO \(id 1000001\)/);
assert.match((await call("listar_projetos", { filtro: "xyz" })).text, /Nada encontrado/);

// 3b. projeto sem modelo
r = await call("criar_projeto", { grupo: "Interno", nome: "Marketing" });
assert.match(r.text, /Criado: Interno \/ Marketing .* em grupo novo\. Convites/);

// 4. criar cliente copia fases e tarefas
r = await call("criar_projeto", { grupo: "Metalúrgica Silva", nome: "Implantação ISO 9001", modelo: "MODELO" });
console.log("criar_projeto:", r.text);
assert.equal(r.isError, false);
assert.match(r.text, /Copiadas 3 fases e 1 tarefas/);
const novo = db.projects.find((p) => p.project_name === "Implantação ISO 9001")!;
assert.deepEqual(db.lists.filter((l) => l.project_id === novo.id).map((l) => l.title),
  ["1. Diagnóstico inicial", "2. Planejamento", "3. Documentação"]);
const copiada = db.tasks.find((t) => t.project_id === novo.id)!;
assert.equal(db.lists.find((l) => l.id === copiada.task_group_id)!.title, "1. Diagnóstico inicial");

// 5. duplicado é recusado; segundo serviço reaproveita o grupo
r = await call("criar_projeto", { grupo: "metalurgica silva", nome: "implantação iso 9001" });
assert.equal(r.isError, true);
r = await call("criar_projeto", { grupo: "Metalúrgica Silva", nome: "Adequação LGPD" });
assert.match(r.text, /grupo já existente/);
assert.equal(db.projects.find((p) => p.project_name === "Adequação LGPD")!.group_id, novo.group_id);

// 6. nome ambíguo pede escolha
r = await call("status_projeto", { projeto: "Metalurgica" });
assert.equal(r.isError, true);
assert.match(r.text, /ambíguo/);

// 7. criar tarefa por número de fase e responsável por e-mail
r = await call("criar_tarefa", {
  projeto: "Metalúrgica Silva / Implantação ISO 9001", titulo: "Enviar organograma", fase: "1",
  responsavel: "joana@cliente-exemplo.com", prazo: "2020-01-10", prioridade: "alta",
});
console.log("criar_tarefa:", r.text);
assert.match(r.text, /fase "1. Diagnóstico inicial", resp. Joana Cliente, prazo 2020-01-10/);
const t = db.tasks.at(-1);
assert.equal(t.assigned_to_id, "2");
assert.equal(t.priority, 3);

// 8. fase e usuário inexistentes dão erro legível
r = await call("criar_tarefa", { projeto: novo.id, titulo: "x", fase: "Auditoria" });
assert.equal(r.isError, true);
r = await call("criar_tarefa", { projeto: novo.id, titulo: "x", responsavel: "Fulano" });
assert.match(r.text, /não encontrado/);

// 9. status mostra atraso
r = await call("status_projeto", { projeto: novo.id });
console.log("status_projeto:\n" + r.text);
assert.match(r.text, /Atrasadas: 1/);
assert.match(r.text, /Enviar organograma .*ATRASADA/);

// 9b. criar fase e atualizar tarefa
r = await call("criar_fase", { projeto: novo.id, titulo: "4. Implantação" });
assert.match(r.text, /Fase "4. Implantação" criada/);
r = await call("atualizar_tarefa", { tarefa_id: t.id, status: "concluida", responsavel: "Ana Consultora" });
assert.match(r.text, /status Concluída, resp. Ana Consultora/);
assert.equal(t.status, 1);
assert.equal(t.assigned_to_id, "1");
r = await call("status_projeto", { projeto: novo.id, so_pendentes: true });
assert.doesNotMatch(r.text, /Enviar organograma/);
assert.match(r.text, /Atrasadas: 0/);
assert.equal((await call("atualizar_tarefa", { tarefa_id: t.id })).isError, true);

// 10. comentar
r = await call("comentar", { tarefa_id: t.id, texto: "Joana, pode mandar até sexta?" });
assert.equal(db.comments.at(-1).item_id, t.id);
assert.equal(db.comments.at(-1).app_id, 2);

// 11. erro da API vira mensagem, não derruba o servidor
const broken = (async () => new Response(JSON.stringify({ http_code: 401, msg: "Invalid hash" }), { status: 401 })) as typeof fetch;
const res = await handle(new Request(`https://x.workers.dev/mcp/${TOKEN}`, {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 99, method: "tools/call", params: { name: "listar_projetos", arguments: {} } }),
}), env as any, broken);
const bj: any = await res.json();
assert.equal(bj.result.isError, true);
assert.match(bj.result.content[0].text, /autenticação.*HTTP 401, detalhe: Invalid hash/);

// ---------- correções da auditoria (v1.2.0) ----------
// A1. prazo e prioridade aparecem no status e na confirmação
r = await call("criar_tarefa", { projeto: novo.id, titulo: "Auditoria prazo", fase: "2", prazo: "2020-03-15", prioridade: "media" });
console.log("A1 criar_tarefa:", r.text);
assert.match(r.text, /sem responsável, prazo 2020-03-15, prioridade média\./);
assert.doesNotMatch(r.text, /ATENÇÃO/);
r = await call("status_projeto", { projeto: novo.id });
assert.match(r.text, /Auditoria prazo .* — sem responsável, prazo 2020-03-15, prioridade média, ATRASADA/);
assert.doesNotMatch(r.text, /Unassigned/);

// A2. data impossível é recusada antes de chegar ao Freedcamp
const antes = db.tasks.length;
const inval = await rpc("tools/call", { name: "criar_tarefa", arguments: { projeto: novo.id, titulo: "x", prazo: "2026-02-31" } });
const ij: any = await inval.json();
assert.ok(ij.error || ij.result?.isError, "data 31/02 deveria ser recusada");
assert.equal(db.tasks.length, antes);
const inval2: any = await (await rpc("tools/call", { name: "atualizar_tarefa", arguments: { tarefa_id: t.id, prazo: "2026-13-01" } })).json();
assert.ok(inval2.error || inval2.result?.isError);

// A3. fase com nome repetido é bloqueada; fase ambígua pede escolha
r = await call("criar_fase", { projeto: novo.id, titulo: "2. planejamento" });
assert.equal(r.isError, true);
assert.match(r.text, /Já existe a fase "2. Planejamento"/);
db.lists.push({ id: "999", project_id: novo.id, title: "2. Plano B", description: "", order: 99 });
db.lists.push({ id: "998", project_id: novo.id, title: "2. Planejamento", description: "", order: 98 });
r = await call("criar_tarefa", { projeto: novo.id, titulo: "x", fase: "2. Planejamento" });
assert.equal(r.isError, true);
assert.match(r.text, /ambígua[\s\S]*id 998/);
r = await call("criar_tarefa", { projeto: novo.id, titulo: "Por id", fase: "998" });
assert.match(r.text, /Por id|Tarefa criada/);

// A4. aviso quando o Freedcamp não aplica o que foi enviado
const ignora = (async (input: any, init?: any) => {
  const res = await fakeFetch(input, init);
  if ((init?.method ?? "GET") !== "POST" || !String(input).includes("/tasks")) return res;
  const j: any = await res.json();
  const tk = j.data.tasks[0];
  tk.due_ts = null; tk.priority = 0;
  return new Response(JSON.stringify(j), { status: 200 });
}) as typeof fetch;
const res2 = await handle(new Request(`https://x.workers.dev/mcp/${TOKEN}`, {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 100, method: "tools/call",
    params: { name: "criar_tarefa", arguments: { projeto: novo.id, titulo: "y", prazo: "2026-12-20", prioridade: "alta" } } }),
}), env as any, ignora);
const w: any = await res2.json();
assert.match(w.result.content[0].text, /ATENÇÃO: o prazo enviado \(2026-12-20\) não foi confirmado.*prioridade enviada \(alta\)/);

// A5. erro 404 em português
const nf = (async () => new Response(JSON.stringify({ http_code: 404, msg: "This item can no longer be accessed" }), { status: 404 })) as typeof fetch;
const res3: any = await (await handle(new Request(`https://x.workers.dev/mcp/${TOKEN}`, {
  method: "POST",
  headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 101, method: "tools/call", params: { name: "comentar", arguments: { tarefa_id: "1", texto: "a" } } }),
}), env as any, nf)).json();
assert.match(res3.result.content[0].text, /^Item não encontrado no Freedcamp/);

// A6. lista padrão aparece em português
db.lists.push({ id: "997", project_id: novo.id, title: "Task List", description: "", order: 0 });
r = await call("status_projeto", { projeto: novo.id });
assert.match(r.text, /\nLista padrão\n/);
assert.doesNotMatch(r.text, /Task List/);

// ---------- bateria completa (v1.2.1) ----------
// B1. paginação: projeto com 450 tarefas, 30 atrasadas
const big = { id: "777", project_name: "Projeto Grande", group_name: "Cliente G", group_id: "77" };
db.projects.push(big);
db.lists.push({ id: "7701", project_id: "777", title: "1. Fase", description: "", order: 1 });
for (let i = 0; i < 450; i++) db.tasks.push({ id: String(90000 + i), project_id: "777", task_group_id: "7701",
  title: `T${i}`, status: i < 100 ? 1 : 0, priority: 0, due_date: i >= 420 ? "2020-01-01" : undefined });
calls = [];
r = await call("status_projeto", { projeto: "777" });
assert.match(r.text, /100\/450 tarefas concluídas/);
assert.match(r.text, /Atrasadas: 30/);
assert.equal(calls.filter((c) => c === "GET /tasks/").length, 3, "deveria buscar 3 páginas de 200");

// B2. erros do servidor viram mensagens em português e não derrubam o conector
for (const [code, re] of [[401, /autenticação/], [403, /Sem permissão/], [429, /Limite de requisições/], [500, /fora do ar/], [502, /fora do ar/]] as const) {
  const f = (async () => new Response(JSON.stringify({ http_code: code, msg: "x" }), { status: code })) as typeof fetch;
  const j: any = await (await handle(new Request(`https://x.workers.dev/mcp/${TOKEN}`, {
    method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 200 + code, method: "tools/call", params: { name: "listar_projetos", arguments: {} } }),
  }), env as any, f)).json();
  assert.equal(j.result.isError, true);
  assert.match(j.result.content[0].text, re);
}
// resposta que não é JSON
const html = (async () => new Response("<html>erro</html>", { status: 503 })) as typeof fetch;
const hj: any = await (await handle(new Request(`https://x.workers.dev/mcp/${TOKEN}`, {
  method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
  body: JSON.stringify({ jsonrpc: "2.0", id: 300, method: "tools/call", params: { name: "listar_projetos", arguments: {} } }),
}), env as any, html)).json();
assert.match(hj.result.content[0].text, /HTTP 503 sem JSON/);

// B3. mensagens de validação em português
const v1: any = await (await rpc("tools/call", { name: "atualizar_tarefa", arguments: { tarefa_id: "abc", status: "concluida" } })).json();
assert.match(JSON.stringify(v1), /Id inválido: use só números/);
const v2: any = await (await rpc("tools/call", { name: "comentar", arguments: { tarefa_id: "1", texto: "   " } })).json();
assert.match(JSON.stringify(v2), /comentário não pode ficar vazio/);

// B4. responsável ambíguo pede escolha
db.users.push({ user_id: "3", full_name: "Ana Costa", email: "acosta@exemplo.com" });
r = await call("criar_tarefa", { projeto: "777", titulo: "x", responsavel: "Ana" });
assert.equal(r.isError, true);
assert.match(r.text, /Responsável ambíguo: Ana Consultora .*; Ana Costa/);
r = await call("criar_tarefa", { projeto: "777", titulo: "Por e-mail", responsavel: "acosta@exemplo.com" });
assert.match(r.text, /resp\. Ana Costa/);

// C1: "hoje" no fuso configurado (22h em SP = 01h UTC do dia seguinte)
const noite = new Date("2026-12-05T01:00:00Z");
assert.equal(todayIn("America/Sao_Paulo", noite), "2026-12-04");
assert.equal(todayIn(undefined, noite), "2026-12-04");
assert.equal(todayIn("UTC", noite), "2026-12-05");
assert.equal(todayIn("Fuso/Invalido", noite), "2026-12-04");
// C2: prazo gravado como meia-noite em fusos diferentes vira o mesmo dia
assert.equal(tsToDate(Date.UTC(2026, 11, 20, 3) / 1000), "2026-12-20"); // meia-noite em SP
assert.equal(tsToDate(Date.UTC(2026, 11, 20, 0) / 1000), "2026-12-20"); // meia-noite UTC
assert.equal(tsToDate(Date.UTC(2026, 11, 19, 15) / 1000), "2026-12-20"); // meia-noite UTC+9
assert.equal(tsToDate(0), "");
assert.equal(tsToDate(null), "");
console.log("C1-C2 ok: fuso horário e conversão de prazo");

console.log("\nTodos os testes passaram.");
