// Regras puras da automação 24h: dedupe, auto-aprovação, parsers do radar
// (Shopee productOfferV2 e busca pública do Mercado Livre) e autenticação
// do cron. Sem rede aqui — quem chama as APIs é lib/radar.ts.

import { classificarPorTitulo, descontoPercentual, ehLinkAfiliadoLomadee, ehLinkAfiliadoMercadoLivre, formatarReais, horariosDeEnvio, montarMensagem, normalizar, rotear } from "./regras";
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

/**
 * Teto de sanidade: desconto acima disso quase sempre é campo de preço errado
 * (parcela, valor do desconto, centavos mal lidos — ex. real 2026-12-15:
 * air fryer "de R$ 905,08 por R$ 6,28, 99% OFF"). Nunca auto-aprova; fica na
 * fila para o dono conferir o preço na loja antes de enviar manualmente.
 */
export const DESCONTO_MAXIMO_CONFIAVEL = 70;

export function descontoSuspeito(oferta: Pick<Oferta, "precoAntigo" | "precoNovo">): boolean {
  return descontoPercentual(oferta.precoAntigo, oferta.precoNovo) > DESCONTO_MAXIMO_CONFIAVEL;
}

/** Preço mínimo padrão de auto-aprovação quando a config antiga não tem o campo. */
export const PRECO_MINIMO_AUTO_PADRAO = 20;

/**
 * Título com menos de 3 palavras é genérico demais para postar sozinho
 * (ex. real 2026-12-15: livro postado só como "Tênis"). Fica na fila para
 * o dono conferir o que o produto realmente é.
 */
export function tituloGenerico(titulo: string): boolean {
  const palavras = titulo.split(/\s+/).filter((p) => /[\p{L}\p{N}]/u.test(p));
  return palavras.length < 3;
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
  if (desc > DESCONTO_MAXIMO_CONFIAVEL) {
    motivos.push(`desconto suspeito de ${desc}% — conferir preço antes de enviar`);
  }
  if (desc < automacao.descontoMinAuto) motivos.push(`desconto de ${desc}% abaixo do mínimo automático de ${automacao.descontoMinAuto}%`);
  // Preço mínimo (Etapa 3.3): abaixo disso o preço quase sempre foi lido
  // errado (reais inteiros divididos por 100 — ex. real 2026-12-15: livro
  // "Tênis" de R$ 1,70 por R$ 1,53). Vale para toda fonte automática, na
  // oferta nova e na reavaliação da fila. Config antiga sem o campo usa o
  // padrão; 0 desliga a trava por escolha do dono.
  const precoMinAuto = automacao.precoMinAuto ?? PRECO_MINIMO_AUTO_PADRAO;
  if (precoMinAuto > 0 && oferta.precoNovo < precoMinAuto) {
    motivos.push(
      `preço de ${formatarReais(oferta.precoNovo)} abaixo do mínimo automático de ${formatarReais(precoMinAuto)} — conferir preço`,
    );
  }
  if (automacao.precoMaxAuto !== null && oferta.precoNovo > automacao.precoMaxAuto) {
    motivos.push("preço acima do máximo automático");
  }
  if (oferta.suspeito) motivos.push(oferta.suspeito);
  if (tituloGenerico(oferta.titulo)) motivos.push("título genérico — conferir o produto antes de enviar");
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
    // Suspeita (desconto >70% ou preço marcado na origem) vai para o fim:
    // não gasta conversão nem agenda antes das ofertas confiáveis.
    const da = descontoSuspeito(oa) || oa.suspeito ? -1 : descontoPercentual(oa.precoAntigo, oa.precoNovo);
    const db = descontoSuspeito(ob) || ob.suspeito ? -1 : descontoPercentual(ob.precoAntigo, ob.precoNovo);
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
  if (motivo.startsWith("desconto suspeito")) return "com desconto suspeito acima de 70% — conferir preço";
  if (motivo.startsWith("desconto de")) return `abaixo do desconto mínimo de ${automacao.descontoMinAuto}%`;
  if (motivo.startsWith("sem link de afiliado")) return "sem link de afiliado válido";
  if (motivo.includes("fora da auto-aprovação")) return "marketplace fora da auto-aprovação";
  if (motivo.startsWith("preço acima")) return "acima do preço máximo automático";
  if (motivo.includes("abaixo do mínimo automático")) {
    return `abaixo do preço mínimo automático de ${formatarReais(automacao.precoMinAuto ?? PRECO_MINIMO_AUTO_PADRAO)}`;
  }
  if (motivo.startsWith("preço muito baixo")) return "com preço muito baixo — conferir preço";
  if (motivo.startsWith("preço suspeito")) return "com preço suspeito — conferir preço";
  if (motivo.startsWith("título genérico")) return "com título genérico — conferir o produto";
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

/**
 * Preços Lomadee com trava de coerência.
 *
 * O payload traz pricing em vários lugares (pricing, options[].pricing,
 * campos soltos) e nem todo campo é preço cheio: pode vir parcela, valor do
 * desconto ou preço de outra variação. Misturar "atual" de uma fonte com
 * "antigo" de outra já gerou "de R$ 905,08 por R$ 6,28 (99% OFF)" em produção.
 * Regra: só aceita par (atual, antigo) da MESMA fonte e com desconto
 * plausível (<=70%). Sem par coerente, usa o primeiro atual encontrado e
 * descarta o antigo — sem preço antigo não há "% OFF" inventado e a oferta
 * não auto-aprova por desconto fantasma. `suspeito` traz o motivo para a
 * oferta ficar na fila e a nota avisar o dono.
 *
 * Preço muito baixo (Etapa 3.3): atual (e antigo, quando há) abaixo de
 * R$ 10 com valor x100 plausível sugere reais inteiros mal rotulados como
 * centavos (ex. real 2026-12-15: 170/153 viraram R$ 1,70/R$ 1,53). NÃO
 * adivinhamos multiplicando por 100 — pode ser item barato de verdade ou
 * outro campo errado. Marcamos "preço muito baixo — conferir" e a oferta
 * espera na fila, sem auto-aprovar.
 */
export const PRECO_MUITO_BAIXO_LOMADEE = 10;

function precosLomadee(produto: any): { atual: number | null; antigo: number | null; suspeito: string } {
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

  // value/amount ficam fora de propósito: costumam ser parcela/desconto.
  const atualDe = (f: any) => precoCentavos(f?.currentPrice ?? f?.salePrice ?? f?.finalPrice ?? f?.price);
  const antigoDe = (f: any) =>
    precoCentavos(f?.originalPrice ?? f?.listPrice ?? f?.oldPrice ?? f?.regularPrice ?? f?.fromPrice);

  let primeiroAtual: number | null = null;
  let viuParSuspeito = false;
  for (const f of fontes) {
    if (!f || typeof f !== "object") continue;
    const atual = atualDe(f);
    const antigo = antigoDe(f);
    if (atual !== null && primeiroAtual === null) primeiroAtual = atual;
    if (atual !== null && antigo !== null && antigo > atual) {
      if (descontoPercentual(antigo, atual) <= DESCONTO_MAXIMO_CONFIAVEL) {
        return { atual, antigo, suspeito: motivoPrecoMuitoBaixo(atual, antigo) };
      }
      viuParSuspeito = true; // par da mesma fonte, mas desconto absurdo
    }
  }
  return {
    atual: primeiroAtual,
    antigo: null,
    suspeito: viuParSuspeito
      ? "preço suspeito — conferir preço na loja antes de enviar"
      : motivoPrecoMuitoBaixo(primeiroAtual, null),
  };
}

/** "" quando o preço é plausível; motivo de suspeita quando é baixo demais. */
function motivoPrecoMuitoBaixo(atual: number | null, antigo: number | null): string {
  if (atual === null || atual >= PRECO_MUITO_BAIXO_LOMADEE) return "";
  if (antigo !== null && antigo >= PRECO_MUITO_BAIXO_LOMADEE) return "";
  // x100 plausível (>= R$ 10) reforça a hipótese de reais lidos como centavos.
  if (atual * 100 < PRECO_MUITO_BAIXO_LOMADEE) return "";
  return "preço muito baixo — conferir preço na loja antes de enviar";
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
 * Categorias fora do nicho de achadinhos (Etapa 3.3): livro/ebook/revista/
 * curso não entram na fila automática da Lomadee — ex. real 2026-12-15, a
 * busca "tênis" trouxe o livro "Tênis" da Senac. Comparação por palavra
 * inteira, sem acento: "curso" bloqueia, mas "recursos"/"concurso" não.
 */
const PALAVRAS_FORA_DE_NICHO = new Set([
  "livro", "livros", "ebook", "ebooks", "revista", "revistas", "curso", "cursos",
]);

export function foraDeNichoLomadee(textos: string[]): boolean {
  for (const t of textos) {
    const norm = normalizar(t);
    if (norm.includes("e-book") || norm.includes("e book")) return true;
    for (const palavra of norm.split(/[^a-z0-9]+/)) {
      if (PALAVRAS_FORA_DE_NICHO.has(palavra)) return true;
    }
  }
  return false;
}

function categoriasLomadee(produto: any): string[] {
  const textos: string[] = [];
  const coletar = (v: unknown) => {
    if (typeof v === "string") textos.push(v);
    else if (Array.isArray(v)) v.forEach(coletar);
    else if (v && typeof v === "object") {
      const o = v as any;
      coletar(o.name ?? o.title ?? o.label ?? o.category ?? o.slug);
    }
  };
  coletar(produto?.category);
  coletar(produto?.categories);
  coletar(produto?.categoryName);
  coletar(produto?.department);
  coletar(produto?.departamento);
  coletar(produto?.categoria);
  return textos;
}

export interface ParseLomadee {
  candidatas: CandidataLomadee[];
  /** Produtos barrados por categoria fora de nicho (livro/curso/etc.). */
  bloqueadasForaNicho: number;
}

/**
 * Parser defensivo do GET /affiliate/products da Lomadee.
 * Só entra produto disponível, com título, URL https, organizationId e preço > 0.
 * A oferta nasce SEM link de afiliado: quem converte é o encurtador oficial
 * (POST /affiliate/shortener/url), chamado depois do filtro/dedupe no radar.
 */
export function parseLomadeeProdutosDetalhado(dados: unknown): ParseLomadee {
  const lista = Array.isArray(dados) ? dados : (dados as any)?.data;
  if (!Array.isArray(lista)) return { candidatas: [], bloqueadasForaNicho: 0 };
  const candidatas: CandidataLomadee[] = [];
  let bloqueadasForaNicho = 0;
  for (const produto of lista) {
    if (!produto || typeof produto !== "object") continue;
    if (produto.isAvailable === false || produto.available === false || produto.inStock === false) continue;
    const titulo = texto(produto.name ?? produto.title).replace(/<[^>]*>/g, "").trim();
    const url = texto(produto.url ?? produto.link ?? produto.productUrl ?? produto.href);
    const organizationId = texto(produto.organizationId ?? produto.organization?.id ?? produto.storeId);
    const { atual, antigo, suspeito } = precosLomadee(produto);
    if (!titulo || !/^https:\/\//i.test(url) || !organizationId || atual === null) continue;
    if (foraDeNichoLomadee([titulo, ...categoriasLomadee(produto)])) {
      bloqueadasForaNicho++;
      continue;
    }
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
        suspeito: suspeito || undefined,
        conversaoNota: suspeito
          ? `Preço suspeito na Lomadee: ${suspeito}.`
          : loja
            ? `Produto da loja ${loja} via Lomadee; aguardando link curto de afiliado.`
            : "Produto via Lomadee; aguardando link curto de afiliado.",
        imagem: imagemLomadee(produto),
      }),
    });
  }
  return { candidatas, bloqueadasForaNicho };
}

export function parseLomadeeProdutos(dados: unknown): CandidataLomadee[] {
  return parseLomadeeProdutosDetalhado(dados).candidatas;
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
