# Loja Vôlei de Quinta

Loja de camisetas do grupo, integrada à **VAVI Estampas** e com pagamento por **Pix**. Roda de graça no **Cloudflare Pages** (`https://volei-de-quinta-loja.pages.dev`).

## Duas formas de receber o Pix

Você escolhe uma no `wrangler.toml` (`PAYMENT_MODE`) e pode trocar quando quiser.

| | **Pix direto** (`pix_direto`, padrão) | **Mercado Pago** (`mercadopago`) |
|---|---|---|
| Para onde vai o dinheiro | Direto para a sua conta, pela sua chave Pix | Conta do Mercado Pago |
| Taxa | Nenhuma | Uma pequena porcentagem por venda |
| Confirmação do pagamento | **Manual:** você confere o extrato e clica em *Marcar como pago* | **Automática**, em segundos |
| Validade do Pix | 48 h (configurável) | 30 min (configurável) |
| Precisa de | Chave Pix, nome e cidade do titular | Conta no Mercado Pago e Access Token |

**Como o Pix direto facilita a conferência:**
- Cada pedido em aberto ganha um **desconto de 1 a 99 centavos**, para que nenhum outro pedido aberto tenha o mesmo valor (ex.: R$ 92,37). No extrato, o valor já identifica o pedido.
- O código do pedido (ex.: `VQ7KD2MXA`) vai junto no Pix como identificador.
- O cliente tem um botão **"Já paguei"**, que avisa o painel, e um link para mandar o comprovante pelo WhatsApp do organizador.

## O que a loja faz sozinha

| Etapa | Como funciona |
|---|---|
| **Catálogo** | Busca na Vavi os designs, as variações (cor/tamanho), os preços, as promoções e as fotos. Atualiza a cada 60 min. Design desativado ou sem preço sai da loja. |
| **Frete** | Cota pela Vavi a partir do CEP do cliente. |
| **Pix** | Gera o QR Code e o Pix Copia e Cola do pedido. |
| **Pedido na Vavi** | Com o pagamento confirmado, envia o pedido para a Vavi com o SKU de cada variação. |
| **Acompanhamento** | Os webhooks da Vavi atualizam a página do pedido: em produção, a caminho (com rastreio) e entregue. |

**Tarefas manuais do organizador:**
1. **Só no Pix direto:** conferir o extrato e clicar em **Marcar como pago** no painel.
2. **Sempre:** converter o rascunho no portal da Vavi e pagar a produção por lá. A Vavi recebe pedidos de API como rascunho, e só o portal deles converte em pedido de produção.

---

## Deploy pelo painel da Cloudflare (≈ 20 minutos, sem terminal)

A loja é publicada direto deste repositório do GitHub: **cada commit na branch `main` vai para o ar sozinho**, em cerca de 1 minuto.

### 0. Antes de começar

- Conta grátis na **Cloudflare** ([dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up)).
- **Client ID** e **Client Secret** da Vavi (portal Vavi → *Integrações*).
- **Pix direto:** sua chave Pix, o nome do titular e a cidade.
- **Mercado Pago** (só se for usar):
  - **Access Token de produção:**
    1. Abra [mercadopago.com.br/developers/panel/app](https://www.mercadopago.com.br/developers/panel/app).
    2. Clique em *Criar aplicação*, escolha *Pagamentos online* e depois *Checkout Transparente*.
    3. Vá em *Credenciais de produção* e copie o token (começa com `APP_USR-`).
  - Uma chave Pix cadastrada na conta do Mercado Pago.

### 1. Criar o banco de dados (D1)

1. No painel da Cloudflare: **Storage & Databases → D1 SQL Database → Create**.
2. Nome: `volei-de-quinta-db` → **Create**.
3. Na página do banco, copie o **Database ID** (algo como `a1b2c3d4-...`).

### 2. Colocar o ID do banco no `wrangler.toml`

No GitHub, abra o `wrangler.toml`, clique no lápis (*Edit*) e troque `COLE_AQUI_O_DATABASE_ID` pelo ID copiado. Clique em **Commit changes**.

O ID não é segredo, então pode ficar no repositório. Se preferir, mande o ID para o Claude, que ele faz o commit.

### 3. Criar as tabelas

1. Na página do banco `volei-de-quinta-db`, abra a aba **Console**.
2. Abra o arquivo [`schema.console.sql`](schema.console.sql) e clique em **Raw**. Copie a linha inteira, cole no console e clique em **Execute**.
3. Confira na aba **Tables**: devem aparecer `settings`, `products`, `variations`, `shipping_quotes`, `orders` e `webhook_events`.

O console aceita só uma linha e sem comentários, por isso existe o `schema.console.sql`: é o mesmo `schema.sql` compactado. Colar o `schema.sql` comum dá o erro "No SQL statements detected".

### 4. Criar o projeto Pages ligado ao GitHub

1. **Workers & Pages → Create application → aba Pages → Import an existing Git repository** (ou *Connect to Git*).
   ⚠️ Cuidado: a tela inicial do *Create application* cria um **Worker**, não um projeto Pages. Se aparecer um campo **Deploy command** (`npx wrangler deploy`), você está no lugar errado: volte e escolha a aba **Pages**.
2. Autorize o GitHub, se pedir, e escolha o repositório **volei-de-quinta-loja**.
3. Preencha:

   | Campo | Valor |
   |---|---|
   | Project name | `volei-de-quinta-loja` (vira o endereço `volei-de-quinta-loja.pages.dev`) |
   | Production branch | `main` |
   | Framework preset | `None` |
   | Build command | `npm install` |
   | Build output directory | `public` |

4. Clique em **Save and Deploy**. A Cloudflare lê o `wrangler.toml` e já liga o banco D1 sozinha.

Se o nome `volei-de-quinta-loja` já estiver ocupado na Cloudflare, use outro. O endereço muda junto.

### 5. Cadastrar os segredos

No projeto: **Settings → Variables and Secrets → Add**. Escolha o tipo **Secret** e o ambiente **Production** para cada item:

| Nome | Valor |
|---|---|
| `VAVI_CLIENT_ID` | Client ID da Vavi |
| `VAVI_CLIENT_SECRET` | Client Secret da Vavi |
| `ADMIN_KEY` | Senha do painel: invente uma longa, com 12 caracteres ou mais |
| `PIX_KEY` | Sua chave Pix (formato na tabela abaixo) |
| `PIX_MERCHANT_NAME` | Nome do titular da conta (sem acento, até 25 letras) |
| `PIX_MERCHANT_CITY` | Cidade do titular (sem acento, até 15 letras) |
| `CONTACT_WHATSAPP` | WhatsApp do organizador, só números com DDI (ex.: `5511999998888`). Opcional. |
| `MP_ACCESS_TOKEN` | Só no modo Mercado Pago |

A chave Pix, o nome e o WhatsApp ficam como segredos (e não no `wrangler.toml`) porque o repositório é público.

Formato da chave Pix:

| Tipo de chave | Como escrever |
|---|---|
| CPF/CNPJ | Só números: `12345678909` |
| E-mail | `voce@email.com` |
| Telefone | **Com +55**: `+5511999998888` (sem o +55, a loja confunde com CPF) |
| Chave aleatória | Exatamente como o banco mostra |

**Importante:** segredos só valem a partir da próxima publicação. Depois de cadastrar todos, vá em **Deployments**, clique nos três pontos da publicação mais recente e em **Retry deployment**.

### 6. Ligar os avisos da Vavi (uma vez)

1. Abra **https://volei-de-quinta-loja.pages.dev/admin.html** e entre com a `ADMIN_KEY`.
2. Confira:
   - "Vavi (login)" está **ok**;
   - "Forma de pagamento" mostra Pix direto;
   - "Pix direto" mostra a sua chave, o nome e a cidade.
3. Clique em **Sincronizar catálogo agora**. As camisetas aparecem na loja.
4. Clique em **Configurar webhook Vavi** e depois em **Testar webhook**.

No modo Mercado Pago, o aviso de pagamento não precisa de configuração: cada Pix gerado já informa o endereço de retorno.

### 7. Na Vavi: deixar as camisetas prontas para a API

Para cada design que vai para a loja, no portal da Vavi:
- **Preços:** defina o preço de venda (variação sem preço não aparece).
- **Loja e API:** gere e marque as fotos (a primeira é a capa).

Ao mudar algo lá, a loja reflete em até 1 hora, ou na hora pelo botão **Sincronizar catálogo agora**.

### 8. Teste de verdade

Faça uma compra com o seu próprio celular e pague o Pix. Confira:
- o app do banco mostra **o seu nome** e **o valor certo**;
- **Pix direto:** o Pix aparece no extrato; clique em *Marcar como pago* no painel e veja a página do pedido mudar para "Pagamento confirmado";
- **Mercado Pago:** a página muda sozinha em segundos;
- o rascunho aparece no portal da Vavi.

Se não quiser produzir esse pedido de teste, descarte o rascunho na Vavi.

---

## Rotina do organizador

**Pix direto:**
1. Pedido com a etiqueta **"Cliente avisou que pagou"** (ou comprovante no WhatsApp): abra o extrato do banco e procure um Pix com o **valor exato** do pedido.
2. Achou? Clique em **Marcar como pago**. O pedido vai sozinho para a Vavi e o cliente vê "Pagamento confirmado".
3. Pedido que nunca foi pago: clique em **Cancelar**, ou deixe expirar sozinho em 48 h. Se o Pix cair depois, ainda dá para marcar como pago.

**Sempre:**
1. Pedido com **CONVERTER NO PORTAL**: no portal da Vavi, abra o rascunho, confira o frete, converta e pague a produção. Daí em diante, o cliente acompanha tudo sozinho.
2. **"Descartado na Vavi: reembolsar"**: devolva o dinheiro ao cliente (Pix de volta, ou *Devolver* no Mercado Pago).
3. **"Erro ao enviar à Vavi"**: clique em *Reenviar à Vavi* (é seguro, a Vavi não duplica pedidos).

⚠️ **Nunca confirme só pelo comprovante enviado no WhatsApp.** Comprovantes podem ser falsificados; confirme sempre pelo extrato.

## Trocar de forma de pagamento

Mude `PAYMENT_MODE` no `wrangler.toml` (pelo GitHub, ou peça ao Claude) e faça o commit: a loja republica sozinha. No modo Mercado Pago, cadastre antes o segredo `MP_ACCESS_TOKEN`. Pedidos já criados continuam com a forma em que foram feitos.

## Atualizar a loja

Todo commit na branch `main` publica uma nova versão automaticamente. Acompanhe em **Workers & Pages → volei-de-quinta-loja → Deployments**. Se algo der errado, clique nos três pontos de uma publicação anterior e em **Rollback**. Os dados do banco nunca mudam numa publicação.

Commits em outras branches geram uma **prévia** com endereço próprio (`nome-da-branch.volei-de-quinta-loja.pages.dev`). Atenção: a prévia usa o mesmo banco da loja de verdade.

## Mudanças no banco

Quando uma atualização trouxer um arquivo novo em `migrations/`, rode uma única vez, no **Console** do banco D1, a versão `.console.sql` dele (uma linha, sem comentários), como no passo 3. Instalações novas não precisam: o `schema.sql` já está atualizado.

## Testar no seu computador (opcional)

Precisa de Node.js 18 ou mais novo.

```bash
npm install
cp .dev.vars.example .dev.vars   # preencha
npx wrangler d1 execute volei-de-quinta-db --local --file=schema.sql
npm run dev                      # http://localhost:8788
```

---

## Problemas comuns

| Sintoma | Causa provável e solução |
|---|---|
| Loja mostra "Em breve" | Nenhum design com preço e variação ativa na Vavi, ou login falhou. Veja o painel: "Vavi (login)" e "Diagnóstico". |
| "Pix direto não configurado" | Faltou algum dos segredos `PIX_KEY`, `PIX_MERCHANT_NAME` ou `PIX_MERCHANT_CITY`, ou você não republicou depois de cadastrar (passo 5, *Retry deployment*). |
| Banco diz "QR Code inválido" ou "chave não encontrada" | Chave Pix digitada errada. Telefone precisa de `+55`. Confira a chave no painel. |
| "Falha ao autenticar na Vavi" | Client ID/Secret errados ou revogados. Gere de novo no portal, atualize os segredos e faça *Retry deployment*. |
| Erro "Banco D1 não vinculado" | O `database_id` do `wrangler.toml` não foi preenchido (passo 2) ou está errado. |
| Publicação falhou em Deployments | Abra a publicação e veja o log. O erro mais comum é um `database_id` inválido no `wrangler.toml`. |
| Frete sempre "Entrega padrão R$ 25" | A resposta da cotação da Vavi veio num formato não reconhecido. O painel mostra a resposta bruta em "Diagnóstico"; me mande esse texto que ajusto a leitura. |
| "Não foi possível gerar o Pix" (Mercado Pago) | Falta chave Pix na conta do Mercado Pago, o token é de teste, ou o e-mail do comprador é o mesmo da conta vendedora. |
| Status não muda após converter na Vavi | Webhook não configurado: refaça o passo 6. |

## Custos

- **Cloudflare Pages + D1:** grátis (até 100 mil requisições por dia, sobra para um grupo).
- **Endereço `.pages.dev`:** grátis.
- **Pix direto:** sem taxa (pessoa física normalmente não paga para receber Pix; confira com o seu banco).
- **Mercado Pago:** taxa por venda, sem mensalidade.
- **Vavi:** o custo de produção é pago no portal da Vavi, conforme o seu acordo com eles.

## Estrutura

```
public/                     site (vitrine, carrinho, checkout, pedido, painel)
functions/api/[[path]].js   todas as rotas /api
src/
  catalog.js                sincronização do catálogo Vavi
  orders.js                 frete, checkout, pagamento, envio à Vavi, webhooks
  pix.js                    Pix direto (código copia e cola + QR Code)
  mercadopago.js            Pix do Mercado Pago
  vavi.js                   cliente da API Vavi
schema.sql                  tabelas do banco (versão comentada)
schema.console.sql          a mesma coisa em uma linha, para colar no Console do D1
migrations/                 atualizações do banco (só para instalações antigas)
wrangler.toml               configuração (sem segredos: o repositório é público)
```

### Segurança

- O preço é sempre recalculado no servidor (o navegador não define valores).
- **Pix direto:** só o organizador, com a `ADMIN_KEY`, consegue marcar um pedido como pago. O botão "Já paguei" do cliente só avisa.
- **Mercado Pago:** o pagamento é confirmado consultando o próprio Mercado Pago, nunca pelo conteúdo do aviso.
- Os webhooks da Vavi são validados por assinatura HMAC, e eventos repetidos são ignorados.
- Cada pedido tem um link secreto. O CPF não aparece na página do cliente.
