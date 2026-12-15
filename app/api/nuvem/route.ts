import { NextResponse } from "next/server";
import { protegerCron } from "../../../lib/cron-auth";
import {
  carregarConfig,
  carregarGrupos,
  carregarOfertas,
  salvarConfig,
  salvarGrupos,
  ultimaExecucao,
} from "../../../lib/nuvem";
import type { Configuracoes, Grupo } from "../../../lib/types";

export const dynamic = "force-dynamic";

// Sincronização painel <-> nuvem (grupos e config) e leitura do estado
// da automação. Protegido pelo mesmo segredo do cron: o dono cola o
// segredo uma vez na tela Automação 24h e ele fica só no navegador dele.
export async function GET(req: Request) {
  const bloqueio = protegerCron(req);
  if (bloqueio) return bloqueio;
  try {
    const [grupos, config, ofertas, execucao] = await Promise.all([
      carregarGrupos(),
      carregarConfig(),
      carregarOfertas(),
      ultimaExecucao(),
    ]);
    return NextResponse.json({
      ok: true,
      grupos,
      config,
      ofertasNaFila: ofertas.filter((o) => o.status === "fila").length,
      pendentesConversao: ofertas.filter((o) => o.status === "fila" && !o.linkAfiliado).length,
      ultimaExecucao: execucao,
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, erro: e instanceof Error ? e.message : "Erro ao ler a nuvem." },
      { status: 502 },
    );
  }
}

export async function POST(req: Request) {
  const bloqueio = protegerCron(req);
  if (bloqueio) return bloqueio;
  let corpo: { grupos?: Grupo[]; config?: Configuracoes };
  try {
    corpo = await req.json();
  } catch {
    return NextResponse.json({ ok: false, erro: "Pedido inválido." }, { status: 400 });
  }
  try {
    if (Array.isArray(corpo.grupos)) await salvarGrupos(corpo.grupos);
    if (corpo.config) await salvarConfig(corpo.config);
    return NextResponse.json({ ok: true, mensagem: "Grupos e configurações salvos na nuvem." });
  } catch (e) {
    return NextResponse.json(
      { ok: false, erro: e instanceof Error ? e.message : "Erro ao salvar na nuvem." },
      { status: 502 },
    );
  }
}
