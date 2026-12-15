// Persistência na nuvem (Supabase) do OfertaFlux.
// Cada registro guarda o objeto inteiro em `dados` (jsonb) + colunas de
// consulta (status, horario, chave_dedupe). Simples de manter e sem perder
// campo quando a tela evolui. Schema em supabase/schema.sql.

import { chaveDedupe } from "./automacao";
import { apagarLinhas, atualizarLinha, listarLinhas, upsertLinhas } from "./supabase";
import { AUTOMACAO_PADRAO, type Configuracoes, type Envio, type Grupo, type Oferta } from "./types";

interface LinhaDados<T> {
  id: string;
  dados: T;
}

export const CONFIG_PADRAO: Configuracoes = {
  amazonTag: "",
  cupomNominal: "",
  idsAfiliado: {},
  intervaloMinutos: 30,
  pausaInicio: "23:00",
  pausaFim: "07:00",
  automacao: { ...AUTOMACAO_PADRAO },
};

export function normalizarConfig(config: Partial<Configuracoes> | null | undefined): Configuracoes {
  const automacao = { ...AUTOMACAO_PADRAO, ...((config || {}).automacao || {}) };
  // Config antiga (antes da Etapa 3.3) não tem precoMinAuto: o padrão de
  // R$ 20 entra pelo AUTOMACAO_PADRAO. Valor inválido volta ao padrão;
  // 0 é escolha válida do dono (sem mínimo).
  if (typeof automacao.precoMinAuto !== "number" || !Number.isFinite(automacao.precoMinAuto) || automacao.precoMinAuto < 0) {
    automacao.precoMinAuto = AUTOMACAO_PADRAO.precoMinAuto;
  }
  return {
    ...CONFIG_PADRAO,
    ...(config || {}),
    automacao,
  };
}

export async function carregarGrupos(): Promise<Grupo[]> {
  const linhas = await listarLinhas<LinhaDados<Grupo>>("grupos");
  return linhas.map((l) => l.dados).filter(Boolean);
}

export async function salvarGrupos(grupos: Grupo[]): Promise<void> {
  await upsertLinhas("grupos", grupos.map((g) => ({ id: g.id, dados: g, atualizado_em: new Date().toISOString() })));
  // Remove da nuvem grupos que o dono excluiu no painel.
  const existentes = await listarLinhas<{ id: string }>("grupos", "&select=id");
  const manter = new Set(grupos.map((g) => g.id));
  for (const linha of existentes) {
    if (!manter.has(linha.id)) await apagarLinhas("grupos", `id=eq.${encodeURIComponent(linha.id)}`);
  }
}

export async function carregarConfig(): Promise<Configuracoes> {
  const linhas = await listarLinhas<LinhaDados<Configuracoes>>("config_automacao", "&id=eq.principal");
  return normalizarConfig(linhas[0]?.dados);
}

export async function salvarConfig(config: Configuracoes): Promise<void> {
  await upsertLinhas("config_automacao", [
    { id: "principal", dados: normalizarConfig(config), atualizado_em: new Date().toISOString() },
  ]);
}

export async function carregarOfertas(): Promise<Oferta[]> {
  const linhas = await listarLinhas<LinhaDados<Oferta>>("ofertas", "&order=criada_em.desc&limit=500");
  return linhas.map((l) => l.dados).filter(Boolean);
}

export async function salvarOfertas(ofertas: Oferta[]): Promise<void> {
  await upsertLinhas(
    "ofertas",
    ofertas.map((o) => ({
      id: o.id,
      chave_dedupe: chaveDedupe(o),
      status: o.status,
      dados: o,
      criada_em: o.criadaEm,
      atualizado_em: new Date().toISOString(),
    })),
  );
}

export async function salvarEnvios(envios: Envio[]): Promise<void> {
  await upsertLinhas(
    "envios",
    envios.map((e) => ({
      id: e.id,
      oferta_id: e.ofertaId,
      grupo_id: e.grupoId,
      status: e.status,
      horario: e.horario,
      dados: e,
      atualizado_em: new Date().toISOString(),
    })),
  );
}

export async function carregarEnviosVencidos(agora = new Date()): Promise<Envio[]> {
  const linhas = await listarLinhas<LinhaDados<Envio>>(
    "envios",
    `&status=eq.agendado&horario=lte.${encodeURIComponent(agora.toISOString())}&order=horario.asc&limit=50`,
  );
  return linhas.map((l) => l.dados).filter(Boolean);
}

export async function marcarEnvio(envio: Envio): Promise<void> {
  await atualizarLinha("envios", envio.id, {
    status: envio.status,
    dados: envio,
    atualizado_em: new Date().toISOString(),
  });
}

export interface Execucao {
  id: string;
  tipo: string;
  resumo: Record<string, unknown>;
  criadaEm: string;
}

export async function registrarExecucao(tipo: string, resumo: Record<string, unknown>): Promise<void> {
  try {
    await upsertLinhas("execucoes", [
      { id: `${tipo}-${Date.now()}`, tipo, resumo, criada_em: new Date().toISOString() },
    ]);
  } catch {
    // Registro de execução é apoio; não pode derrubar o radar/despacho.
  }
}

export async function ultimaExecucao(): Promise<Execucao | null> {
  const linhas = await listarLinhas<any>("execucoes", "&order=criada_em.desc&limit=1");
  const l = linhas[0];
  if (!l) return null;
  return { id: l.id, tipo: l.tipo, resumo: l.resumo || {}, criadaEm: l.criada_em };
}
