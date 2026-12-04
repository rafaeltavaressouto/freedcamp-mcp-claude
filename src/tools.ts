import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { Freedcamp, FreedcampError, type Task } from "./freedcamp.js";

export interface Env {
  FREEDCAMP_API_KEY: string;
  FREEDCAMP_API_SECRET: string;
  MCP_TOKEN: string; // segredo que vai na URL do conector
  TIMEZONE?: string; // fuso para calcular "hoje" (padrão America/Sao_Paulo)
}

export const DEFAULT_TZ = "America/Sao_Paulo";

/** Data de hoje (AAAA-MM-DD) no fuso informado; fuso inválido cai no padrão. */
export function todayIn(timeZone?: string, now: Date = new Date()): string {
  const fmt = (tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  try { return fmt(timeZone || DEFAULT_TZ); } catch { return fmt(DEFAULT_TZ); }
}

const STATUS = ["Não iniciada", "Concluída", "Em progresso"]; // 0, 1, 2 na API
const STATUS_IN = { nao_iniciada: 0, concluida: 1, em_progresso: 2 } as const;
const PRIO = { nenhuma: 0, baixa: 1, media: 2, alta: 3 } as const;
const PRIO_NOME = ["nenhuma", "baixa", "média", "alta"];
const DEFAULT_LIST = "Task List"; // nome que o Freedcamp dá à lista padrão
const listName = (title: string) => (title === DEFAULT_LIST ? "Lista padrão" : title);

// 2. Data no formato AAAA-MM-DD e que exista no calendário (recusa 2026-02-31).
export function isRealDate(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}
const idSchema = z.string().regex(/^\d+$/, { message: "Id inválido: use só números (veja o id em status_projeto)." });
const prazoSchema = z
  .string()
  .refine(isRealDate, { message: "Data inválida: use AAAA-MM-DD com uma data que exista (ex.: 2026-12-20)." })
  .optional()
  .describe("AAAA-MM-DD");

const norm = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const fail = (t: string) => ({ content: [{ type: "text" as const, text: t }], isError: true });

type Project = { id: string; name: string; group: string; groupId?: string };
type User = { id: string; name: string; email: string };
type List = { id: string; title: string; description: string };

// Aceita id numérico, "Grupo / Projeto" ou parte do nome do grupo ou do projeto.
export function resolveProject(projects: Project[], query: string): Project {
  const q = norm(query);
  const byId = projects.find((p) => p.id === query.trim());
  if (byId) return byId;
  const exact = projects.filter((p) => norm(`${p.group} / ${p.name}`) === q || norm(p.name) === q);
  if (exact.length === 1) return exact[0];
  const partial = projects.filter((p) => norm(`${p.group} / ${p.name}`).includes(q));
  const found = exact.length > 1 ? exact : partial;
  if (found.length === 1) return found[0];
  if (!found.length) throw new FreedcampError(`Nenhum projeto encontrado para "${query}". Use listar_projetos.`);
  throw new FreedcampError(
    `"${query}" é ambíguo. Opções:\n` + found.map((p) => `- ${p.group} / ${p.name} (id ${p.id})`).join("\n"),
  );
}

// Aceita título exato, número da fase ("3" casa com "3. Documentação") ou parte do título.
// Se mais de uma fase casar no mesmo critério, devolve erro com as opções (com id) em vez de escolher sozinho.
export function resolveList(lists: List[], query: string): List {
  const q = norm(query);
  const titleOf = (x: List) => norm(x.title) + "|" + norm(listName(x.title));
  const tiers: ((x: List) => boolean)[] = [
    (x) => x.id === query.trim(),
    (x) => norm(x.title) === q || norm(listName(x.title)) === q,
    (x) => norm(x.title).startsWith(q + ".") || norm(x.title).startsWith(q + " "),
    (x) => titleOf(x).includes(q),
  ];
  for (const test of tiers) {
    const found = lists.filter(test);
    if (found.length === 1) return found[0];
    if (found.length > 1) {
      throw new FreedcampError(
        `Fase "${query}" é ambígua. Opções:\n` +
          found.map((x) => `- ${listName(x.title)} (id ${x.id})`).join("\n") +
          `\nInforme o id da fase.`,
      );
    }
  }
  throw new FreedcampError(
    `Fase "${query}" não encontrada. Fases: ${lists.map((x) => listName(x.title)).join("; ") || "nenhuma"}`,
  );
}

// Descreve a tarefa como a API devolveu, e avisa se algo enviado não foi aplicado.
function describeSaved(saved: Task, sent: { listId?: string; assigneeId?: string; dueDate?: string; priority?: number }) {
  const parts: string[] = [];
  const warn: string[] = [];
  if (sent.dueDate !== undefined) {
    if (saved.dueDate === sent.dueDate) parts.push(`prazo ${saved.dueDate}`);
    else warn.push(`o prazo enviado (${sent.dueDate}) não foi confirmado pelo Freedcamp${saved.dueDate ? `; ficou ${saved.dueDate}` : ""}`);
  }
  if (sent.priority !== undefined) {
    if (saved.priority === sent.priority) parts.push(`prioridade ${PRIO_NOME[saved.priority]}`);
    else warn.push(`a prioridade enviada (${PRIO_NOME[sent.priority]}) não foi confirmada; ficou ${PRIO_NOME[saved.priority] ?? saved.priority}`);
  }
  if (sent.assigneeId !== undefined && sent.assigneeId !== saved.assigneeId) {
    warn.push("o responsável enviado não foi confirmado pelo Freedcamp");
  }
  if (sent.listId !== undefined && saved.listId && sent.listId !== saved.listId) {
    warn.push("a tarefa não ficou na fase pedida");
  }
  return { parts, warn: warn.length ? `\nATENÇÃO: ${warn.join("; ")}. Confira no Freedcamp.` : "" };
}

function resolveUser(users: User[], query: string): User {
  const q = norm(query);
  const cand = users.filter((u) => norm(u.email) === q || norm(u.name).includes(q));
  if (cand.length === 1) return cand[0];
  throw new FreedcampError(
    cand.length
      ? `Responsável ambíguo: ${cand.map((u) => `${u.name} <${u.email}>`).join("; ")}`
      : `Usuário "${query}" não encontrado. Ele precisa ter sido convidado no Freedcamp.`,
  );
}

export function buildServer(env: Env, fetchImpl?: typeof fetch): McpServer {
  const fc = new Freedcamp({ apiKey: env.FREEDCAMP_API_KEY, apiSecret: env.FREEDCAMP_API_SECRET, fetchImpl });
  const server = new McpServer({ name: "freedcamp", version: "1.2.2" });

  const guard = async (fn: () => Promise<ReturnType<typeof text>>) => {
    try {
      return await fn();
    } catch (e) {
      return fail(e instanceof Error ? e.message : String(e));
    }
  };

  server.registerTool(
    "listar_projetos",
    {
      description: "Lista os grupos e projetos do Freedcamp com seus ids. Use para achar o projeto certo.",
      inputSchema: { filtro: z.string().optional().describe("Parte do nome do grupo ou projeto") },
      annotations: { readOnlyHint: true },
    },
    async ({ filtro }) =>
      guard(async () => {
        const { projects } = await fc.session();
        const ps = filtro ? projects.filter((p) => norm(`${p.group} / ${p.name}`).includes(norm(filtro))) : projects;
        if (!ps.length) return text(filtro ? `Nada encontrado para "${filtro}".` : "Nenhum projeto.");
        const byGroup = new Map<string, Project[]>();
        for (const p of ps) byGroup.set(p.group, [...(byGroup.get(p.group) ?? []), p]);
        return text(
          [...byGroup].map(([g, xs]) => `${g}\n` + xs.map((p) => `  - ${p.name} (id ${p.id})`).join("\n")).join("\n"),
        );
      }),
  );

  server.registerTool(
    "criar_projeto",
    {
      description:
        "Cria um projeto num grupo (o grupo é criado se não existir). Opcionalmente copia as fases (listas) e tarefas " +
        "de outro projeto usado como modelo, sem responsáveis nem prazos. Não convida ninguém.",
      inputSchema: {
        grupo: z.string().min(1).describe("Nome do grupo, normalmente o cliente. Ex.: Metalúrgica Silva"),
        nome: z.string().min(1).describe("Nome do projeto. Ex.: Implantação ISO 9001"),
        descricao: z.string().optional(),
        modelo: z.string().optional().describe("Id ou nome de um projeto existente para copiar fases e tarefas"),
      },
    },
    async ({ grupo, nome, descricao, modelo }) =>
      guard(async () => {
        const { projects } = await fc.session();
        const dup = projects.find((p) => norm(p.group) === norm(grupo) && norm(p.name) === norm(nome));
        if (dup) throw new FreedcampError(`Já existe "${dup.group} / ${dup.name}" (id ${dup.id}). Nada foi criado.`);
        const existingGroup = projects.find((p) => norm(p.group) === norm(grupo) && p.groupId);
        const model = modelo ? resolveProject(projects, modelo) : undefined;
        const [mLists, mTasks] = model ? await Promise.all([fc.lists(model.id), fc.tasks(model.id)]) : [[], []];

        const projectId = await fc.createProject(
          nome,
          existingGroup ? { groupId: existingGroup.groupId } : { groupName: grupo },
          descricao,
        );
        const listMap = new Map<string, string>();
        for (const l of mLists) listMap.set(l.id, await fc.createList(projectId, l.title, l.description));
        for (const t of mTasks) {
          await fc.createTask({ projectId, listId: listMap.get(t.listId), title: t.title, description: t.description, priority: t.priority });
        }
        return text(
          `Criado: ${grupo} / ${nome} (id ${projectId})${existingGroup ? " no grupo já existente" : " em grupo novo"}.` +
            (model ? ` Copiadas ${listMap.size} fases e ${mTasks.length} tarefas de "${model.group} / ${model.name}".` : "") +
            ` Convites de usuários são feitos pelo Freedcamp.`,
        );
      }),
  );

  server.registerTool(
    "status_projeto",
    {
      description: "Mostra as fases de um projeto com as tarefas, status, responsável e prazo, e destaca as atrasadas.",
      inputSchema: {
        projeto: z.string().min(1).describe("Id, nome do projeto ou nome do grupo"),
        so_pendentes: z.boolean().optional().describe("true para esconder tarefas concluídas"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ projeto, so_pendentes }) =>
      guard(async () => {
        const { projects } = await fc.session();
        const p = resolveProject(projects, projeto);
        const [lists, tasks] = await Promise.all([fc.lists(p.id), fc.tasks(p.id)]);
        const today = todayIn(env.TIMEZONE);
        const done = tasks.filter((t) => t.status === 1).length;
        let late = 0;
        const lines = [`${p.group} / ${p.name}: ${done}/${tasks.length} tarefas concluídas`];
        const known = new Set(lists.map((l) => l.id));
        for (const l of [...lists, { id: "", title: "Sem fase", description: "" }]) {
          const ts = tasks.filter((t) => (l.id ? t.listId === l.id : !known.has(t.listId)));
          const shown = so_pendentes ? ts.filter((t) => t.status !== 1) : ts;
          if (!shown.length && (l.id === "" || so_pendentes)) continue;
          lines.push(`\n${listName(l.title)}`);
          if (!shown.length) lines.push("  (sem tarefas)");
          for (const t of shown) {
            const atrasada = t.status !== 1 && t.dueDate && t.dueDate < today;
            if (atrasada) late++;
            const extra = [
              t.assignee ? `resp. ${t.assignee}` : "sem responsável",
              t.dueDate ? `prazo ${t.dueDate}` : "sem prazo",
              t.priority > 0 && `prioridade ${PRIO_NOME[t.priority] ?? t.priority}`,
              atrasada && "ATRASADA",
            ]
              .filter(Boolean)
              .join(", ");
            lines.push(`  - [${STATUS[t.status] ?? t.status}] ${t.title} (id ${t.id})${extra ? " — " + extra : ""}`);
          }
        }
        lines.splice(1, 0, `Atrasadas: ${late}`);
        return text(lines.join("\n"));
      }),
  );

  server.registerTool(
    "criar_fase",
    {
      description: "Cria uma fase (lista de tarefas) num projeto.",
      inputSchema: {
        projeto: z.string().min(1).describe("Id, nome do projeto ou nome do grupo"),
        titulo: z.string().min(1).describe("Ex.: 7. Manutenção"),
        descricao: z.string().optional(),
      },
    },
    async ({ projeto, titulo, descricao }) =>
      guard(async () => {
        const { projects } = await fc.session();
        const p = resolveProject(projects, projeto);
        const lists = await fc.lists(p.id);
        const dup = lists.find((l) => norm(l.title) === norm(titulo));
        if (dup) throw new FreedcampError(`Já existe a fase "${listName(dup.title)}" (id ${dup.id}) em ${p.group} / ${p.name}. Nada foi criado.`);
        const id = await fc.createList(p.id, titulo, descricao);
        return text(`Fase "${titulo}" criada em ${p.group} / ${p.name} (id ${id})` + (descricao ? `, com descrição.` : `, sem descrição.`));
      }),
  );

  server.registerTool(
    "criar_tarefa",
    {
      description: "Cria uma tarefa num projeto, opcionalmente numa fase, com responsável, prazo e prioridade.",
      inputSchema: {
        projeto: z.string().min(1).describe("Id, nome do projeto ou nome do grupo"),
        titulo: z.string().min(1),
        fase: z.string().optional().describe("Nome ou número da fase. Ex.: 'Documentação' ou '3'"),
        descricao: z.string().optional(),
        responsavel: z.string().optional().describe("Nome ou e-mail de um usuário do Freedcamp"),
        prazo: prazoSchema,
        prioridade: z.enum(["nenhuma", "baixa", "media", "alta"]).optional(),
      },
    },
    async ({ projeto, titulo, fase, descricao, responsavel, prazo, prioridade }) =>
      guard(async () => {
        const { projects, users } = await fc.session();
        const p = resolveProject(projects, projeto);
        const l = fase ? resolveList(await fc.lists(p.id), fase) : undefined;
        const u = responsavel ? resolveUser(users, responsavel) : undefined;
        const priority = PRIO[prioridade ?? "nenhuma"];
        const t = await fc.createTask({
          projectId: p.id, listId: l?.id, title: titulo, description: descricao,
          assignedToId: u?.id, dueDate: prazo, priority,
        });
        const { parts, warn } = describeSaved(t, {
          listId: l?.id, assigneeId: u?.id, dueDate: prazo, priority: prioridade ? priority : undefined,
        });
        return text(
          `Tarefa criada (id ${t.id}) em ${p.group} / ${p.name}` +
            `, fase "${l ? listName(l.title) : "Lista padrão"}"` +
            `, ${u ? `resp. ${u.name}` : "sem responsável"}` +
            (parts.length ? `, ${parts.join(", ")}` : "") +
            (prazo ? "" : ", sem prazo") +
            (descricao ? ", com descrição" : "") + "." +
            warn + (t.url ? `\n${t.url}` : ""),
        );
      }),
  );

  server.registerTool(
    "atualizar_tarefa",
    {
      description: "Altera status, título, responsável, prazo ou prioridade de uma tarefa (id vem de status_projeto).",
      inputSchema: {
        tarefa_id: idSchema,
        status: z.enum(["nao_iniciada", "em_progresso", "concluida"]).optional(),
        titulo: z.string().optional(),
        responsavel: z.string().optional().describe("Nome ou e-mail; 'ninguem' para tirar o responsável"),
        prazo: prazoSchema,
        prioridade: z.enum(["nenhuma", "baixa", "media", "alta"]).optional(),
      },
    },
    async ({ tarefa_id, status, titulo, responsavel, prazo, prioridade }) =>
      guard(async () => {
        let assigned: string | undefined;
        let respNome = "";
        if (responsavel) {
          if (norm(responsavel) === "ninguem") assigned = "0";
          else {
            const u = resolveUser((await fc.session()).users, responsavel);
            assigned = u.id;
            respNome = u.name;
          }
        }
        const fields = {
          status: status ? STATUS_IN[status] : undefined,
          title: titulo,
          assigned_to_id: assigned,
          due_date: prazo,
          priority: prioridade ? PRIO[prioridade] : undefined,
        };
        if (Object.values(fields).every((v) => v === undefined)) throw new FreedcampError("Nada para alterar.");
        const saved = await fc.updateTask(tarefa_id, fields);
        const { warn } = describeSaved(saved, {
          assigneeId: assigned, dueDate: prazo, priority: prioridade ? PRIO[prioridade] : undefined,
        });
        const changes = [
          status && `status ${STATUS[STATUS_IN[status]]}`, titulo && `título "${titulo}"`,
          responsavel && (respNome ? `resp. ${respNome}` : "sem responsável"), prazo && `prazo ${prazo}`,
          prioridade && `prioridade ${PRIO_NOME[PRIO[prioridade]]}`,
        ].filter(Boolean);
        return text(`Tarefa ${tarefa_id} atualizada: ${changes.join(", ")}.${warn}`);
      }),
  );

  server.registerTool(
    "comentar",
    {
      description: "Adiciona um comentário numa tarefa (id vem de status_projeto). Quem acompanha a tarefa é notificado.",
      inputSchema: {
        tarefa_id: idSchema.describe("Id numérico da tarefa"),
        texto: z.string().trim().min(1, { message: "O comentário não pode ficar vazio." }).describe("Texto do comentário (aceita HTML simples)"),
      },
    },
    async ({ tarefa_id, texto }) =>
      guard(async () => {
        const c = await fc.comment(tarefa_id, texto);
        return text(`Comentário publicado na tarefa ${tarefa_id}${c.url ? `\n${c.url}` : ""}`);
      }),
  );

  return server;
}
