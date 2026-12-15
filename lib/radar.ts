// Motor 24h do OfertaFlux: radar de ofertas + despachante de envios.
// Roda no servidor (cron), lê grupos/config do Supabase e nunca envia
// oferta sem link de afiliado válido. Mercado Livre entra só como
// descoberta (pendente de conversão manual); Shopee entra já com
// offerLink de afiliado quando a Open API estiver liberada.

import {
  avaliarAutoAprovacao,
  chaveDedupe,
  filtrarNovas,
  parseMercadoLivreBusca,
  parseShopeeProductOffer,
  planejarEnvios,
  termosDoRadar,
} from "./automacao";
import {
  carregarConfig,
  carregarEnviosVencidos,
  carregarGrupos,
  carregarOfertas,
  marcarEnvio,
  registrarExecucao,
  salvarEnvios,
  salvarOfertas,
} from "./nuvem";
import { rotear } from "./regras";
import { queryProductOffer, shopeeConfigurada, shopeeGraphql } from "./shopee";
import { enviarTelegram } from "./telegram";
import type { Oferta } from "./types";

export interface ResumoRadar {
  termos: string[];
  encontradas: number;
  novas: number;
  autoAprovadas: number;
  enviosAgendados: number;
  pendentesConversao: number;
  avisos: string[];
}

async function buscarShopee(termos: string[], avisos: string[]): Promise<Oferta[]> {
  if (!shopeeConfigurada()) {
    avisos.push("Shopee fora do radar: Open API ainda não liberada/configurada (SHOPEE_APP_ID/SECRET).");
    return [];
  }
  const ofertas: Oferta[] = [];
  for (const termo of termos) {
    try {
      const dados = await shopeeGraphql(queryProductOffer(termo, 10));
      ofertas.push(...parseShopeeProductOffer(dados));
    } catch (e) {
      avisos.push(`Shopee "${termo}": ${e instanceof Error ? e.message : "erro desconhecido"}`);
    }
  }
  return ofertas;
}

async function buscarMercadoLivre(termos: string[], avisos: string[]): Promise<Oferta[]> {
  const ofertas: Oferta[] = [];
  for (const termo of termos) {
    try {
      const url = `https://api.mercadolibre.com/sites/MLB/search?q=${encodeURIComponent(termo)}&limit=10`;
      const resp = await fetch(url, { headers: { Accept: "application/json" } });
      if (!resp.ok) {
        avisos.push(
          `Mercado Livre "${termo}": busca pública recusou (HTTP ${resp.status}). Descoberta automática indisponível agora; conversão continua manual.`,
        );
        continue;
      }
      ofertas.push(...parseMercadoLivreBusca(await resp.json().catch(() => null)));
    } catch {
      avisos.push(`Mercado Livre "${termo}": não consegui falar com a busca pública.`);
    }
  }
  return ofertas;
}

export async function executarRadar(): Promise<ResumoRadar> {
  const [grupos, config, existentes] = await Promise.all([carregarGrupos(), carregarConfig(), carregarOfertas()]);
  const automacao = config.automacao;
  const avisos: string[] = [];
  if (grupos.filter((g) => g.ativo && g.destino.trim()).length === 0) {
    avisos.push("Nenhum grupo ativo com destino na nuvem. Sincronize os grupos na tela Automação 24h.");
  }
  const termos = termosDoRadar(grupos, automacao);

  const candidatas: Oferta[] = [];
  if (automacao.radarShopee) candidatas.push(...(await buscarShopee(termos, avisos)));
  if (automacao.radarMercadoLivre) candidatas.push(...(await buscarMercadoLivre(termos, avisos)));
  avisos.push("Amazon: sem radar automático (sem fonte oficial de ofertas); conversão por tag continua manual na fila.");

  // Só entra o que passa no filtro de pelo menos um grupo ativo.
  const relevantes = candidatas.filter((o) => rotear(o, grupos).destinos.length > 0);
  const chaves = new Set(existentes.map(chaveDedupe));
  const novas = filtrarNovas(relevantes, chaves);

  let autoAprovadas = 0;
  let enviosAgendados = 0;
  const paraSalvar: Oferta[] = [];
  for (const oferta of novas) {
    const avaliacao = avaliarAutoAprovacao(oferta, automacao);
    if (avaliacao.aprova) {
      const envios = planejarEnvios(oferta, grupos, config);
      if (envios.length > 0) {
        oferta.status = "aprovada";
        await salvarEnvios(envios);
        enviosAgendados += envios.length;
        autoAprovadas++;
      }
    }
    paraSalvar.push(oferta);
  }
  if (paraSalvar.length > 0) await salvarOfertas(paraSalvar);

  const resumo: ResumoRadar = {
    termos,
    encontradas: candidatas.length,
    novas: novas.length,
    autoAprovadas,
    enviosAgendados,
    pendentesConversao: novas.filter((o) => !o.linkAfiliado).length,
    avisos,
  };
  await registrarExecucao("radar", { ...resumo });
  return resumo;
}

export interface ResumoDespacho {
  vencidos: number;
  enviados: number;
  erros: { grupo: string; erro: string }[];
}

export async function executarDespacho(): Promise<ResumoDespacho> {
  const vencidos = await carregarEnviosVencidos();
  let enviados = 0;
  const erros: { grupo: string; erro: string }[] = [];
  for (const envio of vencidos) {
    if (envio.canal !== "telegram") {
      envio.status = "erro";
      envio.erro = "Despacho automático 24h é só Telegram nesta etapa; WhatsApp continua manual no painel.";
      erros.push({ grupo: envio.grupoNome, erro: envio.erro });
      await marcarEnvio(envio);
      continue;
    }
    const r = await enviarTelegram(envio.destino, envio.mensagem, envio.imagem);
    if (r.ok) {
      envio.status = "enviado";
      envio.erro = "";
      enviados++;
    } else {
      envio.status = "erro";
      envio.erro = r.erro || "Erro desconhecido no envio.";
      erros.push({ grupo: envio.grupoNome, erro: envio.erro });
    }
    await marcarEnvio(envio);
  }
  const resumo: ResumoDespacho = { vencidos: vencidos.length, enviados, erros };
  await registrarExecucao("despachar", { ...resumo });
  return resumo;
}
