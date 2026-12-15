// Regras puras da automação 24h: dedupe, auto-aprovação, parsers do radar
// (Shopee productOfferV2 e busca pública do Mercado Livre) e autenticação
// do cron. Sem rede aqui — quem chama as APIs é lib/radar.ts.

import { classificarPorTitulo, descontoPercentual, ehLinkAfiliadoLomadee, ehLinkAfiliadoMercadoLivre, horariosDeEnvio, montarMensagem, rotear } from "./regras";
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
  // Lomadee: só o link curto oficial conta. URL original da loja nunca é enviada.
  if (oferta.marketplace === "Lomadee") {
    return ehLinkAfiliadoLomadee(link) && (oferta.conversao === "convertido" || oferta.conversao === "manual");
  }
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

/**
 * Ordena candidatas pelo maior desconto primeiro (sem preço antigo = 0%),
 * desempate pelo menor preço. Usado antes do teto de conversões Lomadee
 * para as melhores ofertas converterem/agendarem primeiro.
 */
export function ordenarPorDesconto<T>(itens: T[], ofertaDe: (item: T) => Oferta): T[] {
  return [...itens].sort((a, b) => {
    const oa = ofertaDe(a);
    const ob = ofertaDe(b);
    const da = descontoPercentual(oa.precoAntigo, oa.precoNovo);
    const db = descontoPercentual(ob.precoAntigo, ob.precoNovo);
    if (db !== da) return db - da;
    return oa.precoNovo - ob.precoNovo;
  });
}

export interface ReavaliacaoFila {
  aprovadas: { oferta: Oferta; envios: Envio[] }[];
  /** Contagem por motivo resumido das que continuam na fila. */
  motivos: Record<string, number>;
}

export function motivoResumido(motivo: string, automacao: AutomacaoConfig): string {
  if (motivo.startsWith("desconto de")) return `abaixo do desconto mínimo de ${automacao.descontoMinAuto}%`;
  if (motivo.startsWith("sem link de afiliado")) return "sem link de afiliado válido";
  if (motivo.includes("fora da auto-aprovação")) return "marketplace fora da auto-aprovação";
  if (motivo.startsWith("preço acima")) return "acima do preço máximo automático";
  return motivo;
}

/**
 * Reavalia ofertas que JÁ estão na fila contra as regras atuais.
 * Sem isso, baixar o desconto mínimo ou ligar a auto-aprovação depois
 * nunca destravava a fila existente. Só status "fila" entra, então oferta
 * já aprovada/agendada nunca gera envio duplicado. Envios são escalonados
 * pelo intervalo da agenda para não disparar tudo no mesmo minuto.
 */
export function reavaliarFilaExistente(
  ofertas: Oferta[],
  grupos: Grupo[],
  config: Configuracoes,
  agora = new Date(),
): ReavaliacaoFila {
  const aprovadas: ReavaliacaoFila["aprovadas"] = [];
  const motivos: Record<string, number> = {};
  const vistos = new Set<string>();
  const contar = (motivo: string) => {
    motivos[motivo] = (motivos[motivo] || 0) + 1;
  };
  for (const oferta of ofertas) {
    if (oferta.status !== "fila" || vistos.has(oferta.id)) continue;
    vistos.add(oferta.id);
    const avaliacao = avaliarAutoAprovacao(oferta, config.automacao);
    if (!avaliacao.aprova) {
      for (const motivo of avaliacao.motivos) contar(motivoResumido(motivo, config.automacao));
      continue;
    }
    const inicio = new Date(agora.getTime() + aprovadas.length * config.intervaloMinutos * 60000);
    const envios = planejarEnvios(oferta, grupos, config, inicio);
    if (envios.length === 0) {
      contar("sem grupo ativo compatível com destino");
      continue;
    }
    aprovadas.push({ oferta: { ...oferta, status: "aprovada" }, envios });
  }
  return { aprovadas, motivos };
}

/** Avisos curtos com os motivos principais da fila, sem listar produto a produto. */
export function avisosMotivosFila(motivos: Record<string, number>): string[] {
  return Object.entries(motivos)
    .sort((a, b) => b[1] - a[1])
    .map(([motivo, total]) => `Fila: ${total} oferta(s) ${motivo}.`);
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

/** Candidata Lomadee: oferta ainda sem link + organizationId para o encurtador. */
export interface CandidataLomadee {
  oferta: Oferta;
  organizationId: string;
  loja: string;
}

function texto(valor: unknown): string {
  return typeof valor === "string" ? valor.trim() : valor != null ? String(valor).trim() : "";
}

/** Preço Lomadee vem em centavos (inteiro). Valor com casas decimais já é reais. */
function precoCentavos(valor: unknown): number | null {
  const n = numero(valor);
  if (n === null || n <= 0) return null;
  return Number.isInteger(n) ? Math.round(n) / 100 : Math.round(n * 100) / 100;
}

function precosLomadee(produto: any): { atual: number | null; antigo: number | null } {
  const fontes: any[] = [];
  const pricing = produto?.pricing ?? produto?.price ?? produto?.prices;
  if (Array.isArray(pricing)) fontes.push(...pricing);
  else if (pricing && typeof pricing === "object") fontes.push(pricing);
  if (Array.isArray(produto?.options)) {
    for (const op of produto.options) {
      const p = op?.pricing ?? op?.price;
      if (Array.isArray(p)) fontes.push(...p);
      else if (p && typeof p === "object") fontes.push(p);
      else if (op && typeof op === "object") fontes.push(op);
    }
  }
  fontes.push(produto);
  let atual: number | null = null;
  let antigo: number | null = null;
  for (const f of fontes) {
    if (!f || typeof f !== "object") continue;
    if (atual === null) {
      atual = precoCentavos(f.currentPrice ?? f.price ?? f.salePrice ?? f.finalPrice ?? f.value ?? f.amount);
    }
    if (antigo === null) {
      antigo = precoCentavos(f.originalPrice ?? f.listPrice ?? f.oldPrice ?? f.regularPrice ?? f.fromPrice);
    }
    if (atual !== null && antigo !== null) break;
  }
  return { atual, antigo: antigo !== null && atual !== null && antigo > atual ? antigo : null };
}

function imagemLomadee(produto: any): string {
  const imagens = produto?.images ?? produto?.image ?? produto?.thumbnail;
  const lista = Array.isArray(imagens) ? imagens : imagens ? [imagens] : [];
  for (const img of lista) {
    const url = typeof img === "string" ? img : texto(img?.url ?? img?.src ?? img?.href);
    if (/^https:\/\//i.test(url)) return url;
    if (/^http:\/\//i.test(url)) return url.replace(/^http:/i, "https:");
  }
  return "";
}

function nomeLojaLomadee(produto: any): string {
  const candidatos = [
    produto?.organizationName, produto?.organization?.name, produto?.storeName, produto?.store?.name,
    produto?.brandName, Array.isArray(produto?.brands) ? produto.brands[0]?.name ?? produto.brands[0] : null,
    produto?.brand?.name ?? produto?.brand,
  ];
  for (const c of candidatos) {
    const nome = texto(c);
    if (nome) return nome;
  }
  return "";
}

/**
 * Parser defensivo do GET /affiliate/products da Lomadee.
 * Só entra produto disponível, com título, URL https, organizationId e preço > 0.
 * A oferta nasce SEM link de afiliado: quem converte é o encurtador oficial
 * (POST /affiliate/shortener/url), chamado depois do filtro/dedupe no radar.
 */
export function parseLomadeeProdutos(dados: unknown): CandidataLomadee[] {
  const lista = Array.isArray(dados) ? dados : (dados as any)?.data;
  if (!Array.isArray(lista)) return [];
  const candidatas: CandidataLomadee[] = [];
  for (const produto of lista) {
    if (!produto || typeof produto !== "object") continue;
    if (produto.isAvailable === false || produto.available === false || produto.inStock === false) continue;
    const titulo = texto(produto.name ?? produto.title).replace(/<[^>]*>/g, "").trim();
    const url = texto(produto.url ?? produto.link ?? produto.productUrl ?? produto.href);
    const organizationId = texto(produto.organizationId ?? produto.organization?.id ?? produto.storeId);
    const { atual, antigo } = precosLomadee(produto);
    if (!titulo || !/^https:\/\//i.test(url) || !organizationId || atual === null) continue;
    const loja = nomeLojaLomadee(produto);
    const idProduto = texto(produto.id ?? produto.productId ?? produto.sku);
    candidatas.push({
      organizationId,
      loja,
      oferta: novaOferta({
        id: idProduto ? `lomadee-${idProduto}` : undefined,
        titulo,
        marketplace: "Lomadee",
        precoNovo: atual,
        precoAntigo: antigo,
        linkOriginal: url,
        linkAfiliado: "",
        conversao: "pendente",
        conversaoNota: loja
          ? `Produto da loja ${loja} via Lomadee; aguardando link curto de afiliado.`
          : "Produto via Lomadee; aguardando link curto de afiliado.",
        imagem: imagemLomadee(produto),
      }),
    });
  }
  return candidatas;
}

/**
 * Parser do POST /affiliate/shortener/url: array de canais com shortUrls.
 * Devolve o primeiro link curto https válido, ou null (nunca inventa link).
 */
export function parseLomadeeShortener(dados: unknown): string | null {
  const canais = Array.isArray(dados) ? dados : (dados as any)?.data;
  if (!Array.isArray(canais)) return null;
  for (const canal of canais) {
    const urls = canal?.shortUrls ?? canal?.shortUrl ?? canal?.urls;
    const lista = Array.isArray(urls) ? urls : urls ? [urls] : [];
    for (const item of lista) {
      const url = typeof item === "string" ? item.trim() : texto(item?.url ?? item?.shortUrl ?? item?.href);
      if (/^https:\/\//i.test(url)) return url;
    }
  }
  return null;
}

/** Autenticação do cron/sincronização: Authorization Bearer ou x-cron-secret. */
export function segredoConfere(headers: Headers, segredo: string | undefined): boolean {
  if (!segredo) return false;
  const auth = headers.get("authorization") || "";
  const bearer = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
  const direto = headers.get("x-cron-secret") || "";
  return bearer === segredo || direto === segredo;
}
