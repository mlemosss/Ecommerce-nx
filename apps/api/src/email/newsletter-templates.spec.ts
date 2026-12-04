import {
  newsletterBoasVindasTemplate,
  newsletterMaisPedidasTemplate,
  newsletterQuemSomosTemplate,
} from './email-templates';

const URL = 'https://www.noexcusenx.com.br';
const SAIR = `${URL}/descadastro?t=tok123`;
const CUPOM = { code: 'BEMVINDA10', percent: 10 };

describe('e-mails da newsletter', () => {
  it('D0 com cupom: assunto e código no corpo', () => {
    const t = newsletterBoasVindasTemplate('NO EXCUSE', URL, { cupom: CUPOM, descadastroUrl: SAIR });
    expect(t.subject).toBe('Seu cupom de 10% chegou');
    expect(t.html).toContain('BEMVINDA10');
  });

  it('D0 sem cupom: não promete desconto', () => {
    const t = newsletterBoasVindasTemplate('NO EXCUSE', URL, { cupom: null, descadastroUrl: SAIR });
    expect(t.subject).toBe('Bem-vinda à NO EXCUSE');
    expect(t.html).not.toMatch(/cupom|desconto/i);
  });

  it('todo e-mail tem o link de descadastro', () => {
    const d0 = newsletterBoasVindasTemplate('NO EXCUSE', URL, { cupom: null, descadastroUrl: SAIR });
    const d3 = newsletterQuemSomosTemplate('NO EXCUSE', URL, { cupom: null, descadastroUrl: SAIR, titulo: null, texto: null });
    const d7 = newsletterMaisPedidasTemplate('NO EXCUSE', URL, { cupom: null, descadastroUrl: SAIR, produtos: [] });
    for (const t of [d0, d3, d7]) expect(t.html).toContain(`href="${SAIR}"`);
  });

  it('D3 escapa o texto do Quem somos e mantém os parágrafos', () => {
    const t = newsletterQuemSomosTemplate('NO EXCUSE', URL, {
      cupom: null,
      descadastroUrl: SAIR,
      titulo: 'Prazer, Isa e Lay',
      texto: 'Primeiro <b>parágrafo</b>.\n\nSegundo.',
    });
    expect(t.html).toContain('Prazer, Isa e Lay');
    expect(t.html).toContain('Primeiro &lt;b&gt;parágrafo&lt;/b&gt;.');
    expect(t.html).toContain('Segundo.');
  });

  it('D3 traz a tabela de busto do top', () => {
    const t = newsletterQuemSomosTemplate('NO EXCUSE', URL, { cupom: null, descadastroUrl: SAIR, titulo: null, texto: null });
    for (const faixa of ['83–88', '89–94', '95–99', '100–105']) expect(t.html).toContain(faixa);
  });

  it('D7 lista as peças com link e preço, e nenhum e-mail diz que o cupom vence', () => {
    const t = newsletterMaisPedidasTemplate('NO EXCUSE', URL, {
      cupom: CUPOM,
      descadastroUrl: SAIR,
      produtos: [{ name: 'Legging Canelada Preta', slug: 'legging-canelada-preta', price: 189.9 }],
    });
    expect(t.html).toContain(`${URL}/produtos/legging-canelada-preta`);
    expect(t.html).toContain('R$ 189,90');
    expect(t.html).not.toMatch(/vence|expira|48h/i);
  });

  it('escapa nome de produto e código de cupom vindos de dado', () => {
    const t = newsletterMaisPedidasTemplate('NO EXCUSE', URL, {
      cupom: { code: 'A<b>', percent: 5 },
      descadastroUrl: SAIR,
      produtos: [{ name: '<script>x</script>', slug: 'a', price: 10 }],
    });
    expect(t.html).not.toContain('<script>x');
    expect(t.html).toContain('&lt;script&gt;');
    expect(t.html).not.toContain('A<b>');
  });
});
