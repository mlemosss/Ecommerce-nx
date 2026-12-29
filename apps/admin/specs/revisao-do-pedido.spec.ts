import { readFileSync } from 'fs';
import { join } from 'path';
import { motivosDaRevisao, precisaDeRevisao } from '../src/lib/revisao-do-pedido';

// Lido como texto: importar a API daqui criaria dependência entre os dois projetos.
const MOTIVOS_DA_API = [
  ...readFileSync(join(__dirname, '../../api/src/checkout-protecao/motivos.ts'), 'utf8').matchAll(
    /^ {2}([a-z0-9_]+):/gm
  ),
].map((achado) => achado[1]);

describe('revisão do pedido no painel', () => {
  it('só o pago e pendente pede revisão', () => {
    expect(precisaDeRevisao({ reviewStatus: 'pendente', status: 'pago' })).toBe(true);
    expect(precisaDeRevisao({ reviewStatus: 'pendente', status: 'cancelado' })).toBe(false);
    expect(precisaDeRevisao({ reviewStatus: 'pendente', status: 'aguardando_pagamento' })).toBe(
      false
    );
    expect(precisaDeRevisao({ reviewStatus: 'aprovado', status: 'pago' })).toBe(false);
    expect(precisaDeRevisao({ status: 'pago' })).toBe(false);
  });

  it('explica em português todo motivo que a API grava', () => {
    expect(MOTIVOS_DA_API).toContain('recusas_recentes');
    for (const motivo of MOTIVOS_DA_API) {
      expect(motivosDaRevisao({ reviewReasons: [motivo] })[0]).not.toBe(motivo);
    }
  });

  it('motivo desconhecido aparece em vez de sumir', () => {
    expect(motivosDaRevisao({ reviewReasons: ['novo_motivo'] })).toEqual(['novo_motivo']);
    expect(motivosDaRevisao({})).toEqual([]);
  });
});
