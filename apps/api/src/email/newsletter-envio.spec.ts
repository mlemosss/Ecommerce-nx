import { EmailService } from './email.service';

function montar(opcoes: { ligada?: boolean; respostaOk?: boolean } = {}) {
  const prisma = {
    storeSettings: {
      findUnique: jest.fn(async () => ({ storeName: 'NO EXCUSE', aboutHeadline: 'Prazer, Isa e Lay', aboutBody: 'Texto.' })),
    },
  };
  const emailFlow = { isEnabled: jest.fn(async () => opcoes.ligada ?? true) };
  const service = new EmailService(prisma as never, emailFlow as never);
  const fetchMock = jest.fn(async () => ({
    ok: opcoes.respostaOk ?? true,
    status: opcoes.respostaOk === false ? 500 : 200,
    json: async () => ({ id: 'x' }),
    text: async () => 'erro',
  }));
  global.fetch = fetchMock as never;
  return { service, emailFlow, fetchMock };
}

beforeEach(() => {
  process.env.RESEND_API_KEY = 'teste';
  process.env.STOREFRONT_URL = 'https://www.noexcusenx.com.br';
});

describe('EmailService.sendNewsletter', () => {
  it('etapa desligada: não envia e diz "desligado"', async () => {
    const t = montar({ ligada: false });
    await expect(t.service.sendNewsletter('d3', 'a@b.com', { token: 'tk', cupom: null })).resolves.toBe('desligado');
    expect(t.emailFlow.isEnabled).toHaveBeenCalledWith('newsletter_d3');
    expect(t.fetchMock).not.toHaveBeenCalled();
  });

  it('envia com o link de descadastro do token', async () => {
    const t = montar();
    await expect(t.service.sendNewsletter('d0', 'a@b.com', { token: 'tk 1', cupom: null })).resolves.toBe('enviado');
    const corpo = JSON.parse((t.fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(corpo.to).toEqual(['a@b.com']);
    expect(corpo.html).toContain('https://www.noexcusenx.com.br/descadastro?t=tk%201');
  });

  it('leva List-Unsubscribe de um clique apontando para a API com o token', async () => {
    process.env.API_PUBLIC_URL = 'https://noexcuse-api.vercel.app/api/';
    const t = montar();
    await t.service.sendNewsletter('d3', 'a@b.com', { token: 'tk 1', cupom: null });
    const corpo = JSON.parse((t.fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(corpo.headers).toEqual({
      'List-Unsubscribe': '<https://noexcuse-api.vercel.app/api/newsletter/descadastro/um-clique?t=tk%201>',
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
    delete process.env.API_PUBLIC_URL;
  });

  it('D3 usa o texto do Quem somos das Configurações', async () => {
    const t = montar();
    await t.service.sendNewsletter('d3', 'a@b.com', { token: 'tk', cupom: null });
    const corpo = JSON.parse((t.fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(corpo.html).toContain('Prazer, Isa e Lay');
  });

  it('Resend recusou: "falhou", para a etapa ficar para a próxima rodada', async () => {
    const t = montar({ respostaOk: false });
    await expect(t.service.sendNewsletter('d7', 'a@b.com', { token: 'tk', cupom: null, produtos: [] })).resolves.toBe('falhou');
  });
});
