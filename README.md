# Loja Patty Sonhos Moda – versão real

Loja virtual com catálogo, sacola, checkout, pagamento por Pix e cartão (Mercado Pago), página para a cliente acompanhar o pedido e painel da loja.

Roda na **Cloudflare**: o servidor é um Worker e o banco de dados é o D1. Para uma loja pequena, o plano gratuito da Cloudflare costuma bastar.

## Modelo de demonstração (GitHub Pages)

A pasta `docs/` tem a demonstração, para mostrar a loja para clientes. É **a mesma página e o mesmo código do servidor** da loja real, rodando dentro do navegador: o pagamento é simulado e os pedidos, produtos e fotos ficam salvos só no aparelho de quem está testando. O painel abre em `#painel`, com a senha de demonstração `patty123`.

A demonstração é montada a partir da loja real. Depois de mudar `public/` ou `src/`, rode:
```bash
npm run demo
```
Ela é publicada pelo GitHub Pages (branch `main`). O mesmo comando também monta:
- `docs/vitrine/`: a versão vitrine, sem pagamento no site. A sacola manda o pedido pronto no WhatsApp da loja.
- `docs/proposta/`: a proposta para o cliente, copiada da pasta `proposta/`.

## O que tem em cada pasta

| Arquivo | Para que serve |
|---|---|
| `public/` | O site: `index.html` e as fotos em `img/` |
| `src/app.js` | As regras e rotas da loja: pedidos, pagamentos, cupons, produtos e painel |
| `src/shop.js` | Cálculo de preço, frete e cupom, e o código Pix "copia e cola" |
| `src/worker.js` | Liga a loja ao banco de dados da Cloudflare |
| `src/catalog.js` | Produtos iniciais e configurações padrão |
| `public/js/qr.js` | Desenha o QR Code do Pix |
| `demo/demo.js` | Faz a demonstração funcionar no navegador |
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
   Crie também o lugar das fotos enviadas pelo painel (R2, armazenamento de arquivos; 10 GB grátis):
   ```bash
   npx wrangler r2 bucket create patty-fotos
   ```
4. Crie as tabelas no banco:
   ```bash
   npm run db:remote
   ```
5. Defina a senha inicial do painel. O comando pede para você digitar a senha. Depois, a dona da loja troca por uma senha só dela em **Painel → Loja → Senha do painel**.
   ```bash
   npx wrangler secret put ADMIN_PASSWORD
   ```
6. Publique o site:
   ```bash
   npm run deploy
   ```
   No final, o comando mostra o endereço do site, algo como `https://patty-sonhos-loja.SEU-USUARIO.workers.dev`.

Enquanto o Mercado Pago não estiver ligado, a loja fica em **modo de teste**: aparece uma faixa avisando, e a cliente vê o botão "Simular pagamento aprovado".

## Formas de pagamento

Tudo é configurado no painel, aba **Pagamentos**. Enquanto nada estiver ligado, a loja fica em **modo de teste** (pagamento simulado).

**1. Pix direto na chave da loja (sem taxa).** Cadastre o tipo da chave, a chave, o nome e a cidade de quem recebe. O site gera para cada pedido um Pix "copia e cola" e o QR Code com o valor exato, no padrão do Banco Central. O dinheiro cai direto na conta da loja. Como o banco não avisa o site, a loja confere o Pix no app do banco e toca em **Confirmar: Pix recebido** na ficha do pedido. Use o botão **Testar com Pix de R$ 0,01** para conferir se o nome certo aparece no banco.

**2. Mercado Pago (aprova sozinho + cartão).**
1. Entre em mercadopago.com.br/developers com a conta da loja e clique em **Criar aplicação** (Pagamentos on-line).
2. Em **Credenciais de produção**, copie o **Access Token** (começa com `APP_USR-`).
3. Cole no painel, aba Pagamentos, e toque em **Conectar**. O token fica só no banco de dados do servidor e nunca vai para o navegador.

Com o Mercado Pago ligado, o Pix é aprovado sozinho quando cai e a cliente pode pagar com cartão na página segura do Mercado Pago. Se a loja tiver também a chave Pix, escolhe no painel por onde o Pix das clientes passa.

Opcional, para quem prefere: o token também pode ficar como segredo do servidor (`npx wrangler secret put MP_ACCESS_TOKEN`). Para conferir a assinatura dos avisos do Mercado Pago, cadastre o webhook `https://SEU-SITE/api/mp/webhook` (evento Pagamentos) e salve a assinatura com `npx wrangler secret put MP_WEBHOOK_SECRET`. Sem isso o servidor já consulta cada pagamento direto no Mercado Pago antes de aprovar.

**3. Na entrega ou retirada:** liga e desliga na mesma aba.

**Preços:** o servidor recalcula preço, frete e cupom em todo pedido. Mudar o valor no navegador não muda o que a cliente paga.

## Aviso de pedido novo

- **Painel aberto:** a lista atualiza a cada 30 segundos e toca um som quando chega pedido (dá para ativar a notificação do aparelho).
- **Telegram (automático e grátis):** crie um robô com o @BotFather, cole o token na aba Pagamentos, mande um "oi" para o robô e toque em Conectar. Cada pedido novo e cada Pix aprovado pelo Mercado Pago chega no Telegram.
- **WhatsApp:** depois de comprar, a cliente toca em "Enviar pedido para a loja" e a mensagem chega pronta no WhatsApp da loja. Mensagens automáticas saindo do número da loja precisam da API oficial do WhatsApp Business (paga, com aprovação da Meta), que não está incluída.

## Painel da loja

Abra `https://SEU-SITE/#painel` e entre com a senha do passo 5.

- **Pedidos:** números do dia, filtros por etapa e a ficha de cada pedido: mudar a etapa, confirmar Pix na chave, código de rastreio, anotação interna e aviso à cliente no WhatsApp.
- **Produtos:** criar produto novo (fotos, nome, categoria, preço, tamanhos e descrição), trocar fotos, editar, esconder ou excluir. Preço, esgotados e "no site" mudam direto na lista. As fotos enviadas são cortadas no mesmo tamanho das outras da categoria.
- **Cupons:** porcentagem, valor fixo ou frete grátis, com compra mínima, data de validade, liga/desliga e quantas vezes cada um foi usado.
- **Pagamentos:** Pix na chave, Mercado Pago, cartão, pagamento na entrega e avisos de pedido.
- **Pedidos → Baixar planilha:** todos os pedidos num arquivo que abre no Excel ou no Google Planilhas (serve de cópia de segurança).
- **Loja:** WhatsApp, Instagram, frete, texto da retirada, os avisos da faixa rosa do topo, o prazo para apagar dados antigos, a troca de senha e o botão para apagar os dados de uma cliente.

### Segurança e privacidade (LGPD)
- A senha trocada no painel fica guardada só como "hash" (PBKDF2), nunca a senha em si. Trocar a senha desconecta os outros aparelhos.
- 5 senhas erradas seguidas travam o login por 15 minutos. Se a senha for fraca, o painel avisa.
- Todo dia de madrugada o site apaga nome, telefone, e-mail, endereço e observações dos pedidos mais antigos que o prazo escolhido (12 meses por padrão). As peças e os valores ficam. A tarefa diária está em `[triggers]` no `wrangler.toml`.
- A cliente pode pedir para apagar os dados dela: use **Loja → Apagar os dados de uma cliente** ou o botão na ficha do pedido.
- A política de privacidade fica no rodapé do site e no checkout.
- Fotos enviadas pelo painel ficam no R2. Fotos antigas que estavam no banco continuam funcionando.

A cliente acompanha o pedido em `https://SEU-SITE/#acompanhar`, com o número do pedido e os 4 últimos dígitos do telefone. Se o Pix ainda não foi pago, o QR Code e o código aparecem de novo ali.

## Domínio próprio

Registre o domínio, por exemplo `pattysonhosmoda.com.br` no Registro.br. Depois, na Cloudflare, abra **Workers → patty-sonhos-loja → Settings → Domains & Routes → Add custom domain**. Se você cadastrou o webhook do Mercado Pago com o endereço antigo, atualize a URL.

## Adicionar ou trocar produtos

Pelo painel, aba **Produtos** (botão **+ Novo produto** ou **Editar**). Não precisa publicar o site de novo.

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
- Revise a **política de privacidade** (rodapé do site) e combine a **política de trocas** com a loja (Código de Defesa do Consumidor).
- Troque a **senha do painel** por uma forte, só da dona da loja.
