import {
  buscarConfigDoCheckout,
  dadosDoAparelho,
  enderecoDoBanco,
  esperarBanco,
  voltouDaEspera,
} from './protecao-do-checkout';

const responder = (resposta: unknown) => {
  global.fetch = jest.fn().mockResolvedValue(resposta) as unknown as typeof fetch;
};

describe('buscarConfigDoCheckout', () => {
  it('lê o que a API ligou', async () => {
    responder({ ok: true, json: async () => ({ captchaSiteKey: 'chave', tresDS: true }) });
    expect(await buscarConfigDoCheckout()).toEqual({ captchaSiteKey: 'chave', tresDS: true });
  });

  it('resposta estranha não exige nada da cliente', async () => {
    responder({ ok: true, json: async () => null });
    expect(await buscarConfigDoCheckout()).toEqual({ captchaSiteKey: null, tresDS: false });
  });

  it('API fora do ar: não sabe, e a página fica com o que tinha', async () => {
    responder({ ok: false });
    expect(await buscarConfigDoCheckout()).toBeNull();
    global.fetch = jest.fn().mockRejectedValue(new Error('sem rede')) as unknown as typeof fetch;
    expect(await buscarConfigDoCheckout()).toBeNull();
  });
});

describe('dadosDoAparelho', () => {
  const fuso = (minutos: number) =>
    jest.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(minutos);
  afterEach(() => jest.restoreAllMocks());

  it('São Paulo (180 minutos no navegador) vira -3', () => {
    fuso(180);
    expect(dadosDoAparelho()?.timeZoneOffset).toBe(-3);
  });

  it('UTC é 0, e não -0', () => {
    fuso(0);
    expect(Object.is(dadosDoAparelho()?.timeZoneOffset, 0)).toBe(true);
  });

  it('fuso com fração não é inventado', () => {
    fuso(-330);
    expect(dadosDoAparelho()).toBeUndefined();
  });
});

describe('enderecoDoBanco', () => {
  it('só aceita https', () => {
    expect(enderecoDoBanco('https://banco.exemplo/desafio')).toBe('https://banco.exemplo/desafio');
    expect(enderecoDoBanco('http://banco.exemplo')).toBeNull();
    expect(enderecoDoBanco('javascript:alert(1)')).toBeNull();
    expect(enderecoDoBanco('nada')).toBeNull();
    expect(enderecoDoBanco(null)).toBeNull();
  });
});

describe('compra que foi ao banco', () => {
  it('é reconhecida na volta uma vez só, e só ela', () => {
    esperarBanco('ped1');
    expect(voltouDaEspera('outro')).toBe(false);
    expect(voltouDaEspera('ped1')).toBe(true);
    expect(voltouDaEspera('ped1')).toBe(false);
    expect(voltouDaEspera(null)).toBe(false);
  });
});
