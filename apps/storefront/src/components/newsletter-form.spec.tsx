import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { NewsletterForm } from './newsletter-form';
import { subscribeNewsletter } from '../lib/api';

jest.mock('../lib/api', () => ({ subscribeNewsletter: jest.fn() }));
const inscrever = subscribeNewsletter as jest.Mock;

function preencherEEnviar() {
  fireEvent.change(screen.getByLabelText('Seu melhor e-mail'), { target: { value: 'ana@exemplo.com' } });
  fireEvent.submit(screen.getByRole('button').closest('form') as HTMLFormElement);
}

describe('NewsletterForm', () => {
  it('mostra a frase de consentimento', () => {
    render(<NewsletterForm comDesconto />);
    expect(screen.getByText(/Ao se cadastrar você aceita receber novidades/)).toBeTruthy();
  });

  it('"Prontinho!" só depois de a API confirmar', async () => {
    inscrever.mockResolvedValueOnce({ ok: true, message: '' });
    render(<NewsletterForm comDesconto />);
    preencherEEnviar();
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Prontinho!'));
    expect(inscrever).toHaveBeenCalledWith('ana@exemplo.com');
  });

  it('falha mostra o erro e mantém o formulário', async () => {
    inscrever.mockResolvedValueOnce({ ok: false, message: 'Muitos cadastros seguidos.' });
    render(<NewsletterForm comDesconto />);
    preencherEEnviar();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Muitos cadastros seguidos.'));
    expect(screen.queryByText(/Prontinho!/)).toBeNull();
  });

  it('sem cupom, o botão não promete desconto', () => {
    render(<NewsletterForm comDesconto={false} />);
    expect(screen.getByRole('button').textContent).toBe('Quero receber');
  });
});
