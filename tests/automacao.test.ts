import { describe, expect, it } from "vitest";
import {
  avaliarAutoAprovacao,
  avisosMotivosFila,
  chaveDedupe,
  filtrarNovas,
  foraDeNichoLomadee,
  ordenarPorDesconto,
  parseLomadeeProdutos,
  parseLomadeeProdutosDetalhado,
  parseLomadeeShortener,
  parseMercadoLivreBusca,
  parseShopeeProductOffer,
  planejarEnvios,
  reavaliarFilaExistente,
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

describe("Etapa 3.1: reavaliação da fila e priorização", () => {
  const lomadee = (parcial: Partial<Oferta> = {}) =>
    oferta({
      marketplace: "Lomadee",
      linkOriginal: "https://www.magazineluiza.com.br/produto/p/1",
      linkAfiliado: "https://lmdee.link/abc123",
      conversao: "convertido",
      precoAntigo: 400,
      precoNovo: 340, // 15% de desconto
      ...parcial,
    });

  it("baixar o desconto mínimo de 20 para 10 aprova quem já estava na fila", () => {
    const naFila = lomadee();
    expect(reavaliarFilaExistente([naFila], [grupo], config).aprovadas).toHaveLength(0);
    const config10 = { ...config, automacao: { ...config.automacao, descontoMinAuto: 10 } };
    const r = reavaliarFilaExistente([naFila], [grupo], config10, new Date("2026-12-15T12:00:00"));
    expect(r.aprovadas).toHaveLength(1);
    expect(r.aprovadas[0].oferta.status).toBe("aprovada");
    expect(r.aprovadas[0].envios).toHaveLength(1);
    expect(r.aprovadas[0].envios[0].destino).toBe("@achadinhosjuliana");
  });

  it("não duplica envio: aprovada/agendada e duplicata na lista ficam fora", () => {
    const config10 = { ...config, automacao: { ...config.automacao, descontoMinAuto: 10 } };
    const jaAprovada = lomadee({ status: "aprovada" });
    expect(reavaliarFilaExistente([jaAprovada], [grupo], config10).aprovadas).toHaveLength(0);
    const duplicada = lomadee();
    expect(reavaliarFilaExistente([duplicada, duplicada], [grupo], config10).aprovadas).toHaveLength(1);
  });

  it("sem link de afiliado válido continua na fila com motivo resumido", () => {
    const semLink = lomadee({ linkAfiliado: "", conversao: "pendente", precoAntigo: 500, precoNovo: 300 });
    const r = reavaliarFilaExistente([semLink], [grupo], config);
    expect(r.aprovadas).toHaveLength(0);
    expect(avisosMotivosFila(r.motivos)).toContain("Fila: 1 oferta(s) sem link de afiliado válido.");
  });

  it("motivos da fila são resumidos com contagem, sem listar produto a produto", () => {
    const fracas = [1, 2, 3].map((i) =>
      lomadee({ id: `f${i}`, linkOriginal: `https://loja.exemplo/p/${i}`, precoAntigo: 400, precoNovo: 380 }),
    );
    const r = reavaliarFilaExistente(fracas, [grupo], config);
    expect(r.aprovadas).toHaveLength(0);
    expect(avisosMotivosFila(r.motivos)).toEqual([
      "Fila: 3 oferta(s) abaixo do desconto mínimo de 20%.",
    ]);
  });

  it("ordena candidatas por maior desconto, desempate menor preço, sem preço antigo por último", () => {
    const candidatas = [
      { oferta: lomadee({ id: "a", precoAntigo: 400, precoNovo: 340 }) }, // 15%
      { oferta: lomadee({ id: "b", precoAntigo: 500, precoNovo: 250 }) }, // 50%
      { oferta: lomadee({ id: "c", precoAntigo: null, precoNovo: 100 }) }, // 0%
      { oferta: lomadee({ id: "d", precoAntigo: 200, precoNovo: 100 }) }, // 50%, mais barata
    ];
    const ordenadas = ordenarPorDesconto(candidatas, (c) => c.oferta).map((c) => c.oferta.id);
    expect(ordenadas).toEqual(["d", "b", "a", "c"]);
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

describe("Etapa 3.2: trava de preço/desconto suspeito", () => {
  const lomadee = (parcial: Partial<Oferta> = {}) =>
    oferta({
      marketplace: "Lomadee",
      linkOriginal: "https://loja.exemplo/air-fryer/p/1",
      linkAfiliado: "https://lmdee.link/abc123",
      conversao: "convertido",
      ...parcial,
    });

  it("905,08 -> 6,28 (99% OFF) NÃO auto-aprova e fica na fila com motivo", () => {
    const absurda = lomadee({ precoAntigo: 905.08, precoNovo: 6.28 });
    const r = avaliarAutoAprovacao(absurda, { ...config.automacao, descontoMinAuto: 5 });
    expect(r.aprova).toBe(false);
    expect(r.motivos.join(" ")).toContain("desconto suspeito de 99%");
    const reav = reavaliarFilaExistente([absurda], [grupo], {
      ...config,
      automacao: { ...config.automacao, descontoMinAuto: 5 },
    });
    expect(reav.aprovadas).toHaveLength(0);
    expect(avisosMotivosFila(reav.motivos)).toContain(
      "Fila: 1 oferta(s) com desconto suspeito acima de 70% — conferir preço.",
    );
  });

  it("desconto de 50% continua auto-aprovando", () => {
    const boa = lomadee({ precoAntigo: 500, precoNovo: 250 });
    expect(avaliarAutoAprovacao(boa, config.automacao).aprova).toBe(true);
  });

  it("parser Lomadee descarta par absurdo e não inventa % OFF", () => {
    const candidatas = parseLomadeeProdutos({
      data: [{
        id: "af1", name: "Fritadeira Air Fryer Itatiaia 8 Litros", isAvailable: true,
        url: "https://loja.exemplo/air-fryer/p/1", organizationId: "org-1",
        pricing: [{ originalPrice: 90508, currentPrice: 628 }],
      }],
    });
    expect(candidatas).toHaveLength(1);
    expect(candidatas[0].oferta.precoAntigo).toBeNull();
    expect(candidatas[0].oferta.conversaoNota).toContain("suspeito");
    // Sem preço antigo não auto-aprova por desconto fantasma.
    const convertida = { ...candidatas[0].oferta, linkAfiliado: "https://lmdee.link/abc123", conversao: "convertido" as const };
    expect(avaliarAutoAprovacao(convertida, { ...config.automacao, descontoMinAuto: 5 }).aprova).toBe(false);
  });

  it("parser prefere par coerente da mesma fonte a campo solto absurdo", () => {
    const candidatas = parseLomadeeProdutos({
      data: [{
        id: "af2", name: "Air Fryer 5L", isAvailable: true,
        url: "https://loja.exemplo/air-fryer/p/2", organizationId: "org-1",
        pricing: [{ value: 628 }, { originalPrice: 50000, currentPrice: 25000 }],
      }],
    });
    expect(candidatas[0].oferta.precoNovo).toBe(250);
    expect(candidatas[0].oferta.precoAntigo).toBe(500);
  });

  it("suspeita vai para o fim da ordenação por desconto", () => {
    const candidatas = [
      { oferta: lomadee({ id: "suspeita", precoAntigo: 905.08, precoNovo: 6.28 }) },
      { oferta: lomadee({ id: "boa", precoAntigo: 500, precoNovo: 250 }) },
    ];
    expect(ordenarPorDesconto(candidatas, (c) => c.oferta).map((c) => c.oferta.id)).toEqual(["boa", "suspeita"]);
  });
});

describe("Etapa 3.3: preço mínimo, preço muito baixo, fora de nicho e título genérico", () => {
  const lomadee = (parcial: Partial<Oferta> = {}) =>
    oferta({
      marketplace: "Lomadee",
      linkOriginal: "https://loja.exemplo/produto/p/1",
      linkAfiliado: "https://lmdee.link/abc123",
      conversao: "convertido",
      ...parcial,
    });
  const auto10 = { ...config.automacao, descontoMinAuto: 10 };

  it("padrão do preço mínimo automático é R$ 20", () => {
    expect(AUTOMACAO_PADRAO.precoMinAuto).toBe(20);
  });

  it('bug real 2: livro "Tênis" de R$ 1,70 por R$ 1,53 NÃO auto-aprova nem na reavaliação', () => {
    const livro = lomadee({ titulo: "Tênis", precoAntigo: 1.7, precoNovo: 1.53, nichos: ["Moda"] });
    const r = avaliarAutoAprovacao(livro, auto10);
    expect(r.aprova).toBe(false);
    expect(r.motivos.join(" ")).toContain("abaixo do mínimo automático");
    expect(r.motivos.join(" ")).toContain("título genérico");
    const reav = reavaliarFilaExistente([livro], [grupo], { ...config, automacao: auto10 });
    expect(reav.aprovadas).toHaveLength(0);
    const avisos = avisosMotivosFila(reav.motivos);
    expect(avisos.join(" ")).toMatch(/Fila: 1 oferta\(s\) abaixo do preço mínimo automático de R\$\s?20,00\./);
    expect(avisos).toContain("Fila: 1 oferta(s) com título genérico — conferir o produto.");
  });

  it("preço mínimo é configurável: R$ 15 segura no padrão, aprova com mínimo 10 ou 0", () => {
    const barata = lomadee({ titulo: "Fone Bluetooth Sem Fio", precoAntigo: 30, precoNovo: 15 });
    expect(avaliarAutoAprovacao(barata, auto10).aprova).toBe(false);
    expect(avaliarAutoAprovacao(barata, { ...auto10, precoMinAuto: 10 }).aprova).toBe(true);
    expect(avaliarAutoAprovacao(barata, { ...auto10, precoMinAuto: 0 }).aprova).toBe(true);
    // Exatamente no mínimo aprova; acima do mínimo com desconto bom aprova.
    expect(avaliarAutoAprovacao(lomadee({ titulo: "Fone Bluetooth Sem Fio", precoAntigo: 40, precoNovo: 20 }), auto10).aprova).toBe(true);
  });

  it("parser Lomadee marca preço muito baixo (170/153) sem adivinhar x100 e segura na fila", () => {
    const candidatas = parseLomadeeProdutos({
      data: [{
        id: "lv1", name: "Produto Exemplo Teste", isAvailable: true,
        url: "https://loja.exemplo/produto/p/9", organizationId: "org-1",
        pricing: [{ originalPrice: 170, currentPrice: 153 }],
      }],
    });
    expect(candidatas).toHaveLength(1);
    expect(candidatas[0].oferta.precoNovo).toBe(1.53); // não vira 153 sozinho
    expect(candidatas[0].oferta.precoAntigo).toBe(1.7);
    expect(candidatas[0].oferta.suspeito).toContain("preço muito baixo");
    expect(candidatas[0].oferta.conversaoNota).toContain("preço muito baixo");
    // Mesmo com preço mínimo desligado, a suspeita segura a auto-aprovação.
    const convertida = { ...candidatas[0].oferta, linkAfiliado: "https://lmdee.link/abc123", conversao: "convertido" as const };
    const r = avaliarAutoAprovacao(convertida, { ...auto10, precoMinAuto: 0 });
    expect(r.aprova).toBe(false);
    expect(r.motivos.join(" ")).toContain("preço muito baixo");
  });

  it("preço plausível da Lomadee não ganha suspeita de preço baixo", () => {
    const candidatas = parseLomadeeProdutos({
      data: [{
        id: "ok1", name: "Air Fryer 5L Digital", isAvailable: true,
        url: "https://loja.exemplo/air-fryer/p/1", organizationId: "org-1",
        pricing: [{ originalPrice: 59990, currentPrice: 34990 }],
      }],
    });
    expect(candidatas[0].oferta.suspeito).toBeUndefined();
  });

  it("livro/ebook/revista/curso não entram na fila automática e são contados", () => {
    const base = {
      isAvailable: true, organizationId: "org-1",
      pricing: [{ originalPrice: 59990, currentPrice: 34990 }],
    };
    const resultado = parseLomadeeProdutosDetalhado({
      data: [
        { ...base, id: "1", name: "Tênis", category: "Livros", url: "https://loja.exemplo/livro/1" },
        { ...base, id: "2", name: "E-book de Receitas Fit", url: "https://loja.exemplo/ebook/2" },
        { ...base, id: "3", name: "Revista Moda Edição 10", url: "https://loja.exemplo/revista/3" },
        { ...base, id: "4", name: "Curso de Maquiagem Completo", url: "https://loja.exemplo/curso/4" },
        { ...base, id: "5", name: "Tênis de Corrida Masculino", category: "Moda", url: "https://loja.exemplo/tenis/5" },
      ],
    });
    expect(resultado.bloqueadasForaNicho).toBe(4);
    expect(resultado.candidatas).toHaveLength(1);
    expect(resultado.candidatas[0].oferta.titulo).toBe("Tênis de Corrida Masculino");
  });

  it('palavra inteira sem acento: "curso" bloqueia, "recursos"/"concurso" não', () => {
    expect(foraDeNichoLomadee(["Curso de Inglês"])).toBe(true);
    expect(foraDeNichoLomadee(["Livro de Receitas"])).toBe(true);
    expect(foraDeNichoLomadee(["Organizador de Recursos Domésticos"])).toBe(false);
    expect(foraDeNichoLomadee(["Kit Concurso Público Aprovado"])).toBe(false);
    expect(foraDeNichoLomadee(["Tênis de Corrida"])).toBe(false);
  });

  it("título com menos de 3 palavras segura; 3+ palavras com preço bom aprova", () => {
    const generica = lomadee({ titulo: "Fone Bluetooth", precoAntigo: 300, precoNovo: 150 });
    const r = avaliarAutoAprovacao(generica, auto10);
    expect(r.aprova).toBe(false);
    expect(r.motivos.join(" ")).toContain("título genérico");
    const boa = lomadee({ titulo: "Fone Bluetooth Sem Fio", precoAntigo: 300, precoNovo: 150 });
    expect(avaliarAutoAprovacao(boa, auto10).aprova).toBe(true);
  });
});
