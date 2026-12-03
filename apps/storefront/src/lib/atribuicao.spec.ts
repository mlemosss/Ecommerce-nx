import { canalDaVisita, classificar, registrarOrigem } from './atribuicao';

function visitar(url: string, referrer = '') {
  window.history.pushState({}, '', url);
  Object.defineProperty(document, 'referrer', { value: referrer, configurable: true });
  registrarOrigem();
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
});

describe('classificar — o mesmo critério do servidor', () => {
  it('link copiado no Instagram, sem medium nem campanha, é orgânico', () => {
    expect(classificar({ utmSource: 'ig_web_copy_link' })).toBe('Instagram');
  });

  it('anúncio sem medium mas com campanha é Meta Ads', () => {
    expect(classificar({ utmSource: 'facebook', utmCampaign: 'verao' })).toBe('Meta Ads');
  });

  it('"ig" no meio de outra palavra não é Instagram', () => {
    expect(classificar({ utmSource: 'bigcommerce' })).toBe('Outros');
  });
});

describe('canalDaVisita — cada visita conta pelo jeito que ELA chegou', () => {
  it('a visita do anúncio conta como Meta Ads', () => {
    visitar('/?utm_source=instagram&utm_medium=paid&utm_campaign=verao');
    expect(canalDaVisita()).toBe('Meta Ads');
  });

  it('dias depois, voltando digitando o endereço (aba nova), a visita é Direto', () => {
    visitar('/?utm_source=instagram&utm_medium=paid&utm_campaign=verao');
    window.sessionStorage.clear(); // fechou a aba

    visitar('/');

    expect(canalDaVisita()).toBe('Direto');
  });

  it('mas a VENDA continua com o anúncio (último clique, 30 dias)', () => {
    visitar('/?utm_source=instagram&utm_medium=paid&utm_campaign=verao');
    window.sessionStorage.clear();
    visitar('/');

    const guardado = JSON.parse(window.localStorage.getItem('no-excuse:atribuicao') ?? '{}');
    expect(guardado.utmMedium).toBe('paid');
  });

  it('dentro da mesma aba, navegar entre páginas mantém o canal de entrada', () => {
    visitar('/?utm_source=instagram&utm_medium=paid&utm_campaign=verao');
    visitar('/produtos/legging');
    expect(canalDaVisita()).toBe('Meta Ads');
  });

  it('chegou pelo Google orgânico: o referrer decide', () => {
    visitar('/', 'https://www.google.com/');
    expect(canalDaVisita()).toBe('Google');
  });
});
