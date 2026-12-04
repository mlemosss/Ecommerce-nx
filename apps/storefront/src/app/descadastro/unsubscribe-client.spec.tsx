import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { UnsubscribeClient } from './unsubscribe-client';

let mockParams = new URLSearchParams();
jest.mock('next/navigation', () => ({ useSearchParams: () => mockParams }));

function resposta(ok: boolean, corpo: unknown = {}, status = ok ? 200 : 500) {
  return { ok, status, json: async () => corpo } as Response;
}

const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock as never;
});

describe('descadastro da newsletter (?t=)', () => {
  beforeEach(() => {
    mockParams = new URLSearchParams('t=tk1');
  });

  it('abrir a página não tira ninguém da lista: espera o clique em "Sair da lista"', () => {
    render(<UnsubscribeClient />);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Sair da lista' })).toBeTruthy();
  });

  it('o clique tira da lista pelo token', async () => {
    fetchMock.mockResolvedValueOnce(resposta(true, { email: 'ana@exemplo.com' }));
    render(<UnsubscribeClient />);
    fireEvent.click(screen.getByRole('button', { name: 'Sair da lista' }));
    await waitFor(() => expect(screen.getByText('ana@exemplo.com')).toBeTruthy());
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toMatch(/\/newsletter\/descadastro$/);
    expect(JSON.parse(init.body)).toEqual({ token: 'tk1' });
  });

  it('"Voltar para a lista" usa o token, não o e-mail', async () => {
    fetchMock
      .mockResolvedValueOnce(resposta(true, { email: 'ana@exemplo.com' }))
      .mockResolvedValueOnce(resposta(true, { ok: true }));
    render(<UnsubscribeClient />);
    fireEvent.click(screen.getByRole('button', { name: 'Sair da lista' }));
    fireEvent.click(await screen.findByRole('button', { name: /Voltar para a lista/ }));
    await waitFor(() => expect(screen.getByText('Que bom, você voltou')).toBeTruthy());
    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toMatch(/\/newsletter\/voltar$/);
    expect(JSON.parse(init.body)).toEqual({ token: 'tk1' });
  });

  it('"Voltar para a lista" que falha mostra o erro, em vez de parecer botão morto', async () => {
    fetchMock
      .mockResolvedValueOnce(resposta(true, { email: 'ana@exemplo.com' }))
      .mockResolvedValueOnce(resposta(false, { message: 'Muitas tentativas. Espere 3 minuto(s).' }, 429));
    render(<UnsubscribeClient />);
    fireEvent.click(screen.getByRole('button', { name: 'Sair da lista' }));
    fireEvent.click(await screen.findByRole('button', { name: /Voltar para a lista/ }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Muitas tentativas'));
    expect(screen.queryByText('Que bom, você voltou')).toBeNull();
  });
});

describe('descadastro do lembrete de carrinho (?c=)', () => {
  it('continua acontecendo ao abrir a página', async () => {
    mockParams = new URLSearchParams('c=cart1');
    fetchMock.mockResolvedValueOnce(resposta(true));
    render(<UnsubscribeClient />);
    await waitFor(() => expect(screen.getByText(/Apagamos seu e-mail dos lembretes de carrinho/)).toBeTruthy());
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/abandoned-cart\/cart1\/unsubscribe$/);
  });
});
