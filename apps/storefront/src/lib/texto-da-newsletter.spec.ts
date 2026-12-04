import { textoDaNewsletter } from './texto-da-newsletter';

const SETTINGS = {
  newsletterTitle: 'Ganhe 10% na primeira compra',
  newsletterSubtitle: 'Cadastre seu e-mail e receba um cupom exclusivo, além de novidades de lançamentos.',
};

describe('textoDaNewsletter', () => {
  it('com cupom, o título diz o percentual de verdade, não o "10%" do padrão', () => {
    expect(textoDaNewsletter(15, SETTINGS).titulo).toBe('Ganhe 15% na primeira compra');
    expect(textoDaNewsletter(5, SETTINGS).titulo).toBe('Ganhe 5% na primeira compra');
    expect(textoDaNewsletter(15, SETTINGS).frase).toBe(SETTINGS.newsletterSubtitle);
  });

  it('sem cupom, texto neutro, sem prometer desconto', () => {
    const t = textoDaNewsletter(0, SETTINGS);
    expect(t.titulo).toBe('Novidades em primeira mão');
    expect(t.frase).toBe('Lançamentos e reposições direto no seu e-mail.');
    expect(`${t.titulo} ${t.frase}`).not.toMatch(/%/);
  });
});
