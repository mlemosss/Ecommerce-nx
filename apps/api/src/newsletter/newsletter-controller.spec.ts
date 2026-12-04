import { NotFoundException } from '@nestjs/common';
import { NewsletterController } from './newsletter.controller';

function montar() {
  const service = {
    unsubscribe: jest.fn(async () => ({ email: 'ana@exemplo.com' })),
    voltarPorToken: jest.fn(async () => ({ ok: true })),
  };
  return { controller: new NewsletterController(service as never), service };
}

describe('NewsletterController', () => {
  it('voltar para a lista é pelo token, não pelo e-mail', async () => {
    const t = montar();
    await expect(t.controller.voltar({ token: 'tk1' })).resolves.toEqual({ ok: true });
    expect(t.service.voltarPorToken).toHaveBeenCalledWith('tk1');
  });

  it('descadastro de um clique (POST do Gmail/Yahoo): tira da lista pelo token da URL', async () => {
    const t = montar();
    await expect(t.controller.umClique('tk1')).resolves.toEqual({ ok: true });
    expect(t.service.unsubscribe).toHaveBeenCalledWith('tk1');
  });

  it('um clique sem token, ou com token absurdo: 404 sem tocar no banco', async () => {
    const t = montar();
    await expect(t.controller.umClique('')).rejects.toBeInstanceOf(NotFoundException);
    await expect(t.controller.umClique('x'.repeat(101))).rejects.toBeInstanceOf(NotFoundException);
    expect(t.service.unsubscribe).not.toHaveBeenCalled();
  });

  it('abrir o link de um clique no navegador (GET) só leva à página, sem tirar da lista', () => {
    process.env.STOREFRONT_URL = 'https://www.noexcusenx.com.br/';
    const t = montar();
    expect(t.controller.umCliqueNoNavegador('tk 1')).toEqual({
      url: 'https://www.noexcusenx.com.br/descadastro?t=tk%201',
    });
    expect(t.service.unsubscribe).not.toHaveBeenCalled();
  });
});
