import { NotFoundException } from '@nestjs/common';
import { NewsletterService } from './newsletter.service';

const AGORA = new Date('2026-12-03T12:00:00.000Z');
const DIA = 24 * 60 * 60 * 1000;

/** O cupom que cumpre o que os e-mails prometem: 10%, só primeira compra, com usos sobrando. */
const CUPOM_CERTO = {
  active: true,
  startsAt: null,
  expiresAt: null,
  discountType: 'percentage',
  discountValue: 10,
  usageLimit: null,
  usageCount: 0,
  firstPurchaseOnly: true,
};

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
      updateMany: jest.fn(async () => ({ count: 1 })),
    },
    storeSettings: {
      findUnique: jest.fn(async () => opcoes.settings ?? { welcomeCouponCode: 'bemvinda10', welcomeCouponPercent: 10 }),
    },
    coupon: {
      findUnique: jest.fn(async () => (opcoes.cupom === undefined ? CUPOM_CERTO : opcoes.cupom)),
    },
  };
  const email = { sendNewsletter: jest.fn(async () => 'enviado') };
  const service = new NewsletterService(prisma as never, email as never);
  service.esperar = jest.fn(async () => undefined);
  return { service, prisma, email };
}

function comCupom(campos: Record<string, unknown>) {
  return montar({ cupom: { ...CUPOM_CERTO, ...campos } });
}

describe('cupom de boas-vindas', () => {
  it('configurado e igual ao de Cupons: devolve código em maiúsculas', async () => {
    const t = montar();
    await expect(t.service.cupomDeBoasVindas(AGORA)).resolves.toEqual({ code: 'BEMVINDA10', percent: 10 });
    await expect(t.service.avaliarCupomDeBoasVindas(AGORA)).resolves.toEqual({
      cupom: { code: 'BEMVINDA10', percent: 10 },
      motivo: null,
    });
  });

  it('código que não existe em Cupons: sem cupom, e diz por quê', async () => {
    const t = montar({ cupom: null });
    await expect(t.service.cupomDeBoasVindas(AGORA)).resolves.toBeNull();
    const { motivo } = await t.service.avaliarCupomDeBoasVindas(AGORA);
    expect(motivo).toMatch(/não existe em Cupons/);
  });

  it('cupom inativo ou fora da data: sem cupom', async () => {
    await expect(comCupom({ active: false }).service.cupomDeBoasVindas(AGORA)).resolves.toBeNull();
    await expect(
      comCupom({ expiresAt: new Date(AGORA.getTime() - 1) }).service.cupomDeBoasVindas(AGORA)
    ).resolves.toBeNull();
    await expect(
      comCupom({ startsAt: new Date(AGORA.getTime() + 1) }).service.cupomDeBoasVindas(AGORA)
    ).resolves.toBeNull();
  });

  it('cupom de valor fixo: sem cupom (os e-mails prometem porcentagem)', async () => {
    const t = comCupom({ discountType: 'fixed', discountValue: 10 });
    await expect(t.service.cupomDeBoasVindas(AGORA)).resolves.toBeNull();
    expect((await t.service.avaliarCupomDeBoasVindas(AGORA)).motivo).toMatch(/porcentagem/);
  });

  it('percentual de Cupons diferente do configurado aqui: sem cupom', async () => {
    const t = comCupom({ discountValue: 15 });
    await expect(t.service.cupomDeBoasVindas(AGORA)).resolves.toBeNull();
    expect((await t.service.avaliarCupomDeBoasVindas(AGORA)).motivo).toMatch(/15%.*10%/);
  });

  it('limite de usos atingido: sem cupom; com usos sobrando: vale', async () => {
    const esgotado = comCupom({ usageLimit: 50, usageCount: 50 });
    await expect(esgotado.service.cupomDeBoasVindas(AGORA)).resolves.toBeNull();
    expect((await esgotado.service.avaliarCupomDeBoasVindas(AGORA)).motivo).toMatch(/limite de usos/);
    await expect(
      comCupom({ usageLimit: 50, usageCount: 49 }).service.cupomDeBoasVindas(AGORA)
    ).resolves.toEqual({ code: 'BEMVINDA10', percent: 10 });
  });

  it('sem "só primeira compra": sem cupom (o D0 promete uma vez por CPF)', async () => {
    const t = comCupom({ firstPurchaseOnly: false });
    await expect(t.service.cupomDeBoasVindas(AGORA)).resolves.toBeNull();
    expect((await t.service.avaliarCupomDeBoasVindas(AGORA)).motivo).toMatch(/primeira compra/);
  });

  it('percentual zero: sem cupom', async () => {
    const t = montar({ settings: { welcomeCouponCode: 'X', welcomeCouponPercent: 0 } });
    await expect(t.service.cupomDeBoasVindas(AGORA)).resolves.toBeNull();
  });

  it('sem código configurado: sem cupom e sem motivo para mostrar', async () => {
    const t = montar({ settings: { welcomeCouponCode: null, welcomeCouponPercent: 10 } });
    await expect(t.service.avaliarCupomDeBoasVindas(AGORA)).resolves.toEqual({ cupom: null, motivo: null });
  });
});

describe('cadastro', () => {
  it('novo: grava minúsculo na etapa D0, manda o D0 com o cupom e só então agenda o D3 em 3 dias', async () => {
    const t = montar();
    await expect(t.service.subscribe('  Ana@Exemplo.COM ', 'home', AGORA)).resolves.toEqual({ ok: true });

    const { data } = (t.prisma.newsletterSubscriber.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0];
    expect(data.email).toBe('ana@exemplo.com');
    expect(data.step).toBe('d0');
    expect(data.nextSendAt).toEqual(AGORA);
    expect(typeof data.unsubscribeToken).toBe('string');
    expect((data.unsubscribeToken as string).length).toBeGreaterThanOrEqual(32);

    expect(t.prisma.newsletterSubscriber.updateMany).toHaveBeenCalledWith({
      where: { id: 'n1', step: 'd0', nextSendAt: AGORA, unsubscribedAt: null },
      data: { step: 'd3', nextSendAt: new Date(AGORA.getTime() + 3 * DIA) },
    });
    expect(t.email.sendNewsletter).toHaveBeenCalledWith('d0', 'ana@exemplo.com', {
      token: data.unsubscribeToken,
      cupom: { code: 'BEMVINDA10', percent: 10 },
    });
    expect(t.prisma.newsletterSubscriber.update).not.toHaveBeenCalled();
  });

  it('D0 recusado pelo Resend: a inscrita volta para a etapa D0, para o varredor tentar de novo', async () => {
    const t = montar();
    t.email.sendNewsletter.mockResolvedValueOnce('falhou');
    await expect(t.service.subscribe('ana@exemplo.com', 'home', AGORA)).resolves.toEqual({ ok: true });
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { step: 'd0', nextSendAt: AGORA },
    });
  });

  it('D0 lançou erro: não derruba o cadastro e volta para a etapa D0', async () => {
    const t = montar();
    t.email.sendNewsletter.mockRejectedValueOnce(new Error('resend fora'));
    await expect(t.service.subscribe('ana@exemplo.com', 'home', AGORA)).resolves.toEqual({ ok: true });
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { step: 'd0', nextSendAt: AGORA },
    });
  });

  it('D0 desligado: pula para o D3 (não dispara atrasado quando religar)', async () => {
    const t = montar();
    t.email.sendNewsletter.mockResolvedValueOnce('desligado');
    await t.service.subscribe('ana@exemplo.com', 'home', AGORA);
    expect(t.prisma.newsletterSubscriber.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { step: 'd3', nextSendAt: new Date(AGORA.getTime() + 3 * DIA) } })
    );
    expect(t.prisma.newsletterSubscriber.update).not.toHaveBeenCalled();
  });

  it('repetido e ativo: não grava, não manda nada, responde igual', async () => {
    const t = montar({ existente: { id: 'n1', email: 'ana@exemplo.com', unsubscribedAt: null } });
    await expect(t.service.subscribe('ana@exemplo.com', 'home', AGORA)).resolves.toEqual({ ok: true });
    expect(t.prisma.newsletterSubscriber.create).not.toHaveBeenCalled();
    expect(t.prisma.newsletterSubscriber.update).not.toHaveBeenCalled();
    expect(t.prisma.newsletterSubscriber.updateMany).not.toHaveBeenCalled();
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

describe('voltar para a lista pelo token', () => {
  it('quem saiu volta a ficar ativa, sem repetir a sequência nem mandar e-mail', async () => {
    const t = montar({ existente: { id: 'n1', email: 'ana@exemplo.com', unsubscribedAt: new Date('2026-11-01') } });
    await expect(t.service.voltarPorToken('tk', AGORA)).resolves.toEqual({ ok: true });
    expect(t.prisma.newsletterSubscriber.findUnique).toHaveBeenCalledWith({ where: { unsubscribeToken: 'tk' } });
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { unsubscribedAt: null, consentedAt: AGORA },
    });
    expect(t.email.sendNewsletter).not.toHaveBeenCalled();
  });

  it('quem já está ativa: ok, sem regravar', async () => {
    const t = montar({ existente: { id: 'n1', email: 'ana@exemplo.com', unsubscribedAt: null } });
    await expect(t.service.voltarPorToken('tk', AGORA)).resolves.toEqual({ ok: true });
    expect(t.prisma.newsletterSubscriber.update).not.toHaveBeenCalled();
  });

  it('token inválido: 404', async () => {
    const t = montar({ existente: null });
    await expect(t.service.voltarPorToken('nao-existe', AGORA)).rejects.toBeInstanceOf(NotFoundException);
  });
});
