import { TurnstileService } from './turnstile.service';

const responder = (corpo: unknown, ok = true) =>
  jest.fn(async () => ({ ok, status: ok ? 200 : 500, json: async () => corpo }));

describe('verificação anti-robô', () => {
  const original = global.fetch;
  let service: TurnstileService;

  beforeEach(() => {
    process.env.TURNSTILE_SITE_KEY = 'site';
    process.env.TURNSTILE_SECRET_KEY = 'secreta';
    service = new TurnstileService();
    jest.spyOn(service['logger'], 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    global.fetch = original;
    delete process.env.TURNSTILE_SITE_KEY;
    delete process.env.TURNSTILE_SECRET_KEY;
  });

  it('só liga com as duas chaves', () => {
    expect(service.chaveDoSite()).toBe('site');
    delete process.env.TURNSTILE_SECRET_KEY;
    expect(service.chaveDoSite()).toBeNull();
    process.env.TURNSTILE_SECRET_KEY = 'secreta';
    process.env.TURNSTILE_SITE_KEY = ' ';
    expect(service.chaveDoSite()).toBeNull();
  });

  it('prova válida passa', async () => {
    global.fetch = responder({ success: true }) as never;
    await expect(service.conferir('t')).resolves.toBe('ok');
  });

  it('sem prova nem pergunta à Cloudflare', async () => {
    global.fetch = responder({ success: true }) as never;
    await expect(service.conferir(undefined)).resolves.toBe('invalido');
    expect(global.fetch).not.toHaveBeenCalled();
  });

  it.each(['timeout-or-duplicate', 'invalid-input-response', 'bad-request'])(
    'prova ruim (%s) é reprovação, e não defeito nosso',
    async (codigo) => {
      global.fetch = responder({ success: false, 'error-codes': [codigo] }, false) as never;
      await expect(service.conferir('t')).resolves.toBe('invalido');
      expect(global.fetch).toHaveBeenCalledTimes(1);
    }
  );

  it('chave secreta errada é defeito nosso: não pode reprovar toda cliente', async () => {
    global.fetch = responder({ success: false, 'error-codes': ['invalid-input-secret'] }) as never;
    await expect(service.conferir('t')).resolves.toBe('indisponivel');
  });

  it('Cloudflare fora do ar: tenta duas vezes com a mesma chave de idempotência', async () => {
    const fetchMock = jest.fn(async (_url: string, _init: { body: string }) => {
      throw new Error('rede');
    });
    global.fetch = fetchMock as never;
    await expect(service.conferir('t')).resolves.toBe('indisponivel');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const chaves = fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).idempotency_key);
    expect(chaves[0]).toBeTruthy();
    expect(chaves[0]).toBe(chaves[1]);
  });
});
