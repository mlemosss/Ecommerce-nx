import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';

const SITEVERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const PRAZO_MS = 4000;

/**
 * Erros que dizem "o problema é da loja ou da Cloudflare", e não "este visitante
 * não passou". Chave secreta errada está aqui de propósito: tratá-la como
 * visitante reprovado fecharia o cartão para todo mundo, em silêncio.
 */
const FALHA_NOSSA = new Set(['missing-input-secret', 'invalid-input-secret', 'internal-error']);

export type ResultadoDoCaptcha = 'ok' | 'invalido' | 'indisponivel';

/**
 * Verificação anti-robô (Cloudflare Turnstile).
 *
 * Só existe com as DUAS chaves definidas. A do site é pública e a loja a recebe
 * da API: se cada lado tivesse a sua variável, ligar só a secreta exigiria uma
 * verificação que a página não mostra, e nenhum cartão passaria.
 */
@Injectable()
export class TurnstileService {
  private readonly logger = new Logger(TurnstileService.name);

  chaveDoSite(): string | null {
    const site = process.env.TURNSTILE_SITE_KEY?.trim();
    return site && process.env.TURNSTILE_SECRET_KEY?.trim() ? site : null;
  }

  async conferir(token: string | undefined): Promise<ResultadoDoCaptcha> {
    if (!token) return 'invalido';

    // A mesma chave de idempotência nas duas chamadas: o token vale uma vez só, e
    // sem ela a segunda tentativa leria "já usado".
    const idempotencia = randomUUID();
    for (let tentativa = 1; tentativa <= 2; tentativa++) {
      try {
        const res = await fetch(SITEVERIFY, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            secret: process.env.TURNSTILE_SECRET_KEY?.trim(),
            response: token,
            idempotency_key: idempotencia,
          }),
          signal: AbortSignal.timeout(PRAZO_MS),
        });
        const corpo = (await res.json()) as {
          success?: boolean;
          'error-codes'?: string[];
        };
        if (corpo.success === true) return 'ok';

        const erros = corpo['error-codes'] ?? [];
        // Sem código nenhum e com status de erro: a resposta não é do verificador.
        const falhaNossa = erros.some((e) => FALHA_NOSSA.has(e)) || (erros.length === 0 && !res.ok);
        if (!falhaNossa) return 'invalido';
        this.logger.error(`Turnstile não conseguiu verificar: ${erros.join(', ') || res.status}`);
      } catch (err) {
        this.logger.error(`Turnstile sem resposta: ${err}`);
      }
    }
    return 'indisponivel';
  }
}
