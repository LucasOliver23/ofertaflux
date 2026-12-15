// Regras puras da automação 24h: dedupe, auto-aprovação, parsers do radar
// (Shopee productOfferV2 e busca pública do Mercado Livre) e autenticação
// do cron. Sem rede aqui — quem chama as APIs é lib/radar.ts.

import { classificarPorTitulo, descontoPercentual, ehLinkAfiliadoMercadoLivre, horariosDeEnvio, montarMensagem, rotear } from "./regras";
import type { AutomacaoConfig, Configuracoes, Envio, Grupo, Nicho, Oferta } from "./types";

/** Chave estável para não repetir a mesma oferta: marketplace + id/link normalizado. */
export function chaveDedupe(oferta: Pick<Oferta, "marketplace" | "linkOriginal" | "linkAfiliado" | "titulo">): string {
  const link = (oferta.linkOriginal || oferta.linkAfiliado || "").trim().toLowerCase();
  const semQuery = link.split(/[?#]/)[0].replace(/\/$/, "");
  const base = semQuery || oferta.titulo.trim().toLowerCase();
  return `${oferta.marketplace.toLowerCase()}:${base}`;
}

export function filtrarNovas<T extends Pick<Oferta, "marketplace" | "linkOriginal" | "linkAfiliado" | "titulo">>(
  candidatas: T[],
  chavesExistentes: Set<string>,
): T[] {
  const vistas = new Set(chavesExistentes);
  const novas: T[] = [];
  for (const c of candidatas) {
    const chave = chaveDedupe(c);
    if (vistas.has(chave)) continue;
    vistas.add(chave);
    novas.push(c);
  }
  return novas;
}

/** Link de afiliado utilizável para envio automático. Nunca inventa: só aceita o que existe. */
export function temLinkAfiliadoValido(oferta: Oferta): boolean {
  const link = oferta.linkAfiliado.trim();
  if (!link || !/^https?:\/\//i.test(link)) return false;
  if (oferta.marketplace === "Mercado Livre") return ehLinkAfiliadoMercadoLivre(link);
  return oferta.conversao === "convertido" || oferta.conversao === "manual";
}

export interface ResultadoAuto {
  aprova: boolean;
  motivos: string[];
}

/** Auto-aprovação: só com link de afiliado válido e dentro das regras do dono. */
export function avaliarAutoAprovacao(oferta: Oferta, automacao: AutomacaoConfig): ResultadoAuto {
  const motivos: string[] = [];
  if (!automacao.autoAprovar) motivos.push("auto-aprovação desligada");
  if (!temLinkAfiliadoValido(oferta)) {
    motivos.push(
      oferta.marketplace === "Mercado Livre"
        ? "sem link de afiliado do Mercado Livre (conversão manual pendente)"
        : "sem link de afiliado válido",
    );
  }
  if (automacao.marketplacesAuto.length > 0 && !automacao.marketplacesAuto.includes(oferta.marketplace)) {
    motivos.push(`marketplace ${oferta.marketplace} fora da auto-aprovação`);
  }
  const desc = descontoPercentual(oferta.precoAntigo, oferta.precoNovo);
  if (desc < automacao.descontoMinAuto) motivos.push(`desconto de ${desc}% abaixo do mínimo automático de ${automacao.descontoMinAuto}%`);
  if (automacao.precoMaxAuto !== null && oferta.precoNovo > automacao.precoMaxAuto) {
    motivos.push("preço acima do máximo automático");
  }
  if (oferta.classificacaoIncerta && oferta.nichos.length === 0) motivos.push("categoria não identificada");
  return { aprova: motivos.length === 0, motivos };
}

/** Monta os envios agendados de uma oferta aprovada (mesma regra da tela). */
export function planejarEnvios(oferta: Oferta, grupos: Grupo[], config: Configuracoes, agora = new Date()): Envio[] {
  const { destinos } = rotear(oferta, grupos.filter((g) => g.destino.trim()));
  const horarios = horariosDeEnvio(destinos.length, agora, config.intervaloMinutos, config.pausaInicio, config.pausaFim);
  const mensagem = montarMensagem(oferta);
  return destinos.map((g, i) => ({
    id: `${oferta.id}-${g.id}-${horarios[i].getTime()}`,
    ofertaId: oferta.id,
    grupoId: g.id,
    titulo: oferta.titulo,
    grupoNome: g.nome,
    canal: g.canal,
    destino: g.destino,
    mensagem,
    imagem: oferta.imagem,
    horario: horarios[i].toISOString(),
    status: "agendado" as const,
    erro: "",
  }));
}

/** Termos de busca do radar por nicho (usados quando o dono não define termos próprios). */
export const TERMOS_POR_NICHO: Partial<Record<Nicho, string[]>> = {
  Beleza: ["skincare", "perfume", "secador de cabelo"],
  "Eletrônicos": ["fone bluetooth", "smartwatch", "caixa de som"],
  "Casa/Cozinha": ["air fryer", "panela eletrica", "organizador"],
  Moda: ["tenis", "camiseta", "bolsa"],
  "Bebê/Infantil": ["fralda", "brinquedo infantil"],
  "Esporte/Fitness": ["whey protein", "garrafa termica"],
  Games: ["controle ps5", "jogo ps5", "headset gamer"],
  Pet: ["racao cachorro", "brinquedo pet"],
  Automotivo: ["suporte veicular", "capa de banco"],
  Geral: ["oferta", "promocao"],
};

export function termosDoRadar(grupos: Grupo[], automacao: AutomacaoConfig): string[] {
  const proprios = automacao.termosBusca.split(",").map((t) => t.trim()).filter(Boolean);
  if (proprios.length > 0) return [...new Set(proprios)].slice(0, 12);
  const nichos = new Set<Nicho>();
  for (const g of grupos.filter((x) => x.ativo)) for (const n of g.nichos) nichos.add(n);
  const termos: string[] = [];
  for (const nicho of nichos) termos.push(...(TERMOS_POR_NICHO[nicho] || []));
  return [...new Set(termos)].slice(0, 12);
}

function numero(valor: unknown): number | null {
  const n = typeof valor === "string" ? parseFloat(valor.replace(",", ".")) : (valor as number);
  return Number.isFinite(n) ? n : null;
}

function novaOferta(parcial: Partial<Oferta> & Pick<Oferta, "titulo" | "marketplace" | "precoNovo">): Oferta {
  const nichos = classificarPorTitulo(parcial.titulo);
  return {
    id: parcial.id || Math.random().toString(36).slice(2, 10) + Date.now().toString(36),
    linkOriginal: "",
    linkAfiliado: "",
    conversao: "pendente",
    conversaoNota: "",
    precoAntigo: null,
    cupom: "",
    imagem: "",
    nichos,
    classificacaoIncerta: nichos.length === 0,
    status: "fila",
    prioridade: false,
    criadaEm: new Date().toISOString(),
    ...parcial,
  };
}

/** Parser defensivo dos nós do productOfferV2 da Shopee Open API (offerLink já é de afiliado). */
export function parseShopeeProductOffer(dados: unknown): Oferta[] {
  const nodes = (dados as any)?.data?.productOfferV2?.nodes;
  if (!Array.isArray(nodes)) return [];
  const ofertas: Oferta[] = [];
  for (const node of nodes) {
    const titulo = String(node?.productName || "").trim();
    const precoNovo = numero(node?.priceMin ?? node?.price);
    const offerLink = String(node?.offerLink || "").trim();
    if (!titulo || !precoNovo || precoNovo <= 0) continue;
    const desconto = numero(node?.priceDiscountRate);
    const precoAntigo =
      desconto && desconto > 0 && desconto < 100 ? Math.round((precoNovo / (1 - desconto / 100)) * 100) / 100 : null;
    ofertas.push(
      novaOferta({
        id: node?.itemId ? `shopee-${node.itemId}` : undefined,
        titulo,
        marketplace: "Shopee",
        precoNovo,
        precoAntigo,
        linkOriginal: String(node?.productLink || offerLink),
        linkAfiliado: offerLink,
        conversao: offerLink ? "convertido" : "pendente",
        conversaoNota: offerLink
          ? "Link de afiliado gerado pela Shopee Open API (radar)."
          : "Shopee não devolveu offerLink; conversão pendente.",
        imagem: String(node?.imageUrl || ""),
      }),
    );
  }
  return ofertas;
}

/**
 * Parser da busca pública do Mercado Livre. Serve só para DESCOBRIR ofertas:
 * entra na fila como pendente de conversão, sem link de afiliado, e por isso
 * nunca é auto-aprovada nem enviada até o dono colar o meli.la dele.
 */
export function parseMercadoLivreBusca(dados: unknown): Oferta[] {
  const results = (dados as any)?.results;
  if (!Array.isArray(results)) return [];
  const ofertas: Oferta[] = [];
  for (const item of results) {
    const titulo = String(item?.title || "").trim();
    const precoNovo = numero(item?.price);
    const permalink = String(item?.permalink || "").trim();
    if (!titulo || !precoNovo || precoNovo <= 0 || !permalink) continue;
    ofertas.push(
      novaOferta({
        id: item?.id ? `ml-${String(item.id).toLowerCase()}` : undefined,
        titulo,
        marketplace: "Mercado Livre",
        precoNovo,
        precoAntigo: numero(item?.original_price),
        linkOriginal: permalink,
        linkAfiliado: "",
        conversao: "pendente",
        conversaoNota: "Descoberta pelo radar. Gere seu link no Gerador de Links do Mercado Livre e cole aqui para poder enviar.",
        imagem: String(item?.thumbnail || "").replace(/^http:/, "https:"),
      }),
    );
  }
  return ofertas;
}

/** Autenticação do cron/sincronização: Authorization Bearer ou x-cron-secret. */
export function segredoConfere(headers: Headers, segredo: string | undefined): boolean {
  if (!segredo) return false;
  const auth = headers.get("authorization") || "";
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const direto = headers.get("x-cron-secret") || "";
  return bearer === segredo || direto === segredo;
}
