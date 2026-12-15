// Envio ao Telegram no servidor. Token só em TELEGRAM_BOT_TOKEN.

export async function enviarTelegram(chatId: string, mensagem: string, imagem = ""): Promise<{ ok: boolean; erro?: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) return { ok: false, erro: "Telegram não configurado: falta TELEGRAM_BOT_TOKEN no ambiente do servidor." };
  if (!chatId.trim()) return { ok: false, erro: "Grupo sem chat_id cadastrado." };
  if (!mensagem.trim()) return { ok: false, erro: "Mensagem vazia." };

  const metodo = imagem.trim() ? "sendPhoto" : "sendMessage";
  const payload = imagem.trim()
    ? { chat_id: chatId.trim(), photo: imagem.trim(), caption: mensagem.slice(0, 1024) }
    : { chat_id: chatId.trim(), text: mensagem, disable_web_page_preview: false };

  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/${metodo}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const dados = await resp.json().catch(() => null);
    if (!resp.ok || !dados?.ok) {
      const detalhe = dados?.description ? `: ${dados.description}` : "";
      return { ok: false, erro: `Telegram recusou o envio${detalhe}. Confira se o bot é admin do grupo/canal e se o chat_id está certo.` };
    }
    return { ok: true };
  } catch {
    return { ok: false, erro: "Não consegui falar com o Telegram agora. Tente de novo." };
  }
}
