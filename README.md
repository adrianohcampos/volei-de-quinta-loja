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

## Deploy, passo a passo (≈ 20 minutos)

### 0. Antes de começar

- **Node.js 18 ou mais novo** no computador ([nodejs.org](https://nodejs.org)).
- Conta grátis na **Cloudflare** ([dash.cloudflare.com/sign-up](https://dash.cloudflare.com/sign-up)).
- **Client ID** e **Client Secret** da Vavi (portal Vavi → *Integrações*).
- **Pix direto:** sua chave Pix, o nome do titular e a cidade.
- **Mercado Pago** (só se for usar):
  - **Access Token de produção:**
    1. Abra [mercadopago.com.br/developers/panel/app](https://www.mercadopago.com.br/developers/panel/app).
    2. Clique em *Criar aplicação*, escolha *Pagamentos online* e depois *Checkout Transparente*.
    3. Vá em *Credenciais de produção* e copie o token (começa com `APP_USR-`).
  - Uma chave Pix cadastrada na conta do Mercado Pago.

### 1. Baixar o projeto e instalar

Descompacte o zip e, no terminal, dentro da pasta:

```bash
npm install
npx wrangler login        # abre o navegador para autorizar sua conta Cloudflare
```

### 2. Escolher a forma de pagamento

Abra o `wrangler.toml` e preencha:

```toml
PAYMENT_MODE = "pix_direto"              # ou "mercadopago"
PIX_KEY = "+5511999998888"               # sua chave Pix
PIX_MERCHANT_NAME = "Joao da Silva"      # titular da conta (sem acento, até 25 letras)
PIX_MERCHANT_CITY = "Sao Paulo"          # cidade do titular (sem acento, até 15 letras)
CONTACT_WHATSAPP = "5511999998888"       # WhatsApp do organizador (recebe comprovantes e dúvidas)
```

Formato da chave Pix:

| Tipo de chave | Como escrever |
|---|---|
| CPF/CNPJ | Só números: `12345678909` |
| E-mail | `voce@email.com` |
| Telefone | **Com +55**: `+5511999998888` (sem o +55, a loja confunde com CPF) |
| Chave aleatória | Exatamente como o banco mostra |

### 3. Criar o projeto no Pages

```bash
npx wrangler pages project create volei-de-quinta-loja --production-branch main
```

O nome vira o endereço `volei-de-quinta-loja.pages.dev`. Se o nome já estiver ocupado, escolha outro e troque `name` no `wrangler.toml`.

### 4. Criar o banco de dados (D1)

```bash
npx wrangler d1 create volei-de-quinta-db
```

Copie o `database_id` que aparecer e cole no `wrangler.toml`, no lugar de `COLE_AQUI_O_DATABASE_ID`. Depois crie as tabelas:

```bash
npm run db:remote
```

### 5. Cadastrar os segredos

Rode um comando por vez e cole o valor quando ele pedir:

```bash
npx wrangler pages secret put VAVI_CLIENT_ID     --project-name volei-de-quinta-loja
npx wrangler pages secret put VAVI_CLIENT_SECRET --project-name volei-de-quinta-loja
npx wrangler pages secret put ADMIN_KEY          --project-name volei-de-quinta-loja
# só no modo Mercado Pago:
npx wrangler pages secret put MP_ACCESS_TOKEN    --project-name volei-de-quinta-loja
```

`ADMIN_KEY` é a senha do painel. Invente uma longa (mínimo 12 caracteres), por exemplo com `openssl rand -hex 16`.

### 6. Publicar

```bash
npm run deploy
```

Pronto: a loja está em **https://volei-de-quinta-loja.pages.dev**.

### 7. Ligar os avisos da Vavi (uma vez)

1. Abra **https://volei-de-quinta-loja.pages.dev/admin.html** e entre com a `ADMIN_KEY`.
2. Confira se "Vavi (login)" está **ok** e se a forma de pagamento aparece certa (no Pix direto, confira a chave, o nome e a cidade).
3. Clique em **Sincronizar catálogo agora**. As camisetas aparecem na loja.
4. Clique em **Configurar webhook Vavi** e depois em **Testar webhook**.

No modo Mercado Pago, o aviso de pagamento não precisa de configuração: cada Pix gerado já informa o endereço de retorno.

### 8. Na Vavi: deixar as camisetas prontas para a API

Para cada design que vai para a loja, no portal da Vavi:
- **Preços:** defina o preço de venda (variação sem preço não aparece).
- **Loja e API:** gere e marque as fotos (a primeira é a capa).

Ao mudar algo lá, a loja reflete em até 1 hora, ou na hora pelo botão **Sincronizar catálogo agora**.

### 9. Teste de verdade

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

Mude `PAYMENT_MODE` no `wrangler.toml` e rode `npm run deploy`. Pedidos já criados continuam com a forma em que foram feitos.

## Já tinha publicado a versão anterior?

Rode uma vez a atualização do banco e publique de novo:

```bash
npx wrangler d1 execute volei-de-quinta-db --remote --file=migrations/0002_pix_direto.sql
npm install
npm run deploy
```

## Atualizar a loja depois

Edite os arquivos e rode `npm run deploy` de novo. Os dados do banco não mudam.

## Testar no seu computador (opcional)

```bash
cp .dev.vars.example .dev.vars   # preencha
npm run db:local
npm run dev                      # http://localhost:8788
```

---

## Problemas comuns

| Sintoma | Causa provável e solução |
|---|---|
| Loja mostra "Em breve" | Nenhum design com preço e variação ativa na Vavi, ou login falhou. Veja o painel: "Vavi (login)" e "Diagnóstico". |
| "Pix direto não configurado" | Faltou `PIX_KEY`, `PIX_MERCHANT_NAME` ou `PIX_MERCHANT_CITY` no `wrangler.toml` (depois, `npm run deploy`). |
| Banco diz "QR Code inválido" ou "chave não encontrada" | Chave Pix digitada errada. Telefone precisa de `+55`. Confira a chave no painel. |
| "Falha ao autenticar na Vavi" | Client ID/Secret errados ou revogados. Gere de novo no portal, rode o `secret put` outra vez e depois `npm run deploy`. |
| Frete sempre "Entrega padrão R$ 25" | A resposta da cotação da Vavi veio num formato não reconhecido. O painel mostra a resposta bruta em "Diagnóstico"; me mande esse texto que ajusto a leitura. |
| "Não foi possível gerar o Pix" (Mercado Pago) | Falta chave Pix na conta do Mercado Pago, o token é de teste, ou o e-mail do comprador é o mesmo da conta vendedora. |
| Status não muda após converter na Vavi | Webhook não configurado: refaça o passo 7. |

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
schema.sql                  tabelas do banco (instalação nova)
migrations/                 atualizações do banco (quem já tinha instalado)
wrangler.toml               configuração
```

### Segurança

- O preço é sempre recalculado no servidor (o navegador não define valores).
- **Pix direto:** só o organizador, com a `ADMIN_KEY`, consegue marcar um pedido como pago. O botão "Já paguei" do cliente só avisa.
- **Mercado Pago:** o pagamento é confirmado consultando o próprio Mercado Pago, nunca pelo conteúdo do aviso.
- Os webhooks da Vavi são validados por assinatura HMAC, e eventos repetidos são ignorados.
- Cada pedido tem um link secreto. O CPF não aparece na página do cliente.
