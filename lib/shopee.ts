// Shopee Open API de afiliados (GraphQL assinado), só no servidor.
// Sem SHOPEE_APP_ID/SHOPEE_APP_SECRET, nada é inventado: erro honesto.

import { createHash } from "crypto";

export function shopeeConfigurada(): boolean {
  return Boolean(process.env.SHOPEE_APP_ID && process.env.SHOPEE_APP_SECRET);
}

export async function shopeeGraphql(query: string): Promise<any> {
  const appId = process.env.SHOPEE_APP_ID || "";
  const secret = process.env.SHOPEE_APP_SECRET || "";
  const payload = JSON.stringify({ query });
  const timestamp = Math.floor(Date.now() / 1000);
  const assinatura = createHash("sha256").update(appId + timestamp + payload + secret).digest("hex");
  const resp = await fetch("https://open-api.affiliate.shopee.com.br/graphql", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `SHA256 Credential=${appId}, Timestamp=${timestamp}, Signature=${assinatura}`,
    },
    body: payload,
  });
  const dados = await resp.json().catch(() => null);
  if (!resp.ok || dados?.errors?.length) {
    const detalhe = dados?.errors?.[0]?.message || `HTTP ${resp.status}`;
    throw new Error(`Shopee Open API recusou: ${detalhe}`);
  }
  return dados;
}

export function queryProductOffer(keyword: string, limite = 10): string {
  return `query { productOfferV2(keyword: ${JSON.stringify(keyword)}, sortType: 2, page: 1, limit: ${limite}) { nodes { itemId productName priceMin priceMax priceDiscountRate imageUrl productLink offerLink shopName } pageInfo { hasNextPage } } }`;
}
