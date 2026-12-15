# Loja Patty Sonhos Moda – versão real

Loja virtual com catálogo, sacola, checkout, pagamento por Pix e cartão (Mercado Pago), página para a cliente acompanhar o pedido e painel da loja.

Roda na **Cloudflare**: o servidor é um Worker e o banco de dados é o D1. Para uma loja pequena, o plano gratuito da Cloudflare costuma bastar.

## Modelo de demonstração (GitHub Pages)

A pasta `docs/` tem uma versão de demonstração que funciona sem servidor, para mostrar a loja para clientes. Nela, o pagamento é simulado e os pedidos ficam salvos só no aparelho de quem está testando. O painel abre em `#painel`, com a senha de demonstração `patty123`.

Ela é publicada pelo GitHub Pages, configurado na branch `main`, pasta `/docs`.

## O que tem em cada pasta

| Arquivo | Para que serve |
|---|---|
| `public/` | O site: `index.html` e as fotos em `img/` |
| `src/worker.js` | O servidor: pedidos, pagamentos, acompanhamento e painel |
| `src/catalog.js` | Lista de produtos, preços iniciais e configurações padrão |
| `schema.sql` | Estrutura do banco de dados |
| `wrangler.toml` | Configuração da Cloudflare |
| `docs/` | Modelo de demonstração para o GitHub Pages |

## Como colocar no ar (uma vez só)

Você precisa do Node.js instalado e de uma conta na Cloudflare.

1. Instale as dependências:
   ```bash
   npm install
   ```
2. Entre na sua conta Cloudflare:
   ```bash
   npx wrangler login
   ```
3. Crie o banco de dados. O comando mostra um `database_id`: copie esse valor para o `wrangler.toml`, no lugar de `COLOQUE-AQUI-O-ID-DO-BANCO`.
   ```bash
   npx wrangler d1 create patty-loja
   ```
4. Crie as tabelas no banco:
   ```bash
   npm run db:remote
   ```
5. Defina a senha do painel. O comando pede para você digitar a senha.
   ```bash
   npx wrangler secret put ADMIN_PASSWORD
   ```
6. Publique o site:
   ```bash
   npm run deploy
   ```
   No final, o comando mostra o endereço do site, algo como `https://patty-sonhos-loja.SEU-USUARIO.workers.dev`.

Enquanto o Mercado Pago não estiver ligado, a loja fica em **modo de teste**: aparece uma faixa avisando, e a cliente vê o botão "Simular pagamento aprovado".

## Ligar o Mercado Pago

1. A loja cria uma conta no Mercado Pago, de preferência no CNPJ, e entra em **Suas integrações → Criar aplicação**.
2. Em **Credenciais de produção**, copie o **Access Token**, que começa com `APP_USR-`.
3. Salve o token no servidor. O comando pede para você colar o token.
   ```bash
   npx wrangler secret put MP_ACCESS_TOKEN
   ```
4. Recomendado: em **Webhooks**, cadastre a URL `https://SEU-SITE/api/mp/webhook` com o evento **Pagamentos**. Copie a **assinatura secreta** e salve com:
   ```bash
   npx wrangler secret put MP_WEBHOOK_SECRET
   ```
   Assim o servidor confere se cada aviso de pagamento veio mesmo do Mercado Pago. O servidor também consulta o pagamento direto no Mercado Pago antes de aprovar o pedido.

**Para testar antes de vender:** use primeiro o **token de teste** (começa com `TEST-`) e as contas de teste do Mercado Pago. Depois troque pelo token de produção repetindo o passo 3.

## Como o pagamento funciona

- **Pix:** o site mostra o QR e o código "copia e cola", que valem por 30 minutos. Quando o Pix cai, o Mercado Pago avisa o servidor, o pedido vira "Pagamento aprovado" e a tela da cliente atualiza sozinha.
- **Cartão:** a cliente vai para a página segura do Mercado Pago, paga lá e volta para a página do pedido. **Nenhum dado de cartão passa pelo site.**
- **Na entrega ou retirada:** o pedido entra como "Pedido recebido" e a loja confirma pelo painel. Essa opção pode ser desligada em Configurações.
- **Preços:** o servidor recalcula preço, frete e cupom em todo pedido. Mudar o valor no navegador não muda o que a cliente paga.

## Painel da loja

Abra `https://SEU-SITE/#painel` e entre com a senha do passo 5.

- **Pedidos:** números do dia, filtros por etapa e a ficha de cada pedido. Na ficha, a loja muda a etapa, coloca o código de rastreio e avisa a cliente no WhatsApp.
- **Produtos:** preço, tamanhos esgotados e a opção de esconder um modelo do site.
- **Configurações:** WhatsApp, Instagram, frete fixo, valor para frete grátis, texto da retirada, cupons (`CODIGO=porcentagem`) e pagamento na entrega.

A cliente acompanha o pedido em `https://SEU-SITE/#acompanhar`, com o número do pedido e os 4 últimos dígitos do telefone.

## Domínio próprio

Registre o domínio, por exemplo `pattysonhosmoda.com.br` no Registro.br. Depois, na Cloudflare, abra **Workers → patty-sonhos-loja → Settings → Domains & Routes → Add custom domain**. Se você cadastrou o webhook do Mercado Pago com o endereço antigo, atualize a URL.

## Adicionar ou trocar produtos

1. Coloque a foto em `public/img/`, de preferência no mesmo tamanho das outras da categoria.
2. Adicione o nome em `src/catalog.js`.
3. Publique de novo:
   ```bash
   npm run deploy
   ```

Preço, esgotados e "no site" são alterados pelo painel, sem precisar publicar de novo.

## Rodar no seu computador

```bash
npm run db:local
```

```bash
npm run dev
```

Depois abra `http://localhost:8787`. A senha do painel fica no arquivo `.dev.vars`.

## Antes de começar a vender

- Coloque os **preços reais** no painel. Os preços que vêm no código são só de partida.
- Preencha o **WhatsApp da loja** em Configurações.
- Revise os **cupons**: o banner da página inicial cita o cupom `BEMVINDA10`.
- Crie uma página de **política de privacidade e trocas**, por causa da LGPD e do Código de Defesa do Consumidor. O site guarda nome, telefone, e-mail e endereço das clientes.
