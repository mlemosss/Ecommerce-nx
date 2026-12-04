import { CustomerAuthService } from './customer-auth.service';

/**
 * O cadastro novo criava a conta com senha na hora, sem confirmar o e-mail.
 * Como as compras futuras com aquele e-mail são ligadas à conta, quem se
 * cadastrasse antes com o e-mail de outra pessoa passava a ver os pedidos
 * dela: endereço, CPF, Pix. Agora a senha só vale depois do link no e-mail.
 */
function montar(existente: Record<string, unknown> | null = null) {
  const prisma = {
    customer: {
      findUnique: jest.fn(async () => existente),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'c-novo', ...data })),
      update: jest.fn(async () => ({})),
    },
  };
  const email = { sendPasswordSetup: jest.fn(async () => undefined) };
  const jwt = { sign: jest.fn(() => 'jwt') };
  const service = new CustomerAuthService(prisma as never, jwt as never, email as never, {} as never, {} as never);
  return { service, prisma, email, jwt };
}

describe('cadastro de cliente', () => {
  it('e-mail novo: cria sem senha, manda o link e não entrega login', async () => {
    const t = montar(null);
    const r = await t.service.register({ name: 'Ana', email: 'ana@exemplo.com', password: 'segredo123', phone: '11999999999' } as never);

    const { data } = (t.prisma.customer.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0];
    expect(data.passwordHash).toBeUndefined();
    expect(t.email.sendPasswordSetup).toHaveBeenCalledWith(expect.objectContaining({ email: 'ana@exemplo.com' }));
    expect(r).toEqual(expect.objectContaining({ pendingEmailConfirmation: true }));
    expect(t.jwt.sign).not.toHaveBeenCalled();
  });

  it('e-mail que já tem conta com senha: continua recusando', async () => {
    const t = montar({ id: 'c1', email: 'ana@exemplo.com', name: 'Ana', passwordHash: 'x' });
    await expect(
      t.service.register({ name: 'Ana', email: 'ana@exemplo.com', password: 'segredo123' } as never)
    ).rejects.toThrow();
  });
});

describe('esqueci a senha', () => {
  it('conta existente: manda o link', async () => {
    const t = montar({ id: 'c1', email: 'ana@exemplo.com', name: 'Ana', passwordHash: 'x' });
    const r = await t.service.forgotPassword({ email: 'ana@exemplo.com' });
    expect(t.email.sendPasswordSetup).toHaveBeenCalledWith(expect.objectContaining({ email: 'ana@exemplo.com' }));
    expect(r.message).toMatch(/Se existir/);
  });

  it('e-mail desconhecido: mesma resposta, nada enviado (não revela quem é cliente)', async () => {
    const t = montar(null);
    const r = await t.service.forgotPassword({ email: 'ninguem@exemplo.com' });
    expect(t.email.sendPasswordSetup).not.toHaveBeenCalled();
    expect(r.message).toMatch(/Se existir/);
  });
});
