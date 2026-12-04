// Cliente mínimo da API pública do Freedcamp (https://freedcamp.com/api/v1/).
// Autenticação com chave "secured": api_key + timestamp + hash,
// onde hash = HMAC-SHA1(api_secret, api_key + timestamp) em hexadecimal.
// O secret nunca sai do servidor; só o hash vai na requisição.

export const APP_TASKS = 2; // id do app "Tarefas" no Freedcamp

export interface FreedcampConfig {
  apiKey: string;
  apiSecret: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

type Json = Record<string, any>;

async function hmacSha1Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export class FreedcampError extends Error {}

export class Freedcamp {
  private base: string;
  private f: typeof fetch;

  constructor(private cfg: FreedcampConfig) {
    this.base = (cfg.baseUrl ?? "https://freedcamp.com/api/v1").replace(/\/$/, "");
    this.f = cfg.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private async authParams(): Promise<Record<string, string>> {
    const ts = String(Math.floor(Date.now() / 1000));
    const hash = await hmacSha1Hex(this.cfg.apiSecret, this.cfg.apiKey + ts);
    return { api_key: this.cfg.apiKey, timestamp: ts, hash };
  }

  async request(method: "GET" | "POST", path: string, params: Json = {}, body?: Json): Promise<Json> {
    const url = new URL(this.base + path);
    const auth = await this.authParams();
    for (const [k, v] of Object.entries({ ...params, ...auth })) {
      if (v === undefined || v === null) continue;
      if (Array.isArray(v)) v.forEach((x) => url.searchParams.append(`${k}[]`, String(x)));
      else url.searchParams.set(k, String(v));
    }
    const res = await this.f(url.toString(), {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    let payload: Json;
    try {
      payload = (await res.json()) as Json;
    } catch {
      throw new FreedcampError(`Freedcamp respondeu HTTP ${res.status} sem JSON.`);
    }
    const code = Number(payload.http_code ?? res.status);
    if (!res.ok || code >= 400) throw new FreedcampError(apiErrorMessage(code, payload.msg));
    return (payload.data ?? {}) as Json;
  }

  // ---------- leituras ----------

  async session() {
    const d = await this.request("GET", "/sessions/current");
    const projects = asArray(d.projects).map((p) => ({
      id: String(p.id ?? p.project_id),
      name: String(p.project_name ?? p.name ?? ""),
      group: String(p.group_name ?? ""),
      groupId: p.group_id != null ? String(p.group_id) : undefined,
    }));
    const users = asArray(d.users).map((u) => ({
      id: String(u.user_id ?? u.id),
      name: String(u.full_name ?? [u.first_name, u.last_name].filter(Boolean).join(" ")),
      email: String(u.email ?? ""),
    }));
    return { projects, users };
  }

  async lists(projectId: string) {
    const d = await this.request("GET", `/lists/${APP_TASKS}`, { project_id: projectId });
    return asArray(d.lists).map((l) => ({
      id: String(l.id),
      title: String(l.title ?? l.name ?? ""),
      description: String(l.description ?? ""),
      order: Number(l.order ?? 0),
    })).sort((a, b) => a.order - b.order);
  }

  async tasks(projectId: string) {
    const out: Json[] = [];
    for (let offset = 0; ; offset += 200) {
      const d = await this.request("GET", "/tasks/", { project_id: projectId, limit: 200, offset });
      out.push(...asArray(d.tasks));
      if (!d.meta?.has_more) break;
    }
    return out.map(mapTask);
  }

  // ---------- escritas ----------

  // Se groupId vier preenchido, usa o grupo existente; senão cria um grupo novo com groupName.
  async createProject(name: string, group: { groupId?: string; groupName?: string }, description = "") {
    const d = await this.request("POST", "/projects", {}, {
      project_name: name,
      project_description: description,
      ...(group.groupId ? { group_id: group.groupId } : { group_name: group.groupName }),
    });
    const p = asArray(d.projects)[0] ?? d;
    const id = p.id ?? p.project_id;
    if (!id) throw new FreedcampError("Projeto criado, mas a API não devolveu o id.");
    return String(id);
  }

  async createList(projectId: string, title: string, description = "") {
    const d = await this.request("POST", `/lists/${APP_TASKS}`, {}, {
      project_id: projectId,
      title,
      description,
    });
    const l = asArray(d.lists)[0] ?? d;
    return String(l.id);
  }

  async createTask(t: {
    projectId: string;
    listId?: string;
    title: string;
    description?: string;
    assignedToId?: string;
    dueDate?: string;
    priority?: number;
  }) {
    const d = await this.request("POST", "/tasks", {}, {
      project_id: t.projectId,
      task_group_id: t.listId, // nome oficial do campo da fase
      list_id: t.listId,
      title: t.title,
      description: t.description ?? "",
      assigned_to_id: t.assignedToId ?? "0",
      due_date: t.dueDate,
      priority: t.priority ?? 0,
    });
    const task = asArray(d.tasks)[0] ?? d;
    return { ...mapTask(task), url: task.url ? String(task.url) : undefined };
  }

  // Edição: POST /tasks/<id> só com os campos que mudam.
  async updateTask(taskId: string, fields: Json) {
    const body = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined));
    const d = await this.request("POST", `/tasks/${taskId}`, {}, body);
    const task = asArray(d.tasks)[0] ?? d;
    return { ...mapTask({ id: taskId, ...task }), url: task.url ? String(task.url) : undefined };
  }

  async comment(taskId: string, text: string) {
    const d = await this.request("POST", "/comments", {}, {
      item_id: taskId,
      app_id: APP_TASKS,
      description: text,
    });
    const c = asArray(d.comments)[0] ?? d;
    return { id: String(c.id ?? ""), url: c.url ? String(c.url) : undefined };
  }
}

export type Task = ReturnType<typeof mapTask>;

// Converte a tarefa da API. Na leitura o prazo vem em due_ts (segundos desde 1970);
// due_date só existe na gravação. Mantemos due_date como alternativa.
export function mapTask(t: Json) {
  const assigneeId = String(t.assigned_to_id ?? "0");
  return {
    id: String(t.id),
    title: String(t.title ?? ""),
    description: String(t.description ?? ""),
    status: Number(t.status ?? 0),
    listId: String(t.task_group_id ?? t.list_id ?? ""),
    // id 0 = ninguém; -1 = todos. A API escreve "Unassigned" nesses casos.
    assignee: assigneeId === "0" ? "" : assigneeId === "-1" ? "Todos" : String(t.assigned_to_fullname ?? t.assigned_to_name ?? ""),
    assigneeId,
    dueDate: tsToDate(t.due_ts) || (t.due_date ? String(t.due_date).slice(0, 10) : ""),
    priority: Number(t.priority ?? 0),
  };
}

export function tsToDate(ts: unknown): string {
  const n = Number(ts);
  if (!ts || !Number.isFinite(n) || n <= 0) return "";
  // O Freedcamp grava o prazo como um instante do dia (meia-noite em algum fuso).
  // Somar 12h leva qualquer fuso entre UTC-12 e UTC+11 para o mesmo dia em UTC.
  return new Date((n + 12 * 3600) * 1000).toISOString().slice(0, 10);
}

// Mensagens da API traduzidas e com orientação do que fazer.
export function apiErrorMessage(code: number, msg?: string): string {
  const base: Record<number, string> = {
    400: "Pedido recusado pelo Freedcamp: algum dado está inválido.",
    401: "Freedcamp recusou a autenticação. Confira a API key e o secret cadastrados na Cloudflare.",
    403: "Sem permissão no Freedcamp para fazer isso neste projeto.",
    404: "Item não encontrado no Freedcamp: ele pode ter sido excluído ou movido, ou você não tem acesso. Confira o id com status_projeto.",
    429: "Limite de requisições do Freedcamp atingido. Espere um minuto e tente de novo.",
  };
  const text = base[code] ?? (code >= 500 ? "Freedcamp fora do ar ou com erro interno. Tente de novo em alguns minutos." : "Erro no Freedcamp.");
  return `${text} (HTTP ${code}${msg ? `, detalhe: ${msg}` : ""})`;
}

function asArray(x: unknown): Json[] {
  if (Array.isArray(x)) return x as Json[];
  if (x && typeof x === "object") return Object.values(x as Json) as Json[];
  return [];
}
