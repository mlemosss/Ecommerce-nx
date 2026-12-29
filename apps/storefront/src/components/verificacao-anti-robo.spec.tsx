import { act, render, screen, waitFor } from '@testing-library/react';
import { VerificacaoAntiRobo } from './verificacao-anti-robo';

type Opcoes = Record<string, (valor?: string) => void>;

describe('VerificacaoAntiRobo', () => {
  afterEach(() => {
    delete window.turnstile;
    document.head.innerHTML = '';
  });

  it('entrega a prova, retira quando vence e limpa ao sair', async () => {
    let opcoes: Opcoes = {};
    const remove = jest.fn();
    window.turnstile = {
      render: (_onde, o) => {
        opcoes = o as Opcoes;
        return 'w1';
      },
      remove,
    };
    const onProva = jest.fn();
    const { unmount } = render(<VerificacaoAntiRobo siteKey="chave" onProva={onProva} />);
    await waitFor(() => expect(opcoes.callback).toBeDefined());

    act(() => opcoes.callback('prova'));
    expect(onProva).toHaveBeenLastCalledWith('prova');
    act(() => opcoes['expired-callback']());
    expect(onProva).toHaveBeenLastCalledWith(null);

    unmount();
    expect(remove).toHaveBeenCalledWith('w1');
  });

  it('script bloqueado: explica e aponta o Pix', async () => {
    render(<VerificacaoAntiRobo siteKey="chave" onProva={jest.fn()} />);
    const script = document.head.querySelector('script') as HTMLScriptElement;
    expect(script.src).toContain('challenges.cloudflare.com');
    act(() => {
      script.onerror?.(new Event('error'));
    });
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('escolha Pix'));
  });
});
