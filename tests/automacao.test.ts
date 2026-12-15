import { describe, expect, it } from "vitest";
import {
  avaliarAutoAprovacao,
  chaveDedupe,
  filtrarNovas,
  parseLomadeeProdutos,
  parseLomadeeShortener,
  parseMercadoLivreBusca,
  parseShopeeProductOffer,
  planejarEnvios,
  segredoConfere,
  temLinkAfiliadoValido,
  termosDoRadar,
} from "../lib/automacao";
import { detectarMarketplace, ehLinkAfiliadoLomadee, ehLinkAfiliadoMercadoLivre } from "../lib/regras";
import { AUTOMACAO_PADRAO, type Configuracoes, type Grupo, type Oferta } from "../lib/types";

function oferta(parcial: Partial<Oferta> = {}): Oferta {
  return {
    id: "o1", titulo: "Air Fryer 5L digital", linkOriginal: "https://shopee.com.br/item/1",
    linkAfiliado: "https://s.shopee.com.br/abc", conversao: "convertido", conversaoNota: "",
    marketplace: "Shopee", precoAntigo: 500, precoNovo: 300, cupom: "", imagem: "",
    nichos: ["Casa/Cozinha"], classificacaoIncerta: false, status: "fila",
    prioridade: false, criadaEm: new Date().toISOString(), ...parcial,
  };
}

const config: Configuracoes = {
  amazonTag: "", cupomNominal: "", idsAfiliado: {}, intervaloMinutos: 30,
  pausaInicio: "23:00", pausaFim: "07:00",
  automacao: { ...AUTOMACAO_PADRAO, autoAprovar: true, descontoMinAuto: 20 },
};

const grupo: Grupo = {
  id: "g1", nome: "Achadinhos", canal: "telegram", destino: "@achadinhosjuliana",
  nichos: ["Geral"], marketplaces: [], precoMin: null, precoMax: null, descontoMin: 0,
  palavrasPermitidas: [], palavrasProibidas: ["réplica"], ativo: true,
};

describe("meli.la", () => {
  it("detecta meli.la e /sec/ como Mercado Livre afiliado", () => {
    expect(detectarMarketplace("https://meli.la/1yhVq3C")).toBe("Mercado Livre");
    expect(detectarMarketplace("https://www.mercadolivre.com.br/sec/abc123")).toBe("Mercado Livre");
    expect(ehLinkAfiliadoMercadoLivre("https://meli.la/1yhVq3C")).toBe(true);
    expect(ehLinkAfiliadoMercadoLivre("https://www.mercadolivre.com.br/produto")).toBe(false);
  });
});

describe("dedupe", () => {
  it("mesma oferta com query diferente gera a mesma chave", () => {
    const a = oferta();
    const b = oferta({ id: "o2", linkOriginal: "https://shopee.com.br/item/1?utm=x" });
    expect(chaveDedupe(a)).toBe(chaveDedupe(b));
    expect(filtrarNovas([a, b], new Set())).toHaveLength(1);
    expect(filtrarNovas([a], new Set([chaveDedupe(a)]))).toHaveLength(0);
  });
});

describe("auto-aprovação", () => {
  it("aprova Shopee com offerLink e desconto suficiente", () => {
    expect(avaliarAutoAprovacao(oferta(), config.automacao).aprova).toBe(true);
  });
  it("não aprova com auto-aprovação desligada", () => {
    expect(avaliarAutoAprovacao(oferta(), { ...config.automacao, autoAprovar: false }).aprova).toBe(false);
  });
  it("não aprova desconto abaixo do mínimo nem preço acima do máximo", () => {
    expect(avaliarAutoAprovacao(oferta({ precoAntigo: 320 }), config.automacao).aprova).toBe(false);
    expect(avaliarAutoAprovacao(oferta(), { ...config.automacao, precoMaxAuto: 200 }).aprova).toBe(false);
  });
  it("Mercado Livre sem meli.la nunca auto-aprova (pendente de conversão)", () => {
    const ml = oferta({
      marketplace: "Mercado Livre", linkOriginal: "https://www.mercadolivre.com.br/item",
      linkAfiliado: "", conversao: "pendente",
    });
    const r = avaliarAutoAprovacao(ml, config.automacao);
    expect(r.aprova).toBe(false);
    expect(r.motivos.join(" ")).toContain("conversão manual pendente");
    expect(temLinkAfiliadoValido(ml)).toBe(false);
  });
  it("Mercado Livre com meli.la colado pode auto-aprovar", () => {
    const ml = oferta({
      marketplace: "Mercado Livre", linkOriginal: "https://www.mercadolivre.com.br/item",
      linkAfiliado: "https://meli.la/1yhVq3C", conversao: "manual",
    });
    expect(avaliarAutoAprovacao(ml, config.automacao).aprova).toBe(true);
  });
  it("respeita marketplaces permitidos", () => {
    expect(avaliarAutoAprovacao(oferta(), { ...config.automacao, marketplacesAuto: ["Amazon"] }).aprova).toBe(false);
  });
});

describe("parsers do radar", () => {
  it("Shopee productOfferV2 vira oferta com offerLink de afiliado", () => {
    const dados = {
      data: {
        productOfferV2: {
          nodes: [{
            itemId: 123, productName: "Air Fryer 5L", priceMin: "299.90", priceDiscountRate: 40,
            imageUrl: "https://img.exemplo/a.jpg", productLink: "https://shopee.com.br/item/123",
            offerLink: "https://s.shopee.com.br/xyz",
          }, { productName: "", priceMin: "10" }],
        },
      },
    };
    const ofertas = parseShopeeProductOffer(dados);
    expect(ofertas).toHaveLength(1);
    expect(ofertas[0].linkAfiliado).toBe("https://s.shopee.com.br/xyz");
    expect(ofertas[0].conversao).toBe("convertido");
    expect(ofertas[0].precoAntigo).toBeCloseTo(499.83, 1);
  });
  it("Mercado Livre vira pendente sem link de afiliado", () => {
    const dados = {
      results: [{
        id: "MLB123", title: "Controle PS5 DualSense", price: 349.9, original_price: 499.9,
        permalink: "https://www.mercadolivre.com.br/controle/p/MLB123", thumbnail: "http://img.exemplo/c.jpg",
      }],
    };
    const ofertas = parseMercadoLivreBusca(dados);
    expect(ofertas).toHaveLength(1);
    expect(ofertas[0].linkAfiliado).toBe("");
    expect(ofertas[0].conversao).toBe("pendente");
    expect(avaliarAutoAprovacao(ofertas[0], config.automacao).aprova).toBe(false);
  });
  it("resposta vazia/estranha não quebra", () => {
    expect(parseShopeeProductOffer(null)).toEqual([]);
    expect(parseMercadoLivreBusca({})).toEqual([]);
  });
});

describe("Lomadee", () => {
  const produto = {
    id: "abc-123", organizationId: "org-magalu", isAvailable: true,
    name: "Air Fryer 5L Digital", url: "https://www.magazineluiza.com.br/air-fryer/p/123",
    images: [{ url: "https://img.exemplo/fryer.jpg" }],
    brands: [{ name: "Magalu" }],
    pricing: { originalPrice: 59990, price: 34990 },
  };

  it("produto vira candidata com preço em centavos convertido e sem link ainda", () => {
    const candidatas = parseLomadeeProdutos({ data: [produto] });
    expect(candidatas).toHaveLength(1);
    expect(candidatas[0].organizationId).toBe("org-magalu");
    expect(candidatas[0].loja).toBe("Magalu");
    expect(candidatas[0].oferta.marketplace).toBe("Lomadee");
    expect(candidatas[0].oferta.precoNovo).toBe(349.9);
    expect(candidatas[0].oferta.precoAntigo).toBe(599.9);
    expect(candidatas[0].oferta.linkAfiliado).toBe("");
    expect(candidatas[0].oferta.conversao).toBe("pendente");
    expect(temLinkAfiliadoValido(candidatas[0].oferta)).toBe(false);
  });

  it("aceita variantes de campo: title/link, pricing em array, imagem string", () => {
    const candidatas = parseLomadeeProdutos({
      data: [{
        id: 42, organizationId: "org-kabum", isAvailable: true,
        title: "Fone Bluetooth X", link: "https://www.kabum.com.br/produto/42",
        images: ["http://img.exemplo/fone.jpg"],
        pricing: [{ listPrice: 29900, currentPrice: 14900 }],
      }],
    });
    expect(candidatas).toHaveLength(1);
    expect(candidatas[0].oferta.titulo).toBe("Fone Bluetooth X");
    expect(candidatas[0].oferta.precoNovo).toBe(149);
    expect(candidatas[0].oferta.precoAntigo).toBe(299);
    expect(candidatas[0].oferta.imagem).toBe("https://img.exemplo/fone.jpg");
  });

  it("descarta indisponível, sem preço, sem organizationId e URL não-https", () => {
    const candidatas = parseLomadeeProdutos({
      data: [
        { ...produto, id: "1", isAvailable: false },
        { ...produto, id: "2", pricing: { price: 0 } },
        { ...produto, id: "3", pricing: {} },
        { ...produto, id: "4", organizationId: "" },
        { ...produto, id: "5", url: "http://loja.exemplo/produto" },
        { ...produto, id: "6", name: "" },
      ],
    });
    expect(candidatas).toEqual([]);
    expect(parseLomadeeProdutos(null)).toEqual([]);
    expect(parseLomadeeProdutos({})).toEqual([]);
  });

  it("preço antigo só entra se maior que o atual", () => {
    const candidatas = parseLomadeeProdutos({
      data: [{ ...produto, pricing: { originalPrice: 30000, price: 34990 } }],
    });
    expect(candidatas[0].oferta.precoAntigo).toBeNull();
  });

  it("shortener devolve o primeiro shortUrl https do array de canais", () => {
    const dados = [
      { id: "canal-1", name: "Telegram", availableChannel: true, shortUrls: ["https://lmdee.link/abc123"] },
      { id: "canal-2", name: "Site", availableChannel: true, shortUrls: ["https://lmdee.link/xyz789"] },
    ];
    expect(parseLomadeeShortener(dados)).toBe("https://lmdee.link/abc123");
  });

  it("shortener sem shortUrls devolve null (nunca inventa link)", () => {
    expect(parseLomadeeShortener([{ id: "c1", shortUrls: [], message: "canal indisponível" }])).toBeNull();
    expect(parseLomadeeShortener([])).toBeNull();
    expect(parseLomadeeShortener(null)).toBeNull();
    expect(parseLomadeeShortener({ data: [{ shortUrls: ["http://lmdee.link/inseguro"] }] })).toBeNull();
  });

  it("link curto Lomadee é válido para auto-aprovar; URL da loja nunca", () => {
    expect(ehLinkAfiliadoLomadee("https://lmdee.link/abc123")).toBe(true);
    expect(ehLinkAfiliadoLomadee("https://compre.vc/abc123")).toBe(true);
    expect(ehLinkAfiliadoLomadee("https://oferta.vc/abc123")).toBe(true);
    expect(ehLinkAfiliadoLomadee("https://www.magazineluiza.com.br/air-fryer/p/123")).toBe(false);
    expect(detectarMarketplace("https://lmdee.link/abc123")).toBe("Lomadee");

    const convertida = oferta({
      marketplace: "Lomadee",
      linkOriginal: "https://www.magazineluiza.com.br/air-fryer/p/123",
      linkAfiliado: "https://lmdee.link/abc123",
      conversao: "convertido",
    });
    expect(temLinkAfiliadoValido(convertida)).toBe(true);
    expect(avaliarAutoAprovacao(convertida, config.automacao).aprova).toBe(true);

    const semRastreio = oferta({
      marketplace: "Lomadee",
      linkOriginal: "https://www.magazineluiza.com.br/air-fryer/p/123",
      linkAfiliado: "https://www.magazineluiza.com.br/air-fryer/p/123",
      conversao: "convertido",
    });
    expect(temLinkAfiliadoValido(semRastreio)).toBe(false);
    expect(avaliarAutoAprovacao(semRastreio, config.automacao).aprova).toBe(false);
  });
});

describe("cron auth e agenda", () => {
  it("aceita Bearer e x-cron-secret, recusa errado/ausente/sem segredo", () => {
    expect(segredoConfere(new Headers({ authorization: "Bearer abc" }), "abc")).toBe(true);
    expect(segredoConfere(new Headers({ "x-cron-secret": "abc" }), "abc")).toBe(true);
    expect(segredoConfere(new Headers({ authorization: "Bearer xyz" }), "abc")).toBe(false);
    expect(segredoConfere(new Headers(), "abc")).toBe(false);
    expect(segredoConfere(new Headers({ authorization: "Bearer abc" }), undefined)).toBe(false);
  });
  it("planeja envio só para grupo com destino e fora da pausa", () => {
    const semDestino = { ...grupo, id: "g2", destino: "" };
    const envios = planejarEnvios(oferta(), [grupo, semDestino], config, new Date("2026-12-15T12:00:00"));
    expect(envios).toHaveLength(1);
    expect(envios[0].destino).toBe("@achadinhosjuliana");
    expect(envios[0].mensagem).toContain("https://s.shopee.com.br/abc");
  });
  it("termos do radar vêm dos nichos ou dos termos próprios", () => {
    expect(termosDoRadar([grupo], config.automacao).length).toBeGreaterThan(0);
    expect(termosDoRadar([grupo], { ...config.automacao, termosBusca: "air fryer, fone" })).toEqual(["air fryer", "fone"]);
  });
});
