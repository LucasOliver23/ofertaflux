"use client";

import { useEffect, useMemo, useState } from "react";
import {
  classificarPorTitulo,
  converterAmazon,
  descontoPercentual,
  detectarMarketplace,
  ehLinkAfiliadoMercadoLivre,
  formatarReais,
  horariosDeEnvio,
  montarMensagem,
  parseNumero,
  pontoDeEquilibrio,
  rotear,
} from "../lib/regras";
import {
  AUTOMACAO_PADRAO,
  MARKETPLACES,
  NICHOS,
  type Comissao,
  type Envio,
  type EstadoApp,
  type Grupo,
  type Marketplace,
  type Nicho,
  type Oferta,
} from "../lib/types";

const CHAVE = "ofertaflux-v1";
type Tela = "inicio" | "fila" | "grupos" | "links" | "agenda" | "comissoes" | "automacao" | "regras";
type Conexoes = { telegram: boolean; shopee: boolean; lomadee?: boolean; whatsapp: boolean; supabase?: boolean; cron?: boolean };

function id(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
}

function grupoBase(nome: string, nichos: Nicho[]): Grupo {
  return {
    id: id(), nome, canal: "telegram", destino: "", nichos, marketplaces: [],
    precoMin: null, precoMax: null, descontoMin: 0,
    palavrasPermitidas: [], palavrasProibidas: ["réplica", "falsificado"], ativo: true,
  };
}

function estadoInicial(): EstadoApp {
  const grupos = [
    grupoBase("Beleza em Oferta", ["Beleza"]),
    grupoBase("Tech Barato", ["Eletrônicos"]),
    grupoBase("Casa & Cozinha VIP", ["Casa/Cozinha"]),
    grupoBase("Achadinhos do Dia", ["Geral"]),
  ];
  const ofertas: Oferta[] = [
    {
      id: id(), titulo: "Escova secadora elétrica 3 em 1 (exemplo)", linkOriginal: "https://www.amazon.com.br/dp/EXEMPLO",
      linkAfiliado: "", conversao: "pendente", conversaoNota: "Cadastre sua tag Amazon para converter.",
      marketplace: "Amazon", precoAntigo: 249.9, precoNovo: 139.9, cupom: "", imagem: "",
      nichos: ["Beleza", "Eletrônicos"], classificacaoIncerta: false, status: "fila",
      prioridade: false, exemplo: true, criadaEm: new Date().toISOString(),
    },
    {
      id: id(), titulo: "Air Fryer 5L digital (exemplo)", linkOriginal: "https://shopee.com.br/exemplo",
      linkAfiliado: "", conversao: "pendente", conversaoNota: "Cole seu link de afiliado ou configure a Shopee Open API.",
      marketplace: "Shopee", precoAntigo: 599, precoNovo: 349, cupom: "", imagem: "",
      nichos: ["Casa/Cozinha"], classificacaoIncerta: false, status: "fila",
      prioridade: false, exemplo: true, criadaEm: new Date().toISOString(),
    },
  ];
  return {
    grupos, ofertas, envios: [], comissoes: [],
    config: { amazonTag: "", cupomNominal: "", idsAfiliado: {}, intervaloMinutos: 30, pausaInicio: "23:00", pausaFim: "07:00", automacao: { ...AUTOMACAO_PADRAO } },
  };
}

const TELAS: { chave: Tela; rotulo: string; icone: string; cor: string }[] = [
  { chave: "inicio", rotulo: "Início", icone: "⌂", cor: "#22e07a" },
  { chave: "fila", rotulo: "Fila", icone: "☰", cor: "#38bdf8" },
  { chave: "grupos", rotulo: "Grupos", icone: "◎", cor: "#f472b6" },
  { chave: "links", rotulo: "Links", icone: "⛓", cor: "#facc15" },
  { chave: "agenda", rotulo: "Agenda", icone: "◷", cor: "#a78bfa" },
  { chave: "comissoes", rotulo: "Comissões", icone: "R$", cor: "#34d399" },
  { chave: "automacao", rotulo: "Automação", icone: "◉", cor: "#22e07a" },
  { chave: "regras", rotulo: "Regras", icone: "⚙", cor: "#fb923c" },
];

export default function Pagina() {
  const [tela, setTela] = useState<Tela>("inicio");
  const [estado, setEstado] = useState<EstadoApp | null>(null);
  const [aviso, setAviso] = useState("");
  const [conexoes, setConexoes] = useState<Conexoes | null>(null);

  useEffect(() => {
    try {
      const salvo = localStorage.getItem(CHAVE);
      if (salvo) {
        const parsed = JSON.parse(salvo) as EstadoApp;
        // Migração Etapa 1 -> 2: config antiga não tem automacao.
        parsed.config = { ...estadoInicial().config, ...parsed.config, automacao: { ...AUTOMACAO_PADRAO, ...(parsed.config?.automacao || {}) } };
        setEstado(parsed);
      } else setEstado(estadoInicial());
    } catch {
      setEstado(estadoInicial());
    }
    fetch("/api/conexoes/status").then((r) => r.json()).then(setConexoes).catch(() => setConexoes(null));
  }, []);

  useEffect(() => {
    if (estado) localStorage.setItem(CHAVE, JSON.stringify(estado));
  }, [estado]);

  if (!estado) return <main className="p-6 font-bold">Carregando OfertaFlux…</main>;

  const atualizar = (fn: (e: EstadoApp) => EstadoApp) => setEstado((e) => (e ? fn(e) : e));
  const fila = estado.ofertas.filter((o) => o.status === "fila");
  const agendados = estado.envios.filter((e) => e.status === "agendado");
  const totalComissao = estado.comissoes.reduce((s, c) => s + c.valorComissao, 0);

  return (
    <main className="mx-auto max-w-5xl px-4 pb-28 pt-5 md:pb-10">
      <header className="mb-5 flex items-center gap-3">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-verde text-2xl font-black text-black shadow-brilho">⚡</div>
        <div>
          <h1 className="text-2xl font-black tracking-tight">Oferta<span className="text-verde">Flux</span></h1>
          <p className="text-sm text-suave">Ofertas de afiliado com filtro por nicho, sem estoque.</p>
        </div>
      </header>

      {aviso && (
        <div className="mb-4 rounded-xl border border-verde/50 bg-verde/10 px-4 py-3 text-sm font-semibold">
          {aviso}
          <button className="float-right font-black" onClick={() => setAviso("")}>✕</button>
        </div>
      )}

      <nav className="mb-5 hidden gap-2 md:flex">
        {TELAS.map((t) => (
          <button key={t.chave} onClick={() => setTela(t.chave)}
            className={`rounded-xl px-4 py-2 font-bold ${tela === t.chave ? "bg-verde text-black" : "bg-cartao text-suave"}`}>
            {t.rotulo}
          </button>
        ))}
      </nav>

      {tela === "inicio" && (
        <Inicio estado={estado} fila={fila.length} agendados={agendados.length}
          totalComissao={totalComissao} conexoes={conexoes} irPara={setTela} />
      )}
      {tela === "fila" && (
        <Fila estado={estado} atualizar={atualizar} setAviso={setAviso} conexoes={conexoes} />
      )}
      {tela === "grupos" && <Grupos estado={estado} atualizar={atualizar} setAviso={setAviso} />}
      {tela === "links" && <Links estado={estado} atualizar={atualizar} setAviso={setAviso} conexoes={conexoes} />}
      {tela === "agenda" && <Agenda estado={estado} atualizar={atualizar} setAviso={setAviso} />}
      {tela === "comissoes" && <Comissoes estado={estado} atualizar={atualizar} setAviso={setAviso} />}
      {tela === "automacao" && (
        <Automacao estado={estado} atualizar={atualizar} setAviso={setAviso} conexoes={conexoes} />
      )}
      {tela === "regras" && (
        <Regras estado={estado} atualizar={atualizar} setAviso={setAviso} conexoes={conexoes} />
      )}

      <nav className="fixed inset-x-0 bottom-0 z-10 border-t border-borda bg-painel/95 backdrop-blur md:hidden">
        <div className="grid grid-cols-8">
          {TELAS.map((t) => (
            <button key={t.chave} onClick={() => setTela(t.chave)}
              className={`flex flex-col items-center gap-0.5 py-2 text-[11px] font-bold ${tela === t.chave ? "text-verde" : "text-suave"}`}>
              <span className="flex h-7 w-7 items-center justify-center rounded-lg text-sm text-black" style={{ background: t.cor }}>{t.icone}</span>
              {t.rotulo}
            </button>
          ))}
        </div>
      </nav>
    </main>
  );
}

type Props = {
  estado: EstadoApp;
  atualizar: (fn: (e: EstadoApp) => EstadoApp) => void;
  setAviso: (s: string) => void;
  conexoes?: Conexoes | null;
};

function Cartao({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-borda bg-cartao p-4 ${className}`}>{children}</section>;
}

function Botao({ children, onClick, tipo = "verde", disabled }: {
  children: React.ReactNode; onClick?: () => void; tipo?: "verde" | "cinza" | "vermelho"; disabled?: boolean;
}) {
  const cores = { verde: "bg-verde text-black", cinza: "bg-painel text-texto border border-borda", vermelho: "bg-red-500/20 text-red-300 border border-red-500/40" };
  return (
    <button disabled={disabled} onClick={onClick}
      className={`rounded-xl px-4 py-2 text-sm font-black disabled:opacity-40 ${cores[tipo]}`}>{children}</button>
  );
}

function Inicio({ estado, fila, agendados, totalComissao, conexoes, irPara }: {
  estado: EstadoApp; fila: number; agendados: number; totalComissao: number;
  conexoes: Props["conexoes"]; irPara: (t: Tela) => void;
}) {
  const enviados = estado.envios.filter((e) => e.status === "enviado").length;
  return (
    <div className="space-y-4">
      <Cartao className="shadow-brilho">
        <p className="text-sm font-bold text-suave">Comissões registradas</p>
        <p className="text-4xl font-black text-verde">{formatarReais(totalComissao)}</p>
        <p className="mt-1 text-sm text-suave">Valor lançado por você nesta etapa. Sem promessa de ganho: comissão depende de venda pelo seu link.</p>
      </Cartao>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ["Ofertas na fila", fila, "fila" as Tela],
          ["Grupos cadastrados", estado.grupos.length, "grupos" as Tela],
          ["Envios agendados", agendados, "agenda" as Tela],
          ["Envios feitos", enviados, "agenda" as Tela],
        ].map(([rotulo, valor, destino]) => (
          <button key={rotulo as string} onClick={() => irPara(destino as Tela)} className="rounded-2xl border border-borda bg-cartao p-4 text-left">
            <p className="text-3xl font-black">{valor}</p>
            <p className="text-sm font-bold text-suave">{rotulo}</p>
          </button>
        ))}
      </div>
      <Cartao>
        <h2 className="mb-2 text-lg font-black">Como funciona</h2>
        <ol className="list-decimal space-y-1 pl-5 text-sm text-suave">
          <li>Cadastre seus grupos e o nicho de cada um em <b className="text-texto">Grupos</b>.</li>
          <li>Cole uma oferta na <b className="text-texto">Fila</b>; o app identifica a categoria e mostra para quais grupos ela vai.</li>
          <li>Aprove: os envios entram na <b className="text-texto">Agenda</b> com intervalo e pausa noturna.</li>
          <li>Dispare os vencidos na Agenda. Telegram envia de verdade quando o bot estiver configurado.</li>
        </ol>
        <p className="mt-3 text-sm">
          Conexões no servidor: Telegram {conexoes?.telegram ? "✅" : "⚠️ não configurado"} · Lomadee {conexoes?.lomadee ? "✅" : "⚠️ não configurada"} · Shopee {conexoes?.shopee ? "✅" : "⚠️ não configurada"} · WhatsApp {conexoes?.whatsapp ? "✅" : "⚠️ não configurado"}
        </p>
        <p className="mt-2 text-xs text-suave">Sem nuvem configurada, os dados ficam neste navegador. Na aba Automação você sincroniza grupos/config com o Supabase para o radar e o despacho 24h.</p>
      </Cartao>
    </div>
  );
}

function Fila({ estado, atualizar, setAviso, conexoes }: Props) {
  const [form, setForm] = useState({
    titulo: "", link: "", linkAfiliado: "", precoAntigo: "", precoNovo: "",
    cupom: "", imagem: "", marketplace: "" as "" | Marketplace, nichos: [] as Nicho[],
  });
  const [editando, setEditando] = useState<string | null>(null);
  const [filtroNicho, setFiltroNicho] = useState<string>("Todos");
  const [convertendo, setConvertendo] = useState<string | null>(null);

  const fila = estado.ofertas
    .filter((o) => o.status === "fila")
    .filter((o) => filtroNicho === "Todos" || o.nichos.includes(filtroNicho as Nicho))
    .sort((a, b) => Number(b.prioridade) - Number(a.prioridade));

  function montarOferta(): Oferta | null {
    const precoNovo = parseNumero(form.precoNovo);
    if (!form.titulo.trim() || !form.link.trim() || !precoNovo) {
      setAviso("Preencha título, link e preço novo da oferta.");
      return null;
    }
    const marketplace = form.marketplace || detectarMarketplace(form.link) || "Outro";
    let nichos = form.nichos;
    let incerta = false;
    if (nichos.length === 0) {
      nichos = classificarPorTitulo(form.titulo);
      incerta = true;
    }
    let linkAfiliado = form.linkAfiliado.trim();
    let conversao: Oferta["conversao"] = linkAfiliado ? "manual" : "pendente";
    let nota = linkAfiliado ? "Link de afiliado colado por você." : "Conversão automática pendente para este marketplace.";
    if (!linkAfiliado && ehLinkAfiliadoMercadoLivre(form.link.trim())) {
      // meli.la / mercadolivre.com/sec/ já é o link de afiliado gerado no painel do ML.
      linkAfiliado = form.link.trim();
      conversao = "manual";
      nota = "Link meli.la reconhecido como seu link de afiliado do Mercado Livre.";
    }
    if (!linkAfiliado && marketplace === "Amazon") {
      const r = converterAmazon(form.link.trim(), estado.config.amazonTag);
      nota = r.nota;
      if (estado.config.amazonTag.trim()) { linkAfiliado = r.link; conversao = "convertido"; }
    }
    if (!linkAfiliado && marketplace === "Shopee") {
      nota = conexoes?.shopee
        ? "Toque em Converter Shopee na oferta para gerar seu link."
        : "Shopee Open API não configurada: cole seu link de afiliado manualmente.";
    }
    return {
      id: editando || id(), titulo: form.titulo.trim(), linkOriginal: form.link.trim(),
      linkAfiliado, conversao, conversaoNota: nota, marketplace,
      precoAntigo: parseNumero(form.precoAntigo), precoNovo,
      cupom: form.cupom.trim() || estado.config.cupomNominal, imagem: form.imagem.trim(),
      nichos, classificacaoIncerta: incerta, status: "fila", prioridade: false,
      criadaEm: new Date().toISOString(),
    };
  }

  function salvar() {
    const oferta = montarOferta();
    if (!oferta) return;
    atualizar((e) => ({
      ...e,
      ofertas: editando ? e.ofertas.map((o) => (o.id === editando ? { ...oferta, prioridade: o.prioridade } : o)) : [oferta, ...e.ofertas],
    }));
    setForm({ titulo: "", link: "", linkAfiliado: "", precoAntigo: "", precoNovo: "", cupom: "", imagem: "", marketplace: "", nichos: [] });
    setEditando(null);
    setAviso(oferta.classificacaoIncerta && oferta.nichos.length === 0
      ? "Oferta salva, mas não identifiquei a categoria. Edite e marque o nicho antes de aprovar."
      : "Oferta salva na fila. Confira os grupos de destino e aprove.");
  }

  function aprovar(oferta: Oferta) {
    const { destinos } = rotear(oferta, estado.grupos);
    if (destinos.length === 0) { setAviso("Nenhum grupo passa no filtro desta oferta. Veja os motivos no card."); return; }
    if (!oferta.linkAfiliado && !window.confirm("Esta oferta ainda não tem seu link de afiliado. Aprovar mesmo assim? A comissão pode não ser sua.")) return;
    const horarios = horariosDeEnvio(destinos.length, new Date(), estado.config.intervaloMinutos, estado.config.pausaInicio, estado.config.pausaFim);
    const mensagem = montarMensagem(oferta);
    const envios: Envio[] = destinos.map((g, i) => ({
      id: id(), ofertaId: oferta.id, grupoId: g.id, titulo: oferta.titulo, grupoNome: g.nome,
      canal: g.canal, destino: g.destino, mensagem, imagem: oferta.imagem,
      horario: horarios[i].toISOString(), status: "agendado", erro: "",
    }));
    atualizar((e) => ({
      ...e,
      ofertas: e.ofertas.map((o) => (o.id === oferta.id ? { ...o, status: "aprovada" } : o)),
      envios: [...envios, ...e.envios],
    }));
    setAviso(`Aprovada! ${envios.length} envio(s) agendado(s): ${destinos.map((g) => g.nome).join(", ")}. Dispare na Agenda.`);
  }

  async function converterShopee(oferta: Oferta) {
    setConvertendo(oferta.id);
    try {
      const resp = await fetch("/api/shopee/converter", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ link: oferta.linkOriginal }),
      });
      const dados = await resp.json();
      if (dados.ok) {
        atualizar((e) => ({ ...e, ofertas: e.ofertas.map((o) => o.id === oferta.id ? { ...o, linkAfiliado: dados.link, conversao: "convertido", conversaoNota: "Link convertido pela Shopee Open API." } : o) }));
        setAviso("Link Shopee convertido com seu código de afiliado.");
      } else {
        atualizar((e) => ({ ...e, ofertas: e.ofertas.map((o) => o.id === oferta.id ? { ...o, conversao: "erro", conversaoNota: dados.erro } : o) }));
        setAviso(dados.erro);
      }
    } catch {
      setAviso("Não consegui falar com o servidor para converter o link.");
    } finally {
      setConvertendo(null);
    }
  }

  return (
    <div className="space-y-4">
      <Cartao>
        <h2 className="mb-3 text-lg font-black">{editando ? "Editar oferta" : "Nova oferta"}</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="md:col-span-2"><label>Título do produto</label>
            <input value={form.titulo} onChange={(e) => setForm({ ...form, titulo: e.target.value })} placeholder="Ex.: Escova secadora elétrica 3 em 1" /></div>
          <div className="md:col-span-2"><label>Link do produto</label>
            <input value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value })} placeholder="Cole o link da Amazon, Shopee, Mercado Livre…" /></div>
          <div className="md:col-span-2"><label>Seu link de afiliado (se já tiver)</label>
            <input value={form.linkAfiliado} onChange={(e) => setForm({ ...form, linkAfiliado: e.target.value })} placeholder="Opcional: Amazon converte pela tag; Shopee pela Open API" /></div>
          <div><label>Preço antigo (R$)</label>
            <input inputMode="decimal" value={form.precoAntigo} onChange={(e) => setForm({ ...form, precoAntigo: e.target.value })} placeholder="249,90" /></div>
          <div><label>Preço novo (R$)</label>
            <input inputMode="decimal" value={form.precoNovo} onChange={(e) => setForm({ ...form, precoNovo: e.target.value })} placeholder="139,90" /></div>
          <div><label>Cupom</label>
            <input value={form.cupom} onChange={(e) => setForm({ ...form, cupom: e.target.value })} placeholder="Opcional" /></div>
          <div><label>Marketplace</label>
            <select value={form.marketplace} onChange={(e) => setForm({ ...form, marketplace: e.target.value as Marketplace })}>
              <option value="">Detectar pelo link</option>
              {MARKETPLACES.map((m) => <option key={m} value={m}>{m}</option>)}
            </select></div>
          <div className="md:col-span-2"><label>Imagem (URL, opcional)</label>
            <input value={form.imagem} onChange={(e) => setForm({ ...form, imagem: e.target.value })} placeholder="https://…" /></div>
        </div>
        <p className="mb-1 mt-3 text-sm font-bold text-suave">Nichos (se não marcar, o app tenta identificar pelo título)</p>
        <ChipsNichos selecionados={form.nichos} aoMudar={(nichos) => setForm({ ...form, nichos })} />
        <div className="mt-4 flex gap-2">
          <Botao onClick={salvar}>{editando ? "Salvar edição" : "Adicionar à fila"}</Botao>
          {editando && <Botao tipo="cinza" onClick={() => setEditando(null)}>Cancelar</Botao>}
        </div>
      </Cartao>

      <div className="flex flex-wrap gap-2">
        {["Todos", ...NICHOS].map((n) => (
          <button key={n} onClick={() => setFiltroNicho(n)}
            className={`rounded-full px-3 py-1 text-sm font-bold ${filtroNicho === n ? "bg-verde text-black" : "bg-cartao text-suave border border-borda"}`}>{n}</button>
        ))}
      </div>

      {fila.length === 0 && <Cartao><p className="text-suave">Nenhuma oferta na fila neste filtro. Cole uma oferta acima para começar.</p></Cartao>}

      {fila.map((oferta) => {
        const { destinos, bloqueados } = rotear(oferta, estado.grupos);
        const desc = descontoPercentual(oferta.precoAntigo, oferta.precoNovo);
        return (
          <Cartao key={oferta.id}>
            <div className="flex gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element -- imagem externa colada pelo dono */}
              {oferta.imagem && <img src={oferta.imagem} alt="" className="h-20 w-20 rounded-xl object-cover" />}
              <div className="min-w-0 flex-1">
                <h3 className="font-black">{oferta.prioridade ? "⭐ " : ""}{oferta.titulo}</h3>
                <p className="text-sm text-suave">
                  {oferta.marketplace} · {oferta.precoAntigo ? `de ${formatarReais(oferta.precoAntigo)} ` : ""}
                  por <b className="text-verde">{formatarReais(oferta.precoNovo)}</b>{desc ? ` (${desc}% OFF)` : ""}
                  {oferta.cupom ? ` · cupom ${oferta.cupom}` : ""}
                </p>
                <p className="mt-1 text-sm">
                  Categoria: <b>{oferta.nichos.join(" + ") || "não identificada"}</b>
                  {oferta.classificacaoIncerta && <span className="text-amber-300"> (identificada pelo título — confira)</span>}
                </p>
                <p className="text-sm text-suave">
                  Link: {oferta.linkAfiliado ? <span className="break-all text-verde">{oferta.linkAfiliado}</span> : "sem seu link de afiliado ainda"}
                  {oferta.conversaoNota ? ` — ${oferta.conversaoNota}` : ""}
                </p>
                <p className="mt-2 text-sm">
                  Vai para: {destinos.length ? <b className="text-verde">{destinos.map((g) => g.nome).join(", ")}</b> : <b className="text-red-300">nenhum grupo</b>}
                </p>
                {bloqueados.length > 0 && (
                  <details className="mt-1 text-xs text-suave">
                    <summary className="cursor-pointer font-bold">Por que não vai para os outros grupos?</summary>
                    <ul className="mt-1 list-disc pl-4">
                      {bloqueados.map((b) => <li key={b.grupo.id}><b>{b.grupo.nome}:</b> {b.motivos.join("; ")}</li>)}
                    </ul>
                  </details>
                )}
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Botao onClick={() => aprovar(oferta)}>Aprovar e agendar</Botao>
              {oferta.marketplace === "Shopee" && !oferta.linkAfiliado && (
                <Botao tipo="cinza" disabled={convertendo === oferta.id} onClick={() => converterShopee(oferta)}>
                  {convertendo === oferta.id ? "Convertendo…" : "Converter Shopee"}
                </Botao>
              )}
              <Botao tipo="cinza" onClick={() => {
                setEditando(oferta.id);
                setForm({
                  titulo: oferta.titulo, link: oferta.linkOriginal, linkAfiliado: oferta.linkAfiliado,
                  precoAntigo: oferta.precoAntigo ? String(oferta.precoAntigo).replace(".", ",") : "",
                  precoNovo: String(oferta.precoNovo).replace(".", ","), cupom: oferta.cupom,
                  imagem: oferta.imagem, marketplace: oferta.marketplace, nichos: oferta.nichos,
                });
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}>Editar</Botao>
              <Botao tipo="cinza" onClick={() => atualizar((e) => ({ ...e, ofertas: e.ofertas.map((o) => o.id === oferta.id ? { ...o, prioridade: !o.prioridade } : o) }))}>
                {oferta.prioridade ? "Tirar prioridade" : "Priorizar"}
              </Botao>
              <Botao tipo="vermelho" onClick={() => atualizar((e) => ({ ...e, ofertas: e.ofertas.map((o) => o.id === oferta.id ? { ...o, status: "descartada" } : o) }))}>Descartar</Botao>
            </div>
          </Cartao>
        );
      })}
    </div>
  );
}

function ChipsNichos({ selecionados, aoMudar }: { selecionados: Nicho[]; aoMudar: (n: Nicho[]) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {NICHOS.map((n) => {
        const ativo = selecionados.includes(n);
        return (
          <button key={n} type="button"
            onClick={() => aoMudar(ativo ? selecionados.filter((x) => x !== n) : [...selecionados, n])}
            className={`rounded-full px-3 py-1 text-sm font-bold ${ativo ? "bg-verde text-black" : "bg-painel text-suave border border-borda"}`}>{n}</button>
        );
      })}
    </div>
  );
}

function Grupos({ estado, atualizar, setAviso }: Props) {
  const [editando, setEditando] = useState<Grupo | null>(null);
  const novo = (): Grupo => ({
    id: id(), nome: "", canal: "telegram", destino: "", nichos: ["Geral"], marketplaces: [],
    precoMin: null, precoMax: null, descontoMin: 0, palavrasPermitidas: [], palavrasProibidas: [], ativo: true,
  });
  const [form, setForm] = useState<Grupo>(novo);

  function salvar() {
    if (!form.nome.trim()) { setAviso("Dê um nome ao grupo."); return; }
    if (form.nichos.length === 0) { setAviso("Marque pelo menos um nicho para o grupo."); return; }
    atualizar((e) => ({
      ...e,
      grupos: editando ? e.grupos.map((g) => (g.id === editando.id ? form : g)) : [...e.grupos, form],
    }));
    setEditando(null);
    setForm(novo());
    setAviso(`Grupo "${form.nome}" salvo com filtro: ${form.nichos.join(" + ")}.`);
  }

  const lista = (texto: string) => texto.split(",").map((s) => s.trim()).filter(Boolean);

  return (
    <div className="space-y-4">
      <Cartao>
        <h2 className="text-lg font-black">Filtro por nicho</h2>
        <p className="text-sm text-suave">
          O <b className="text-texto">nome do grupo</b> é a promessa para o público. O <b className="text-texto">filtro</b> é a regra
          do bot para cumprir essa promessa: grupo de beleza só recebe beleza, grupo geral recebe tudo.
          Você pode marcar vários nichos no mesmo grupo.
        </p>
      </Cartao>

      <Cartao>
        <h2 className="mb-3 text-lg font-black">{editando ? "Editar grupo" : "Novo grupo"}</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <div><label>Nome do grupo</label>
            <input value={form.nome} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Ex.: Beleza em Oferta" /></div>
          <div><label>Canal</label>
            <select value={form.canal} onChange={(e) => setForm({ ...form, canal: e.target.value as Grupo["canal"] })}>
              <option value="telegram">Telegram</option>
              <option value="whatsapp">WhatsApp</option>
            </select></div>
          <div className="md:col-span-2">
            <label>{form.canal === "telegram" ? "chat_id do grupo/canal Telegram" : "Destino WhatsApp (JID do grupo …@g.us)"}</label>
            <input value={form.destino} onChange={(e) => setForm({ ...form, destino: e.target.value })}
              placeholder={form.canal === "telegram" ? "Ex.: -1001234567890 ou @meucanal" : "Ex.: 120363000000000000@g.us"} />
          </div>
          <div><label>Preço mínimo (R$, opcional)</label>
            <input inputMode="decimal" value={form.precoMin ?? ""} onChange={(e) => setForm({ ...form, precoMin: parseNumero(e.target.value) })} /></div>
          <div><label>Preço máximo (R$, opcional)</label>
            <input inputMode="decimal" value={form.precoMax ?? ""} onChange={(e) => setForm({ ...form, precoMax: parseNumero(e.target.value) })} /></div>
          <div><label>Desconto mínimo (%)</label>
            <input inputMode="numeric" value={form.descontoMin || ""} onChange={(e) => setForm({ ...form, descontoMin: parseNumero(e.target.value) || 0 })} placeholder="0 = qualquer" /></div>
          <div><label>Marketplaces (vazio = todos)</label>
            <div className="flex flex-wrap gap-1">
              {MARKETPLACES.map((m) => {
                const ativo = form.marketplaces.includes(m);
                return (
                  <button key={m} type="button"
                    onClick={() => setForm({ ...form, marketplaces: ativo ? form.marketplaces.filter((x) => x !== m) : [...form.marketplaces, m] })}
                    className={`rounded-full px-2 py-1 text-xs font-bold ${ativo ? "bg-verde text-black" : "bg-painel text-suave border border-borda"}`}>{m}</button>
                );
              })}
            </div></div>
          <div><label>Palavras permitidas (separadas por vírgula)</label>
            <input value={form.palavrasPermitidas.join(", ")} onChange={(e) => setForm({ ...form, palavrasPermitidas: lista(e.target.value) })} placeholder="Vazio = qualquer título" /></div>
          <div><label>Palavras proibidas (separadas por vírgula)</label>
            <input value={form.palavrasProibidas.join(", ")} onChange={(e) => setForm({ ...form, palavrasProibidas: lista(e.target.value) })} placeholder="réplica, falsificado" /></div>
        </div>
        <p className="mb-1 mt-3 text-sm font-bold text-suave">Nichos deste grupo</p>
        <ChipsNichos selecionados={form.nichos} aoMudar={(nichos) => setForm({ ...form, nichos })} />
        <div className="mt-4 flex gap-2">
          <Botao onClick={salvar}>{editando ? "Salvar grupo" : "Cadastrar grupo"}</Botao>
          {editando && <Botao tipo="cinza" onClick={() => { setEditando(null); setForm(novo()); }}>Cancelar</Botao>}
        </div>
      </Cartao>

      {estado.grupos.map((g) => (
        <Cartao key={g.id}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-black">{g.nome} {!g.ativo && <span className="text-amber-300">(pausado)</span>}</h3>
              <p className="text-sm text-suave">
                {g.canal === "telegram" ? "Telegram" : "WhatsApp"} · {g.destino || "sem destino cadastrado"}<br />
                Nichos: <b className="text-verde">{g.nichos.join(" + ")}</b>
                {g.marketplaces.length ? ` · Lojas: ${g.marketplaces.join(", ")}` : " · Todas as lojas"}
                {g.descontoMin ? ` · desconto mínimo ${g.descontoMin}%` : ""}
                {g.precoMin !== null || g.precoMax !== null ? ` · preço ${g.precoMin !== null ? formatarReais(g.precoMin) : "…"} a ${g.precoMax !== null ? formatarReais(g.precoMax) : "…"}` : ""}
              </p>
              {!g.destino && <p className="text-sm text-amber-300">⚠️ Cadastre o destino para o envio funcionar.</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Botao tipo="cinza" onClick={() => { setEditando(g); setForm(g); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Editar</Botao>
              <Botao tipo="cinza" onClick={() => atualizar((e) => ({ ...e, grupos: e.grupos.map((x) => x.id === g.id ? { ...x, ativo: !x.ativo } : x) }))}>
                {g.ativo ? "Pausar" : "Ativar"}
              </Botao>
              <Botao tipo="vermelho" onClick={() => {
                if (window.confirm(`Excluir o grupo "${g.nome}"?`)) atualizar((e) => ({ ...e, grupos: e.grupos.filter((x) => x.id !== g.id) }));
              }}>Excluir</Botao>
            </div>
          </div>
        </Cartao>
      ))}
    </div>
  );
}

function Links({ estado, atualizar, setAviso, conexoes }: Props) {
  const config = estado.config;
  const mudar = (parcial: Partial<EstadoApp["config"]>) =>
    atualizar((e) => ({ ...e, config: { ...e.config, ...parcial } }));

  return (
    <div className="space-y-4">
      <Cartao>
        <h2 className="mb-1 text-lg font-black">Seus links de afiliado</h2>
        <p className="mb-3 text-sm text-suave">
          Aqui ficam só identificadores públicos (tag/ID). Senhas e tokens nunca entram no navegador:
          eles ficam nas variáveis de ambiente do servidor.
        </p>
        <div className="grid gap-3 md:grid-cols-2">
          <div><label>Tag de associado Amazon</label>
            <input value={config.amazonTag} onChange={(e) => mudar({ amazonTag: e.target.value })} placeholder="Ex.: seunome-20" />
            <p className="mt-1 text-xs text-suave">Com a tag, todo link Amazon da fila é convertido automaticamente.</p></div>
          <div><label>Cupom nominal próprio (opcional)</label>
            <input value={config.cupomNominal} onChange={(e) => mudar({ cupomNominal: e.target.value })} placeholder="Ex.: LUCAS10" />
            <p className="mt-1 text-xs text-suave">Entra na oferta quando você não informa outro cupom. Confira as regras de cada loja.</p></div>
          {MARKETPLACES.filter((m) => m !== "Amazon").map((m) => (
            <div key={m}><label>Seu ID de afiliado — {m}</label>
              <input value={config.idsAfiliado[m] || ""}
                onChange={(e) => mudar({ idsAfiliado: { ...config.idsAfiliado, [m]: e.target.value } })}
                placeholder={m === "Shopee" || m === "Lomadee" ? "Conversão automática pela API oficial no servidor" : "Referência; cole o link convertido na oferta"} />
            </div>
          ))}
        </div>
        <div className="mt-4"><Botao onClick={() => setAviso("Links salvos neste navegador.")}>Salvar</Botao></div>
      </Cartao>
      <Cartao>
        <h2 className="mb-2 text-lg font-black">Como cada loja converte nesta etapa</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-suave">
          <li><b className="text-texto">Amazon:</b> automática pela sua tag de associado.</li>
          <li><b className="text-texto">Lomadee:</b> automática pela API oficial se LOMADEE_API_KEY estiver no servidor — agora: {conexoes?.lomadee ? "✅ configurada" : "⚠️ não configurada"}. O radar busca o produto e gera seu link curto de afiliado.</li>
          <li><b className="text-texto">Shopee:</b> automática pela Open API oficial se SHOPEE_APP_ID/SECRET estiverem no servidor — agora: {conexoes?.shopee ? "✅ configurada" : "⚠️ não configurada, cole o link manualmente"}.</li>
          <li><b className="text-texto">Mercado Livre:</b> o radar descobre ofertas, mas não existe API pública de afiliado para converter o link — cole seu meli.la (ele é reconhecido como já afiliado). Magalu/AliExpress: cole seu link; conversão automática pendente, sem inventar link.</li>
          <li>Cupom de outro afiliado ou de programa exclusivo: não reutilize sem conferir a regra da loja; prefira seu cupom nominal.</li>
        </ul>
      </Cartao>
    </div>
  );
}

function Agenda({ estado, atualizar, setAviso }: Props) {
  const [enviando, setEnviando] = useState<string | null>(null);
  const envios = [...estado.envios].sort((a, b) => a.horario.localeCompare(b.horario));
  const vencidos = envios.filter((e) => e.status === "agendado" && new Date(e.horario) <= new Date());

  async function enviarUm(envio: Envio): Promise<boolean> {
    const rota = envio.canal === "telegram" ? "/api/telegram/enviar" : "/api/whatsapp/enviar";
    const corpo = envio.canal === "telegram"
      ? { chatId: envio.destino, mensagem: envio.mensagem, imagem: envio.imagem }
      : { destino: envio.destino, mensagem: envio.mensagem, imagem: envio.imagem };
    try {
      const resp = await fetch(rota, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
      const dados = await resp.json();
      atualizar((e) => ({
        ...e,
        envios: e.envios.map((x) => x.id === envio.id
          ? { ...x, status: dados.ok ? "enviado" : "erro", erro: dados.ok ? "" : dados.erro || "Erro no envio." }
          : x),
      }));
      if (!dados.ok) setAviso(dados.erro || "Erro no envio.");
      return Boolean(dados.ok);
    } catch {
      setAviso("Não consegui falar com o servidor de envio.");
      return false;
    }
  }

  async function dispararVencidos() {
    if (vencidos.length === 0) { setAviso("Nenhum envio vencido agora."); return; }
    if (!window.confirm(`Enviar agora ${vencidos.length} mensagem(ns) vencida(s)?`)) return;
    let ok = 0;
    for (const envio of vencidos) {
      setEnviando(envio.id);
      if (await enviarUm(envio)) ok++;
    }
    setEnviando(null);
    setAviso(`Disparo concluído: ${ok} de ${vencidos.length} enviado(s). Veja erros na lista.`);
  }

  return (
    <div className="space-y-4">
      <Cartao>
        <h2 className="text-lg font-black">Agenda de envios</h2>
        <p className="text-sm text-suave">
          Intervalo de {estado.config.intervaloMinutos} min entre grupos · pausa noturna {estado.config.pausaInicio}–{estado.config.pausaFim}.
          Este botão dispara pelo painel aberto. Com Supabase + cron configurados (aba Automação), o servidor despacha sozinho 24h os envios vencidos que estão na nuvem.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Botao onClick={dispararVencidos} disabled={enviando !== null}>
            Disparar vencidos ({vencidos.length})
          </Botao>
          <Botao tipo="cinza" onClick={() => atualizar((e) => ({ ...e, envios: e.envios.filter((x) => x.status === "agendado") }))}>
            Limpar histórico
          </Botao>
        </div>
      </Cartao>
      {envios.length === 0 && <Cartao><p className="text-suave">Nenhum envio ainda. Aprove uma oferta na Fila para agendar.</p></Cartao>}
      {envios.map((envio) => (
        <Cartao key={envio.id}>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="font-black">{envio.titulo}</h3>
              <p className="text-sm text-suave">
                {envio.grupoNome} · {envio.canal === "telegram" ? "Telegram" : "WhatsApp"} ·{" "}
                {new Date(envio.horario).toLocaleString("pt-BR")} ·{" "}
                <b className={envio.status === "enviado" ? "text-verde" : envio.status === "erro" ? "text-red-300" : "text-amber-300"}>
                  {envio.status}
                </b>
              </p>
              {envio.erro && <p className="text-sm text-red-300">{envio.erro}</p>}
              <details className="mt-1 text-xs text-suave">
                <summary className="cursor-pointer font-bold">Ver mensagem</summary>
                <pre className="mt-1 whitespace-pre-wrap">{envio.mensagem}</pre>
              </details>
            </div>
            {envio.status !== "enviado" && envio.status !== "cancelado" && (
              <div className="flex gap-2">
                <Botao disabled={enviando === envio.id} onClick={async () => {
                  if (envio.canal === "whatsapp" && !window.confirm("Enviar pelo WhatsApp agora? Use número separado; há risco de bloqueio.")) return;
                  setEnviando(envio.id);
                  if (await enviarUm(envio)) setAviso(`Enviado para ${envio.grupoNome}.`);
                  setEnviando(null);
                }}>{enviando === envio.id ? "Enviando…" : "Enviar agora"}</Botao>
                <Botao tipo="vermelho" onClick={() => atualizar((e) => ({ ...e, envios: e.envios.map((x) => x.id === envio.id ? { ...x, status: "cancelado" } : x) }))}>Cancelar</Botao>
              </div>
            )}
          </div>
        </Cartao>
      ))}
    </div>
  );
}

function Comissoes({ estado, atualizar, setAviso }: Props) {
  const [form, setForm] = useState({ produto: "", marketplace: "Shopee", valorVenda: "", valorComissao: "" });
  const [custo, setCusto] = useState("60");
  const [media, setMedia] = useState("5");
  const total = estado.comissoes.reduce((s, c) => s + c.valorComissao, 0);
  const vendas = estado.comissoes.length;
  const equilibrio = pontoDeEquilibrio(parseNumero(custo) || 0, parseNumero(media) || 0);

  return (
    <div className="space-y-4">
      <Cartao className="shadow-brilho">
        <p className="text-sm font-bold text-suave">Total registrado · {vendas} venda(s)</p>
        <p className="text-4xl font-black text-verde">{formatarReais(total)}</p>
        <p className="text-sm text-suave">Registro manual nesta etapa: confira os valores no painel de cada loja.</p>
      </Cartao>
      <Cartao>
        <h2 className="mb-3 text-lg font-black">Registrar comissão</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <div><label>Produto</label><input value={form.produto} onChange={(e) => setForm({ ...form, produto: e.target.value })} /></div>
          <div><label>Marketplace</label>
            <select value={form.marketplace} onChange={(e) => setForm({ ...form, marketplace: e.target.value })}>
              {MARKETPLACES.map((m) => <option key={m} value={m}>{m}</option>)}
            </select></div>
          <div><label>Valor da venda (R$)</label><input inputMode="decimal" value={form.valorVenda} onChange={(e) => setForm({ ...form, valorVenda: e.target.value })} /></div>
          <div><label>Sua comissão (R$)</label><input inputMode="decimal" value={form.valorComissao} onChange={(e) => setForm({ ...form, valorComissao: e.target.value })} /></div>
        </div>
        <div className="mt-3"><Botao onClick={() => {
          const comissao = parseNumero(form.valorComissao);
          if (!form.produto.trim() || !comissao) { setAviso("Informe produto e valor da comissão."); return; }
          const nova: Comissao = {
            id: id(), data: new Date().toISOString(), marketplace: form.marketplace,
            produto: form.produto.trim(), valorVenda: parseNumero(form.valorVenda) || 0, valorComissao: comissao,
          };
          atualizar((e) => ({ ...e, comissoes: [nova, ...e.comissoes] }));
          setForm({ produto: "", marketplace: "Shopee", valorVenda: "", valorComissao: "" });
          setAviso("Comissão registrada.");
        }}>Registrar</Botao></div>
      </Cartao>
      <Cartao>
        <h2 className="mb-2 text-lg font-black">Ponto de equilíbrio</h2>
        <p className="mb-3 text-sm text-suave">Quantas vendas por mês cobrem seus custos (chip, servidor, ferramentas). É conta, não promessa de ganho.</p>
        <div className="grid gap-3 md:grid-cols-2">
          <div><label>Custo mensal (R$)</label><input inputMode="decimal" value={custo} onChange={(e) => setCusto(e.target.value)} /></div>
          <div><label>Comissão média por venda (R$)</label><input inputMode="decimal" value={media} onChange={(e) => setMedia(e.target.value)} /></div>
        </div>
        <p className="mt-3 text-lg font-black">
          {equilibrio !== null ? <>Precisa de <span className="text-verde">{equilibrio} venda(s)/mês</span> só para empatar.</> : "Informe uma comissão média maior que zero."}
        </p>
      </Cartao>
      {estado.comissoes.map((c) => (
        <Cartao key={c.id}>
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="font-black">{c.produto}</p>
              <p className="text-sm text-suave">{c.marketplace} · {new Date(c.data).toLocaleDateString("pt-BR")} · venda {formatarReais(c.valorVenda)}</p>
            </div>
            <div className="flex items-center gap-2">
              <b className="text-verde">{formatarReais(c.valorComissao)}</b>
              <Botao tipo="vermelho" onClick={() => atualizar((e) => ({ ...e, comissoes: e.comissoes.filter((x) => x.id !== c.id) }))}>Excluir</Botao>
            </div>
          </div>
        </Cartao>
      ))}
    </div>
  );
}

function Regras({ estado, atualizar, setAviso, conexoes }: Props) {
  const config = estado.config;
  const mudar = (parcial: Partial<EstadoApp["config"]>) =>
    atualizar((e) => ({ ...e, config: { ...e.config, ...parcial } }));
  const [testando, setTestando] = useState(false);

  async function testarTelegram() {
    setTestando(true);
    try {
      const resp = await fetch("/api/telegram/teste");
      const dados = await resp.json();
      setAviso(dados.ok ? `Telegram conectado: bot @${dados.bot}. Nenhuma mensagem foi enviada.` : dados.erro);
    } catch {
      setAviso("Não consegui falar com o servidor.");
    } finally {
      setTestando(false);
    }
  }

  return (
    <div className="space-y-4">
      <Cartao>
        <h2 className="mb-3 text-lg font-black">Ritmo de envio</h2>
        <div className="grid gap-3 md:grid-cols-3">
          <div><label>Intervalo entre grupos (minutos)</label>
            <input inputMode="numeric" value={config.intervaloMinutos}
              onChange={(e) => mudar({ intervaloMinutos: Math.max(1, parseNumero(e.target.value) || 30) })} /></div>
          <div><label>Pausa noturna começa</label>
            <input type="time" value={config.pausaInicio} onChange={(e) => mudar({ pausaInicio: e.target.value })} /></div>
          <div><label>Pausa noturna termina</label>
            <input type="time" value={config.pausaFim} onChange={(e) => mudar({ pausaFim: e.target.value })} /></div>
        </div>
        <p className="mt-2 text-sm text-suave">Intervalo maior = menos cara de spam e menos risco de bloqueio.</p>
      </Cartao>

      <Cartao>
        <h2 className="mb-2 text-lg font-black">Conexões (servidor)</h2>
        <ul className="space-y-2 text-sm">
          <li>
            <b>Telegram:</b> {conexoes?.telegram ? "✅ token configurado" : "⚠️ falta TELEGRAM_BOT_TOKEN no ambiente"}
            <div className="mt-1"><Botao tipo="cinza" disabled={testando} onClick={testarTelegram}>
              {testando ? "Testando…" : "Testar conexão (não envia mensagem)"}
            </Botao></div>
            <p className="mt-1 text-suave">Crie o bot no BotFather, coloque o token só na variável de ambiente e adicione o bot como admin do grupo/canal.</p>
          </li>
          <li><b>Lomadee API:</b> {conexoes?.lomadee ? "✅ configurada" : "⚠️ falta LOMADEE_API_KEY no ambiente (chave em Lomadee > Credenciais de API)"}</li>
          <li><b>Shopee Open API:</b> {conexoes?.shopee ? "✅ configurada" : "⚠️ faltam SHOPEE_APP_ID e SHOPEE_APP_SECRET no ambiente"}</li>
          <li><b>Supabase (nuvem 24h):</b> {conexoes?.supabase ? "✅ configurado" : "⚠️ faltam SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no ambiente"}</li>
          <li><b>Cron (radar/despacho):</b> {conexoes?.cron ? "✅ CRON_SECRET configurado" : "⚠️ falta CRON_SECRET no ambiente"}</li>
          <li>
            <b>WhatsApp (Evolution API):</b> {conexoes?.whatsapp ? "✅ configurado" : "⚠️ não configurado — envio WhatsApp desativado"}
            <p className="mt-1 text-amber-300">
              Atenção: não é a API oficial da Meta para grupos comuns. O número entra como aparelho vinculado,
              use um chip separado só para os disparos e saiba que há risco de bloqueio do número.
            </p>
          </li>
        </ul>
      </Cartao>

      <Cartao>
        <h2 className="mb-2 text-lg font-black">Regras de segurança</h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-suave">
          <li>Nunca mande token/senha no chat nem coloque no código. Só em variável de ambiente.</li>
          <li>Confira preço e cupom antes de aprovar: oferta vencida gera reclamação e saída do grupo.</li>
          <li>Não copie texto/foto de outro grupo sem adaptar; monte sua chamada.</li>
          <li>Respeite as regras de cada programa de afiliado e de cada loja.</li>
          <li>Sem sincronizar na aba Automação, os dados ficam só neste navegador. Limpar o navegador apaga os cadastros locais.</li>
        </ul>
        <div className="mt-3">
          <Botao tipo="vermelho" onClick={() => {
            if (window.confirm("Apagar todos os dados locais do OfertaFlux neste navegador?")) {
              localStorage.removeItem(CHAVE);
              window.location.reload();
            }
          }}>Apagar dados locais</Botao>
        </div>
      </Cartao>
    </div>
  );
}

function Automacao({ estado, atualizar, setAviso, conexoes }: Props) {
  const config = estado.config;
  const auto = config.automacao;
  const [segredo, setSegredo] = useState("");
  const [nuvem, setNuvem] = useState<any>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    setSegredo(localStorage.getItem("ofertaflux-segredo") || "");
  }, []);

  const mudarAuto = (parcial: Partial<typeof auto>) =>
    atualizar((e) => ({ ...e, config: { ...e.config, automacao: { ...e.config.automacao, ...parcial } } }));

  function cabecalhos() {
    return { "Content-Type": "application/json", "x-cron-secret": segredo.trim() };
  }

  async function sincronizar() {
    if (!segredo.trim()) { setAviso("Cole o segredo da automação (o mesmo CRON_SECRET da Vercel) para sincronizar."); return; }
    localStorage.setItem("ofertaflux-segredo", segredo.trim());
    setOcupado(true);
    try {
      const resp = await fetch("/api/nuvem", {
        method: "POST", headers: cabecalhos(),
        body: JSON.stringify({ grupos: estado.grupos, config: estado.config }),
      });
      const dados = await resp.json();
      setAviso(dados.ok ? "Grupos e configurações salvos na nuvem. O radar já pode usar." : dados.erro);
      if (dados.ok) await consultar();
    } catch {
      setAviso("Não consegui falar com o servidor.");
    } finally {
      setOcupado(false);
    }
  }

  async function consultar() {
    if (!segredo.trim()) { setAviso("Cole o segredo da automação para consultar a nuvem."); return; }
    localStorage.setItem("ofertaflux-segredo", segredo.trim());
    setOcupado(true);
    try {
      const resp = await fetch("/api/nuvem", { headers: cabecalhos() });
      const dados = await resp.json();
      if (dados.ok) { setNuvem(dados); setAviso("Estado da nuvem atualizado abaixo."); }
      else setAviso(dados.erro);
    } catch {
      setAviso("Não consegui falar com o servidor.");
    } finally {
      setOcupado(false);
    }
  }

  async function baixarDaNuvem() {
    if (!nuvem?.grupos) { setAviso("Consulte a nuvem primeiro."); return; }
    if (!window.confirm("Substituir grupos e configurações deste painel pelos que estão na nuvem?")) return;
    atualizar((e) => ({ ...e, grupos: nuvem.grupos, config: { ...e.config, ...nuvem.config, automacao: { ...AUTOMACAO_PADRAO, ...(nuvem.config?.automacao || {}) } } }));
    setAviso("Grupos e configurações baixados da nuvem.");
  }

  const faltas: string[] = [];
  if (!conexoes?.telegram) faltas.push("TELEGRAM_BOT_TOKEN no servidor (sem ele o bot não posta)");
  if (!conexoes?.supabase) faltas.push("SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY e rodar supabase/schema.sql (sem nuvem não há 24h)");
  if (!conexoes?.cron) faltas.push("CRON_SECRET no servidor (protege radar/despacho)");
  if (!conexoes?.lomadee) faltas.push("LOMADEE_API_KEY no servidor (crie a conta gratuita na Lomadee, gere a chave em Credenciais de API e cadastre na Vercel — é ela que alimenta o radar automático hoje)");
  if (!conexoes?.shopee) faltas.push("Shopee Open API liberada (hoje AppID/Senha em branco: Shopee não entra no radar automático)");

  return (
    <div className="space-y-4">
      <Cartao className="shadow-brilho">
        <h2 className="text-lg font-black">Automação 24h</h2>
        <p className="mt-1 text-sm text-suave">
          O servidor procura ofertas dos nichos dos seus grupos, enfileira sem repetir e — se você ligar —
          aprova e agenda sozinho <b className="text-texto">só ofertas com seu link de afiliado válido</b>.
          O despachante envia ao Telegram respeitando intervalo e pausa noturna.
        </p>
        <ul className="mt-3 space-y-1 text-sm">
          <li>Telegram: {conexoes?.telegram ? "✅" : "⚠️ não configurado"} · Supabase: {conexoes?.supabase ? "✅" : "⚠️ não configurado"} · Cron: {conexoes?.cron ? "✅" : "⚠️ não configurado"} · Lomadee: {conexoes?.lomadee ? "✅" : "⚠️ não configurada"} · Shopee API: {conexoes?.shopee ? "✅" : "⚠️ não configurada"}</li>
        </ul>
        {faltas.length > 0 && (
          <div className="mt-3 rounded-xl border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-sm">
            <b>Para ligar de verdade ainda falta:</b>
            <ul className="list-disc pl-5">{faltas.map((f) => <li key={f}>{f}</li>)}</ul>
          </div>
        )}
        <div className="mt-3 rounded-xl border border-borda bg-painel px-3 py-2 text-sm text-suave">
          Limites reais: <b className="text-texto">Lomadee</b> é a fonte automática de hoje — busca produto nas lojas
          parceiras e gera seu link de afiliado pela API oficial; sem link curto, a oferta nem entra na fila.
          <b className="text-texto"> Mercado Livre</b> o radar só descobre a oferta — sem API pública de afiliado,
          ela fica pendente até você colar seu meli.la, e nunca é enviada sem ele. <b className="text-texto">Amazon</b> não tem
          radar automático (sem fonte oficial de ofertas); conversão por tag segue manual. <b className="text-texto">Shopee</b> só
          entra automático depois que a Open API for liberada na sua conta.
        </div>
      </Cartao>

      <Cartao>
        <h2 className="mb-3 text-lg font-black">Regras de auto-aprovação</h2>
        <label className="flex items-center gap-2 text-sm font-bold">
          <input type="checkbox" className="h-5 w-5" checked={auto.autoAprovar}
            onChange={(e) => mudarAuto({ autoAprovar: e.target.checked })} />
          Aprovar e agendar sozinho (só com link de afiliado válido)
        </label>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <div><label>Desconto mínimo para auto-aprovar (%)</label>
            <input inputMode="numeric" value={auto.descontoMinAuto}
              onChange={(e) => mudarAuto({ descontoMinAuto: Math.max(0, parseNumero(e.target.value) || 0) })} /></div>
          <div><label>Preço mínimo para auto-aprovar (R$)</label>
            <input inputMode="decimal" value={auto.precoMinAuto ?? 20} placeholder="20"
              onChange={(e) => mudarAuto({ precoMinAuto: Math.max(0, parseNumero(e.target.value) || 0) })} />
            <p className="mt-1 text-xs text-suave">Abaixo disso nunca aprova sozinho (preço provavelmente lido errado). 0 = sem mínimo.</p></div>
          <div><label>Preço máximo para auto-aprovar (R$, vazio = sem limite)</label>
            <input inputMode="decimal" value={auto.precoMaxAuto ?? ""}
              onChange={(e) => mudarAuto({ precoMaxAuto: parseNumero(e.target.value) })} /></div>
        </div>
        <p className="mt-3 text-sm font-bold">Lojas permitidas na auto-aprovação (nenhuma marcada = todas com link válido)</p>
        <div className="mt-1 flex flex-wrap gap-2">
          {MARKETPLACES.map((m) => {
            const marcado = auto.marketplacesAuto.includes(m);
            return (
              <button key={m} onClick={() => mudarAuto({ marketplacesAuto: marcado ? auto.marketplacesAuto.filter((x) => x !== m) : [...auto.marketplacesAuto, m] })}
                className={`rounded-full px-3 py-1 text-sm font-bold ${marcado ? "bg-verde text-black" : "bg-painel text-suave border border-borda"}`}>{m}</button>
            );
          })}
        </div>
        <div className="mt-4 space-y-2">
          <label className="flex items-center gap-2 text-sm font-bold">
            <input type="checkbox" className="h-5 w-5" checked={auto.radarShopee}
              onChange={(e) => mudarAuto({ radarShopee: e.target.checked })} />
            Radar Shopee (precisa da Open API liberada)
          </label>
          <label className="flex items-center gap-2 text-sm font-bold">
            <input type="checkbox" className="h-5 w-5" checked={auto.radarMercadoLivre}
              onChange={(e) => mudarAuto({ radarMercadoLivre: e.target.checked })} />
            Radar Mercado Livre (só descobre; conversão do link é manual)
          </label>
          <label className="flex items-center gap-2 text-sm font-bold">
            <input type="checkbox" className="h-5 w-5" checked={auto.radarLomadee}
              onChange={(e) => mudarAuto({ radarLomadee: e.target.checked })} />
            Radar Lomadee (busca produto e já gera seu link de afiliado)
          </label>
        </div>
        <div className="mt-3"><label>Termos de busca próprios (separados por vírgula; vazio = termos dos nichos dos grupos)</label>
          <input value={auto.termosBusca} placeholder="Ex.: air fryer, fone bluetooth, controle ps5"
            onChange={(e) => mudarAuto({ termosBusca: e.target.value })} /></div>
        <p className="mt-2 text-sm text-suave">Depois de mudar as regras, sincronize com a nuvem abaixo para o servidor usar.</p>
      </Cartao>

      <Cartao>
        <h2 className="mb-2 text-lg font-black">Nuvem (Supabase)</h2>
        <p className="text-sm text-suave">
          Cole o segredo da automação — o mesmo valor de <b className="text-texto">CRON_SECRET</b> cadastrado na Vercel.
          Ele fica salvo só neste navegador e nunca é mostrado de volta.
        </p>
        <div className="mt-2"><label>Segredo da automação</label>
          <input type="password" value={segredo} onChange={(e) => setSegredo(e.target.value)} placeholder="CRON_SECRET" /></div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Botao disabled={ocupado} onClick={sincronizar}>Enviar grupos e regras para a nuvem</Botao>
          <Botao tipo="cinza" disabled={ocupado} onClick={consultar}>Consultar estado da nuvem</Botao>
          <Botao tipo="cinza" disabled={ocupado || !nuvem} onClick={baixarDaNuvem}>Baixar grupos/regras da nuvem</Botao>
        </div>
        {nuvem && (
          <div className="mt-3 rounded-xl border border-borda bg-painel px-3 py-2 text-sm">
            <p>Grupos na nuvem: <b>{nuvem.grupos?.length ?? 0}</b> · Ofertas na fila da nuvem: <b>{nuvem.ofertasNaFila}</b> · Pendentes de conversão (sem seu link): <b>{nuvem.pendentesConversao}</b></p>
            {nuvem.ultimaExecucao ? (
              <p className="mt-1 text-suave">
                Última execução: <b className="text-texto">{nuvem.ultimaExecucao.tipo}</b> em{" "}
                {new Date(nuvem.ultimaExecucao.criadaEm).toLocaleString("pt-BR")} — {JSON.stringify(nuvem.ultimaExecucao.resumo)}
              </p>
            ) : (
              <p className="mt-1 text-suave">Nenhuma execução do radar/despacho registrada ainda.</p>
            )}
          </div>
        )}
      </Cartao>
    </div>
  );
}
