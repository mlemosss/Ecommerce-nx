import { ExecutionContext, HttpException } from '@nestjs/common';
import { LimitePorIp } from './limite-por-ip.guard';
import { ipDoCliente } from './ip-do-cliente';

function contexto(request: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

function pedidoDe(ip: string, cabecalho = 'x-forwarded-for') {
  return { headers: { [cabecalho]: ip } };
}

describe('ipDoCliente', () => {
  /**
   * O detalhe que inverte o sentido do limite. A API roda atrás da borda da
   * Vercel sem `trust proxy`, então `req.ip` é o endereço DA BORDA — igual para
   * todo visitante. Contar por ele faria um balde único para a loja inteira: a
   * sexta cliente a tentar o checkout levaria 429 por causa das cinco
   * anteriores, enquanto quem ataca, com um IP só, não se incomodaria.
   */
  it('pega o primeiro endereço do x-forwarded-for, não o do proxy', () => {
    const req = {
      ip: '10.0.0.1', // o proxy
      headers: { 'x-forwarded-for': '203.0.113.7, 10.0.0.1, 10.0.0.2' },
    };

    expect(ipDoCliente(req)).toBe('203.0.113.7');
  });

  it('aceita o cabeçalho repetido como array', () => {
    expect(ipDoCliente({ headers: { 'x-forwarded-for': ['203.0.113.7', '10.0.0.1'] } })).toBe(
      '203.0.113.7'
    );
  });

  it('cai no x-real-ip quando não há x-forwarded-for', () => {
    expect(ipDoCliente({ headers: { 'x-real-ip': '203.0.113.9' } })).toBe('203.0.113.9');
  });

  it('usa o req.ip fora da Vercel', () => {
    expect(ipDoCliente({ ip: '127.0.0.1', headers: {} })).toBe('127.0.0.1');
  });

  it('nunca devolve vazio', () => {
    expect(ipDoCliente({})).toBe('desconhecido');
  });
});

describe('LimitePorIp', () => {
  const opcoes = {
    max: 3,
    janelaMs: 10 * 60 * 1000,
    mensagem: 'Espere {minutos} minuto(s).',
  };

  it('deixa passar até o limite e barra a partir dele', () => {
    const guard = new (LimitePorIp(opcoes))();
    const ctx = contexto(pedidoDe('203.0.113.7'));

    expect(guard.canActivate(ctx)).toBe(true);
    expect(guard.canActivate(ctx)).toBe(true);
    expect(guard.canActivate(ctx)).toBe(true);
    expect(() => guard.canActivate(ctx)).toThrow(HttpException);
  });

  it('responde 429, e não 500', () => {
    const guard = new (LimitePorIp({ ...opcoes, max: 1 }))();
    const ctx = contexto(pedidoDe('203.0.113.7'));
    guard.canActivate(ctx);

    try {
      guard.canActivate(ctx);
      throw new Error('devia ter barrado');
    } catch (erro) {
      expect((erro as HttpException).getStatus()).toBe(429);
      // A mensagem chega até a tela da loja: fala de minutos, não de janela.
      expect((erro as HttpException).message).toBe('Espere 10 minuto(s).');
    }
  });

  it('conta por IP: uma cliente no limite não barra a outra', () => {
    const guard = new (LimitePorIp({ ...opcoes, max: 1 }))();
    guard.canActivate(contexto(pedidoDe('203.0.113.7')));

    expect(() => guard.canActivate(contexto(pedidoDe('203.0.113.7')))).toThrow();
    // Outra pessoa, outro balde.
    expect(guard.canActivate(contexto(pedidoDe('198.51.100.4')))).toBe(true);
  });

  it('libera quando a janela expira', () => {
    jest.useFakeTimers({ now: new Date('2026-11-28T12:00:00.000Z') });
    const guard = new (LimitePorIp({ ...opcoes, max: 1 }))();
    const ctx = contexto(pedidoDe('203.0.113.7'));

    guard.canActivate(ctx);
    expect(() => guard.canActivate(ctx)).toThrow();

    jest.setSystemTime(new Date('2026-11-28T12:10:01.000Z'));
    expect(guard.canActivate(ctx)).toBe(true);

    jest.useRealTimers();
  });

  it('não guarda janela expirada de ninguém', () => {
    jest.useFakeTimers({ now: new Date('2026-11-28T12:00:00.000Z') });
    const Guarda = LimitePorIp({ ...opcoes, max: 1 });
    const guard = new Guarda() as unknown as { janelas: Map<string, unknown> } & {
      canActivate(c: ExecutionContext): boolean;
    };

    // Mil IPs diferentes passam uma vez cada.
    for (let i = 0; i < 1000; i++) {
      guard.canActivate(contexto(pedidoDe(`198.51.100.${i}`)));
    }
    expect(guard.janelas.size).toBe(1000);

    // Passada a janela, a próxima chamada limpa o que venceu — senão o mapa
    // cresce pela vida inteira da instância.
    jest.setSystemTime(new Date('2026-11-28T12:10:01.000Z'));
    guard.canActivate(contexto(pedidoDe('203.0.113.7')));
    expect(guard.janelas.size).toBe(1);

    jest.useRealTimers();
  });

  it('cada rota tem o seu balde: estourar numa não fecha a outra', () => {
    const pedidos = new (LimitePorIp({ ...opcoes, max: 1 }))();
    const avisos = new (LimitePorIp({ ...opcoes, max: 1 }))();
    const ctx = contexto(pedidoDe('203.0.113.7'));

    pedidos.canActivate(ctx);
    expect(() => pedidos.canActivate(ctx)).toThrow();
    // Mesma pessoa, outra rota: o pedido estourado não a impede de pedir aviso
    // de reposição.
    expect(avisos.canActivate(ctx)).toBe(true);
  });
});
