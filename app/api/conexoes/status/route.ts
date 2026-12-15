import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// Diz apenas SE cada conexão está configurada no ambiente. Nunca devolve valores.
export async function GET() {
  return NextResponse.json({
    telegram: Boolean(process.env.TELEGRAM_BOT_TOKEN),
    shopee: Boolean(process.env.SHOPEE_APP_ID && process.env.SHOPEE_APP_SECRET),
    lomadee: Boolean(process.env.LOMADEE_API_KEY),
    whatsapp: Boolean(
      process.env.EVOLUTION_API_URL && process.env.EVOLUTION_API_KEY && process.env.EVOLUTION_INSTANCE,
    ),
    supabase: Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY),
    cron: Boolean(process.env.CRON_SECRET),
  });
}
