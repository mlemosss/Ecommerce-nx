import { HttpException } from '@nestjs/common';
import { LIMITES_PADRAO } from './limites';
import { Comprador, ProtecaoDoCheckout } from './protecao.service';

type Linha = Record<string, unknown> & { createdAt: Date; outcome: string };

/** As duas tabelas em memória, só com o que o serviço usa do Prisma. */
function bancoDeMentira() {
  const tentativas: Linha[] = [];
  const travas = new Map<string, { key: string; kind: string; expiresAt: Date }>();
  let proximo = 0;

  const casa = (linha: Record<string, unknown>, where: Record<string, unknown> = {}): boolean =>
    Object.entries(where).every(([campo, regra]) => {
      if (campo === 'OR') return (regra as Record<string, unknown>[]).some((r) => casa(linha, r));
      const valor = linha[campo] as never;
      if (regra === null || typeof regra !== 'object') return valor === regra;
      const r = regra as Record<string, never>;
      return (
        (!('gte' in r) || valor >= r['gte']) &&
        (!('gt' in r) || valor > r['gt']) &&
        (!('lte' in r) || valor <= r['lte']) &&
        (!('in' in r) || (r['in'] as unknown[]).includes(valor)) &&
        (!('notIn' in r) || !(r['notIn'] as unknown[]).includes(valor))
      );
    });

  const prisma = {
    checkoutAttempt: {
      create: jest.fn(async ({ data }) => {
        const linha = { id: `t${++proximo}`, createdAt: new Date(), outcome: 'iniciada', ...data };
        tentativas.push(linha);
        return linha;
      }),
      update: jest.fn(async ({ where, data }) =>
        Object.assign(tentativas.find((t) => t.id === where.id) as Linha, data)
      ),
      updateMany: jest.fn(async ({ where, data }) => {
        const alvo = tentativas.filter((t) => casa(t, where));
        alvo.forEach((t) => Object.assign(t, data));
        return { count: alvo.length };
      }),
      count: jest.fn(async ({ where }) => tentativas.filter((t) => casa(t, where)).length),
      findFirst: jest.fn(async ({ where }) => tentativas.find((t) => casa(t, where)) ?? null),
      findMany: jest.fn(async ({ where, distinct, take }) => {
        const vistos = new Map(
          tentativas.filter((t) => casa(t, where)).map((t) => [t[distinct[0]], t])
        );
        return [...vistos.values()].slice(0, take);
      }),
    },
    checkoutLock: {
      findFirst: jest.fn(async ({ where }) => [...travas.values()].find((t) => casa(t, where)) ?? null),
      upsert: jest.fn(async ({ where, create, update }) => {
        travas.set(where.key, { ...(travas.get(where.key) ?? create), ...update });
      }),
      updateMany: jest.fn(async ({ where, data }) => {
        const alvo = [...travas.values()].filter((t) => casa(t, where));
        alvo.forEach((t) => Object.assign(t, data));
        return { count: alvo.length };
      }),
      createMany: jest.fn(async ({ data }) => {
        const novas = data.filter((d: { key: string }) => !travas.has(d.key));
        novas.forEach((d: never) => travas.set((d as { key: string }).key, { ...(d as object) } as never));
        return { count: novas.length };
      }),
      deleteMany: jest.fn(async ({ where }) => {
        const alvo = [...travas.values()].filter((t) => casa(t, where));
        alvo.forEach((t) => travas.delete(t.key));
        return { count: alvo.length };
      }),
      count: jest.fn(async ({ where }) => [...travas.values()].filter((t) => casa(t, where)).length),
    },
    $transaction: jest.fn(async (ops: Promise<unknown>[]) => Promise.all(ops)),
  };
  return { prisma, tentativas, travas };
}

function montar(captcha: { chave?: string; resultado?: string } = {}) {
  const banco = bancoDeMentira();
  const turnstile = {
    chaveDoSite: jest.fn(() => captcha.chave ?? null),
    conferir: jest.fn(async () => captcha.resultado ?? 'ok'),
  };
  const email = { sendMoneyAlert: jest.fn(async () => undefined), isConfigured: () => true };
  const service = new ProtecaoDoCheckout(banco.prisma as never, turnstile as never, email as never);
  jest.spyOn(service['logger'], 'error').mockImplementation(() => undefined);
  return { ...banco, turnstile, email, service };
}

const compra = (extra: Partial<Comprador> = {}): Comprador => ({
  metodo: 'cartao',
  email: 'ana@exemplo.com',
  documento: '52998224725',
  ip: '203.0.113.7',
  ...extra,
});

/** Uma pessoa diferente a cada número, na mesma conexão. */
const outra = (n: number, extra: Partial<Comprador> = {}) =>
  compra({ email: `p${n}@exemplo.com`, documento: String(10000000000 + n), ...extra });

async function recusar(t: ReturnType<typeof montar>, c: Comprador) {
  await t.service.registrarResultado(await t.service.avaliar(c), 'recusada');
}

const erroDe = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: HttpException) => ({ status: e.getStatus(), ...(e.getResponse() as object) } as never)
  ) as Promise<{ status: number; codigo: string; message: string } | null>;

describe('proteção do checkout', () => {
  beforeEach(() => {
    process.env.JWT_SECRET = 'segredo-de-teste';
    delete process.env.CHECKOUT_LIMITES;
    jest.useFakeTimers({ now: new Date('2026-12-29T15:00:00.000Z') });
  });
  afterEach(() => jest.useRealTimers());

  it('compra normal passa, sem motivo de revisão', async () => {
    const t = montar();
    const r = await t.service.avaliar(compra());
    expect(r.motivos).toEqual([]);
    expect(r.tentativaId).toBeTruthy();
  });

  it('nada gravado identifica a pessoa', async () => {
    const t = montar();
    await recusar(t, compra());
    const tudo = JSON.stringify([t.tentativas, [...t.travas.keys()]]);
    expect(tudo).not.toMatch(/ana|exemplo|52998224725|203\.0\.113/);
  });

  describe('bloqueio depois de recusas repetidas', () => {
    it('pausa o cartão da pessoa e aponta o Pix', async () => {
      const t = montar();
      for (let i = 0; i < LIMITES_PADRAO.recusasPorPessoa; i++) await recusar(t, compra());

      const erro = await erroDe(t.service.avaliar(compra({ ip: '198.51.100.4' })));
      expect(erro?.status).toBe(429);
      expect(erro?.codigo).toBe('limite');
      expect(erro?.message).toMatch(/Pix/);
    });

    it('trocar o e-mail mantendo o CPF não escapa', async () => {
      const t = montar();
      for (let i = 0; i < LIMITES_PADRAO.recusasPorPessoa; i++) await recusar(t, compra());
      expect(
        (await erroDe(t.service.avaliar(compra({ email: 'nova@x.com', ip: '198.51.100.4' }))))?.status
      ).toBe(429);
    });

    it('o Pix continua aberto para quem foi barrada', async () => {
      const t = montar();
      for (let i = 0; i < LIMITES_PADRAO.recusasPorPessoa; i++) await recusar(t, compra());
      await expect(t.service.avaliar(compra({ metodo: 'pix' }))).resolves.toBeTruthy();
    });

    it('outra pessoa, em outra conexão, não é afetada', async () => {
      const t = montar();
      for (let i = 0; i < LIMITES_PADRAO.recusasPorPessoa; i++) await recusar(t, compra());
      await expect(t.service.avaliar(outra(1, { ip: '198.51.100.4' }))).resolves.toBeTruthy();
    });

    it('trocar de pessoa na mesma conexão para no limite da conexão', async () => {
      const t = montar();
      for (let i = 0; i < LIMITES_PADRAO.recusasPorConexao; i++) await recusar(t, outra(i));
      expect((await erroDe(t.service.avaliar(outra(99))))?.status).toBe(429);
    });

    it('vence sozinho', async () => {
      const t = montar();
      for (let i = 0; i < LIMITES_PADRAO.recusasPorPessoa; i++) await recusar(t, compra());
      jest.advanceTimersByTime((LIMITES_PADRAO.bloqueioMin + 1) * 60_000);
      await expect(t.service.avaliar(compra())).resolves.toBeTruthy();
    });

    it('a lojista libera na hora, e a próxima tentativa passa', async () => {
      const t = montar();
      for (let i = 0; i < LIMITES_PADRAO.cartaoPorPessoa; i++) {
        await recusar(t, compra()).catch(() => undefined);
      }
      expect((await erroDe(t.service.avaliar(compra())))?.status).toBe(429);

      const { liberados } = await t.service.liberarBloqueios();
      expect(liberados).toBeGreaterThan(0);
      await expect(t.service.avaliar(compra())).resolves.toBeTruthy();
    });
  });

  describe('limite de tentativas', () => {
    it('envios simultâneos: só o limite passa', async () => {
      const t = montar();
      const r = await Promise.all(Array.from({ length: 20 }, () => erroDe(t.service.avaliar(compra()))));
      expect(r.filter((e) => e === null).length).toBeLessThanOrEqual(LIMITES_PADRAO.cartaoPorPessoa);
      expect(r.some((e) => e?.status === 429)).toBe(true);
    });

    it('erro de cupom ou estoque não gasta tentativa', async () => {
      const t = montar();
      for (let i = 0; i < LIMITES_PADRAO.cartaoPorPessoa * 3; i++) {
        await t.service.registrarResultado(await t.service.avaliar(compra()), 'nao_cobrada');
      }
      await expect(t.service.avaliar(compra())).resolves.toBeTruthy();
    });

    it('insistir depois de barrada não estica a espera', async () => {
      const t = montar();
      for (let i = 0; i < LIMITES_PADRAO.cartaoPorPessoa; i++) await t.service.avaliar(compra());
      jest.advanceTimersByTime(20 * 60_000);
      for (let i = 0; i < 5; i++) expect((await erroDe(t.service.avaliar(compra())))?.status).toBe(429);
      jest.advanceTimersByTime((LIMITES_PADRAO.janelaMin - 20 + 1) * 60_000);
      await expect(t.service.avaliar(compra())).resolves.toBeTruthy();
    });

    it('Pix tem teto por conexão, e não por pessoa', async () => {
      const t = montar();
      for (let i = 0; i < LIMITES_PADRAO.pedidosPorConexao; i++) {
        await t.service.avaliar(outra(i, { metodo: 'pix' }));
      }
      expect((await erroDe(t.service.avaliar(outra(99, { metodo: 'pix' }))))?.status).toBe(429);
    });
  });

  describe('separar para revisão', () => {
    it('comprou depois de recusas: passa, mas alguém olha', async () => {
      const t = montar();
      for (let i = 0; i < LIMITES_PADRAO.recusasParaRevisao; i++) await recusar(t, compra());
      expect((await t.service.avaliar(compra())).motivos).toContain('recusas_recentes');
    });

    it('uma recusa só é vida normal', async () => {
      const t = montar();
      await recusar(t, compra());
      expect((await t.service.avaliar(compra())).motivos).toEqual([]);
    });

    it('várias pessoas na mesma conexão', async () => {
      const t = montar();
      for (let i = 1; i < LIMITES_PADRAO.pessoasPorConexaoParaRevisao; i++) {
        expect((await t.service.avaliar(outra(i))).motivos).toEqual([]);
      }
      expect((await t.service.avaliar(outra(50))).motivos).toContain('varias_pessoas');
    });

    it('uma conexão sozinha não manda a loja inteira para revisão', async () => {
      const t = montar();
      for (let n = 0; n < LIMITES_PADRAO.recusasPorConexao; n++) await recusar(t, outra(n));
      const { motivos } = await t.service.avaliar(compra({ ip: '198.51.100.9' }));
      expect(motivos).toEqual([]);
    });

    it('Pix nunca vai para revisão: não há contestação de cartão', async () => {
      const t = montar();
      for (let i = 0; i < LIMITES_PADRAO.recusasParaRevisao; i++) await recusar(t, compra());
      expect((await t.service.avaliar(compra({ metodo: 'pix' }))).motivos).toEqual([]);
    });
  });

  describe('aviso à equipe', () => {
    it('sai quando as recusas da loja passam do limite, uma vez por intervalo', async () => {
      const t = montar();
      for (let i = 0; i < LIMITES_PADRAO.recusasParaAlerta + 3; i++) {
        await recusar(t, outra(i, { ip: `198.51.100.${i}` }));
      }
      expect(t.email.sendMoneyAlert).toHaveBeenCalledTimes(1);

      jest.advanceTimersByTime((LIMITES_PADRAO.intervaloDoAlertaMin + 1) * 60_000);
      for (let i = 0; i < LIMITES_PADRAO.recusasParaAlerta; i++) {
        await recusar(t, outra(i + 100, { ip: `198.51.100.${i + 100}` }));
      }
      expect(t.email.sendMoneyAlert).toHaveBeenCalledTimes(2);
    });

    it('não leva dado de cliente', async () => {
      const t = montar();
      for (let i = 0; i < LIMITES_PADRAO.recusasPorPessoa; i++) await recusar(t, compra());
      expect(JSON.stringify(t.email.sendMoneyAlert.mock.calls)).not.toMatch(/ana@|52998224725|203\.0/);
    });

    it('e-mail que falha não derruba nada', async () => {
      const t = montar();
      t.email.sendMoneyAlert.mockRejectedValue(new Error('Resend fora'));
      for (let i = 0; i < LIMITES_PADRAO.recusasPorPessoa; i++) await recusar(t, compra());
      expect((await erroDe(t.service.avaliar(compra())))?.status).toBe(429);
    });

    it('o mesmo aviso do Asaas reenviado conta uma recusa só', async () => {
      const t = montar();
      const quem = { email: 'ana@exemplo.com', documento: '52998224725' };
      await t.service.registrarRecusaAvisada(quem, 'evt_1');
      await t.service.registrarRecusaAvisada(quem, 'evt_1');
      expect(t.tentativas).toHaveLength(1);
    });

    it('recusa avisada depois é o fim da mesma tentativa, e conta para a conexão dela', async () => {
      const t = montar();
      await t.service.registrarResultado(await t.service.avaliar(compra()), 'pendente');
      await t.service.registrarRecusaAvisada(
        { email: 'ana@exemplo.com', documento: '52998224725' },
        'evt_1'
      );
      expect(t.tentativas).toHaveLength(1);
      expect(t.tentativas[0]).toMatchObject({ outcome: 'recusada', ipHash: expect.any(String) });
    });
  });

  describe('verificação anti-robô', () => {
    it('desligada, não pergunta nada', async () => {
      const t = montar();
      await t.service.avaliar(compra());
      expect(t.turnstile.conferir).not.toHaveBeenCalled();
    });

    it('reprovada: recusa, sem gastar tentativa', async () => {
      const t = montar({ chave: 'site', resultado: 'invalido' });
      const erro = await erroDe(t.service.avaliar(compra()));
      expect(erro?.status).toBe(403);
      expect(erro?.codigo).toBe('captcha');
      expect(t.tentativas).toHaveLength(0);
    });

    it('Pix não precisa dela', async () => {
      const t = montar({ chave: 'site', resultado: 'invalido' });
      await expect(t.service.avaliar(compra({ metodo: 'pix' }))).resolves.toBeTruthy();
    });

    it('fora do ar: a compra segue, vai para revisão e a equipe é avisada', async () => {
      const t = montar({ chave: 'site', resultado: 'indisponivel' });
      expect((await t.service.avaliar(compra())).motivos).toEqual(['captcha_indisponivel']);
      expect(t.email.sendMoneyAlert).toHaveBeenCalledTimes(1);
    });
  });

  it('banco fora: a compra segue e fica separada para revisão', async () => {
    const t = montar();
    t.prisma.checkoutLock.findFirst.mockRejectedValue(new Error('P1001'));
    const r = await t.service.avaliar(compra());
    expect(r).toMatchObject({ tentativaId: null, motivos: ['limite_indisponivel'] });
    await expect(t.service.registrarResultado(r, 'recusada')).resolves.toBeUndefined();
  });
});
