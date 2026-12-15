// Tipos centrais do OfertaFlux.
// Preparados para virar tabelas no Supabase na próxima etapa
// (grupos, ofertas, envios, comissoes) sem mudar a tela.

export const NICHOS = [
  "Beleza",
  "Eletrônicos",
  "Casa/Cozinha",
  "Moda",
  "Bebê/Infantil",
  "Esporte/Fitness",
  "Games",
  "Pet",
  "Automotivo",
  "Geral",
] as const;
export type Nicho = (typeof NICHOS)[number];

export const MARKETPLACES = [
  "Amazon",
  "Shopee",
  "Mercado Livre",
  "Magalu",
  "Lomadee",
  "AliExpress",
  "Shein",
  "Natura",
  "Outro",
] as const;
export type Marketplace = (typeof MARKETPLACES)[number];

export type Canal = "telegram" | "whatsapp";

export interface Grupo {
  id: string;
  nome: string;
  canal: Canal;
  /** Telegram: chat_id do grupo/canal. WhatsApp: JID do grupo (…@g.us) ou número. */
  destino: string;
  nichos: Nicho[];
  marketplaces: Marketplace[]; // vazio = todos
  precoMin: number | null;
  precoMax: number | null;
  descontoMin: number; // %
  palavrasPermitidas: string[]; // se preenchido, título precisa conter uma
  palavrasProibidas: string[];
  ativo: boolean;
}

export type StatusOferta = "fila" | "aprovada" | "descartada";
export type StatusConversao = "convertido" | "manual" | "pendente" | "erro";

export interface Oferta {
  id: string;
  titulo: string;
  linkOriginal: string;
  linkAfiliado: string;
  conversao: StatusConversao;
  conversaoNota: string;
  marketplace: Marketplace;
  precoAntigo: number | null;
  precoNovo: number;
  cupom: string;
  imagem: string;
  nichos: Nicho[];
  /** true quando a categoria foi chutada por palavra-chave: revisar antes de aprovar. */
  classificacaoIncerta: boolean;
  status: StatusOferta;
  prioridade: boolean;
  /**
   * Motivo de suspeita detectado na origem (ex.: preço muito baixo na
   * Lomadee). Oferta suspeita nunca auto-aprova: fica na fila para o dono
   * conferir e aprovar manualmente se estiver certa.
   */
  suspeito?: string;
  exemplo?: boolean;
  criadaEm: string;
}

export type StatusEnvio = "agendado" | "enviado" | "erro" | "cancelado";

export interface Envio {
  id: string;
  ofertaId: string;
  grupoId: string;
  titulo: string;
  grupoNome: string;
  canal: Canal;
  destino: string;
  mensagem: string;
  imagem: string;
  horario: string; // ISO
  status: StatusEnvio;
  erro: string;
}

export interface Comissao {
  id: string;
  data: string;
  marketplace: string;
  produto: string;
  valorVenda: number;
  valorComissao: number;
}

export interface AutomacaoConfig {
  /** Aprova sozinho ofertas do radar que passarem nas regras abaixo. */
  autoAprovar: boolean;
  descontoMinAuto: number; // %
  /** Abaixo disso nunca auto-aprova (preço provavelmente lido errado). 0 = sem mínimo. */
  precoMinAuto: number;
  precoMaxAuto: number | null;
  marketplacesAuto: Marketplace[]; // vazio = todos com link de afiliado válido
  radarShopee: boolean;
  radarMercadoLivre: boolean;
  radarLomadee: boolean;
  /** Termos extras de busca, separados por vírgula. Vazio = termos por nicho. */
  termosBusca: string;
}

export interface Configuracoes {
  amazonTag: string;
  cupomNominal: string;
  idsAfiliado: Record<string, string>;
  intervaloMinutos: number;
  pausaInicio: string; // "23:00"
  pausaFim: string; // "07:00"
  automacao: AutomacaoConfig;
}

export const AUTOMACAO_PADRAO: AutomacaoConfig = {
  autoAprovar: false,
  descontoMinAuto: 20,
  precoMinAuto: 20,
  precoMaxAuto: null,
  marketplacesAuto: [],
  radarShopee: true,
  radarMercadoLivre: true,
  radarLomadee: true,
  termosBusca: "",
};

export interface EstadoApp {
  grupos: Grupo[];
  ofertas: Oferta[];
  envios: Envio[];
  comissoes: Comissao[];
  config: Configuracoes;
}
