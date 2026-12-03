# Loja Vôlei de Quinta

Loja de camisetas do grupo, integrada à **VAVI Estampas** e com pagamento por **Pix**. Roda de graça como **Worker da Cloudflare**, no endereço `https://volei-de-quinta-loja.SEU-SUBDOMINIO.workers.dev`.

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
| **Catálogo** | Busca na Vavi os designs, as variações (cor/tamanho), os preços, as promoções e as fotos. Atualiza sozinho de hora em hora. Design desativado ou sem preço sai da loja. |
| **Frete** | Cota pela Vavi a partir do CEP do cliente. |
| **Pix** | Gera o QR Code e o Pix Copia e Cola do pedido. |
| **Pedido na Vavi** | Com o pagamento confirmado, envia o pedido para a Vavi com o SKU de cada variação. |
| **Acompanhamento** | Os webhooks da Vavi atualizam a página do pedido: em produção, a caminho (com rastreio) e entregue. |
| **Conta do cliente** | A compra exige identificação, feita entre o carrinho e o pagamento: o cliente digita o e-mail. **E-mail novo:** informa só o nome (cadastro rápido, sem senha nem código) e já segue para o pagamento. **E-mail que já tem cadastro:** recebe um código de 6 números. Ele fica conectado por 1 ano, renovado a cada visita, e nome, telefone, CPF e endereços ficam salvos para as próximas compras. |
| **Avisos por e-mail** | O cliente recebe um e-mail em cada etapa: pagamento confirmado, em produção, enviado (com código de rastreio) e entregue. |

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

### 4. Criar o Worker ligado ao GitHub

1. **Workers & Pages → Create application → Import a repository** (ou *Connect GitHub*).
2. Autorize o GitHub, se pedir, e escolha o repositório **volei-de-quinta-loja**.
3. Preencha:

   | Campo | Valor |
   |---|---|
   | Project name | `volei-de-quinta-loja` (precisa ser igual ao `name` do `wrangler.toml`) |
   | Build command | `npm install` |
   | Deploy command | `npx wrangler deploy` |
   | Root directory | `/` |
   | Production branch | `main` (em *Settings → Build*) |

4. Clique em **Deploy**. A Cloudflare lê o `wrangler.toml` e já liga o banco D1, o site da pasta `public/` e a atualização do catálogo de hora em hora.
5. O endereço da loja aparece na página do Worker (*Domains & Routes*): algo como `https://volei-de-quinta-loja.SEU-SUBDOMINIO.workers.dev`.

### 5. Cadastrar os segredos

No Worker: **Settings → Variables and Secrets → Add**. Escolha o tipo **Secret** para cada item:

| Nome | Valor |
|---|---|
| `VAVI_CLIENT_ID` | Client ID da Vavi |
| `VAVI_CLIENT_SECRET` | Client Secret da Vavi |
| `ADMIN_KEY` | Senha do painel: invente uma longa, com 12 caracteres ou mais |
| `PIX_KEY` | Sua chave Pix (formato na tabela abaixo) |
| `PIX_MERCHANT_NAME` | Nome do titular da conta (sem acento, até 25 letras) |
| `PIX_MERCHANT_CITY` | Cidade do titular (sem acento, até 15 letras) |
| `CONTACT_WHATSAPP` | WhatsApp do organizador, só números com DDI (ex.: `5511999998888`). Opcional. |
| `RESEND_API_KEY` | Chave do Resend, para o login por e-mail e os avisos do pedido (veja o passo 5.1). Sem ela, a loja funciona normalmente, só sem login e sem e-mails. |
| `CALLMEBOT_PHONE` | Seu WhatsApp com DDI, para receber os avisos de pedido (ex.: `+5551999991234`). Opcional, veja o passo 5.2. |
| `CALLMEBOT_APIKEY` | Chave que o CallMeBot manda no WhatsApp na ativação (passo 5.2). |
| `MP_ACCESS_TOKEN` | Só no modo Mercado Pago |

A chave Pix, o nome e o WhatsApp ficam como segredos (e não no `wrangler.toml`) porque o repositório é público.

Formato da chave Pix:

| Tipo de chave | Como escrever |
|---|---|
| CPF/CNPJ | Só números: `12345678909` |
| E-mail | `voce@email.com` |
| Telefone | **Com +55**: `+5511999998888` (sem o +55, a loja confunde com CPF) |
| Chave aleatória | Exatamente como o banco mostra |

Cada segredo salvo já vale na hora (a Cloudflare publica uma nova versão sozinha).

### 5.1. Ligar o login e os e-mails (Resend, grátis)

O plano grátis do Resend envia até 100 e-mails por dia (3.000 por mês). A loja reserva parte desse limite para os códigos de login, para que os avisos de pedido nunca bloqueiem quem quer entrar.

1. Crie uma conta em [resend.com](https://resend.com).
2. **Domains → Add Domain** → `mail.acampos.com.br` (o Resend recomenda um subdomínio só para envio). O Resend mostra alguns registros DNS (MX, TXT/SPF e DKIM).
3. Se o DNS do domínio estiver na Cloudflare: **Websites → acampos.com.br → DNS → Records** e adicione exatamente os registros mostrados. Em poucos minutos o Resend marca o domínio como **Verified**.
4. **API Keys → Create API Key** (permissão *Sending access*). Copie a chave (começa com `re_`).
5. No Worker, cadastre o segredo **`RESEND_API_KEY`** com essa chave.
6. O remetente está no `wrangler.toml` como `EMAIL_FROM = "Vôlei de Quinta <loja@mail.acampos.com.br>"`. O domínio depois do `@` precisa ser **exatamente** o verificado no Resend; o `loja@` pode ser trocado por qualquer nome.

Para conferir, abra o painel e veja **"E-mail (login e avisos)"** como *ativo*. Depois clique em **Entrar** na loja e peça um código para o seu e-mail. Se algo falhar, o painel mostra o último erro de envio em *Diagnóstico*.

### 5.2. Avisos de pedido no seu WhatsApp (CallMeBot, grátis)

A loja manda uma mensagem no **seu** WhatsApp quando:
- **entra um pedido novo**, com o valor exato do Pix para conferir no extrato, o cliente, os itens, o frete e a cidade;
- **o cliente toca em "Já paguei"**;
- **um pedido é pago pelo Mercado Pago**, no modo Mercado Pago, para você converter na Vavi;
- **a Vavi recusa ou descarta um pedido**.

Cada mensagem traz um link que abre o painel já no pedido, destacado, para você clicar em *Marcar como pago*.

Para ativar:
1. Salve o número **+34 644 71 81 99** nos contatos do seu celular (com qualquer nome).
2. Mande pelo WhatsApp para esse contato a mensagem: `I allow callmebot to send me messages`
3. O bot responde com a sua **APIKEY**. Se não chegar em 2 minutos, tente de novo depois de 24 horas.
4. No Worker, cadastre os segredos `CALLMEBOT_PHONE` (seu número com +55) e `CALLMEBOT_APIKEY`.
5. No painel, clique em **Testar WhatsApp**.

O CallMeBot grátis é só para uso pessoal, ou seja, mensagens para você mesmo, que é o caso aqui. Ele não envia mensagens para os clientes; para eles, os avisos vão por e-mail.

### 5.3. Tabelas de medidas (automático)

A página do produto mostra **"Ver tabela de medidas"** quando existe uma tabela para aquele tipo de produto. A loja busca as tabelas no **guia de medidas da Vavi** (o mesmo do site deles) uma vez por dia e liga cada tipo de produto à tabela de nome parecido. Por exemplo, "Camiseta Dry Fit Poliéster" é ligada à tabela "Camiseta Dry Fit".

Para conferir ou corrigir, abra o painel na aba **Integrações e Diagnóstico → Tabelas de medidas**. Para cada tipo de produto dá para:
- deixar **Automático**;
- escolher outra tabela da lista;
- marcar **Sem tabela**;
- colar o ID de uma tabela (o código que aparece em `api/Measurements/<ID>` quando você abre a tabela no site da Vavi).

⚠️ Essa consulta de medidas **não faz parte da documentação oficial** da API da Vavi; é a que o site deles usa. Por isso a loja guarda uma cópia de cada tabela: se a Vavi mudar algo, os produtos continuam mostrando a última versão salva, e o painel indica o erro.

### 6. Ligar os avisos da Vavi (uma vez)

1. Abra **o endereço da loja + `/admin`** (ex.: `https://volei-de-quinta-loja.SEU-SUBDOMINIO.workers.dev/admin`) e entre com a `ADMIN_KEY`.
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

## Painel (`/admin`)

| Aba | Para que serve |
|---|---|
| **Pedidos** | Lista com filtros (Precisam de você, Aguardando Pix, Em andamento, Cancelados). Botões: marcar como pago, reenviar ou verificar na Vavi e **Cancelar** (com motivo, que o cliente vê na página do pedido e por e-mail). |
| **Produtos** | **★ Destaque**: o produto aparece primeiro na vitrine, com selo, na ordem das setas. **Custo por peça**: quanto a Vavi cobra por peça, usado para estimar o lucro. Também ficam aqui as tabelas de medidas. |
| **Financeiro** | Por período: quanto você recebeu, quanto pagou à Vavi, as taxas e o **lucro**. Em cada pedido, informe o **valor real pago à Vavi** ao converter o rascunho; enquanto não informar, a loja estima com o custo por peça + o frete cobrado. Pode baixar uma planilha (CSV). |
| **Integrações** | Status da Vavi, do pagamento, do e-mail, do WhatsApp e do webhook, com botões de teste. |
| **Diagnóstico** | Teste de frete e as respostas brutas da Vavi, para investigar problemas. |

## Rotina do organizador

**Pix direto:**
0. Com o WhatsApp ligado (passo 5.2), o aviso de pedido novo chega no seu celular com o valor exato. Toque no link para abrir o pedido no painel.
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

Todo commit na branch `main` publica uma nova versão automaticamente. Acompanhe em **Workers & Pages → volei-de-quinta-loja → Deployments** (ou na aba de builds). Se algo der errado, use **Rollback** para voltar a uma versão anterior. Os dados do banco nunca mudam numa publicação.

Commits em outras branches não publicam nada, a menos que você ative *non-production branch builds* nas configurações. Se ativar, lembre que a prévia usa o mesmo banco da loja de verdade.

## Mudanças no banco

**Atualização do painel (dezembro/2026):** rode **uma vez**, no Console do D1, o conteúdo de [`migrations/0005_admin.console.sql`](migrations/0005_admin.console.sql). Ele cria os campos de cancelamento, custo, destaque e os limites de acesso. Rode as migrações na ordem: 0003, 0004 e depois 0005.

**Atualização do cadastro rápido (dezembro/2026):** rode **uma vez**, no Console do D1, o conteúdo de [`migrations/0004_cadastro_rapido.console.sql`](migrations/0004_cadastro_rapido.console.sql). Sem isso, o cadastro rápido dá erro. Se você ainda não rodou a 0003, rode a 0003 antes.

**Atualização de contas (dezembro/2026):** quem criou o banco antes do login por e-mail precisa rodar **uma vez**, no Console do D1, o conteúdo de [`migrations/0003_contas.console.sql`](migrations/0003_contas.console.sql) (abra, clique em *Raw*, copie a linha inteira e execute). Ele cria as tabelas de clientes, endereços e sessões. Sem isso, o login dá erro.


Quando uma atualização trouxer um arquivo novo em `migrations/`, rode uma única vez, no **Console** do banco D1, a versão `.console.sql` dele (uma linha, sem comentários), como no passo 3. Instalações novas não precisam: o `schema.sql` já está atualizado.

## Testar no seu computador (opcional)

Precisa de Node.js 18 ou mais novo.

```bash
npm install
cp .dev.vars.example .dev.vars   # preencha
npx wrangler d1 execute volei-de-quinta-db --local --file=schema.sql
npm run dev                      # http://localhost:8787
```

---

## Problemas comuns

| Sintoma | Causa provável e solução |
|---|---|
| Loja mostra "Em breve" | Nenhum design com preço e variação ativa na Vavi, ou login falhou. Veja o painel: "Vavi (login)" e "Diagnóstico". |
| "Pix direto não configurado" | Faltou algum dos segredos `PIX_KEY`, `PIX_MERCHANT_NAME` ou `PIX_MERCHANT_CITY`, ou o nome do segredo está diferente (passo 5). |
| Banco diz "QR Code inválido" ou "chave não encontrada" | Chave Pix digitada errada. Telefone precisa de `+55`. Confira a chave no painel. |
| "Falha ao autenticar na Vavi" | Client ID/Secret errados ou revogados. Gere de novo no portal e atualize os segredos. |
| Erro "Banco D1 não vinculado" | O `database_id` do `wrangler.toml` não foi preenchido (passo 2) ou está errado. |
| Publicação falhou | Abra o build e veja o log. Erros comuns: `database_id` inválido no `wrangler.toml`, ou o nome do Worker diferente do `name` do `wrangler.toml`. |
| Frete sempre "Entrega padrão R$ 25" | A resposta da cotação da Vavi veio num formato não reconhecido. O painel mostra a resposta bruta em "Diagnóstico"; me mande esse texto que ajusto a leitura. |
| "Não foi possível gerar o Pix" (Mercado Pago) | Falta chave Pix na conta do Mercado Pago, o token é de teste, ou o e-mail do comprador é o mesmo da conta vendedora. |
| Aviso no WhatsApp não chega | No painel, veja *WhatsApp* e clique em **Testar WhatsApp**. "APIKey is invalid" = chave errada; refaça a ativação. O número deve ter +55 e DDD. |
| Login: "ainda não foi configurado" | Falta o segredo `RESEND_API_KEY` (passo 5.1). Sem ele, a loja volta a aceitar compra sem cadastro, para não travar as vendas. |
| Cadastro rápido dá erro de banco | Falta rodar a migração `0004_cadastro_rapido.console.sql` (seção *Mudanças no banco*). |
| Login: "Não conseguimos enviar o e-mail" | Domínio ainda não verificado no Resend, ou `EMAIL_FROM` com um domínio diferente do verificado. Veja o erro em *Diagnóstico* no painel. |
| Login: erro "no such table: login_codes" | Falta rodar a migração `0003_contas.console.sql` (seção *Mudanças no banco*). |
| Código não chega | Confira a caixa de spam. O mesmo e-mail só pode pedir um código por minuto, e até 5 por hora. |
| Status não muda após converter na Vavi | Webhook não configurado: refaça o passo 6. |

## Custos

- **Resend (e-mails):** grátis até 100 por dia.
- **CallMeBot (WhatsApp do organizador):** grátis para uso pessoal.
- **Cloudflare Workers + D1:** grátis (até 100 mil requisições por dia, sobra para um grupo).
- **Endereço `.workers.dev`:** grátis.
- **Pix direto:** sem taxa (pessoa física normalmente não paga para receber Pix; confira com o seu banco).
- **Mercado Pago:** taxa por venda, sem mensalidade.
- **Vavi:** o custo de produção é pago no portal da Vavi, conforme o seu acordo com eles.

## Estrutura

```
public/                     site (vitrine, carrinho, checkout, pedido, painel)
src/
  worker.js                 entrada do Worker (site + /api + atualização de hora em hora)
  api.js                    todas as rotas /api
  catalog.js                sincronização do catálogo Vavi
  orders.js                 frete, checkout, pagamento, envio à Vavi, webhooks
  pix.js                    Pix direto (código copia e cola + QR Code)
  auth.js                   login por e-mail + código, sessão, perfil e endereços
  email.js                  envio pelo Resend: código de login e avisos do pedido
  whatsapp.js               avisos de pedido no WhatsApp do organizador (CallMeBot)
  measurements.js           tabelas de medidas (guia de medidas da Vavi, com cópia no banco)
  mercadopago.js            Pix do Mercado Pago
  vavi.js                   cliente da API Vavi
schema.sql                  tabelas do banco (versão comentada)
schema.console.sql          a mesma coisa em uma linha, para colar no Console do D1
migrations/                 atualizações do banco (rodar a versão .console.sql no Console do D1)
wrangler.toml               configuração (sem segredos: o repositório é público)
```

### Segurança

- **Limites por IP:**
  - cadastro rápido: 5 por hora;
  - envio de código: 15 por hora;
  - novos pedidos: 15 por hora;
  - cotação de frete: 80 por hora.
- **Painel:** 10 chaves erradas em 15 minutos bloqueiam o acesso daquele IP por 15 minutos.
- **Origem:** requisições que alteram dados só são aceitas quando vêm da própria loja; os webhooks são a exceção.
- **Cabeçalhos de segurança:**
  - CSP: o navegador só executa scripts da própria loja;
  - HSTS;
  - proibição de abrir a loja dentro de outro site;
  - nosniff.
- **Erros:** erros internos não mostram detalhes técnicos ao público.

- O preço é sempre recalculado no servidor (o navegador não define valores).
- **Pix direto:** só o organizador, com a `ADMIN_KEY`, consegue marcar um pedido como pago. O botão "Já paguei" do cliente só avisa.
- **Mercado Pago:** o pagamento é confirmado consultando o próprio Mercado Pago, nunca pelo conteúdo do aviso.
- Os webhooks da Vavi são validados por assinatura HMAC, e eventos repetidos são ignorados.
- Cada pedido tem um link secreto. O CPF não aparece na página do cliente.
- **Cadastro rápido sem código:** só vale para e-mail que nunca foi usado na loja; a conta fica "não confirmada". Quando o dono do e-mail entra com o código, todas as sessões abertas por cadastro rápido daquele e-mail são encerradas. Assim, quem cadastrar o e-mail de outra pessoa perde o acesso assim que a pessoa entrar.
- **Login:**
  - O código vale 10 minutos e aceita 5 tentativas; o mesmo e-mail pede no máximo 1 código por minuto e 5 por hora.
  - A sessão fica num cookie `HttpOnly`, que o código da página não consegue ler, e o banco guarda só o *hash* da sessão.
  - Quem compra sem login não consegue ver nem usar dados salvos de outra pessoa, mesmo sabendo o e-mail dela.
  - O CPF salvo aparece sempre mascarado.
