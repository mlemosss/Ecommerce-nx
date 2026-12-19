import { getConsent } from './cookie-consent';

const CHAVE = 'no-excuse:atribuicao';
/** O canal de entrada desta aba. Some ao fechar a aba, como a sessão do contador. */
const CHAVE_CANAL_DA_SESSAO = 'no-excuse:canal-da-sessao';

/**
 * Por quanto tempo um clique continua respondendo pela venda.
 *
 * Trinta dias é a janela que o Meta e o Google usam para clique, então usar a
 * mesma torna os números comparáveis — quando o painel deles disser cinco
 * vendas e o nosso disser três, a diferença é de atribuição, não de calendário.
 */
const JANELA_EM_DIAS = 30;

export interface Atribuicao {
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  gclid?: string;
  referrer?: string;
  landingPage?: string;
  /** Quando este clique foi registrado, para a janela expirar sozinha. */
  em?: string;
}

/** Corta o que for longo demais para ser rótulo de campanha — é lixo ou ataque. */
function limpar(valor: string | null): string | undefined {
  const v = valor?.trim();
  if (!v || v.length > 200) return undefined;
  return v;
}

/**
 * Guarda de onde a pessoa veio, na primeira página da visita.
 *
 * **Último clique de campanha vence.** Se ela chegou pelo Instagram na semana
 * passada e hoje voltou por um anúncio do Google, a venda é do Google — foi ele
 * que a trouxe de volta. Visita direta não sobrescreve nada: quem digita o
 * endereço não "descobriu" a loja de novo, só voltou.
 *
 * O `gclid` só é guardado com consentimento, pela mesma regra do `_fbc`: ele
 * identifica a pessoa, e não a campanha. Os `utm_*` continuam sempre — eles
 * descrevem o link, não quem clicou.
 */
export function registrarOrigem(): void {
  if (typeof window === 'undefined') return;

  try {
    const params = new URLSearchParams(window.location.search);
    const consentiu = getConsent() === 'accepted';

    const nova: Atribuicao = {
      utmSource: limpar(params.get('utm_source')),
      utmMedium: limpar(params.get('utm_medium')),
      utmCampaign: limpar(params.get('utm_campaign')),
      utmContent: limpar(params.get('utm_content')),
      utmTerm: limpar(params.get('utm_term')),
      gclid: consentiu ? limpar(params.get('gclid')) : undefined,
    };

    const externo = dominioDeOrigem();

    // O canal DESTA visita, decidido na primeira página da aba e só por ela.
    // A origem guardada por 30 dias (abaixo) é para a venda; usada para contar
    // visitas, ela creditava ao anúncio toda volta direta do mês inteiro.
    try {
      if (!window.sessionStorage.getItem(CHAVE_CANAL_DA_SESSAO)) {
        window.sessionStorage.setItem(CHAVE_CANAL_DA_SESSAO, classificar({ ...nova, referrer: externo }));
      }
    } catch {
      // Sem sessionStorage a visita conta como Direto; a venda não é afetada.
    }

    const temCampanha = Boolean(nova.utmSource || nova.utmCampaign || nova.gclid);
    if (!temCampanha) {
      // Sem campanha na URL: registra a origem só se ainda não houver nenhuma.
      // O referrer de uma visita direta não pode apagar o anúncio que trouxe a
      // pessoa ontem.
      if (lerOrigem()) return;
    }

    window.localStorage.setItem(
      CHAVE,
      JSON.stringify({
        ...nova,
        referrer: externo,
        landingPage: window.location.pathname,
        em: new Date().toISOString(),
      })
    );
  } catch {
    // Armazenamento bloqueado: a loja funciona igual, só sem saber a origem.
  }
}

/**
 * Só o domínio de onde ela veio, nunca o endereço inteiro.
 *
 * O referrer completo carrega a query string do outro site, e ali cabe
 * qualquer coisa — um e-mail num link de newsletter, um token, o termo que
 * alguém digitou. Nada disso é da conta da loja, e guardar por descuido é
 * como um vazamento começa.
 *
 * Para o que a atribuição precisa saber — se veio do Instagram, do Google
 * ou de fora — o domínio basta.
 */
function dominioDeOrigem(): string | undefined {
  const referrer = document.referrer;
  if (!referrer || referrer.startsWith(window.location.origin)) return undefined;
  try {
    return new URL(referrer).hostname.replace(/^www\./, '') || undefined;
  } catch {
    return undefined;
  }
}

/** A origem guardada, se ainda estiver dentro da janela. */
export function lerOrigem(): Atribuicao | null {
  if (typeof window === 'undefined') return null;

  try {
    const guardado = window.localStorage.getItem(CHAVE);
    if (!guardado) return null;

    const dados = JSON.parse(guardado) as Atribuicao;
    if (!dados.em) return dados;

    const idadeEmDias = (Date.now() - new Date(dados.em).getTime()) / (1000 * 60 * 60 * 24);
    if (idadeEmDias > JANELA_EM_DIAS) {
      window.localStorage.removeItem(CHAVE);
      return null;
    }

    return dados;
  } catch {
    return null;
  }
}

/** O que vai junto com o pedido. Sem o carimbo de tempo, que é só interno. */
export function origemDoPedido(): Omit<Atribuicao, 'em'> {
  const { em: _ignorado, ...resto } = lerOrigem() ?? {};
  return resto;
}

/**
 * Em qual canal esta visita entra: o de como ELA chegou, decidido na primeira
 * página da aba por `registrarOrigem`. Quem voltou digitando o endereço é
 * Direto, mesmo que tenha clicado num anúncio na semana passada — a venda
 * dela, essa sim, continua com o anúncio (`origemDoPedido`).
 */
export function canalDaVisita(): string {
  try {
    return window.sessionStorage.getItem(CHAVE_CANAL_DA_SESSAO) ?? 'Direto';
  } catch {
    return 'Direto';
  }
}

/**
 * O canal de uma origem. O mesmo critério do servidor (`classificarCanal` na
 * API), para os dois números baterem — mudou um, muda o outro.
 *
 * Pago antes de orgânico, sempre: quem chega por anúncio do Instagram traz o
 * referrer do Instagram junto, e classificar pelo referrer creditaria ao
 * orgânico uma visita que foi paga.
 */
export function classificar(origem: Omit<Atribuicao, 'em'>): string {
  const fonte = (origem.utmSource ?? '').toLowerCase();
  const meio = (origem.utmMedium ?? '').toLowerCase();
  const pago = /cpc|ppc|paid|ads|anuncio|anúncio/.test(meio);
  // `ig` e `fb` só como palavra: solto, "ig" casava com "bigcommerce".
  const ehInstagram = /instagram|(^|[^a-z])ig([^a-z]|$)/.test(fonte);
  const ehFacebook = /facebook|(^|[^a-z])fb([^a-z]|$)/.test(fonte);

  if (origem.gclid) return 'Google Ads';
  // Sem medium, só é anúncio se tiver campanha: o Instagram cola `utm_source`
  // sozinho em link compartilhado (`ig_web_copy_link`).
  if ((ehInstagram || ehFacebook || fonte === 'meta') && (pago || (!meio && origem.utmCampaign))) {
    return 'Meta Ads';
  }
  if (fonte === 'google' && pago) return 'Google Ads';

  if (fonte) {
    // Igual ao servidor (`classificarCanal`): dentro do `if (fonte)`, depois de
    // gclid e anúncio do Meta, para pago continuar vencendo.
    if (fonte === 'mala') return 'Mala (QR)';
    if (ehInstagram) return 'Instagram';
    if (ehFacebook) return 'Facebook';
    if (fonte === 'google') return 'Google';
    return 'Outros';
  }

  if (origem.referrer) {
    // Já é só o domínio: guardar o endereço inteiro carregaria a query string
    // de outro site, e ali cabe e-mail, token e o que mais tiverem colado.
    const host = origem.referrer.toLowerCase();
    if (/instagram\./.test(host)) return 'Instagram';
    if (/facebook\.|fb\./.test(host)) return 'Facebook';
    if (/google\./.test(host)) return 'Google';
    if (host) return 'Outros';
  }

  return 'Direto';
}
