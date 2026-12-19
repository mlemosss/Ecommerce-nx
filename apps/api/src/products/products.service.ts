import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { parseProductCode } from './product-code';
import {
  CreateProductDto,
  ReplaceCatalogDto,
  SetSaleDto,
  UpdateProductDto,
  UpdateStockDto,
} from './dto/product.dto';
import {
  buildImageMeta,
  parseImages,
  toPublicImageUrls,
  toStoredImages,
} from './product-images';

function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

/** Cor e tamanho identificam a variação; o banco tem @@unique nos dois. */
function variantKey(v: { color: string; size: string }): string {
  return `${v.color.trim().toLowerCase()}|${v.size.trim().toLowerCase()}`;
}

/** Duas linhas com a mesma cor e tamanho batem no @@unique e viravam 500. */
function assertNoDuplicateVariants(variants: { color: string; size: string }[]): void {
  const seen = new Set<string>();
  for (const v of variants) {
    if (seen.has(variantKey(v))) {
      throw new BadRequestException(
        `A variação ${v.color} / ${v.size} está repetida. Deixe uma linha por cor e tamanho.`
      );
    }
    seen.add(variantKey(v));
  }
}

/** Sai com as fotos como URL pública, nunca como base64 (ver product-images.ts). */
function withParsedImages<T extends { id: string; images: string }>(
  product: T
): Omit<T, 'images'> & { images: string[] } {
  return { ...product, images: toPublicImageUrls(product.id, parseImages(product.images)) };
}

@Injectable()
export class ProductsService {
  private readonly logger = new Logger(ProductsService.name);

  constructor(private readonly prisma: PrismaService) {}

  private async uniqueSlug(name: string): Promise<string> {
    const base = slugify(name);
    let slug = base;
    let counter = 1;
    while (await this.prisma.product.findUnique({ where: { slug } })) {
      slug = `${base}-${counter}`;
      counter += 1;
    }
    return slug;
  }

  async findAll(params: { category?: string; search?: string }) {
    const products = await this.prisma.product.findMany({
      where: {
        ...(params.category ? { category: params.category } : {}),
        ...(params.search
          ? { name: { contains: params.search, mode: 'insensitive' } }
          : {}),
      },
      include: { variants: true },
      orderBy: { name: 'asc' },
    });
    return products.map(withParsedImages);
  }

  async findOne(id: string) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      include: { variants: true },
    });
    if (!product) throw new NotFoundException('Produto não encontrado');
    return withParsedImages(product);
  }

  async findBySlug(slug: string) {
    const product = await this.prisma.product.findUnique({
      where: { slug },
      include: { variants: true },
    });
    if (!product) throw new NotFoundException('Produto não encontrado');
    return withParsedImages(product);
  }

  async create(dto: CreateProductDto) {
    assertNoDuplicateVariants(dto.variants);
    const slug = await this.uniqueSlug(dto.name);
    const product = await this.prisma.product.create({
      data: {
        name: dto.name,
        slug,
        code: parseProductCode(dto.code),
        category: dto.category,
        description: dto.description ?? '',
        costPrice: dto.costPrice,
        price: dto.price,
        compareAtPrice: dto.compareAtPrice,
        images: JSON.stringify(dto.images ?? []),
        // A ficha sai junto com a foto. Gravada aqui, o catálogo nunca precisa
        // ler a imagem inteira para montar a URL dela.
        imageMeta: JSON.stringify(buildImageMeta(dto.images ?? [])),
        active: dto.active ?? true,
        variants: {
          create: dto.variants.map((v) => ({
            color: v.color,
            size: v.size,
            stock: v.stock,
            price: v.price,
            costPrice: v.costPrice,
          })),
        },
      },
      include: { variants: true },
    });
    return withParsedImages(product);
  }

  async update(id: string, dto: UpdateProductDto) {
    const existing = await this.prisma.product.findUnique({
      where: { id },
      select: { images: true },
    });
    if (!existing) throw new NotFoundException('Produto não encontrado');

    // O admin devolve no PATCH as URLs que recebeu no GET; cada uma volta a ser
    // a foto gravada, senão salvar o produto apagaria a imagem.
    const images =
      dto.images !== undefined
        ? toStoredImages(dto.images, parseImages(existing.images))
        : undefined;

    // Validação pura ANTES de qualquer escrita: código inválido volta 400 sem
    // ter gravado variação nem estoque (antes o save saía pela metade).
    const code = dto.code !== undefined ? parseProductCode(dto.code) : undefined;

    // As escritas das variações só são montadas aqui (a Prisma não executa a
    // promessa até o $transaction) e vão na MESMA transação do update do
    // produto. Assim um código repetido (P2002 → 409, que só o banco detecta)
    // desfaz também as variações, em vez de deixá-las salvas.
    const variantOps = dto.variants ? await this.planVariantSync(id, dto.variants) : [];

    const productUpdate = this.prisma.product.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name } : {}),
        ...(code !== undefined ? { code } : {}),
        ...(dto.category !== undefined ? { category: dto.category } : {}),
        ...(dto.description !== undefined ? { description: dto.description } : {}),
        ...(dto.costPrice !== undefined ? { costPrice: dto.costPrice } : {}),
        ...(dto.price !== undefined ? { price: dto.price } : {}),
        ...(dto.compareAtPrice !== undefined ? { compareAtPrice: dto.compareAtPrice } : {}),
        ...(images !== undefined
          ? {
              images: JSON.stringify(images),
              imageMeta: JSON.stringify(buildImageMeta(images)),
            }
          : {}),
        ...(dto.active !== undefined ? { active: dto.active } : {}),
      },
      include: { variants: true },
    });
    // O update do produto vai por último: o `include` devolve as variações já
    // acertadas.
    const product: Awaited<typeof productUpdate> = variantOps.length
      ? ((await this.prisma.$transaction([...variantOps, productUpdate])).pop() as Awaited<typeof productUpdate>)
      : await productUpdate;
    return withParsedImages(product);
  }

  /**
   * Monta (sem executar) as escritas que acertam as variações do produto,
   * sem apagar e recriar. Quem chama roda tudo numa transação só.
   *
   * Apagar era o caminho curto, e quebrava: a variação vendida é referenciada
   * por `sale_items`, o banco recusa o delete e o painel só via "Internal
   * server error" — mesmo quando a edição era só o texto da descrição. Agora a
   * variação que continua no formulário é *atualizada* (mantém o id e o
   * histórico), a nova é criada e some só a que saiu do formulário.
   */
  private async planVariantSync(
    productId: string,
    incoming: NonNullable<UpdateProductDto['variants']>
  ) {
    assertNoDuplicateVariants(incoming);
    const seen = new Set(incoming.map(variantKey));

    const existing = await this.prisma.productVariant.findMany({
      where: { productId },
      select: { id: true, color: true, size: true, _count: { select: { saleItems: true } } },
    });
    const byKey = new Map(existing.map((v) => [variantKey(v), v]));

    // Sem histórico de venda, a variação removida vai embora. Com histórico,
    // apagar levaria junto o item da venda: melhor recusar e explicar.
    const removed = existing.filter((v) => !seen.has(variantKey(v)));
    const sold = removed.find((v) => v._count.saleItems > 0);
    if (sold) {
      throw new ConflictException(
        `A variação ${sold.color} / ${sold.size} já tem vendas registradas e não pode ser removida. ` +
          'Deixe o estoque em 0 para tirá-la da loja sem perder o histórico.'
      );
    }

    return [
      ...(removed.length
        ? [this.prisma.productVariant.deleteMany({ where: { id: { in: removed.map((v) => v.id) } } })]
        : []),
      ...incoming.map((v) => {
        const match = byKey.get(variantKey(v));
        const data = {
          color: v.color,
          size: v.size,
          price: v.price ?? null,
          costPrice: v.costPrice ?? null,
        };
        // Variação que já existe NÃO tem o estoque tocado aqui.
        //
        // O formulário de produto guarda o estoque de quando a tela abriu e o
        // devolve inteiro em todo save, mesmo quando só a descrição mudou. Como
        // isto gravava valor absoluto, uma venda entre abrir e salvar era
        // desfeita: a peça saía de casa e voltava para a prateleira do sistema.
        // Quem movimenta estoque é PATCH /products/variants/:id/stock, que
        // registra a movimentação. Esta rota cuida do cadastro.
        //
        // Variação nova é o único caso em que o número do formulário vale: não
        // há estoque anterior a preservar, é a quantidade inicial.
        return match
          ? this.prisma.productVariant.update({ where: { id: match.id }, data })
          : this.prisma.productVariant.create({
              data: { productId, ...data, stock: Math.max(0, v.stock ?? 0) },
            });
      }),
    ];
  }

  async remove(id: string) {
    await this.findOne(id);

    const soldVariant = await this.prisma.productVariant.findFirst({
      where: { productId: id, saleItems: { some: {} } },
    });
    if (soldVariant) {
      throw new ConflictException(
        'Este produto já tem vendas registradas e não pode ser excluído. Desative-o para tirá-lo da loja.'
      );
    }

    await this.prisma.product.delete({ where: { id } });
    return { success: true };
  }

  /**
   * Coloca a peça em promoção ou tira dela.
   *
   * Entrar: o preço atual vira o preço "de" (`compareAtPrice`) e o promocional
   * vira o preço de venda. Sair: o preço "de" volta a ser o preço e o campo é
   * limpo — nada se perde no caminho.
   */
  async setSale(id: string, salePrice: number | null | undefined) {
    const product = await this.prisma.product.findUnique({
      where: { id },
      select: { price: true, compareAtPrice: true },
    });
    if (!product) throw new NotFoundException('Produto não encontrado');

    const onSale = product.compareAtPrice != null && product.compareAtPrice > product.price;
    // Preço cheio: se já está em promoção, é o "de" guardado; senão, o atual.
    const fullPrice = onSale ? (product.compareAtPrice as number) : product.price;

    if (salePrice == null) {
      const updated = await this.prisma.product.update({
        where: { id },
        data: { price: fullPrice, compareAtPrice: null },
        include: { variants: true },
      });
      return withParsedImages(updated);
    }

    if (salePrice >= fullPrice) {
      throw new BadRequestException(
        `O preço promocional precisa ser menor que ${fullPrice.toFixed(2).replace('.', ',')}.`
      );
    }

    const updated = await this.prisma.product.update({
      where: { id },
      data: { price: salePrice, compareAtPrice: fullPrice },
      include: { variants: true },
    });
    return withParsedImages(updated);
  }

  /**
   * Ajuste manual de estoque pelo painel.
   *
   * O número gravado é absoluto — é o que a lojista contou na prateleira. O
   * perigo é o intervalo entre a tela carregar e ela salvar: a tela mostra 5,
   * uma venda leva o banco a 4, ela recebe 2 peças e digita 7. Gravando às
   * cegas, a venda que acabou de entrar some do saldo e a loja passa a anunciar
   * uma peça que não existe.
   *
   * Por isso o admin manda `expectedStock`, o número que estava na tela, e o
   * `updateMany` condicional só grava se o banco ainda estiver nele. Se não
   * estiver, 409 com o saldo atual: a lojista recarrega e decide de novo.
   *
   * Sem `expectedStock` grava como antes — é o admin antigo ainda em cache
   * durante o deploy. Toda mudança fica no log com o antes e o depois, que é o
   * único rastro de ajuste manual que existe.
   */
  async updateVariantStock(variantId: string, dto: UpdateStockDto) {
    const variant = await this.prisma.productVariant.findUnique({
      where: { id: variantId },
      include: { product: { select: { name: true } } },
    });
    if (!variant) throw new NotFoundException('Variação não encontrada');

    const { count } = await this.prisma.productVariant.updateMany({
      where:
        dto.expectedStock === undefined
          ? { id: variantId }
          : { id: variantId, stock: dto.expectedStock },
      data: { stock: dto.stock },
    });

    if (count === 0) {
      const atual = await this.prisma.productVariant.findUnique({
        where: { id: variantId },
        select: { stock: true },
      });
      throw new ConflictException(
        `O estoque de ${variant.product?.name ?? 'esta peça'} (${variant.color}/${variant.size}) ` +
          `mudou enquanto a tela estava aberta: agora está em ${atual?.stock ?? variant.stock}, ` +
          `não em ${dto.expectedStock}. Provavelmente entrou uma venda. Confira e ajuste de novo.`
      );
    }

    this.logger.log(
      `AJUSTE MANUAL DE ESTOQUE: ${variant.product?.name ?? variantId} ` +
        `(${variant.color}/${variant.size}) ${dto.expectedStock ?? variant.stock} -> ${dto.stock}.`
    );
    return { ...variant, stock: dto.stock };
  }

  async lowStock(threshold = 5) {
    // `include: { product: true }` trazia a linha inteira do produto, e nela
    // moram as fotos em base64 - megabytes por abertura do painel, pela mesma
    // consulta que derrubou a loja em 18/08. O widget usa nome e slug.
    return this.prisma.productVariant.findMany({
      where: { stock: { lte: threshold } },
      include: { product: { select: { id: true, name: true, slug: true, active: true } } },
      orderBy: { stock: 'asc' },
    });
  }

  /**
   * Pecas com a prateleira quase vazia.
   *
   * Uma peca com metade dos tamanhos esgotados continua entrando no anuncio -
   * tem tamanho em estoque, entao aparece. A cliente clica, chega na pagina e
   * descobre que o dela acabou: a loja pagou o clique para entregar uma
   * decepcao.
   *
   * O painel nao tinha como avisar. Estoque baixo por variacao ja existia, mas
   * ninguem soma dez linhas de cabeca para perceber que a peca inteira esta
   * acabando.
   *
   * Campo a campo e sem as fotos: e consulta de tela de painel, e o base64 do
   * produto nao tem nada a ver com contar estoque.
   */
  async prateleiraVazia() {
    const produtos = await this.prisma.product.findMany({
      where: { active: true },
      select: {
        id: true,
        name: true,
        slug: true,
        variants: { select: { stock: true, size: true, color: true } },
      },
      orderBy: { name: 'asc' },
    });

    return produtos
      .map((p) => {
        const esgotadas = p.variants.filter((v) => v.stock <= 0);
        const estoque = p.variants.reduce((soma, v) => soma + Math.max(0, v.stock), 0);
        return {
          id: p.id,
          name: p.name,
          slug: p.slug,
          variacoes: p.variants.length,
          esgotadas: esgotadas.length,
          estoque,
          faltando: esgotadas.map((v) => `${v.color} ${v.size}`),
        };
      })
      // Metade dos tamanhos fora, ou tres pecas contadas no total. Os dois
      // casos dao o mesmo resultado para quem clica no anuncio: nao acha o
      // tamanho dela.
      .filter(
        (p) => p.variacoes > 0 && (p.esgotadas / p.variacoes >= 0.5 || p.estoque <= 3)
      )
      .sort((a, b) => a.estoque - b.estoque);
  }

  /**
   * Apaga todo o catálogo atual (produtos e variações) e insere os produtos
   * informados no lugar. Operação destrutiva e irreversível, pensada para reset
   * completo do catálogo a partir de um inventário real.
   *
   * Recusa quando existe venda rápida registrada. A versão anterior apagava TODAS
   * as vendas (`sale.deleteMany`) para conseguir apagar os produtos — `SaleItem`
   * tem FK para `ProductVariant` —, e sem devolver estoque nem deixar rastro. O
   * serviço já recusa apagar variação e produto com venda; esta era a exceção.
   */
  async replaceCatalog(dto: ReplaceCatalogDto) {
    if (!dto.confirmDeleteAll) {
      throw new BadRequestException(
        'Envie confirmDeleteAll=true para confirmar a substituição total do catálogo (apaga produtos e variações).'
      );
    }

    const itensDeVenda = await this.prisma.saleItem.count();
    if (itensDeVenda > 0) {
      throw new BadRequestException(
        `Não dá para substituir o catálogo inteiro: há ${itensDeVenda} item(ns) de venda rápida (inclusive de vendas canceladas) ligados aos produtos atuais, ` +
          'e apagar o catálogo apagaria esse histórico de vendas. Ajuste os produtos pelo cadastro ' +
          'ou use a importação por planilha, que atualiza o que já existe sem apagar nada.'
      );
    }

    return this.prisma.$transaction(
      async (tx) => {
        await tx.product.deleteMany({});

        const created = [];
        for (const p of dto.products) {
          const slug = slugify(p.name);
          const prices = p.variants.map((v) => v.price);
          const costs = p.variants.map((v) => v.costPrice);
          const product = await tx.product.create({
            data: {
              name: p.name,
              slug,
              category: p.category,
              description: p.description ?? '',
              price: mode(prices),
              costPrice: mode(costs),
              images: '[]',
              imageMeta: '[]',
              active: true,
              variants: {
                create: p.variants.map((v) => ({
                  color: v.color,
                  size: v.size,
                  stock: v.stock,
                  price: v.price,
                  costPrice: v.costPrice,
                })),
              },
            },
            include: { variants: true },
          });
          created.push(product);
        }

        return {
          productsCreated: created.length,
          variantsCreated: created.reduce((sum, p) => sum + p.variants.length, 0),
        };
      },
      { timeout: 30000 }
    );
  }
}

function mode(values: number[]): number {
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  let best = values[0];
  let bestCount = 0;
  for (const [v, count] of counts) {
    if (count > bestCount) {
      best = v;
      bestCount = count;
    }
  }
  return best;
}
