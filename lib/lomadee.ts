// Lomadee Affiliate API (oficial), só no servidor.
// Auth por header x-api-key com a chave do dono em LOMADEE_API_KEY.
// Sem a chave, nada é inventado: o radar registra o aviso e segue.

import { parseLomadeeProdutosDetalhado, parseLomadeeShortener, type ParseLomadee } from "./automacao";

const BASE = "https://api.lomadee.com.br";

export function lomadeeConfigurada(): boolean {
  return Boolean(process.env.LOMADEE_API_KEY);
}

/** Erro com status HTTP para o radar traduzir em aviso claro sem derrubar a rodada. */
export class LomadeeErro extends Error {
  status: number;
  constructor(status: number, mensagem: string) {
    super(mensagem);
    this.status = status;
  }
}

export function avisoLomadee(status: number): string {
  if (status === 401) return "chave inválida ou expirada — confira LOMADEE_API_KEY na Vercel";
  if (status === 403) return "chave sem escopo — crie a chave com products:read + shortener:write + brands:read + channels:read";
  if (status === 429) return "limite de requisições atingido (products: 10/min) — tenta de novo na próxima rodada";
  if (status === 503) return "Lomadee indisponível no momento (503)";
  return `Lomadee recusou (HTTP ${status})`;
}

async function chamar(caminho: string, init?: RequestInit): Promise<unknown> {
  const chave = process.env.LOMADEE_API_KEY || "";
  let resp: Response;
  try {
    resp = await fetch(`${BASE}${caminho}`, {
      ...init,
      headers: {
        Accept: "application/json",
        "x-api-key": chave,
        ...(init?.body ? { "Content-Type": "application/json" } : {}),
      },
    });
  } catch {
    throw new LomadeeErro(0, "não consegui falar com a API da Lomadee");
  }
  const dados = await resp.json().catch(() => null);
  if (!resp.ok) throw new LomadeeErro(resp.status, avisoLomadee(resp.status));
  return dados;
}

/** Busca produtos disponíveis por termo (escopo products:read, 10 req/min). */
export async function buscarProdutosLomadee(termo: string, limite = 10): Promise<ParseLomadee> {
  const params = new URLSearchParams({
    search: termo,
    limit: String(Math.min(Math.max(limite, 1), 100)),
    isAvailable: "true",
  });
  const dados = await chamar(`/affiliate/products?${params.toString()}`);
  return parseLomadeeProdutosDetalhado(dados);
}

/**
 * Gera o link curto de afiliado do dono (escopo shortener:write).
 * Body estrito: campo desconhecido retorna 400, então só os documentados.
 * Retorna null quando nenhum canal devolve shortUrl — nunca inventa link.
 */
export async function encurtarLomadee(organizationId: string, url: string): Promise<string | null> {
  const dados = await chamar("/affiliate/shortener/url", {
    method: "POST",
    body: JSON.stringify({ organizationId, type: "Custom", url }),
  });
  return parseLomadeeShortener(dados);
}
