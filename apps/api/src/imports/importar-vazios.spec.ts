import { ImportService } from './import.service';

/** Célula vazia não é zero nem "apague": é "este arquivo não fala disso". */
function montar(existe: boolean) {
  const prisma = {
    product: {
      findFirst: jest.fn(async () => (existe ? { id: 'prod-1' } : null)),
      findUnique: jest.fn(async () => null),
      create: jest.fn(async () => ({ id: 'prod-1' })),
      update: jest.fn(async () => ({})),
    },
    productVariant: { upsert: jest.fn(async () => ({})) },
    customer: {
      findFirst: jest.fn(async () => (existe ? { id: 'cli-1' } : null)),
      create: jest.fn(async () => ({})),
      update: jest.fn(async () => ({})),
    },
  };
  return { service: new ImportService(prisma as never), prisma };
}

const dados = (mock: jest.Mock) => mock.mock.calls[0][0].data;
const CABECALHO = 'name,category,color,size,price,costPrice\n';

describe('importar clientes com campos vazios', () => {
  it('só atualiza o que veio preenchido', async () => {
    const t = montar(true);

    await t.service.importCustomers('csv', 'name,email,phone\nAna,ana@example.com,\n');

    expect(dados(t.prisma.customer.update)).toEqual({ name: 'Ana', email: 'ana@example.com' });
  });
});

describe('importar produtos com preço vazio', () => {
  it('mantém preço e custo de quem já existe', async () => {
    const t = montar(true);

    const r = await t.service.importProducts('csv', `${CABECALHO}Top,tops,Preto,M,,\n`);

    expect(r.errors).toEqual([]);
    expect(dados(t.prisma.product.update)).toEqual({ category: 'tops' });
  });

  it('não cria produto sem preço', async () => {
    const t = montar(false);

    const r = await t.service.importProducts('csv', `${CABECALHO}Top,tops,Preto,M,,40\n`);

    expect(r.errors).toHaveLength(1);
    expect(t.prisma.product.create).not.toHaveBeenCalled();
  });

  it('preço zero é erro de linha, não peça de graça', async () => {
    const t = montar(true);

    const r = await t.service.importProducts('csv', `${CABECALHO}Top,tops,Preto,M,0,40\n`);

    expect(r.errors).toHaveLength(1);
    expect(t.prisma.product.update).not.toHaveBeenCalled();
  });
});
