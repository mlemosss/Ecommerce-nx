import { SettingsController } from './settings.controller';

const LINHA = {
  id: 'singleton',
  storeName: 'NO EXCUSE',
  valueProps: [],
  winbackCouponCode: 'VOLTEI5',
  winbackCouponPercent: 5,
  stockAlertCouponCode: 'COMPRE10',
  stockAlertCouponPercent: 10,
  welcomeCouponCode: 'BEMVINDA10',
  welcomeCouponPercent: 10,
};

function montar() {
  const service = {
    get: jest.fn(async () => ({ ...LINHA })),
    update: jest.fn(async () => ({ ...LINHA })),
  };
  return { controller: new SettingsController(service as never), service };
}

describe('GET /settings (público)', () => {
  it('não entrega os códigos de cupom: quem pega o código sem se cadastrar leva o desconto', async () => {
    const r = (await montar().controller.get()) as Record<string, unknown>;
    expect(r).not.toHaveProperty('welcomeCouponCode');
    expect(r).not.toHaveProperty('winbackCouponCode');
    expect(r).not.toHaveProperty('stockAlertCouponCode');
    expect(r.storeName).toBe('NO EXCUSE');
    expect(r.welcomeCouponPercent).toBe(10);
  });

  it('PATCH (admin) continua devolvendo tudo', async () => {
    const r = (await montar().controller.update({} as never)) as Record<string, unknown>;
    expect(r.welcomeCouponCode).toBe('BEMVINDA10');
  });
});
