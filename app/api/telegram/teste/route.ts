import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// Teste de conexão sem enviar mensagem: só pergunta ao Telegram quem é o bot.
export async function GET() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    return NextResponse.json({ ok: false, erro: "Falta TELEGRAM_BOT_TOKEN no ambiente do servidor." });
  }
  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/getMe`);
    const dados = await resp.json().catch(() => null);
    if (!resp.ok || !dados?.ok) {
      return NextResponse.json({ ok: false, erro: "Token recusado pelo Telegram. Confira o token do BotFather." });
    }
    return NextResponse.json({ ok: true, bot: dados.result?.username || dados.result?.first_name || "bot" });
  } catch {
    return NextResponse.json({ ok: false, erro: "Não consegui falar com o Telegram agora." });
  }
}
