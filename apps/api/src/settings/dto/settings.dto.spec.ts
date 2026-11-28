import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdateSettingsDto } from './settings.dto';

/**
 * Os IDs de rastreio são colados dentro de um `<script>` inline em toda página
 * da loja. Um apóstrofo no meio do valor fecha a string e o que vem depois é
 * JavaScript executando no navegador da cliente, no mesmo domínio do checkout —
 * com acesso ao carrinho, à sessão e ao formulário de pagamento.
 *
 * Chegar aqui exige login de admin, então não é buraco aberto para a internet.
 * Mas "só o admin consegue" é a mesma garantia que protegia a senha que vazou
 * no repositório público.
 */
async function validar(campo: string, valor: string) {
  const dto = plainToInstance(UpdateSettingsDto, { [campo]: valor });
  const erros = await validate(dto);
  return erros.map((e) => e.property);
}

const VALIDOS: Record<string, string> = {
  gtmId: 'GTM-ABC1234',
  metaPixelId: '1234567890123456',
  googleAdsId: 'AW-1234567890',
  clarityProjectId: 'abc123def4',
  googleAdsConversionLabel: 'aBc-dEf_123',
  googleSiteVerification: 'abcDEF123456789_-xyzABC',
};

describe('UpdateSettingsDto — IDs de rastreio', () => {
  for (const [campo, valor] of Object.entries(VALIDOS)) {
    it(`aceita ${campo} no formato do provedor`, async () => {
      expect(await validar(campo, valor)).toEqual([]);
    });
  }

  // O payload que vira XSS: fecha a string do script e abre a sua.
  const QUEBRA_DO_SCRIPT = "GTM-X');alert(document.cookie);('";

  it('recusa valor que fecha a string do script inline', async () => {
    expect(await validar('gtmId', QUEBRA_DO_SCRIPT)).toEqual(['gtmId']);
  });

  it('recusa tag de script colada no lugar do ID', async () => {
    expect(await validar('metaPixelId', '</script><script>alert(1)</script>')).toEqual([
      'metaPixelId',
    ]);
  });

  it.each([
    ['gtmId', 'gtm-abc1234', 'minúsculas não são formato de container'],
    ['gtmId', 'GTM ABC1234', 'espaço no meio'],
    ['metaPixelId', '12345', 'curto demais para um pixel'],
    ['metaPixelId', '1234567890123456 ', 'espaço colado junto'],
    ['googleAdsId', '1234567890', 'sem o prefixo AW-'],
    ['googleAdsId', 'AW-abc', 'AW- com letras'],
    ['clarityProjectId', 'ABC123', 'Clarity usa minúsculas'],
    ['googleAdsConversionLabel', 'AW-123/abc', 'o rótulo vai sozinho, sem AW- nem barra'],
    ['googleSiteVerification', '<meta name="google-site-verification" content="x" />', 'a tag inteira colada'],
  ])('recusa %s = %p (%s)', async (campo, valor) => {
    expect(await validar(campo, valor)).toEqual([campo]);
  });

  it('deixa passar o payload vazio — todo campo é opcional', async () => {
    const dto = plainToInstance(UpdateSettingsDto, {});
    expect(await validate(dto)).toEqual([]);
  });
});
