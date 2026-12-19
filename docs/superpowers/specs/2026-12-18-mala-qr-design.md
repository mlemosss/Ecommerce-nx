# Mala de provas: carta, QR e página `/mala`

Data: 18/12/2026. Status: revisada por três agentes (código, segurança/custo,
produto); aguardando OK do usuário.

## Contexto

A NO EXCUSE envia a clientes selecionadas uma mala de peças consignadas: ela
prova, fica com o que quiser e devolve o resto. Na mala vai uma carta com
dicas de prova e um QR code que leva a uma página onde ela confirma a compra
do que ficou, consulta o estoque em tempo real de qualquer outra peça ou
tamanho, monta um carrinho e finaliza.

Decisões do usuário:

- Mala consignada: fica com o que quiser, devolve o resto.
- **Um QR igual para todas as malas.** A página não sabe de qual mala veio.
- Busca livre por código, nome, modelo, cor ou tamanho.
- Código por modelo, campo novo `code`, impresso na etiqueta.
- **Estoque: a mala NÃO baixa o saldo; a venda baixa.** A peça que está com a
  cliente continua contando no estoque até ela comprar. Risco aceito: outra
  cliente comprar a mesma unidade. Mitigação: a equipe confere estoque negativo (ver "Pontos de atenção").
- **Métrica de retorno:** campo no painel por lote (`utm_campaign`) com malas
  enviadas e custo de frete por mala.

## Fora do escopo

Controle da consignação (qual mala voltou com o quê), pré-carregar as peças de
cada cliente, identificar a cliente pelo QR, funil de eventos dentro da página
(buscas, peças vistas, adições). O funil foi cortado: com visitas, pedidos e
receita por canal já se responde se a mala vende; os eventos exigiam tabela,
endpoint e escritas no banco para um número inflável (rota pública).

## 1. Página `/mala` (loja)

Rota nova no storefront, mobile-first. A abertura tem dois caminhos, nesta
ordem, porque o caso principal é a cliente com a peça na mão:

1. **"Fiquei com uma peça"** (botão grande): campo para digitar o código da
   etiqueta → mostra a peça (foto, nome, preço) com a grade cor × tamanho para
   ela marcar o que está vestindo, com a pergunta "Confere com a etiqueta?"
   → adicionar ao carrinho. Várias peças em sequência.
2. **Buscar outra peça ou tamanho:** busca livre.

Decisões de UX (revisão de 18/12/2026):

- No modo "Fiquei com uma peça" nada vem pré-selecionado: a cliente marca a
  cor e o tamanho da etiqueta; sem as duas escolhas o botão fica desabilitado.
- "Não achei esse código" só aparece depois de ela enviar ("Ver peça"), nunca
  enquanto digita.
- Depois de adicionar, uma barra fixa "Finalizar compra (N)" leva ao checkout;
  quantidade com − e +; o botão trava durante a conferência de estoque.
- "Esgotado" sempre legível (nunca riscado nem apagado); alvos de toque de pelo
  menos 44 px; avisos anunciados a leitores de tela.
- Visual da própria loja (`btn-primary`, `input-field`, bordas retas).
- O botão flutuante de WhatsApp já existe em toda a loja: a página só aponta
  para ele.

Busca (no cliente, sobre o catálogo carregado ao abrir):

- Sem acento, sem diferenciar maiúsculas; termos separados por espaço valem
  todos (E). Casa com `code`, `name`, `category`, `color`, `size`.
- Gênero e plural de cor: `preta`, `preto` e `pretas` casam entre si (compara
  pelo radical: tira `a`/`o`/`s` finais ao comparar cores).
- Tamanho só casa exato (`M` não casa "Marinho"); além disso a grade mostra
  chips de tamanho clicáveis, para não depender do texto.
- Código: normalizado (`nx014`, `NX 014`, `nx-014` = `NX-014`); letra `O` no
  lugar de zero dentro do código é tolerada. Código inexistente: sugere até 3
  códigos próximos, cada um com foto.
- Sem resultado: catálogo recente e link do WhatsApp.

Cada resultado: foto, nome, preço, grade cor × tamanho com estoque por célula
("N disponíveis", "última unidade", "esgotado"). Esgotado reaproveita
`stock-alert-form.tsx` ("Avise-me quando chegar"); conferir se aceita
variante pré-selecionada, senão ajustar.

Estoque em tempo real:

- Lido ao abrir, a cada busca, ao adicionar ao carrinho e ao voltar para a aba
  (visibilitychange). Entre isso, atualiza a cada 30 s com variação de ±5 s,
  só com a aba visível, e **para depois de 10 min sem toque** na tela.
- Atualização lê só `GET /catalog/stock` (ver seção 2).
- O servidor continua recalculando preço e recusando estoque insuficiente no
  checkout. Se zerar entre carrinho e pagamento, a página mostra "acabou agora"
  e sugere outro tamanho.
- Falha de rede: mantém o último estoque com "atualizando…".
- `/mala` entra em `disallow` no `robots.ts` (é página de QR, não de SEO) e
  fica fora do sitemap (já fica).
- Carrinho e checkout: os que já existem.

## 2. Dados e API

- Migration: `Product.code String? @unique`. Peça sem código segue funcionando.
- **Forma canônica gravada:** maiúsculas, `^[A-Z0-9-]{1,20}$`, sem espaços; o
  admin normaliza antes de gravar, para o `@unique` não aceitar `nx-014` e
  `NX-014` como diferentes. Erro claro de duplicado.
- O `code` precisa atravessar todas as camadas do catálogo, senão a busca por
  código falha em silêncio (inclusive no fallback):
  `CAMPOS_DO_CATALOGO` e `toCatalogProduct` (`catalog.service.ts`),
  `CatalogProduct` e `toProduct` (`storefront/src/lib/products.ts`), o tipo
  `Product` em `lib/types`, o `catalogoReserva`, e os DTOs de criar/atualizar
  produto no admin. `code` só sai para produto ativo.
- Numeração inicial dos códigos: **script único** (NX-001, NX-002...), só nos
  produtos sem código, não sobrescreve; sem tela nova no admin.
- `GET /catalog/stock`: query própria
  `variant.findMany({ where: { product: { active: true } }, select: { id, stock } })`,
  sem `images`/`imageMeta`. Sem query string aceita (a CDN usa a URL inteira
  como chave). Resposta `{ id, stock }[]`.
  `Cache-Control: public, s-maxage=20, stale-while-revalidate=40` e cache em
  memória de 15 s com chamada única (single-flight) no service. É um padrão
  novo no `CatalogController`; seguir o `meta.controller` (`@Header`).
  Também `s-maxage=60` em `/catalog/products`, que a página chama ao abrir.
  Motivo: o banco já queimou a cota por leitura pesada; 300 abas a cada 30 s
  sem cache seriam ~860 mil consultas por dia e manteriam o Neon acordado.
  O limite por IP não resolve (é em memória por instância).
- Saldo exato: já é público hoje; não expõe nada novo. Opcional: devolver
  `min(stock, 10)` e mostrar "10+" para esconder velocidade de venda.

## 3. Rastreio do QR e métricas

QR aponta para
`https://www.noexcusenx.com.br/mala?utm_source=mala&utm_medium=qr&utm_campaign=mala-AAAA-MM`.

- **Canal "Mala (QR)".** Hoje `utm_source=mala` cairia em "Outros". Alterar:
  `CANAIS_ACEITOS` e o tipo `Canal` (`metrics.service.ts`), e a regra em
  `classificarCanal` (API) e `classificar` (`atribuicao.ts`, loja), que têm de
  continuar idênticas. A regra entra **dentro do bloco `if (fonte)`**, antes do
  `return 'Outros'`: assim `gclid` e anúncio Meta continuam vencendo (pago antes
  de orgânico). `bigcommerce` continua "Outros".
- **Ordem de publicação: API primeiro, loja depois.** `registrar()` devolve
  "Direto" para canal desconhecido; se a loja sair antes, toda visita por QR
  vira Direto.
- Admin, aba Métricas: a linha "Mala (QR)" aparece sozinha na tabela de canais
  e por campanha (visitas, sessões, pedidos, receita). Cor: destaque próprio
  (hoje só `endsWith('Ads')` é colorido). Não entra em `CANAIS_COM_GASTO`.
- **Retorno por mala:** tabela nova `MalaLote (campanha @unique, malas Int,
  custoPorMala Float)` e tela simples no admin (campanha, nº de malas, custo
  de frete por mala, ida e volta). O resumo de Métricas junta com a campanha
  e mostra: pedidos por mala, receita por mala, receita menos custo
  logístico. Quantas peças voltaram não é medido (fora do escopo).
- Atribuição: o último clique de campanha vence, 30 dias (regra existente).
- `utm_campaign` gravado: já é limitado a 200 caracteres; para a campanha da
  mala, aceitar só `^[a-z0-9-]{1,60}$` no cadastro do lote.
- Limitações aceitas: o QR é único e o link vaza, então qualquer um pode
  forjar `?utm_source=mala` (impacto só na métrica, não há desconto atrelado).
  Quem digita o endereço sem UTM cai em "Direto"; a carta imprime o endereço
  do QR para reduzir isso.

## 4. Carta e QR impresso

- Uma folha A5, com **3 passos grandes no topo**: 1) prove; 2) escaneie e
  digite o código da etiqueta da peça que ficou; 3) devolva o resto no
  envelope. Prazo e forma de devolução em destaque (o usuário informa);
  WhatsApp impresso.
- Só 3 dicas de prova, as que mais evitam troca: agachar e levantar o braço
  para ver se a peça sobe ou enrola; transparência e bojo no top, cintura na
  legging; entre dois tamanhos, consultar o QR. Link da tabela de medidas.
- Afirmações de tecido (88% poliamida e 12% elastano, FPS 50+, opaco) só para
  as caneladas; a linha FLOW masculina e a azul marinho brilho ficam de fora.
- QR em PNG de alta resolução e SVG, correção de erro M, com o endereço
  escrito abaixo. O texto da carta é entregue como arquivo para impressão, não
  fica no repositório.

## 5. Testes

- Busca: código (variações, `O`/zero), nome, cor com gênero e plural, tamanho
  exato, sem acento, maiúsculas, múltiplos termos, sugestão de código próximo.
- Código: único e canonizado; numeração por script não sobrescreve.
- Estado de estoque: disponível, última unidade, esgotado.
- `classificarCanal` e `classificar`: `mala` → "Mala (QR)"; `gclid` e anúncio
  Meta continuam vencendo; os demais casos inalterados.
- `GET /catalog/stock`: só `id` e `stock`, só produto ativo, ignora query
  string, usa o cache.
- `MalaLote`: campanha inválida recusada; cálculo de pedidos/receita por mala
  e divisão por zero quando `malas = 0`.
- Manual na primeira mala: QR → `/mala` → "Fiquei com uma peça" → pedido com
  origem "Mala (QR)".

## 6. Pontos de atenção

- Venda dupla da mesma unidade: como a mala não baixa estoque, duas clientes
  podem comprar a última unidade. Verificado em `orders.service.ts`: a criação
  do pedido recusa quando falta saldo (409), mas o pagamento já confirmado
  debita a quantidade inteira, deixa o saldo negativo e registra
  `VENDA ACIMA DO ESTOQUE` só no log (sem e-mail à equipe). Esse log não é
  visto por quem não abre a Vercel; **item do plano:** mandar esse caso pelo
  `sendMoneyAlert` (`[Dinheiro]`), já que na mala ele vai acontecer de verdade.
- Publicar API antes da loja (seção 3).
