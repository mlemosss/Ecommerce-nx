# Hero da home: peça girando em 360° com close no tecido — desenho

Data: 04/12/2026. Situação: **desenho aprovado, não implementado.** Mockups no canvas
"NO EXCUSE — Nova home com hero 3D (mockups)" (https://claude.ai/artifact/5Q7x9RJBAhrRbJ7c31enM4),
artboard **B · Peça girando + close no tecido**. As opções A (tipografia 3D) e C (foto de cliente) ficaram
como referência.

## Por que

O hero atual (`apps/storefront/src/app/page.tsx`, seção HERO) é um mar desenhado em SVG com "Treine sem
limites" — sem produto, sem prova. A cliente que chega do Instagram não vê nenhuma peça na primeira tela.
O hero novo mostra a peça de todos os lados e a trama de perto: o argumento de venda da marca (tecido opaco,
cós que não enrola) vira algo que ela vê, não que lê.

## Decisões tomadas

- **Giro por fotos (spin 360°), não modelo 3D.** 36 fotos da peça num manequim sobre prato giratório. Tecido
  real, leve, sem WebGL (que falha no navegador interno do Instagram). Modelo 3D e vídeo foram descartados.
- **Fotos como arquivos estáticos da loja** (`apps/storefront/public/giro/...`), servidas pelo CDN da Vercel.
  Não vão para o banco (cada foto de produto hoje é base64 no Postgres; 36 × N cores ali pesaria demais).
  Consequência aceita: trocar o giro ou incluir cor exige commit e deploy (feito por Claude). Uma tela de
  upload no admin com armazenamento de arquivos fica para quando o hero mudar com frequência.
- **Pop-up de Sale (`SaleIntro`) deixa de abrir no celular.** Hoje ele cobre a primeira tela, trava a
  rolagem e vira o maior elemento da página (o que atrasa o carregamento). No desktop continua como está.

## O que a cliente vê

- Esquerda (embaixo, no celular): eyebrow com nome da peça e cor escolhida; título fixo
  "Gire. Aproxime. Agache sem medo."; uma frase sobre o tecido; amostras de cor; botão "Comprar · R$ X" que
  leva à página da peça já com a cor escolhida; linha de prova com estrelas, nota e número de avaliações.
- Direita (em cima, no celular): a peça girando sobre fundo `ink` com um brilho na cor escolhida; uma lupa
  redonda com a foto de perto (tecido/cós); dois rótulos curtos ("Cós alto", "Tecido opaco").
- A peça gira sozinha, devagar (uma volta a cada ~7 s), até a primeira interação. Depois, gira arrastando
  na horizontal (mouse ou dedo). Soltou, fica parada onde está.
- Trocar a cor troca o jogo de fotos, a lupa e o brilho, mantendo o ângulo atual.

## Regras de comportamento

- **Primeira foto = imagem principal da página.** Renderizada no servidor com `next/image` e `priority`; o
  título é texto no HTML. A página abre tão rápido quanto hoje.
- **As outras fotos só baixam depois do `load`, e só com o hero na tela** (IntersectionObserver). A peça só
  começa a girar quando todas as fotos da cor estiverem carregadas; até lá, fica a foto parada.
- **Economia de dados** (`navigator.connection.saveData`) **ou `prefers-reduced-motion`:** nada de giro
  automático. Com economia de dados, nem baixa as outras fotos: fica a foto parada e a lupa.
- **Arraste só horizontal:** `touch-action: pan-y` no palco. Rolar a página para baixo sempre funciona; o
  giro nunca captura o gesto vertical.
- **Acessibilidade:** o palco é um `role="img"` com descrição ("Legging Energy Fúcsia, vista em 360°");
  amostras são `<button>` com `aria-label` e `aria-pressed`; setas ← → giram quando o palco tem foco.
- **Cores:** aparecem só as cores que têm fotos E têm estoque no cadastro. A ordem é a do manifesto (abaixo).
- **Preço, nota, avaliações e estoque vêm do produto** (`getProducts()`): `price`, `compareAtPrice`,
  `rating`, `reviewCount`, `variants[].stock`. Sem avaliações, a linha de prova não aparece (nada inventado).
- **Fallback:** se o produto do manifesto não existir, estiver inativo, ou nenhuma cor com fotos tiver
  estoque, a home mostra o hero atual (mar + título das Configurações). O hero novo nunca quebra a home.

## Arquivos e unidades

- **Manifesto** `apps/storefront/src/lib/hero-giro.ts`: o que existe no disco, escrito à mão a cada sessão
  de fotos.
  ```ts
  export const HERO_GIRO = {
    productSlug: 'legging-energy', // conferir o slug real no cadastro
    titulo: 'Gire. Aproxime. Agache sem medo.',
    frase: 'Veja a peça de todos os lados e a trama de perto antes de comprar.',
    quadros: 36,
    cores: [
      { cor: 'Fúcsia', pasta: 'fucsia', brilho: 'rgba(194,24,91,.55)' },
      // uma linha por cor fotografada
    ],
  };
  ```
  `cor` tem de ser igual ao nome da cor nas variações do produto (é por ele que o estoque é conferido).
- **Fotos:** `apps/storefront/public/giro/<productSlug>/<pasta>/01.webp` … `36.webp` (1000 px de altura,
  WebP qualidade ~75), `close.webp` (lupa). Versão para celular não é arquivo separado: `next/image` gera
  os tamanhos.
- **Função pura** `apps/storefront/src/lib/hero-giro-dados.ts`: recebe o manifesto e a lista de produtos e
  devolve `{ produto, cores: [{ cor, pasta, brilho, quadros: string[], close: string }] } | null`
  (null = usar o hero atual). Toda a regra de fallback mora aqui e é testada.
- **Componente cliente** `apps/storefront/src/components/hero-giro.tsx`: palco, arraste, giro automático,
  amostras, lupa. Recebe os dados prontos; não busca nada.
- **`page.tsx`:** chama a função; com dados, `<HeroGiro>`; sem, o hero atual.
- **`sale-intro.tsx`:** não abre abaixo de 768 px (`matchMedia('(min-width: 768px)')`).
- **Evento de medição:** primeira interação com o giro dispara `giro_interagiu` no `dataLayer` (o GTM já
  existe), para comparar depois quem girou × quem comprou.

## Peso

36 quadros × ~25 KB (WebP, largura servida pelo `next/image`) ≈ 900 KB por cor, todos depois do `load`.
Só a cor inicial baixa de início; as outras, quando escolhidas. O primeiro quadro (≈40–60 KB) é o único no
caminho crítico.

## Guia de fotos para a loja

- Manequim invisível (removido na edição) ou cabide de manequim; peça bem vestida, sem dobras.
- Prato giratório; celular no tripé, sempre à mesma distância e altura; luz fixa (duas fontes difusas);
  fundo neutro liso.
- 36 fotos, uma a cada 10°, começando de frente. Mesmo enquadramento em todas.
- Por cor: mais 1 foto de perto do tecido e do cós (a lupa).
- Primeira entrega: Legging Energy, 1 ou 2 cores. Mandar a pasta para Claude, que redimensiona, converte para
  WebP, nomeia e publica.

## Testes

- Função de dados: produto inexistente/inativo → null; cor sem estoque some; cor sem fotos no manifesto
  some; nenhuma cor sobra → null; ordem do manifesto mantida; caminhos dos quadros gerados certos.
- Componente: arrastar 10% da largura avança ~3–4 quadros; trocar a cor mantém o ângulo; com
  `prefers-reduced-motion` não há giro automático; botão de comprar aponta para a peça com a cor escolhida.
- `sale-intro`: não abre em largura de celular.
- Build da loja limpo; conferir em produção que o primeiro quadro é a imagem principal e que a página não
  ficou mais lenta (Lighthouse no celular antes e depois).

## Fora de escopo

Upload de fotos pelo admin, modelo 3D, vídeo, teste A/B automatizado, as outras mudanças da home (vitrine
mais acima, "Mais vendidos" real, cupom em um lugar, prova social unificada) e os achados de segurança da
revisão de 03/12 — cada um vira um projeto próprio.

## Antes das fotos reais

Até chegar a primeira sessão de fotos, o manifesto fica com `cores: []`, e a home continua com o hero atual
(o fallback). Nada muda para a cliente até haver fotos.
