// Regras puras do OfertaFlux: classificação, filtro por nicho, roteamento,
// conversão de link Amazon, mensagem e agenda. Sem acesso a rede nem a tela,
// para poder testar tudo em tests/regras.test.ts.

import type { Grupo, Marketplace, Nicho, Oferta } from "./types";

export function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .trim();
}

export function descontoPercentual(precoAntigo: number | null, precoNovo: number): number {
  if (!precoAntigo || precoAntigo <= 0 || precoNovo >= precoAntigo) return 0;
  return Math.round(((precoAntigo - precoNovo) / precoAntigo) * 100);
}

const PALAVRAS_POR_NICHO: Record<string, string[]> = {
  Beleza: ["shampoo", "condicionador", "mascara capilar", "skincare", "serum", "protetor solar", "maquiagem", "batom", "perfume", "secador", "chapinha", "escova secadora", "hidratante", "esmalte", "cabelo", "barba", "depilador"],
  "Eletrônicos": ["celular", "smartphone", "iphone", "fone", "headphone", "tv ", "smart tv", "notebook", "tablet", "carregador", "caixa de som", "smartwatch", "relogio inteligente", "monitor", "teclado", "mouse", "escova secadora", "aspirador robo"],
  "Casa/Cozinha": ["air fryer", "airfryer", "panela", "frigideira", "liquidificador", "cafeteira", "aspirador", "jogo de cama", "toalha", "organizador", "utensilios", "fogao", "geladeira", "maquina de lavar", "ventilador"],
  Moda: ["camiseta", "calca", "vestido", "tenis", "sapato", "bolsa", "relogio de pulso", "oculos de sol", "jaqueta", "bermuda"],
  "Bebê/Infantil": ["fralda", "mamadeira", "carrinho de bebe", "brinquedo", "roupa infantil", "berco"],
  "Esporte/Fitness": ["whey", "creatina", "halter", "bicicleta", "esteira", "garrafa termica", "luva de treino"],
  Games: ["playstation", "ps5", "xbox", "nintendo", "controle gamer", "cadeira gamer", "jogo para"],
  Pet: ["racao", "petisco", "coleira", "areia para gato", "brinquedo para cachorro"],
  Automotivo: ["pneu", "oleo de motor", "filtro de oleo", "capa de banco", "suporte veicular"],
};

/** Classifica pelo título. Retorna nichos encontrados; vazio = não soube (revisar). */
export function classificarPorTitulo(titulo: string): Nicho[] {
  const t = " " + normalizar(titulo) + " ";
  const achados: Nicho[] = [];
  for (const [nicho, palavras] of Object.entries(PALAVRAS_POR_NICHO)) {
    if (palavras.some((p) => t.includes(normalizar(p)))) achados.push(nicho as Nicho);
  }
  return achados;
}

export interface ResultadoFiltro {
  passa: boolean;
  motivos: string[];
}

/** Uma oferta passa no filtro de um grupo? Motivos explicam cada bloqueio. */
export function avaliarGrupo(oferta: Oferta, grupo: Grupo): ResultadoFiltro {
  const motivos: string[] = [];
  if (!grupo.ativo) motivos.push("grupo pausado");

  const titulo = normalizar(oferta.titulo);
  for (const proibida of grupo.palavrasProibidas) {
    if (proibida && titulo.includes(normalizar(proibida))) {
      motivos.push(`palavra proibida: "${proibida}"`);
    }
  }
  if (grupo.palavrasPermitidas.length > 0) {
    const ok = grupo.palavrasPermitidas.some((p) => p && titulo.includes(normalizar(p)));
    if (!ok) motivos.push("não contém palavra permitida do grupo");
  }

  const nichoOk =
    grupo.nichos.includes("Geral") || oferta.nichos.some((n) => grupo.nichos.includes(n));
  if (!nichoOk) motivos.push(`nicho fora do filtro (${oferta.nichos.join(", ") || "sem categoria"})`);

  if (grupo.marketplaces.length > 0 && !grupo.marketplaces.includes(oferta.marketplace)) {
    motivos.push(`marketplace fora do filtro (${oferta.marketplace})`);
  }
  if (grupo.precoMin !== null && oferta.precoNovo < grupo.precoMin) {
    motivos.push(`preço abaixo do mínimo do grupo`);
  }
  if (grupo.precoMax !== null && oferta.precoNovo > grupo.precoMax) {
    motivos.push(`preço acima do máximo do grupo`);
  }
  const desc = descontoPercentual(oferta.precoAntigo, oferta.precoNovo);
  if (grupo.descontoMin > 0 && desc < grupo.descontoMin) {
    motivos.push(`desconto de ${desc}% abaixo do mínimo de ${grupo.descontoMin}%`);
  }
  return { passa: motivos.length === 0, motivos };
}

export interface Roteamento {
  destinos: Grupo[];
  bloqueados: { grupo: Grupo; motivos: string[] }[];
}

/** Para quais grupos a oferta vai, e por que não vai para os outros. */
export function rotear(oferta: Oferta, grupos: Grupo[]): Roteamento {
  const destinos: Grupo[] = [];
  const bloqueados: { grupo: Grupo; motivos: string[] }[] = [];
  for (const grupo of grupos) {
    const r = avaliarGrupo(oferta, grupo);
    if (r.passa) destinos.push(grupo);
    else bloqueados.push({ grupo, motivos: r.motivos });
  }
  return { destinos, bloqueados };
}

/** Amazon: aplica a tag de associado, removendo tag antiga. Sem tag, não inventa. */
export function converterAmazon(link: string, tag: string): { link: string; nota: string } {
  const t = tag.trim();
  if (!t) return { link, nota: "Falta cadastrar sua tag de associado Amazon em Links e cupons." };
  try {
    const url = new URL(link);
    if (!/amazon\./i.test(url.hostname)) return { link, nota: "Link não parece ser da Amazon." };
    url.searchParams.set("tag", t);
    return { link: url.toString(), nota: "Tag de associado aplicada." };
  } catch {
    return { link, nota: "Link inválido." };
  }
}

/** Link curto de afiliado do Mercado Livre (meli.la) ou link /sec/ gerado no painel de afiliados. */
export function ehLinkAfiliadoMercadoLivre(link: string): boolean {
  const l = link.trim().toLowerCase();
  return /(^|\/\/|\.)meli\.la\//.test(l) || /mercadolivre\.com(\.br)?\/sec\//.test(l) || /mercadolibre\.com\/sec\//.test(l);
}

/** Link curto de afiliado gerado pelo encurtador oficial da Lomadee. */
export function ehLinkAfiliadoLomadee(link: string): boolean {
  try {
    const host = new URL(link.trim()).hostname.toLowerCase();
    return host === "lmdee.link" || host.endsWith(".lmdee.link") ||
      host === "compre.vc" || host.endsWith(".compre.vc") ||
      host === "oferta.vc" || host.endsWith(".oferta.vc");
  } catch {
    return false;
  }
}

export function detectarMarketplace(link: string): Marketplace | null {
  const l = link.toLowerCase();
  if (l.includes("amazon.")) return "Amazon";
  if (l.includes("shopee.")) return "Shopee";
  if (l.includes("mercadolivre.") || l.includes("mercadolibre.") || ehLinkAfiliadoMercadoLivre(l)) return "Mercado Livre";
  if (ehLinkAfiliadoLomadee(l) || l.includes("lomadee.")) return "Lomadee";
  if (l.includes("magazineluiza.") || l.includes("magalu.")) return "Magalu";
  if (l.includes("aliexpress.")) return "AliExpress";
  if (l.includes("shein.")) return "Shein";
  if (l.includes("natura.")) return "Natura";
  return null;
}

export function formatarReais(valor: number): string {
  return valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** Monta a mensagem que vai para o grupo. Preço/cupom só entram se existirem. */
export function montarMensagem(oferta: Oferta): string {
  const desc = descontoPercentual(oferta.precoAntigo, oferta.precoNovo);
  const linhas: string[] = [`🔥 ${oferta.titulo}`];
  if (oferta.precoAntigo && oferta.precoAntigo > oferta.precoNovo) {
    linhas.push(`De ${formatarReais(oferta.precoAntigo)} por ${formatarReais(oferta.precoNovo)}${desc ? ` (${desc}% OFF)` : ""}`);
  } else {
    linhas.push(`Por ${formatarReais(oferta.precoNovo)}`);
  }
  if (oferta.cupom.trim()) linhas.push(`🎟️ Cupom: ${oferta.cupom.trim()}`);
  linhas.push(`🛒 ${oferta.marketplace}: ${oferta.linkAfiliado || oferta.linkOriginal}`);
  linhas.push("Preço pode mudar. Confira no site antes de comprar.");
  return linhas.join("\n");
}

function minutosDoDia(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((n) => parseInt(n, 10) || 0);
  return h * 60 + m;
}

/** Empurra o horário para fora da pausa noturna (ex.: 23:00–07:00). */
export function foraDaPausa(data: Date, pausaInicio: string, pausaFim: string): Date {
  const ini = minutosDoDia(pausaInicio);
  const fim = minutosDoDia(pausaFim);
  if (ini === fim) return data;
  const atual = data.getHours() * 60 + data.getMinutes();
  const dentro = ini < fim ? atual >= ini && atual < fim : atual >= ini || atual < fim;
  if (!dentro) return data;
  const resultado = new Date(data);
  resultado.setHours(Math.floor(fim / 60), fim % 60, 0, 0);
  if (ini > fim && atual >= ini) resultado.setDate(resultado.getDate() + 1);
  return resultado;
}

/** Horários de envio: um por grupo, espaçados pelo intervalo, fora da pausa. */
export function horariosDeEnvio(
  quantidade: number,
  inicio: Date,
  intervaloMinutos: number,
  pausaInicio: string,
  pausaFim: string,
): Date[] {
  const horarios: Date[] = [];
  let cursor = foraDaPausa(new Date(inicio), pausaInicio, pausaFim);
  for (let i = 0; i < quantidade; i++) {
    horarios.push(new Date(cursor));
    cursor = foraDaPausa(new Date(cursor.getTime() + intervaloMinutos * 60000), pausaInicio, pausaFim);
  }
  return horarios;
}

/** Vendas necessárias para cobrir um custo mensal. Sem promessa de ganho. */
export function pontoDeEquilibrio(custoMensal: number, comissaoMedia: number): number | null {
  if (comissaoMedia <= 0) return null;
  return Math.ceil(custoMensal / comissaoMedia);
}

export function parseNumero(texto: string): number | null {
  const limpo = texto.replace(/[R$\s]/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
  const n = parseFloat(limpo);
  return Number.isFinite(n) ? n : null;
}
