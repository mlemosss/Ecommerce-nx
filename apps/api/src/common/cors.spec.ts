import { origemPermitida } from './cors';

describe('origemPermitida — quem pode chamar a API pelo navegador', () => {
  it.each([
    'https://www.noexcusenx.com.br',
    'https://noexcusenx.com.br',
    'https://no-excuse-storefront.vercel.app',
    'https://no-excuse-storefront-git-feat-x-mlemosss-projects.vercel.app',
    'https://ecommerce-nx-admin-j76r.vercel.app',
    'https://noexcuse-api.vercel.app',
    'http://localhost:4200',
    'http://localhost:3000',
  ])('aceita %s', (origem) => {
    expect(origemPermitida(origem)).toBe(true);
  });

  it.each([
    'https://evil.com',
    'https://www.noexcusenx.com.br.evil.com',
    'https://evilnoexcusenx.com.br',
    'http://www.noexcusenx.com.br',
    'https://outro-projeto.vercel.app',
    'https://no-excuse-storefront.vercel.app.evil.com',
  ])('recusa %s', (origem) => {
    expect(origemPermitida(origem)).toBe(false);
  });

  it('chamada sem Origin (servidor, cron, webhook, curl) passa: CORS é regra de navegador', () => {
    expect(origemPermitida(undefined)).toBe(true);
  });

  it('origem extra por variável de ambiente, para um domínio novo sem deploy de código', () => {
    expect(origemPermitida('https://loja-nova.com.br', 'https://loja-nova.com.br, https://x.com')).toBe(true);
    expect(origemPermitida('https://loja-nova.com.br', '')).toBe(false);
  });
});
