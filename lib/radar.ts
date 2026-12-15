// Motor 24h do OfertaFlux: radar de ofertas + despachante de envios.
// Roda no servidor (cron), lê grupos/config do Supabase e nunca envia
// oferta sem link de afiliado válido. Lomadee busca produto e gera o link
// curto de afiliado pela API oficial; Mercado Livre entra só como
// descoberta (pendente de conversão manual); Shopee entra já com
// offerLink de afiliado quando a Open API estiver liberada.

import {
  avaliarAutoAprovacao,
  avisosMotivosFila,
  chaveDedupe,
  filtrarNovas,
  motivoResumido,
  ordenarPorDesconto,
  parseMercadoLivreBusca,
  parseShopeeProductOffer,
  planejarEnvios,
  reavaliarFilaExistente,
  termosDoRadar,
  type CandidataLomadee,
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
import {
  avisoLomadee,
  buscarProdutosLomadee,
  encurtarLomadee,
  LomadeeErro,
  lomadeeConfigurada,
} from "./lomadee";
import { rotear } from "./regras";
import { queryProductOffer, shopeeConfigurada, shopeeGraphql } from "./shopee";
import { enviarTelegram } from "./telegram";
import type { Oferta } from "./types";

export interface ResumoRadar {
  termos: string[];
  encontradas: number;
  novas: number;
  autoAprovadas: number;
  /** Ofertas que já estavam na fila e foram aprovadas nesta rodada. */
  reavaliadasAprovadas: number;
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

/** Limites da Lomadee: products aceita 10 req/min por chave. */
const MAX_TERMOS_LOMADEE = 8;
const MAX_CONVERSOES_LOMADEE = 20;

async function buscarLomadee(termos: string[], avisos: string[]): Promise<CandidataLomadee[]> {
  if (!lomadeeConfigurada()) {
    avisos.push("Lomadee fora do radar: falta LOMADEE_API_KEY no servidor (crie a chave em Lomadee > Credenciais de API e cadastre na Vercel).");
    return [];
  }
  const candidatas: CandidataLomadee[] = [];
  let bloqueadasForaNicho = 0;
  for (const termo of termos.slice(0, MAX_TERMOS_LOMADEE)) {
    try {
      const resultado = await buscarProdutosLomadee(termo, 10);
      candidatas.push(...resultado.candidatas);
      bloqueadasForaNicho += resultado.bloqueadasForaNicho;
    } catch (e) {
      const status = e instanceof LomadeeErro ? e.status : 0;
      avisos.push(`Lomadee "${termo}": ${e instanceof Error ? e.message : avisoLomadee(status)}`);
      // Chave inválida/sem escopo/limite: insistir nos outros termos só piora.
      if (status === 401 || status === 403 || status === 429) break;
    }
  }
  if (bloqueadasForaNicho > 0) {
    avisos.push(
      `Lomadee: ${bloqueadasForaNicho} produto(s) fora de nicho (livro/ebook/revista/curso) não entraram na fila.`,
    );
  }
  return candidatas;
}

/**
 * Converte candidatas Lomadee já filtradas (relevantes + novas) pelo
 * encurtador oficial. Sem shortUrl, a oferta NÃO entra na fila — assim a
 * próxima rodada tenta de novo em vez de travar no dedupe sem link.
 */
async function converterLomadee(candidatas: CandidataLomadee[], avisos: string[]): Promise<Oferta[]> {
  const convertidas: Oferta[] = [];
  let semLink = 0;
  for (const candidata of candidatas.slice(0, MAX_CONVERSOES_LOMADEE)) {
    try {
      const link = await encurtarLomadee(candidata.organizationId, candidata.oferta.linkOriginal);
      if (!link) {
        semLink++;
        continue;
      }
      candidata.oferta.linkAfiliado = link;
      candidata.oferta.conversao = "convertido";
      const notaLink = candidata.loja
        ? `Link de afiliado gerado pela Lomadee (loja ${candidata.loja}).`
        : "Link de afiliado gerado pela Lomadee.";
      // Preserva o aviso de preço suspeito do parser: converter o link não
      // torna o preço confiável.
      candidata.oferta.conversaoNota = candidata.oferta.suspeito
        ? `${candidata.oferta.conversaoNota} ${notaLink}`
        : notaLink;
      convertidas.push(candidata.oferta);
    } catch (e) {
      const status = e instanceof LomadeeErro ? e.status : 0;
      avisos.push(`Lomadee encurtador: ${e instanceof Error ? e.message : avisoLomadee(status)}`);
      if (status === 401 || status === 403 || status === 429) break;
    }
  }
  if (semLink > 0) {
    avisos.push(`Lomadee: ${semLink} oferta(s) sem link curto de afiliado ficaram fora da fila (nunca envio link sem rastreio).`);
  }
  if (candidatas.length > MAX_CONVERSOES_LOMADEE) {
    avisos.push(`Lomadee: ${candidatas.length - MAX_CONVERSOES_LOMADEE} oferta(s) esperam a próxima rodada (limite de conversões por rodada).`);
  }
  return convertidas;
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
  const candidatasLomadee = automacao.radarLomadee ? await buscarLomadee(termos, avisos) : [];
  avisos.push("Amazon: sem radar automático (sem fonte oficial de ofertas); conversão por tag continua manual na fila.");

  // Só entra o que passa no filtro de pelo menos um grupo ativo.
  const relevantes = candidatas.filter((o) => rotear(o, grupos).destinos.length > 0);
  const chaves = new Set(existentes.map(chaveDedupe));
  const novasGerais = filtrarNovas(relevantes, chaves);

  // Lomadee: filtro + dedupe ANTES do encurtador, para não gastar conversão
  // com repetido ou fora do filtro. Só relevante nova vira link de afiliado.
  const relevantesLomadee = candidatasLomadee.filter((c) => rotear(c.oferta, grupos).destinos.length > 0);
  const chavesComGerais = new Set([...chaves, ...novasGerais.map(chaveDedupe)]);
  const vistasLomadee = new Set(chavesComGerais);
  const novasLomadee = relevantesLomadee.filter((c) => {
    const chave = chaveDedupe(c.oferta);
    if (vistasLomadee.has(chave)) return false;
    vistasLomadee.add(chave);
    return true;
  });
  // Maior desconto primeiro: o teto de conversões Lomadee gasta nas melhores.
  const novasLomadeeOrdenadas = ordenarPorDesconto(novasLomadee, (c) => c.oferta);
  const novas = ordenarPorDesconto(
    [...novasGerais, ...(await converterLomadee(novasLomadeeOrdenadas, avisos))],
    (o) => o,
  );

  let autoAprovadas = 0;
  let enviosAgendados = 0;
  const paraSalvar: Oferta[] = [];
  const motivosFila: Record<string, number> = {};
  const agora = new Date();

  // Fila existente primeiro: mudar a regra (ex.: desconto 20 -> 10) ou ligar
  // a auto-aprovação depois destrava quem já estava esperando.
  const reavaliacao = reavaliarFilaExistente(existentes, grupos, config, agora);
  for (const { oferta, envios } of reavaliacao.aprovadas) {
    await salvarEnvios(envios);
    enviosAgendados += envios.length;
    autoAprovadas++;
    paraSalvar.push(oferta);
  }
  for (const [motivo, total] of Object.entries(reavaliacao.motivos)) {
    motivosFila[motivo] = (motivosFila[motivo] || 0) + total;
  }
  if (reavaliacao.aprovadas.length > 0) {
    avisos.push(
      `Fila existente reavaliada: ${reavaliacao.aprovadas.length} oferta(s) aprovada(s) e agendada(s) com as regras atuais.`,
    );
  }

  let aprovadasNaRodada = reavaliacao.aprovadas.length;
  for (const oferta of novas) {
    const avaliacao = avaliarAutoAprovacao(oferta, automacao);
    if (avaliacao.aprova) {
      const inicio = new Date(agora.getTime() + aprovadasNaRodada * config.intervaloMinutos * 60000);
      const envios = planejarEnvios(oferta, grupos, config, inicio);
      if (envios.length > 0) {
        oferta.status = "aprovada";
        await salvarEnvios(envios);
        enviosAgendados += envios.length;
        autoAprovadas++;
        aprovadasNaRodada++;
      } else {
        motivosFila["sem grupo ativo compatível com destino"] =
          (motivosFila["sem grupo ativo compatível com destino"] || 0) + 1;
      }
    } else {
      for (const motivo of avaliacao.motivos) {
        const resumido = motivoResumido(motivo, automacao);
        motivosFila[resumido] = (motivosFila[resumido] || 0) + 1;
      }
    }
    paraSalvar.push(oferta);
  }
  avisos.push(...avisosMotivosFila(motivosFila));
  if (paraSalvar.length > 0) await salvarOfertas(paraSalvar);

  const resumo: ResumoRadar = {
    termos,
    encontradas: candidatas.length + candidatasLomadee.length,
    novas: novas.length,
    autoAprovadas,
    reavaliadasAprovadas: reavaliacao.aprovadas.length,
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
