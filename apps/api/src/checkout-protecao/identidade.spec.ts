import { conexaoNormalizada, emailNormalizado, identificar } from './identidade';

describe('identidade do comprador', () => {
  const segredo = process.env.JWT_SECRET;
  beforeEach(() => {
    process.env.JWT_SECRET = 'segredo-de-teste';
  });
  afterAll(() => {
    if (segredo === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = segredo;
  });

  it('não guarda e-mail, CPF nem IP em lugar nenhum do código', () => {
    const quem = identificar({ email: 'ana@x.com', documento: '529.982.247-25', ip: '203.0.113.7' });
    const tudo = JSON.stringify(quem);
    expect(tudo).not.toMatch(/ana|x\.com|52998224725|203\.0/);
    expect(quem.emailHash).toMatch(/^[0-9a-f]{32}$/);
  });

  it('o código depende do segredo: sem ele não dá para testar CPF por CPF', () => {
    const antes = identificar({ documento: '52998224725' }).documentHash;
    process.env.JWT_SECRET = 'outro';
    expect(identificar({ documento: '52998224725' }).documentHash).not.toBe(antes);
  });

  it('CPF com e sem pontuação é a mesma pessoa', () => {
    expect(identificar({ documento: '529.982.247-25' }).documentHash).toBe(
      identificar({ documento: '52998224725' }).documentHash
    );
  });

  it('variações do mesmo e-mail contam juntas', () => {
    expect(emailNormalizado('Ana.Souza+1@Gmail.com ')).toBe('anasouza@gmail.com');
    expect(emailNormalizado('ana.souza+1@uol.com.br')).toBe('ana.souza@uol.com.br');
    expect(emailNormalizado('sem-arroba')).toBeNull();
  });

  it('IPv6 conta pelo /64, e IPv4 embrulhado em IPv6 volta a ser IPv4', () => {
    expect(conexaoNormalizada('2804:14c:5b:8a00::1')).toBe('2804:14c:5b:8a00');
    expect(conexaoNormalizada('2804:014c:005b:8a00:aaaa:bbbb:cccc:dddd')).toBe('2804:14c:5b:8a00');
    expect(conexaoNormalizada('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(conexaoNormalizada('desconhecido')).toBeNull();
  });
});
