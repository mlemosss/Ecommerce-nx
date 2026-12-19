import { classificarCanal } from './metrics.service';

/**
 * `utm_source=instagram` sem `utm_medium` virava Meta Ads. Só que o próprio
 * Instagram cola `utm_source` em link compartilhado (`ig_web_copy_link`,
 * `ig_share`), sem medium nem campanha — e cada amiga que mandou o link de uma
 * legging para outra inflava o anúncio. Anúncio de verdade traz medium pago ou,
 * no mínimo, o nome da campanha.
 */
describe('classificarCanal', () => {
  it('anúncio do Meta com medium pago', () => {
    expect(classificarCanal({ utmSource: 'instagram', utmMedium: 'paid' })).toBe('Meta Ads');
    expect(classificarCanal({ utmSource: 'fb', utmMedium: 'cpc' })).toBe('Meta Ads');
  });

  it('anúncio do Meta sem medium, mas com campanha', () => {
    expect(
      classificarCanal({ utmSource: 'facebook', utmMedium: null, utmCampaign: 'verao-legging' })
    ).toBe('Meta Ads');
  });

  it('link copiado no Instagram (sem medium, sem campanha) é Instagram orgânico', () => {
    expect(classificarCanal({ utmSource: 'ig_web_copy_link' })).toBe('Instagram');
    expect(classificarCanal({ utmSource: 'instagram' })).toBe('Instagram');
  });

  it('link da bio (o Instagram marca medium=social) é Instagram orgânico', () => {
    expect(classificarCanal({ utmSource: 'ig', utmMedium: 'social' })).toBe('Instagram');
  });

  it('fonte que só contém as letras "ig" no meio não é Instagram', () => {
    expect(classificarCanal({ utmSource: 'bigcommerce' })).toBe('Outros');
  });

  it('Google Ads continua pelo gclid', () => {
    expect(classificarCanal({ gclid: 'abc', utmSource: 'instagram' })).toBe('Google Ads');
  });

  it('o QR da mala é um canal próprio, e não "Outros"', () => {
    expect(
      classificarCanal({ utmSource: 'mala', utmMedium: 'qr', utmCampaign: 'mala-2026-12' })
    ).toBe('Mala (QR)');
    expect(classificarCanal({ utmSource: 'Mala' })).toBe('Mala (QR)');
  });

  it('gclid continua vencendo a mala (pago antes de orgânico)', () => {
    expect(classificarCanal({ gclid: 'abc', utmSource: 'mala' })).toBe('Google Ads');
  });

  it('fonte que só começa com "mala" não é a mala', () => {
    expect(classificarCanal({ utmSource: 'malabares' })).toBe('Outros');
  });
});
