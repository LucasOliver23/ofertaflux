# OfertaFlux — Etapa 3.3: radar Lomadee 24h + travas de preço mínimo, fora de nicho e título genérico

Painel de ofertas de afiliado para grupos e canais, com **filtro por nicho por grupo**
(sem nicho fixo), fila de aprovação, links/cupons, agenda de envios, comissões e,
a partir da Etapa 2, **radar + despacho automáticos na nuvem** e, na Etapa 3,
**radar Lomadee** buscando produto e gerando seu link de afiliado sozinho. Você divulga com seu
link de afiliado, a pessoa compra na loja e a comissão é sua — sem estoque.

## O que é real

- **Grupos** com nichos múltiplos, marketplaces, faixa de preço, desconto mínimo,
  palavras permitidas/proibidas, canal Telegram/WhatsApp e ativo/pausado.
- **Fila de ofertas**: cadastro manual colando o link; `meli.la` e
  `mercadolivre.com/sec/` são reconhecidos como seu link de afiliado do Mercado Livre;
  classificação por palavra-chave; roteamento para os grupos com o motivo de cada bloqueio.
- **Conversão de link**: Lomadee gera seu link curto oficial pela API
  (`LOMADEE_API_KEY`); Amazon aplica sua tag de associado; Shopee converte pela
  Open API oficial se as credenciais existirem; Mercado Livre/Magalu/AliExpress aceitam
  seu link colado. Nenhum link é inventado.
- **Telegram envia de verdade** com `TELEGRAM_BOT_TOKEN` do ambiente (primeiro envio
  real confirmado em 2026-12-15 no canal @achadinhosjuliana).
- **Automação 24h** (aba Automação):
  - **Radar** (`/api/cron/radar`): procura ofertas pelos nichos/termos dos grupos,
    enfileira sem repetir (dedupe) e só entra o que passa no filtro de algum grupo.
    Na **Lomadee** ele busca o produto nas lojas parceiras (Magalu, KaBuM!,
    Americanas, Casas Bahia…) e gera seu link curto de afiliado pelo encurtador
    oficial — conversão só depois do filtro/dedupe, no máximo 8 termos por
    rodada (limite de 10 req/min da API). Sem link curto, a oferta nem entra
    na fila: nunca é enviada URL da loja sem rastreio. Candidatas são
    ordenadas por **maior desconto primeiro** antes do teto de conversões,
    para as melhores converterem/agendarem antes das fracas.
  - **Trava de preço suspeito (Etapa 3.2)**: desconto calculado acima de
    70% nunca auto-aprova (fica na fila com motivo "desconto suspeito —
    conferir preço"), inclusive na reavaliação da fila. O parser Lomadee só
    aceita par (preço atual, preço antigo) da mesma fonte de pricing e com
    desconto plausível; par absurdo (ex.: de R$ 905,08 por R$ 6,28) tem o
    preço antigo descartado e a oferta marcada como suspeita, sem "% OFF"
    inventado. Ofertas já agendadas antes da trava não são desfeitas pelo
    código: pause o despachante no cron-job.org se precisar segurar envios.
  - **Travas da Etapa 3.3** (segundo bug real: livro "Tênis" de R$ 1,70 por
    R$ 1,53 postado sozinho): **preço mínimo de auto-aprovação** configurável
    na aba Automação (padrão R$ 20; 0 = sem mínimo) — abaixo dele nenhuma
    fonte automática aprova, nem na reavaliação da fila, com motivo resumido
    no radar. O parser Lomadee marca **"preço muito baixo — conferir"**
    quando atual/antigo ficam abaixo de R$ 10 (reais inteiros provavelmente
    lidos como centavos) **sem adivinhar** multiplicando por 100: a oferta
    espera na fila para conferência manual. **Livro/ebook/revista/curso**
    (palavra inteira, sem acento, no título ou na categoria) nem entram na
    fila automática da Lomadee e são contados no resumo do radar. **Título
    com menos de 3 palavras** ("título genérico — conferir") também não
    auto-aprova.
  - **Reavaliação da fila (Etapa 3.1)**: a cada rodada o radar reavalia
    também as ofertas que já estavam na fila com link válido contra as
    regras atuais — baixar o desconto mínimo (ex.: 20 → 10) ou ligar a
    auto-aprovação depois destrava a fila existente, sem duplicar envio de
    quem já foi aprovada/agendada. O resumo conta `reavaliadasAprovadas` e
    resume os motivos de quem continua na fila (ex.: "12 oferta(s) abaixo
    do desconto mínimo de 10%"). Envios aprovados na mesma rodada são
    escalonados pelo intervalo da agenda.
  - **Auto-aprovação configurável**: ligada/desligada, desconto mínimo, preço mínimo
    (padrão R$ 20), preço máximo e lojas permitidas — e **só para oferta com
    seu link de afiliado válido**.
  - **Despachante** (`/api/cron/despachar`): envia ao Telegram os envios vencidos,
    respeitando intervalo e pausa noturna, e marca enviado/erro no Supabase.
  - **Nuvem**: grupos, ofertas, envios, config e execuções no Supabase (REST, service
    role só no servidor, RLS ligado sem policy pública). Sem nuvem, o painel continua
    funcionando local (localStorage) e o cron responde o que falta, sem fingir.
  - Rotas automáticas protegidas por `CRON_SECRET` (Authorization Bearer ou
    `x-cron-secret`). A Vercel manda esse cabeçalho sozinha nos crons dela.

## Limites reais (importante)

- **Lomadee precisa da sua chave** (`LOMADEE_API_KEY`). Cadastro gratuito em
  lomadee.com.br; a chave é criada em **Credenciais de API** no menu da conta,
  com os escopos `products:read` + `shortener:write` + `brands:read` +
  `channels:read`. Ela aparece uma única vez: cole direto na Vercel
  (Production) e faça redeploy. Nunca mande a chave no chat.
- **Shopee só entra no radar depois que a Open API for liberada** na sua conta de
  afiliado (hoje AppID/Senha aparecem em branco). Quando liberar, cadastre
  `SHOPEE_APP_ID`/`SHOPEE_APP_SECRET` e o radar passa a trazer oferta já com seu
  `offerLink` de afiliado, pronta para auto-aprovar.
- **Mercado Livre não tem API pública de afiliado.** O radar usa a busca pública só
  para **descobrir** ofertas: elas entram na fila como **pendentes de conversão** e
  **nunca são enviadas** até você gerar seu link no Gerador de Links e colar o
  `meli.la`. Se a busca pública recusar, o radar registra o aviso e segue.
- **Amazon não tem radar automático** (sem fonte oficial de ofertas sem scraping
  frágil). Conversão por tag continua manual na fila.
- **WhatsApp** continua manual no painel (Evolution API não é a API oficial da Meta
  para grupos comuns; chip separado e risco de bloqueio). O despacho 24h é Telegram.
- **Vercel Hobby**: o cron incluído no `vercel.json` roda 1x por dia (limite do plano
  gratuito). Para radar/despacho a cada 15–30 min, use um cron externo gratuito
  (ex.: cron-job.org) chamando as rotas com o cabeçalho `x-cron-secret: SEU_SEGREDO`:
  - `GET https://SEU-SITE.vercel.app/api/cron/radar` (a cada 1–3h)
  - `GET https://SEU-SITE.vercel.app/api/cron/despachar` (a cada 15–30 min)

## Como ligar na nuvem (passo a passo)

1. **GitHub**: suba o projeto (sem `.env.local`) para o seu repositório.
2. **Supabase**: crie um projeto gratuito, abra **SQL Editor → New query**, cole o
   conteúdo de `supabase/schema.sql` e clique em **Run**. Depois, em
   **Settings → API**, copie a **Project URL** e a chave **service_role**
   (não mande no chat; ela é secreta).
3. **Vercel**: importe o repositório e, em **Settings → Environment Variables
   (Production)**, cadastre:
   - `TELEGRAM_BOT_TOKEN` — token do bot no BotFather
   - `CRON_SECRET` — uma senha longa inventada por você
   - `SUPABASE_URL` — Project URL do Supabase
   - `SUPABASE_SERVICE_ROLE_KEY` — chave service_role do Supabase
   - `LOMADEE_API_KEY` — chave da Lomadee (escopos acima)
   - `SHOPEE_APP_ID` / `SHOPEE_APP_SECRET` — só quando a Shopee liberar
   Depois faça **Redeploy**.
4. Abra o site publicado, aba **Automação**: confira os ✅, ajuste as regras de
   auto-aprovação, cole o mesmo `CRON_SECRET` no campo do segredo e toque em
   **Enviar grupos e regras para a nuvem**.
5. Ligue o auto-aprovar só quando confiar nas regras. Comece com desconto mínimo
   alto (ex.: 30%) e confira a fila da nuvem na própria aba Automação.
6. (Opcional, recomendado) Configure o cron externo gratuito acima para rodar
   mais vezes por dia que o limite do Hobby.

## Como rodar no seu computador

```bash
npm install
cp .env.example .env.local   # preencha só no seu computador
npm run dev
```

Abra http://localhost:3000

## Variáveis de ambiente (segredos só aqui, nunca no código nem no chat)

| Variável | Para quê |
|---|---|
| `TELEGRAM_BOT_TOKEN` | Token do bot criado no BotFather |
| `CRON_SECRET` | Protege radar/despacho/sincronização |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` | Nuvem 24h (grupos, ofertas, envios) |
| `LOMADEE_API_KEY` | API Lomadee: radar de produtos + link curto de afiliado |
| `SHOPEE_APP_ID` / `SHOPEE_APP_SECRET` | Open API Shopee (após liberação) |
| `EVOLUTION_API_URL` / `EVOLUTION_API_KEY` / `EVOLUTION_INSTANCE` | WhatsApp via Evolution API (opcional) |

## Testes

```bash
npm test
npm run lint
npm run build
```

Cobrem filtro por nicho, roteamento, Amazon, meli.la, dedupe, auto-aprovação
(inclusive Mercado Livre pendente nunca enviando), parsers do radar
Shopee/ML/Lomadee (centavos, variantes de campo, shortener sem link),
autenticação do cron e agenda.

## Estrutura

- `app/page.tsx` — painel (Início, Fila, Grupos, Links, Agenda, Comissões, Automação, Regras)
- `lib/regras.ts` — classificação, filtro, roteamento, mensagem, agenda
- `lib/automacao.ts` — dedupe, auto-aprovação, parsers do radar, cron auth
- `lib/lomadee.ts` — cliente da API oficial Lomadee (produtos + encurtador)
- `lib/radar.ts` — motor radar + despachante
- `lib/nuvem.ts` / `lib/supabase.ts` — persistência Supabase via REST
- `app/api/cron/` — rotas protegidas do radar e do despacho
- `supabase/schema.sql` — tabelas com RLS ligado, sem policy pública
- `vercel.json` — crons diários da Vercel (externo gratuito para mais frequência)
