import { NotFoundException } from '@nestjs/common';
import { NewsletterService } from './newsletter.service';

const AGORA = new Date('2026-12-03T12:00:00.000Z');
const DIA = 24 * 60 * 60 * 1000;

function montar(opcoes: {
  existente?: Record<string, unknown> | null;
  settings?: Record<string, unknown> | null;
  cupom?: Record<string, unknown> | null;
} = {}) {
  const prisma = {
    newsletterSubscriber: {
      findUnique: jest.fn(async () => opcoes.existente ?? null),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'n1', ...data })),
      update: jest.fn(async () => ({})),
    },
    storeSettings: {
      findUnique: jest.fn(async () => opcoes.settings ?? { welcomeCouponCode: 'bemvinda10', welcomeCouponPercent: 10 }),
    },
    coupon: {
      findUnique: jest.fn(async () =>
        opcoes.cupom === undefined ? { active: true, startsAt: null, expiresAt: null } : opcoes.cupom
      ),
    },
  };
  const email = { sendNewsletter: jest.fn(async () => 'enviado') };
  const service = new NewsletterService(prisma as never, email as never);
  return { service, prisma, email };
}

describe('cupom de boas-vindas', () => {
  it('configurado e ativo em Cupons: devolve código em maiúsculas', async () => {
    const t = montar();
    await expect(t.service.cupomDeBoasVindas(AGORA)).resolves.toEqual({ code: 'BEMVINDA10', percent: 10 });
  });

  it('código que não existe em Cupons: sem cupom', async () => {
    const t = montar({ cupom: null });
    await expect(t.service.cupomDeBoasVindas(AGORA)).resolves.toBeNull();
  });

  it('cupom inativo ou vencido: sem cupom', async () => {
    await expect(montar({ cupom: { active: false, startsAt: null, expiresAt: null } }).service.cupomDeBoasVindas(AGORA)).resolves.toBeNull();
    await expect(
      montar({ cupom: { active: true, startsAt: null, expiresAt: new Date(AGORA.getTime() - 1) } }).service.cupomDeBoasVindas(AGORA)
    ).resolves.toBeNull();
  });

  it('percentual zero: sem cupom', async () => {
    const t = montar({ settings: { welcomeCouponCode: 'X', welcomeCouponPercent: 0 } });
    await expect(t.service.cupomDeBoasVindas(AGORA)).resolves.toBeNull();
  });
});

describe('cadastro', () => {
  it('novo: grava minúsculo, agenda D3 em 3 dias e manda o D0 com o cupom', async () => {
    const t = montar();
    await expect(t.service.subscribe('  Ana@Exemplo.COM ', 'home', AGORA)).resolves.toEqual({ ok: true });

    const { data } = (t.prisma.newsletterSubscriber.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0];
    expect(data.email).toBe('ana@exemplo.com');
    expect(data.step).toBe('d3');
    expect(data.nextSendAt).toEqual(new Date(AGORA.getTime() + 3 * DIA));
    expect(typeof data.unsubscribeToken).toBe('string');
    expect((data.unsubscribeToken as string).length).toBeGreaterThanOrEqual(32);

    expect(t.email.sendNewsletter).toHaveBeenCalledWith('d0', 'ana@exemplo.com', {
      token: data.unsubscribeToken,
      cupom: { code: 'BEMVINDA10', percent: 10 },
    });
  });

  it('repetido e ativo: não grava, não manda nada, responde igual', async () => {
    const t = montar({ existente: { id: 'n1', email: 'ana@exemplo.com', unsubscribedAt: null } });
    await expect(t.service.subscribe('ana@exemplo.com', 'home', AGORA)).resolves.toEqual({ ok: true });
    expect(t.prisma.newsletterSubscriber.create).not.toHaveBeenCalled();
    expect(t.prisma.newsletterSubscriber.update).not.toHaveBeenCalled();
    expect(t.email.sendNewsletter).not.toHaveBeenCalled();
  });

  it('quem tinha saído volta a ficar ativa, sem repetir a sequência nem o cupom', async () => {
    const t = montar({ existente: { id: 'n1', email: 'ana@exemplo.com', unsubscribedAt: new Date('2026-11-01') } });
    await t.service.subscribe('ana@exemplo.com', 'home', AGORA);
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { unsubscribedAt: null, consentedAt: AGORA },
    });
    expect(t.email.sendNewsletter).not.toHaveBeenCalled();
  });

  it('dois cadastros simultâneos (P2002): responde ok sem mandar outro D0', async () => {
    const t = montar();
    t.prisma.newsletterSubscriber.create.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'P2002' }));
    await expect(t.service.subscribe('ana@exemplo.com', 'home', AGORA)).resolves.toEqual({ ok: true });
    expect(t.email.sendNewsletter).not.toHaveBeenCalled();
  });

  it('falha no e-mail não derruba o cadastro', async () => {
    const t = montar();
    t.email.sendNewsletter.mockRejectedValueOnce(new Error('resend fora'));
    await expect(t.service.subscribe('ana@exemplo.com', 'home', AGORA)).resolves.toEqual({ ok: true });
  });
});

describe('descadastro', () => {
  it('token válido: marca a saída e devolve o e-mail', async () => {
    const t = montar({ existente: { id: 'n1', email: 'ana@exemplo.com', unsubscribedAt: null } });
    await expect(t.service.unsubscribe('tk', AGORA)).resolves.toEqual({ email: 'ana@exemplo.com' });
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { unsubscribedAt: AGORA },
    });
  });

  it('clicar de novo no link: continua ok e não regrava a data', async () => {
    const t = montar({ existente: { id: 'n1', email: 'ana@exemplo.com', unsubscribedAt: new Date('2026-11-01') } });
    await expect(t.service.unsubscribe('tk', AGORA)).resolves.toEqual({ email: 'ana@exemplo.com' });
    expect(t.prisma.newsletterSubscriber.update).not.toHaveBeenCalled();
  });

  it('token inválido: 404', async () => {
    const t = montar({ existente: null });
    await expect(t.service.unsubscribe('nao-existe', AGORA)).rejects.toBeInstanceOf(NotFoundException);
  });
});
