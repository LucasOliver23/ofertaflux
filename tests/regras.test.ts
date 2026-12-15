import { describe, expect, it } from "vitest";
import {
  avaliarGrupo,
  classificarPorTitulo,
  converterAmazon,
  descontoPercentual,
  detectarMarketplace,
  foraDaPausa,
  horariosDeEnvio,
  montarMensagem,
  pontoDeEquilibrio,
  rotear,
} from "../lib/regras";
import type { Grupo, Oferta } from "../lib/types";

function grupo(parcial: Partial<Grupo>): Grupo {
  return {
    id: Math.random().toString(36).slice(2),
    nome: "Grupo",
    canal: "telegram",
    destino: "-100123",
    nichos: ["Geral"],
    marketplaces: [],
    precoMin: null,
    precoMax: null,
    descontoMin: 0,
    palavrasPermitidas: [],
    palavrasProibidas: [],
    ativo: true,
    ...parcial,
  };
}

function oferta(parcial: Partial<Oferta>): Oferta {
  return {
    id: "o1",
    titulo: "Escova secadora elétrica 3 em 1",
    linkOriginal: "https://www.amazon.com.br/dp/ABC",
    linkAfiliado: "https://www.amazon.com.br/dp/ABC?tag=lucas-20",
    conversao: "convertido",
    conversaoNota: "",
    marketplace: "Amazon",
    precoAntigo: 200,
    precoNovo: 120,
    cupom: "",
    imagem: "",
    nichos: ["Beleza", "Eletrônicos"],
    classificacaoIncerta: false,
    status: "fila",
    prioridade: false,
    criadaEm: new Date().toISOString(),
    ...parcial,
  };
}

describe("classificação por palavra-chave", () => {
  it("escova secadora cai em Beleza e Eletrônicos", () => {
    expect(classificarPorTitulo("Escova secadora elétrica")).toEqual(
      expect.arrayContaining(["Beleza", "Eletrônicos"]),
    );
  });
  it("air fryer cai em Casa/Cozinha", () => {
    expect(classificarPorTitulo("Air Fryer 5L digital")).toContain("Casa/Cozinha");
  });
  it("título desconhecido não inventa categoria", () => {
    expect(classificarPorTitulo("Produto misterioso xyz")).toEqual([]);
  });
});

describe("filtro por nicho e roteamento", () => {
  const beleza = grupo({ nome: "Beleza em Oferta", nichos: ["Beleza"] });
  const tech = grupo({ nome: "Tech Barato", nichos: ["Eletrônicos"] });
  const casa = grupo({ nome: "Casa VIP", nichos: ["Casa/Cozinha"] });
  const geral = grupo({ nome: "Achadinhos do Dia", nichos: ["Geral"] });

  it("oferta de dois nichos vai para os dois grupos + geral", () => {
    const r = rotear(oferta({}), [beleza, tech, casa, geral]);
    expect(r.destinos.map((g) => g.nome)).toEqual(["Beleza em Oferta", "Tech Barato", "Achadinhos do Dia"]);
    expect(r.bloqueados[0].grupo.nome).toBe("Casa VIP");
    expect(r.bloqueados[0].motivos.join(" ")).toContain("nicho fora");
  });

  it("grupo com vários nichos aceita qualquer um deles", () => {
    const misto = grupo({ nome: "Beleza+Tech", nichos: ["Beleza", "Eletrônicos"] });
    expect(avaliarGrupo(oferta({ nichos: ["Eletrônicos"] }), misto).passa).toBe(true);
    expect(avaliarGrupo(oferta({ nichos: ["Moda"] }), misto).passa).toBe(false);
  });

  it("palavra proibida bloqueia com motivo", () => {
    const g = grupo({ palavrasProibidas: ["réplica"] });
    const r = avaliarGrupo(oferta({ titulo: "Perfume réplica importado" }), g);
    expect(r.passa).toBe(false);
    expect(r.motivos.join(" ")).toContain("palavra proibida");
  });

  it("preço, desconto e marketplace fora do filtro bloqueiam", () => {
    expect(avaliarGrupo(oferta({ precoNovo: 500 }), grupo({ precoMax: 200 })).passa).toBe(false);
    expect(avaliarGrupo(oferta({ precoNovo: 5 }), grupo({ precoMin: 20 })).passa).toBe(false);
    // 200 -> 120 = 40% de desconto; mínimo de 50% bloqueia
    expect(avaliarGrupo(oferta({}), grupo({ descontoMin: 50 })).passa).toBe(false);
    expect(avaliarGrupo(oferta({}), grupo({ descontoMin: 30 })).passa).toBe(true);
    expect(avaliarGrupo(oferta({}), grupo({ marketplaces: ["Shopee"] })).passa).toBe(false);
  });

  it("grupo pausado não recebe", () => {
    expect(avaliarGrupo(oferta({}), grupo({ ativo: false })).passa).toBe(false);
  });
});

describe("conversão Amazon", () => {
  it("aplica a tag e troca tag antiga", () => {
    const r = converterAmazon("https://www.amazon.com.br/dp/ABC?tag=outro-20", "lucas-20");
    expect(r.link).toContain("tag=lucas-20");
    expect(r.link).not.toContain("outro-20");
  });
  it("sem tag cadastrada, não inventa link", () => {
    const r = converterAmazon("https://www.amazon.com.br/dp/ABC", "");
    expect(r.link).toBe("https://www.amazon.com.br/dp/ABC");
    expect(r.nota).toContain("tag");
  });
});

describe("agenda e intervalo", () => {
  it("espaça envios pelo intervalo", () => {
    const inicio = new Date(2026, 11, 15, 10, 0, 0);
    const horarios = horariosDeEnvio(3, inicio, 30, "23:00", "07:00");
    expect(horarios[0].getHours()).toBe(10);
    expect(horarios[1].getMinutes()).toBe(30);
    expect(horarios[2].getHours()).toBe(11);
  });
  it("empurra horário da madrugada para depois da pausa", () => {
    const madrugada = new Date(2026, 11, 15, 2, 0, 0);
    const fora = foraDaPausa(madrugada, "23:00", "07:00");
    expect(fora.getHours()).toBe(7);
    const noite = new Date(2026, 11, 15, 23, 30, 0);
    const fora2 = foraDaPausa(noite, "23:00", "07:00");
    expect(fora2.getDate()).toBe(16);
    expect(fora2.getHours()).toBe(7);
  });
});

describe("mensagem, desconto e equilíbrio", () => {
  it("desconto percentual", () => {
    expect(descontoPercentual(200, 120)).toBe(40);
    expect(descontoPercentual(null, 120)).toBe(0);
  });
  it("mensagem leva preço, cupom e link de afiliado", () => {
    const msg = montarMensagem(oferta({ cupom: "BELEZA10" }));
    expect(msg).toContain("BELEZA10");
    expect(msg).toContain("tag=lucas-20");
    expect(msg).toContain("40% OFF");
  });
  it("ponto de equilíbrio", () => {
    expect(pontoDeEquilibrio(60, 5)).toBe(12);
    expect(pontoDeEquilibrio(60, 0)).toBeNull();
  });
  it("detecta marketplace pelo link", () => {
    expect(detectarMarketplace("https://shopee.com.br/produto")).toBe("Shopee");
    expect(detectarMarketplace("https://www.mercadolivre.com.br/p/1")).toBe("Mercado Livre");
    expect(detectarMarketplace("https://exemplo.com")).toBeNull();
  });
});
