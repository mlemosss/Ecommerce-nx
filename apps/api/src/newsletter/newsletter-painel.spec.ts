import { linhaCsv } from './csv';
import { NewsletterService } from './newsletter.service';

const INSCRITAS = [
  { id: 'n1', email: 'ana@exemplo.com', source: 'home', createdAt: new Date('2026-12-01T10:00:00Z'), unsubscribedAt: null, step: 'd3' },
  { id: 'n2', email: 'bia@exemplo.com', source: 'home', createdAt: new Date('2026-11-20T10:00:00Z'), unsubscribedAt: new Date('2026-11-25'), step: 'd7' },
  { id: 'n3', email: 'cia@exemplo.com', source: 'home', createdAt: new Date('2026-11-10T10:00:00Z'), unsubscribedAt: null, step: 'fim' },
];

function montar() {
  const prisma = {
    newsletterSubscriber: { findMany: jest.fn(async () => INSCRITAS) },
    order: { findMany: jest.fn(async () => [{ customerEmail: 'CIA@exemplo.com' }]) },
    storeSettings: { findUnique: jest.fn(async () => ({ welcomeCouponCode: 'BEMVINDA10', welcomeCouponPercent: 10 })) },
    coupon: { findUnique: jest.fn(async () => null) },
  };
  return { service: new NewsletterService(prisma as never, {} as never), prisma };
}

describe('linhaCsv', () => {
  it('protege contra fórmula e aspas', () => {
    expect(linhaCsv(['=cmd@x.com', 'a"b', 'ok'])).toBe(`"'=cmd@x.com","a""b",ok`);
  });
});

describe('painel da newsletter', () => {
  it('marca quem já comprou (sem diferenciar maiúsculas) e mostra o cupom configurado mas inválido', async () => {
    const t = montar();
    const p = await t.service.painel();
    expect(p.inscritas.find((i) => i.email === 'cia@exemplo.com')?.jaComprou).toBe(true);
    expect(p.inscritas.find((i) => i.email === 'ana@exemplo.com')?.jaComprou).toBe(false);
    expect(p.cupom).toEqual({
      code: 'BEMVINDA10',
      percent: 10,
      valido: false,
      motivo: expect.stringMatching(/BEMVINDA10 não existe em Cupons/),
    });
  });

  it('CSV só com ativas', async () => {
    const t = montar();
    const { csv } = await t.service.exportarCsv();
    const linhas = csv.trim().split('\n');
    expect(linhas[0]).toBe('email,inscrita_em,ja_comprou');
    expect(linhas).toHaveLength(3);
    expect(csv).not.toContain('bia@exemplo.com');
    expect(csv).toContain('cia@exemplo.com,2026-11-10,sim');
  });
});
