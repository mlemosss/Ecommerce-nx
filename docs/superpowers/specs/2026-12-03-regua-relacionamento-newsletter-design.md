# Régua de relacionamento e newsletter — desenho

Data: 03/12/2026. Situação: **desenho aprovado, não implementado.** Mockups das telas no canvas
"NO EXCUSE — Newsletter (mockups)" (https://claude.ai/artifact/PY3cqCC2kuEbuWYyqV2b6a).

## O ponto de partida (o que o código tem hoje)

- `Customer.birthDate` existe, mas a loja nunca pede: só o admin preenche, à mão.
- Telefone vem em todo pedido (obrigatório no checkout).
- Consentimento de marketing só existe no carrinho abandonado (`AbandonedCart.optIn`). Quem
  comprou nunca disse "aceito novidades".
- **O formulário de newsletter da home (`apps/storefront/src/components/newsletter-form.tsx`) não
  envia nada:** mostra "Prontinho!" e o e-mail se perde. A home promete um cupom de 10% que nunca chega.
- Automações que já existem (`email-flow.service.ts`): pedido confirmado, pagamento aprovado,
  enviado, carrinho abandonado (vem desligado por padrão), boleto vencido com cupom, estorno,
  pedido de avaliação (conta da entrega), voltou ao estoque.
- Agendador: `GET /api/email-flow/run-scheduled`, cron da Vercel a cada 30 min.

## A régua completa (visão; cada bloco vira um projeto próprio)

| Momento | Mensagem | Canal | Estado |
|---|---|---|---|
| Inscrição D0 | Boas-vindas + cupom | E-mail | **Projeto 1 (abaixo)** |
| D3 | Quem são Isa e Lay + guia de tamanhos | E-mail | **Projeto 1** |
| D7 | As mais pedidas (só quem não comprou) | E-mail | **Projeto 1** |
| Carrinho abandonado | Lembrete 2–3h depois | E-mail + WhatsApp manual | Existe; ligar e revisar o texto |
| Entrega | Como cuidar da peça | E-mail | Projeto 3 |
| Entrega +7 | Avaliação | E-mail | Existe |
| Compra +14 | Complete o look (cross-sell) | E-mail | Projeto 3 |
| Compra +30 | Indique uma amiga | WhatsApp | Projeto 3 |
| Compra +60 | Lançamentos | E-mail | Projeto 3 |
| 90 dias sem comprar | Reativação com cupom | E-mail + WhatsApp | Projeto 3 |
| Mês do aniversário | Cupom de presente | E-mail + WhatsApp | Projeto 2 + 3 |

Datas sazonais: volta às academias (janeiro), Carnaval, Dia da Mulher, Dia das Mães, Dia do
Cliente (15/09), Black Friday.

- **Projeto 1:** a newsletter (este documento).
- **Projeto 2:** data de aniversário opcional ("ganhe um presente no seu aniversário") e caixa de
  consentimento de marketing no checkout e no cadastro de cliente.
- **Projeto 3:** etapas de pós-compra, recompra, reativação e aniversário no fluxo de e-mails.

## Projeto 1: newsletter

### Captura
- `POST /newsletter` público, com o limite por IP das outras rotas públicas de escrita.
- Frase de consentimento sob o botão: "Ao se cadastrar você aceita receber novidades e promoções da
  NO EXCUSE por e-mail. Dá para sair a qualquer momento, pelo link no fim de cada e-mail."
- E-mail repetido: não duplica, não reinicia a sequência, não reenvia cupom, e responde igual a um
  cadastro novo (não revela quem está na lista). Quem tinha saído e se cadastra de novo volta a
  ficar ativa, sem repetir a sequência.
- "Prontinho!" só depois de a API confirmar; falha mostra erro.

### Dados
Tabela `newsletter_subscribers`: `email` (único, minúsculo), `consentedAt`, `source` (`home`),
`step` (próxima etapa), `nextSendAt`, `unsubscribedAt`, `unsubscribeToken` (aleatório, único).
Migration nova.

### Cupom — opção A
- `Settings.welcomeCouponCode` e `Settings.welcomeCouponPercent`, como o cupom de boleto vencido.
- A lojista cria o cupom em Cupons com "só primeira compra" (trava por CPF).
- Sem código configurado (ou código inexistente/inativo em Cupons): o e-mail sai sem o bloco do
  cupom e a home deixa de prometer desconto.
- **Sem prazo por pessoa**: o código é o mesmo para todas, então nenhum e-mail diz "vence em 48h".
  Prazo individual exigiria a opção B (código por pessoa), descartada por custo.

### Sequência (no agendador existente)
- D0 boas-vindas + cupom (sai no próprio cadastro, não espera o cron).
- D3 quem somos + tabela de busto do top (P 83–88, M 89–94, G 95–99, GG 100–105); leggings e
  shorts PP–GG remetem à tabela da página da peça.
- D7 as 3 mais vendidas em 30 dias com estoque; **pulado se existe pedido pago com o mesmo e-mail**.
- Cada etapa é um interruptor em Fluxo de e-mails (`newsletter_d0|d3|d7`), ligadas por padrão.
- Falha de envio de uma inscrita não trava as outras; a etapa dela fica para a próxima rodada.

### Descadastro
- Rodapé de todo e-mail: "Não quero mais receber" → `/descadastro?t=<token>` na loja.
- Um clique, sem login, sem pergunta. Token inválido: página "link não encontrado".

### Admin
Tela Newsletter: inscritas ativas, novas em 7 dias, já compraram, saíram; lista com busca e filtro;
exportar CSV (para público personalizado no Meta Ads); campo do cupom que confere se o código existe
e está ativo em Cupons; interruptores D0/D3/D7.

### Testes
Serviço: cadastro novo, duplicado, volta de quem saiu, descadastro, token inválido.
Agendador: D3/D7 no prazo, D7 pulado para quem comprou, nunca envia a quem saiu, falha isolada.

### Fora de escopo
Aniversário e consentimento no checkout (Projeto 2), confirmação dupla de e-mail, envio por
WhatsApp automático.
