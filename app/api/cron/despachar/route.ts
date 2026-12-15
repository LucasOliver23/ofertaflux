import { NextResponse } from "next/server";
import { protegerCron } from "../../../../lib/cron-auth";
import { executarDespacho } from "../../../../lib/radar";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Despachante 24h: envia ao Telegram os envios vencidos e marca
// enviado/erro no Supabase. Protegido por CRON_SECRET.
async function rodar(req: Request) {
  const bloqueio = protegerCron(req);
  if (bloqueio) return bloqueio;
  try {
    const despacho = await executarDespacho();
    return NextResponse.json({ ok: true, despacho });
  } catch (e) {
    return NextResponse.json(
      { ok: false, erro: e instanceof Error ? e.message : "Erro inesperado no despacho." },
      { status: 502 },
    );
  }
}

export const GET = rodar;
export const POST = rodar;
