import { NextResponse } from "next/server";
import { enviarTelegram } from "../../../../lib/telegram";

export const dynamic = "force-dynamic";

// Envio real para grupo/canal do Telegram usando o bot do dono.
export async function POST(req: Request) {
  if (!process.env.TELEGRAM_BOT_TOKEN) {
    return NextResponse.json(
      { ok: false, erro: "Telegram não configurado: falta TELEGRAM_BOT_TOKEN no ambiente do servidor." },
      { status: 400 },
    );
  }
  let corpo: { chatId?: string; mensagem?: string; imagem?: string };
  try {
    corpo = await req.json();
  } catch {
    return NextResponse.json({ ok: false, erro: "Pedido inválido." }, { status: 400 });
  }
  const r = await enviarTelegram(corpo.chatId || "", corpo.mensagem || "", corpo.imagem || "");
  if (!r.ok) return NextResponse.json({ ok: false, erro: r.erro }, { status: 502 });
  return NextResponse.json({ ok: true });
}
