import { NextResponse } from "next/server";
import { segredoConfere } from "./automacao";
import { supabaseConfigurado } from "./supabase";

// Portão das rotas automáticas: exige CRON_SECRET e Supabase configurados.
// Sem isso, erro honesto — nada roda escondido nem sem proteção.
export function protegerCron(req: Request): NextResponse | null {
  const segredo = process.env.CRON_SECRET;
  if (!segredo) {
    return NextResponse.json(
      { ok: false, erro: "Automação desligada: falta CRON_SECRET no ambiente do servidor." },
      { status: 503 },
    );
  }
  if (!segredoConfere(req.headers, segredo)) {
    return NextResponse.json({ ok: false, erro: "Segredo do cron incorreto ou ausente." }, { status: 401 });
  }
  if (!supabaseConfigurado()) {
    return NextResponse.json(
      { ok: false, erro: "Falta a nuvem: configure SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY e rode supabase/schema.sql." },
      { status: 503 },
    );
  }
  return null;
}
