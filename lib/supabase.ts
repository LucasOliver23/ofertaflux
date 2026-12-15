// Cliente mínimo do Supabase via REST (PostgREST), só no servidor.
// Usa SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY do ambiente. A service role
// nunca vai para o navegador; as tabelas têm RLS ligado sem policy pública
// (ver supabase/schema.sql), então só este servidor lê/escreve.

export function supabaseConfigurado(): boolean {
  return Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY);
}

async function requisicao(caminho: string, init: RequestInit = {}): Promise<any> {
  const url = (process.env.SUPABASE_URL || "").replace(/\/$/, "");
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  let resp: Response;
  try {
    resp = await fetch(`${url}/rest/v1/${caminho}`, {
      ...init,
      headers: {
        apikey: chave,
        Authorization: `Bearer ${chave}`,
        "Content-Type": "application/json",
        ...(init.headers || {}),
      },
    });
  } catch {
    throw new Error("Não consegui falar com o Supabase. Confira SUPABASE_URL e se o projeto está ativo.");
  }
  const texto = await resp.text();
  let dados: any = null;
  try {
    dados = texto ? JSON.parse(texto) : null;
  } catch {
    dados = null;
  }
  if (!resp.ok) {
    const detalhe = dados?.message || dados?.hint || `HTTP ${resp.status}`;
    throw new Error(`Supabase recusou (${detalhe}). Confira se rodou supabase/schema.sql e se as variáveis estão certas.`);
  }
  return dados;
}

export async function listarLinhas<T>(tabela: string, filtro = ""): Promise<T[]> {
  const dados = await requisicao(`${tabela}?select=*${filtro}`);
  return Array.isArray(dados) ? dados : [];
}

export async function upsertLinhas(tabela: string, linhas: Record<string, unknown>[], conflito = "id"): Promise<void> {
  if (linhas.length === 0) return;
  await requisicao(`${tabela}?on_conflict=${conflito}`, {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(linhas),
  });
}

export async function atualizarLinha(tabela: string, id: string, campos: Record<string, unknown>): Promise<void> {
  await requisicao(`${tabela}?id=eq.${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify(campos),
  });
}

export async function apagarLinhas(tabela: string, filtro: string): Promise<void> {
  await requisicao(`${tabela}?${filtro}`, { method: "DELETE", headers: { Prefer: "return=minimal" } });
}
