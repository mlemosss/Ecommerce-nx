import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Type,
} from '@nestjs/common';
import { ipDoCliente } from './ip-do-cliente';

interface Janela {
  contagem: number;
  expiraEm: number;
}

export interface LimiteOpcoes {
  /** Quantas chamadas um mesmo IP pode fazer dentro da janela. */
  max: number;
  /** O tamanho da janela, em milissegundos. */
  janelaMs: number;
  /**
   * O que a pessoa lê quando estoura. Chega até a tela da loja, então fala de
   * gente e não de requisição por segundo. `{minutos}` é substituído pelo que
   * falta da janela.
   */
  mensagem: string;
}

/**
 * Um limite de chamadas por IP para uma rota pública de escrita.
 *
 * As rotas que a loja chama sem login — criar pedido, pedir aviso de reposição,
 * criar conta, contar visita — aceitavam qualquer volume. Dá para encher a
 * tabela de pedidos, disparar e-mail de aviso em massa a partir da loja (o
 * remetente é o domínio dela, e isso queima a reputação de envio), criar contas
 * sem fim e inflar o contador que a lojista usa para decidir orçamento de
 * anúncio.
 *
 * É o mesmo desenho do `LoginThrottleGuard`, que já existia e já acertava a
 * parte difícil (o IP atrás do proxy). Aqui ele virou configurável, para as
 * outras rotas não precisarem de uma cópia cada. O de login continua separado
 * porque a chave dele é IP + e-mail, não IP só.
 *
 * **Ressalva honesta, a mesma de lá:** a contagem vive na memória da instância.
 * Em serverless há várias instâncias e elas reiniciam, então o limite real é
 * por instância, não global. Isso encarece muito o abuso casual sem torná-lo
 * impossível; limite de verdade exigiria contador compartilhado (banco, Redis)
 * ou o firewall da própria Vercel, que conta na borda, antes da função.
 *
 * Cada chamada de `LimitePorIp` devolve uma CLASSE nova, e o Nest cria uma
 * instância por classe — então cada rota tem o seu próprio mapa de contagem, e
 * um limite não consome o do outro.
 */
export function LimitePorIp(opcoes: LimiteOpcoes): Type<CanActivate> {
  @Injectable()
  class GuardaDeLimite implements CanActivate {
    private readonly janelas = new Map<string, Janela>();

    canActivate(context: ExecutionContext): boolean {
      const request = context.switchToHttp().getRequest();
      const chave = ipDoCliente(request);
      const agora = Date.now();

      const atual = this.janelas.get(chave);

      if (!atual || atual.expiraEm <= agora) {
        this.janelas.set(chave, { contagem: 1, expiraEm: agora + opcoes.janelaMs });
        this.limparExpiradas(agora);
        return true;
      }

      if (atual.contagem >= opcoes.max) {
        const minutos = Math.max(1, Math.ceil((atual.expiraEm - agora) / 60_000));
        throw new HttpException(
          opcoes.mensagem.replace('{minutos}', String(minutos)),
          HttpStatus.TOO_MANY_REQUESTS
        );
      }

      atual.contagem += 1;
      return true;
    }

    /** Impede o mapa de crescer sem limite ao longo da vida da instância. */
    private limparExpiradas(agora: number): void {
      for (const [chave, janela] of this.janelas) {
        if (janela.expiraEm <= agora) this.janelas.delete(chave);
      }
    }
  }

  return GuardaDeLimite;
}
