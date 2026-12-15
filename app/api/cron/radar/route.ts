import { NextResponse } from "next/server";
import { protegerCron } from "../../../../lib/cron-auth";
import { executarDespacho, executarRadar } from "../../../../lib/radar";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Radar 24h: procura ofertas dos nichos, enfileira sem repetir e
// auto-aprova só o que tiver link de afiliado válido e passar nas regras.
// No fim, despacha o que já venceu. Protegido por CRON_SECRET.
async function rodar(req: Request) {
  const bloqueio = protegerCron(req);
  if (bloqueio) return bloqueio;
  try {
    const radar = await executarRadar();
    const despacho = await executarDespacho();
    return NextResponse.json({ ok: true, radar, despacho });
  } catch (e) {
    return NextResponse.json(
      { ok: false, erro: e instanceof Error ? e.message : "Erro inesperado no radar." },
      { status: 502 },
    );
  }
}

export const GET = rodar;
export const POST = rodar;
