import { NextResponse } from "next/server";
import { shopeeConfigurada, shopeeGraphql } from "../../../../lib/shopee";

export const dynamic = "force-dynamic";

// Conversão de link Shopee pela Open API oficial de afiliados (GraphQL).
// Sem credenciais no ambiente, devolve erro honesto e nenhum link é inventado.
export async function POST(req: Request) {
  if (!shopeeConfigurada()) {
    return NextResponse.json(
      { ok: false, erro: "Shopee não configurada: faltam SHOPEE_APP_ID e SHOPEE_APP_SECRET no ambiente. Cole seu link de afiliado manualmente por enquanto." },
      { status: 400 },
    );
  }
  let corpo: { link?: string };
  try {
    corpo = await req.json();
  } catch {
    return NextResponse.json({ ok: false, erro: "Pedido inválido." }, { status: 400 });
  }
  const link = (corpo.link || "").trim();
  if (!link) return NextResponse.json({ ok: false, erro: "Link vazio." }, { status: 400 });

  try {
    const dados = await shopeeGraphql(
      `mutation { generateShortLink(input: { originUrl: ${JSON.stringify(link)} }) { shortLink } }`,
    );
    const shortLink = dados?.data?.generateShortLink?.shortLink;
    if (!shortLink) {
      return NextResponse.json(
        { ok: false, erro: "Shopee não converteu o link. Confira suas credenciais da Open API." },
        { status: 502 },
      );
    }
    return NextResponse.json({ ok: true, link: shortLink });
  } catch (e) {
    return NextResponse.json(
      { ok: false, erro: e instanceof Error ? e.message : "Não consegui falar com a Shopee agora. Tente de novo." },
      { status: 502 },
    );
  }
}
