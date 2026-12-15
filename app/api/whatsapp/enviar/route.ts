import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// Envio WhatsApp via Evolution API (servidor próprio do dono).
// NÃO é a API oficial da Meta para grupos comuns: o número entra como
// aparelho vinculado. Use número separado; há risco de bloqueio.
// Sem as variáveis de ambiente, o envio fica desativado com motivo claro.
export async function POST(req: Request) {
  const base = (process.env.EVOLUTION_API_URL || "").replace(/\/$/, "");
  const chave = process.env.EVOLUTION_API_KEY;
  const instancia = process.env.EVOLUTION_INSTANCE;
  if (!base || !chave || !instancia) {
    return NextResponse.json(
      { ok: false, erro: "WhatsApp não configurado: faltam EVOLUTION_API_URL, EVOLUTION_API_KEY e EVOLUTION_INSTANCE no ambiente. Nenhuma mensagem foi enviada." },
      { status: 400 },
    );
  }
  let corpo: { destino?: string; mensagem?: string; imagem?: string };
  try {
    corpo = await req.json();
  } catch {
    return NextResponse.json({ ok: false, erro: "Pedido inválido." }, { status: 400 });
  }
  const destino = (corpo.destino || "").trim();
  const mensagem = (corpo.mensagem || "").trim();
  if (!destino) return NextResponse.json({ ok: false, erro: "Grupo sem destino (JID/número) cadastrado." }, { status: 400 });
  if (!mensagem) return NextResponse.json({ ok: false, erro: "Mensagem vazia." }, { status: 400 });

  const imagem = (corpo.imagem || "").trim();
  const rota = imagem ? `message/sendMedia/${instancia}` : `message/sendText/${instancia}`;
  const payload = imagem
    ? { number: destino, mediatype: "image", media: imagem, caption: mensagem }
    : { number: destino, text: mensagem };

  try {
    const resp = await fetch(`${base}/${rota}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: chave },
      body: JSON.stringify(payload),
    });
    if (!resp.ok) {
      return NextResponse.json(
        { ok: false, erro: `Evolution API recusou o envio (HTTP ${resp.status}). Confira instância conectada e destino do grupo.` },
        { status: 502 },
      );
    }
    return NextResponse.json({ ok: true });
  } catch {
    return NextResponse.json({ ok: false, erro: "Não consegui falar com a Evolution API agora." }, { status: 502 });
  }
}
