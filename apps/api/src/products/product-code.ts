import { BadRequestException } from '@nestjs/common';

const FORMATO = /^[A-Z0-9-]{1,20}$/;

/**
 * O código que vai na etiqueta da peça (ex.: NX-014).
 *
 * Grava sempre na mesma forma — maiúsculas, espaço virando hífen — porque o
 * índice único do banco compara texto: sem isto, `nx-014` e `NX-014` seriam
 * dois produtos "diferentes" com o mesmo código impresso.
 *
 * Vazio quer dizer "sem código" (e é como se apaga um).
 */
export function parseProductCode(bruto: string | null | undefined): string | null {
  const texto = (bruto ?? '').trim().toUpperCase().replace(/\s+/g, '-');
  if (!texto) return null;
  if (!FORMATO.test(texto)) {
    throw new BadRequestException(
      'Código inválido: use só letras, números e hífen, até 20 caracteres (ex.: NX-014).'
    );
  }
  return texto;
}
