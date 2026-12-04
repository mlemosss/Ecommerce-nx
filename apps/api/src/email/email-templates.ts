interface OrderItemLike {
  productName: string;
  size: string;
  color: string;
  quantity: number;
  unitPrice: number;
}

export interface OrderForEmail {
  orderNumber: string;
  /** Token do link de avaliação sem login. Nulo em pedido antigo. */
  reviewToken?: string | null;
  customerName: string;
  total: number;
  subtotal: number;
  shipping: number;
  /** Retirada em maos: o e-mail nao fala em entrega nem em rastreio. */
  pickup?: boolean;
  /** Cartao volta em ate 10 dias uteis; Pix volta em um. O aviso muda. */
  paymentMethod?: string;
  trackingCode?: string | null;
  items: OrderItemLike[];
}

export interface AbandonedCartForEmail {
  name?: string | null;
  itemsJson: string;
  total: number;
}

export interface EmailTemplate {
  subject: string;
  html: string;
}

function money(value: number): string {
  return `R$ ${value.toFixed(2).replace('.', ',')}`;
}

function firstName(fullName: string): string {
  // Nome vem de formulário público (checkout, carrinho): entra escapado.
  return escapeHtml(fullName.trim().split(/\s+/)[0] || fullName);
}

function itemsTable(items: OrderItemLike[]): string {
  const rows = items
    .map(
      (item) => `
        <tr>
          <td style="padding:10px 0;border-bottom:1px solid #eee;font-size:14px;color:#111;">
            ${escapeHtml(String(item.productName))}<br/>
            <span style="color:#777;font-size:12px;">${escapeHtml(String(item.color))} / ${escapeHtml(String(item.size))} · ${Number(item.quantity)}x</span>
          </td>
          <td style="padding:10px 0;border-bottom:1px solid #eee;font-size:14px;color:#111;text-align:right;">
            ${money(item.unitPrice * item.quantity)}
          </td>
        </tr>`
    )
    .join('');
  return `<table style="width:100%;border-collapse:collapse;margin-top:16px;">${rows}</table>`;
}

function layout(storeName: string, title: string, bodyHtml: string, storefrontUrl: string): string {
  return `
  <div style="background:#f5f5f5;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;">
    <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:16px;overflow:hidden;">
      <div style="background:#111111;padding:24px 32px;">
        <span style="color:#ffffff;font-size:20px;font-weight:800;letter-spacing:-0.5px;">${storeName}</span>
      </div>
      <div style="padding:32px;">
        <h1 style="margin:0 0 16px;font-size:20px;color:#111;">${title}</h1>
        ${bodyHtml}
      </div>
      <div style="background:#111111;padding:20px 32px;">
        <a href="${storefrontUrl}" style="color:#ffffff;font-size:12px;text-decoration:underline;">${storefrontUrl.replace('https://', '')}</a>
      </div>
    </div>
  </div>`;
}

/**
 * Link para definir a senha de uma conta criada por uma compra sem cadastro.
 * Confirmar o e-mail é o que impede que outra pessoa reivindique a conta.
 */
export function passwordSetupTemplate(
  storeName: string,
  storefrontUrl: string,
  data: { name: string; token: string }
): EmailTemplate {
  const link = `${storefrontUrl.replace(/\/$/, '')}/conta/definir-senha?token=${encodeURIComponent(
    data.token
  )}`;

  return {
    subject: `Crie sua senha na ${storeName}`,
    html: layout(
      storeName,
      `Oi, ${firstName(data.name)}!`,
      `
      <p style="margin:0 0 16px;font-size:14px;color:#444;line-height:1.6;">
        Recebemos um pedido para criar a senha da sua conta com este e-mail (cadastro novo ou
        "esqueci a senha"). Para criar a senha e acessar seus pedidos, clique no botão abaixo.
      </p>
      <p style="margin:0 0 24px;font-size:14px;color:#444;line-height:1.6;">
        O link vale por <strong>1 hora</strong> e só pode ser usado uma vez.
      </p>
      <a href="${link}" style="display:inline-block;background:#111111;color:#ffffff;padding:14px 28px;font-size:13px;font-weight:bold;text-transform:uppercase;letter-spacing:1px;text-decoration:none;">
        Definir minha senha
      </a>
      <p style="margin:24px 0 0;font-size:12px;color:#777;line-height:1.6;">
        Se não foi você que pediu, ignore este e-mail — nada muda na sua conta.
      </p>`,
      storefrontUrl
    ),
  };
}

export function orderConfirmedTemplate(
  storeName: string,
  storefrontUrl: string,
  order: OrderForEmail,
  // Cartão aprovado na hora: em vez de mandar dois e-mails quase iguais em
  // segundos, este já sai dizendo que o pagamento passou.
  options: { paid?: boolean } = {}
): EmailTemplate {
  const body = `
    <p style="color:#333;font-size:14px;line-height:1.6;">
      Oi, ${firstName(order.customerName)}! Recebemos o seu pedido <strong>#${order.orderNumber}</strong> e já
      estamos preparando tudo.
    </p>
    ${
      options.paid
        ? `<p style="color:#111;font-size:14px;line-height:1.6;font-weight:700;">
             Pagamento aprovado. Você recebe o código de rastreio assim que o pedido for postado.
           </p>`
        : ''
    }
    ${itemsTable(order.items)}
    <div style="margin-top:16px;font-size:14px;color:#333;">
      <div style="display:flex;justify-content:space-between;"><span>Subtotal</span><span>${money(order.subtotal)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>${
        order.pickup ? 'Retirada em Higienópolis' : 'Frete'
      }</span><span>${order.pickup ? 'Grátis' : money(order.shipping)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:700;margin-top:8px;"><span>Total</span><span>${money(order.total)}</span></div>
    </div>`;
  return {
    subject: `Pedido #${order.orderNumber} confirmado — ${storeName}`,
    html: layout(storeName, 'Pedido recebido!', body, storefrontUrl),
  };
}

/**
 * Pedido registrado, pagamento ainda não.
 *
 * Antes saía "Pedido confirmado!" no instante em que o pedido era gravado,
 * mesmo sem um centavo pago. Quem não concluía o Pix ficava com um e-mail
 * dizendo que estava tudo certo, e a lojista com um pedido parado que a cliente
 * achava que já tinha comprado.
 *
 * O botão leva para Meus Pedidos, e não para uma fatura fixa: o link do Asaas
 * vence, o da conta não, e é lá que a pessoa escolhe entre Pix, boleto e
 * cartão. Se ela não tiver senha, a própria tela oferece o caminho.
 */
export function orderAwaitingPaymentTemplate(
  storeName: string,
  storefrontUrl: string,
  order: OrderForEmail
): EmailTemplate {
  const body = `
    <p style="color:#333;font-size:14px;line-height:1.6;">
      Oi, ${firstName(order.customerName)}! Separamos o seu pedido
      <strong>#${order.orderNumber}</strong>, mas ele ainda não está fechado: falta o pagamento.
    </p>
    <p style="color:#333;font-size:14px;line-height:1.6;">
      É só clicar no botão abaixo, abrir o pedido em <strong>Meus Pedidos</strong> e escolher como
      quer pagar — <strong>Pix, boleto ou cartão</strong>. O Pix cai na hora.
    </p>
    <p style="margin:24px 0;">
      <a href="${storefrontUrl}/conta"
         style="display:inline-block;background:#0b0b0d;color:#fff;text-decoration:none;
                padding:14px 28px;font-size:12px;font-weight:bold;letter-spacing:2px;
                text-transform:uppercase;">Pagar meu pedido</a>
    </p>
    ${itemsTable(order.items)}
    <div style="margin-top:16px;font-size:14px;color:#333;">
      <div style="display:flex;justify-content:space-between;"><span>Subtotal</span><span>${money(order.subtotal)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>${
        order.pickup ? 'Retirada em Higienópolis' : 'Frete'
      }</span><span>${order.pickup ? 'Grátis' : money(order.shipping)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:700;margin-top:8px;"><span>Total</span><span>${money(order.total)}</span></div>
    </div>
    <p style="color:#888;font-size:12px;line-height:1.6;margin-top:20px;">
      As peças ficam guardadas para você, mas só saem do estoque quando o pagamento é confirmado.
      Qualquer dúvida, chama a gente no WhatsApp.
    </p>`;

  return {
    subject: `Seu pedido está quase finalizado — falta o pagamento`,
    html: layout(storeName, 'Falta pouco!', body, storefrontUrl),
  };
}

export function paymentApprovedTemplate(
  storeName: string,
  storefrontUrl: string,
  order: OrderForEmail
): EmailTemplate {
  // Leva a nota do pedido: agora que a confirmação só sai depois do pagamento,
  // este é o e-mail que a cliente vai guardar como comprovante do que comprou.
  const body = `
    <p style="color:#333;font-size:14px;line-height:1.6;">
      Boa, ${firstName(order.customerName)}! O pagamento do pedido <strong>#${order.orderNumber}</strong> foi
      confirmado${
        order.pickup
          ? ' e já estamos separando as peças. Entramos em contato para combinar dia e horário da retirada, em Higienópolis.'
          : ' e ele já entrou em preparação. Assim que sair pra entrega, avisamos por aqui.'
      }
    </p>
    ${itemsTable(order.items)}
    <div style="margin-top:16px;font-size:14px;color:#333;">
      <div style="display:flex;justify-content:space-between;"><span>Subtotal</span><span>${money(order.subtotal)}</span></div>
      <div style="display:flex;justify-content:space-between;"><span>${
        order.pickup ? 'Retirada em Higienópolis' : 'Frete'
      }</span><span>${order.pickup ? 'Grátis' : money(order.shipping)}</span></div>
      <div style="display:flex;justify-content:space-between;font-weight:700;margin-top:8px;"><span>Total pago</span><span>${money(order.total)}</span></div>
    </div>`;
  return {
    subject: `Pagamento aprovado — pedido #${order.orderNumber}`,
    html: layout(storeName, 'Pagamento aprovado', body, storefrontUrl),
  };
}

/**
 * Aviso de estorno.
 *
 * O prazo é o assunto do e-mail inteiro. Dinheiro devolvido no cartão não
 * aparece na hora: leva até dez dias úteis, e é nesses dez dias que a cliente
 * escreve "cadê meu dinheiro" — três vezes, cada vez mais brava, porque
 * ninguém disse a ela que ia demorar.
 *
 * Dizer antes transforma três mensagens em nenhuma.
 */
export function orderRefundedTemplate(
  storeName: string,
  storefrontUrl: string,
  order: OrderForEmail
): EmailTemplate {
  const body = `
    <p style="color:#333;font-size:14px;line-height:1.6;">
      Oi, ${firstName(order.customerName)}. O pedido <strong>#${order.orderNumber}</strong> foi cancelado e
      estornamos <strong>${money(order.total)}</strong> para você.
    </p>
    <p style="color:#333;font-size:14px;line-height:1.6;">
      ${
        order.paymentMethod === 'cartao'
          ? 'O valor volta para o mesmo cartão usado na compra. <strong>Pode levar até 10 dias úteis</strong> para aparecer na sua fatura — o prazo é do banco emissor, e nem nós nem o Asaas conseguimos acelerar. Dependendo da data de fechamento, pode cair como crédito na fatura seguinte.'
          : 'O valor volta para a mesma conta de onde saiu o pagamento, normalmente em até um dia útil.'
      }
    </p>
    ${itemsTable(order.items)}
    <p style="color:#666;font-size:13px;line-height:1.6;margin-top:16px;">
      Se passar do prazo e você não vir o estorno, responde este e-mail que a gente resolve.
    </p>`;

  return {
    subject: `Estorno do pedido #${order.orderNumber}`,
    html: layout(storeName, 'Estorno a caminho', body, storefrontUrl),
  };
}

/**
 * Boleto venceu sem pagamento: o pedido foi cancelado e as peças voltaram ao
 * estoque. O e-mail não é só um aviso de cancelamento — quem gerou boleto
 * demonstrou intenção de compra e desistiu por atrito, não por preço. O cupom
 * dá um motivo concreto para voltar.
 *
 * O código do cupom vem de fora porque quem decide qual é a campanha é o
 * lojista, não este arquivo.
 */
export function boletoExpiredTemplate(
  storeName: string,
  storefrontUrl: string,
  order: OrderForEmail,
  coupon: { code: string; percent: number } | null
): EmailTemplate {
  const oferta = coupon
    ? `
    <p style="color:#333;font-size:14px;line-height:1.6;">
      Se ainda quiser as peças, use o cupom <strong style="font-size:16px;letter-spacing:1px;">${coupon.code}</strong>
      e leve com <strong>${coupon.percent}% de desconto</strong> no valor da compra.
    </p>
    <p style="margin:24px 0;">
      <a href="${storefrontUrl}/produtos"
         style="display:inline-block;background:#0b0b0d;color:#fff;text-decoration:none;
                padding:14px 28px;font-size:12px;font-weight:bold;letter-spacing:2px;
                text-transform:uppercase;">Comprar com ${coupon.percent}% off</a>
    </p>`
    : `
    <p style="margin:24px 0;">
      <a href="${storefrontUrl}/produtos"
         style="display:inline-block;background:#0b0b0d;color:#fff;text-decoration:none;
                padding:14px 28px;font-size:12px;font-weight:bold;letter-spacing:2px;
                text-transform:uppercase;">Ver produtos</a>
    </p>`;

  const body = `
    <p style="color:#333;font-size:14px;line-height:1.6;">
      ${firstName(order.customerName)}, o boleto do pedido <strong>#${order.orderNumber}</strong> venceu sem
      pagamento, então ele foi cancelado e as peças voltaram para a loja. Nada foi cobrado de você.
    </p>
    ${oferta}
    <p style="color:#888;font-size:12px;line-height:1.6;">
      Se você pagou o boleto e recebeu este e-mail, responda que a gente resolve — pagamento em atraso
      pode levar alguns dias para ser reconhecido.
    </p>`;

  return {
    subject: `Seu boleto venceu — mas dá pra recomeçar`,
    html: layout(storeName, 'Pedido cancelado', body, storefrontUrl),
  };
}

/**
 * Agradecimento imediato a quem pediu aviso de reposição.
 *
 * Sai na hora do cadastro, não quando a peça volta — a reposição pode demorar
 * semanas, e quem acabou de deixar o e-mail está com a loja aberta agora. O
 * e-mail reconhece o pedido, mostra o que já existe no tamanho dela e oferece
 * um motivo para comprar hoje.
 *
 * `outras` vem vazia quando não há nada disponível naquele tamanho; nesse caso
 * o e-mail não inventa vitrine, só confirma o cadastro. O cupom é opcional pelo
 * mesmo motivo dos outros: anunciar código que a loja não criou faz a pessoa
 * digitar e levar "cupom inválido".
 */
export function stockAlertWelcomeTemplate(
  storeName: string,
  storefrontUrl: string,
  data: {
    productName: string;
    color: string;
    size: string;
    outras: { name: string; slug: string; price: number; imageUrl?: string }[];
    coupon: { code: string; percent: number } | null;
  }
): EmailTemplate {
  const vitrine =
    data.outras.length > 0
      ? `
    <p style="color:#333;font-size:14px;line-height:1.6;margin-top:24px;">
      Enquanto isso, estas peças estão disponíveis no <strong>tamanho ${escapeHtml(data.size)}</strong>:
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin-top:12px;">
      ${data.outras
        .map(
          (p) => `
      <tr>
        <td style="padding:8px 0;border-bottom:1px solid #eee;">
          <a href="${storefrontUrl}/produtos/${p.slug}" style="color:#0b0b0d;text-decoration:none;font-size:14px;font-weight:600;">
            ${p.name}
          </a>
          <span style="color:#888;font-size:14px;"> — ${money(p.price)}</span>
        </td>
      </tr>`
        )
        .join('')}
    </table>`
      : '';

  const oferta = data.coupon
    ? `
    <p style="color:#333;font-size:14px;line-height:1.6;margin-top:24px;">
      E se levar alguma hoje, use o cupom
      <strong style="font-size:16px;letter-spacing:1px;">${data.coupon.code}</strong> —
      são <strong>${data.coupon.percent}% de desconto</strong>.
    </p>`
    : '';

  const body = `
    <p style="color:#333;font-size:14px;line-height:1.6;">
      Obrigada por passar na loja! Anotamos que você quer
      <strong>${escapeHtml(data.productName)}</strong> em ${escapeHtml(data.color)}, tamanho ${escapeHtml(data.size)} — assim que
      chegar, você é avisada por aqui.
    </p>
    <p style="color:#333;font-size:14px;line-height:1.6;">
      Nossas peças são feitas em poliamida com elastano: compressão que sustenta sem apertar,
      tecido opaco, proteção solar FPS 50+ e secagem rápida. Feito para treino de verdade.
    </p>
    ${vitrine}
    ${oferta}
    <p style="margin:28px 0;">
      <a href="${storefrontUrl}/produtos"
         style="display:inline-block;background:#0b0b0d;color:#fff;text-decoration:none;
                padding:14px 28px;font-size:12px;font-weight:bold;letter-spacing:2px;
                text-transform:uppercase;">Ver a loja</a>
    </p>
    <p style="color:#888;font-size:12px;line-height:1.6;">
      Você recebeu este e-mail porque pediu aviso sobre uma peça. Seu endereço é usado só para
      isso e não entra em nenhuma lista.
    </p>`;

  return {
    subject: `Anotado! Avisamos quando ${data.productName} ${data.size} chegar`,
    html: layout(storeName, 'Pedido anotado', body, storefrontUrl),
  };
}

/**
 * A peça que a pessoa esperava voltou ao estoque.
 *
 * Vai direto para a página do produto, com cor e tamanho no texto para ela
 * reconhecer o que pediu — quem se cadastra em duas peças diferentes recebe
 * dois e-mails e precisa saber qual é qual.
 *
 * Sem urgência inventada ("corre que acaba!"): o estoque é pequeno de verdade
 * e o próprio site mostra "restam N". Exagero aqui só queima a próxima.
 */
export function backInStockTemplate(
  storeName: string,
  storefrontUrl: string,
  data: { productName: string; slug: string; color: string; size: string }
): EmailTemplate {
  const body = `
    <p style="color:#333;font-size:14px;line-height:1.6;">
      A peça que você pediu para avisar voltou:
      <strong>${escapeHtml(data.productName)}</strong>, ${escapeHtml(data.color)}, tamanho ${escapeHtml(data.size)}.
    </p>
    <p style="margin:24px 0;">
      <a href="${storefrontUrl}/produtos/${data.slug}"
         style="display:inline-block;background:#0b0b0d;color:#fff;text-decoration:none;
                padding:14px 28px;font-size:12px;font-weight:bold;letter-spacing:2px;
                text-transform:uppercase;">Ver a peça</a>
    </p>
    <p style="color:#888;font-size:12px;line-height:1.6;">
      Você recebeu este e-mail porque pediu para ser avisada sobre esta peça. Foi o único uso do seu
      endereço, e ele sai da nossa lista agora que o aviso foi enviado.
    </p>`;

  return {
    subject: `${data.productName} voltou — ${data.color}, ${data.size}`,
    html: layout(storeName, 'Voltou ao estoque', body, storefrontUrl),
  };
}

export function orderShippedTemplate(
  storeName: string,
  storefrontUrl: string,
  order: OrderForEmail
): EmailTemplate {
  const tracking = order.trackingCode
    ? `<p style="color:#333;font-size:14px;">Código de rastreio: <strong>${order.trackingCode}</strong></p>`
    : '';
  const body = `
    <p style="color:#333;font-size:14px;line-height:1.6;">
      ${firstName(order.customerName)}, seu pedido <strong>#${order.orderNumber}</strong> saiu pra entrega!
    </p>
    ${tracking}`;
  return {
    subject: `Pedido #${order.orderNumber} enviado`,
    html: layout(storeName, 'Pedido a caminho', body, storefrontUrl),
  };
}

export function reviewRequestTemplate(
  storeName: string,
  storefrontUrl: string,
  order: OrderForEmail
): EmailTemplate {
  // Link com token: abre a avaliação sem login. A loja é de compra sem
  // cadastro, então o botão antigo — que apontava para /conta — levava o
  // cliente a uma tela de login que ele não tinha como passar. Pedido antigo,
  // sem token, ainda cai em /conta.
  const destino = order.reviewToken ? `${storefrontUrl}/avaliar/${order.reviewToken}` : `${storefrontUrl}/conta`;

  const body = `
    <p style="color:#333;font-size:14px;line-height:1.6;">
      ${firstName(order.customerName)}, esperamos que esteja treinando bem com o que comprou no pedido
      <strong>#${order.orderNumber}</strong>! Que tal contar o que achou? Ajuda muito quem está em
      dúvida no tamanho — e se quiser mandar uma foto usando, melhor ainda.
    </p>
    <a href="${destino}" style="display:inline-block;margin-top:12px;background:#111;color:#fff;padding:12px 20px;border-radius:999px;font-size:13px;font-weight:700;text-decoration:none;">
      Avaliar minha compra
    </a>`;
  return {
    subject: `O que achou da sua compra na ${storeName}?`,
    html: layout(storeName, 'Conta pra gente o que achou', body, storefrontUrl),
  };
}

export function abandonedCartTemplate(
  storeName: string,
  storefrontUrl: string,
  // `id` alimenta o link de descadastro: e-mail de marketing sem saída de um
  // clique não respeita o direito de oposição do titular.
  cart: AbandonedCartForEmail & { id?: string }
): EmailTemplate {
  let items: OrderItemLike[] = [];
  try {
    items = JSON.parse(cart.itemsJson);
  } catch {
    items = [];
  }
  const body = `
    <p style="color:#333;font-size:14px;line-height:1.6;">
      ${cart.name ? `${firstName(cart.name)}, você` : 'Você'} deixou alguns itens no carrinho. Eles ainda estão
      te esperando!
    </p>
    ${itemsTable(items)}
    <div style="margin-top:16px;font-size:14px;color:#333;font-weight:700;">Total: ${money(cart.total)}</div>
    <a href="${storefrontUrl}/checkout" style="display:inline-block;margin-top:20px;background:#111;color:#fff;padding:14px 28px;font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:1px;text-decoration:none;">
      Finalizar compra
    </a>
    ${
      cart.id
        ? `<p style="margin-top:28px;font-size:11px;color:#888;line-height:1.6;">
             Não quer mais receber este lembrete?
             <a href="${storefrontUrl}/descadastro?c=${encodeURIComponent(cart.id)}" style="color:#888;">
               Descadastre-se aqui
             </a>.
           </p>`
        : ''
    }`;
  return {
    subject: `Você esqueceu algo no carrinho — ${storeName}`,
    html: layout(storeName, 'Seu carrinho está te esperando', body, storefrontUrl),
  };
}

/**
 * O texto da avaliação vem de um endpoint público: qualquer pessoa com um link
 * de pedido escreve o que quiser. Num e-mail para a equipe, isso entra como HTML.
 */
function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Aviso interno: uma avaliação baixa chegou e NÃO foi publicada.
 *
 * Quem escreve nota baixa quase sempre passou por algo com a peça ou com a
 * entrega, e é a chance de resolver antes que vire reclamação pública. O e-mail
 * já traz o necessário para agir: quem, qual pedido, o que escreveu.
 */
/**
 * Aviso interno de dinheiro que pede decisão humana: chargeback, estorno feito
 * fora do painel, pagamento em pedido cancelado ou sem pedido. Texto puro em
 * linhas: tudo é escapado, porque parte vem do Asaas e do pedido.
 */
export function moneyAlertTemplate(
  storeName: string,
  storefrontUrl: string,
  data: { titulo: string; linhas: string[] }
): EmailTemplate {
  const corpo = data.linhas
    .map(
      (linha) =>
        `<p style="margin:0 0 10px;color:#333;font-size:14px;line-height:1.6;">${escapeHtml(linha)}</p>`
    )
    .join('');
  const body = `
    ${corpo}
    <p style="margin-top:20px;">
      <a href="${storefrontUrl}/admin/pedidos" style="display:inline-block;background:#0b0b0d;color:#fff;text-decoration:none;font-size:13px;font-weight:600;padding:12px 18px;">
        Abrir pedidos no painel
      </a>
    </p>`;
  return {
    subject: `[Dinheiro] ${data.titulo.replace(/[\r\n]+/g, ' ')}`,
    html: layout(storeName, escapeHtml(data.titulo), body, storefrontUrl),
  };
}

export function lowRatingAlertTemplate(
  storeName: string,
  storefrontUrl: string,
  data: {
    productName: string;
    customerName: string;
    orderNumber: string | null;
    rating: number;
    comment: string;
  }
): EmailTemplate {
  const nota = Math.min(5, Math.max(0, Math.round(data.rating)));
  const estrelas = '★'.repeat(nota) + '☆'.repeat(5 - nota);
  const pedido = data.orderNumber ? ` · pedido ${escapeHtml(data.orderNumber)}` : '';
  const comentario = escapeHtml(data.comment).replace(/\r?\n/g, '<br/>');

  const body = `
    <p style="color:#333;font-size:15px;line-height:1.6;">
      Chegou uma avaliação baixa e ela <strong>não foi publicada</strong>. Vale falar com a
      cliente e entender o que aconteceu antes de decidir qualquer coisa.
    </p>
    <div style="margin-top:16px;padding:16px;border:1px solid #eee;">
      <div style="font-size:20px;letter-spacing:2px;color:#0b0b0d;">${estrelas}</div>
      <div style="margin-top:6px;font-size:14px;color:#111;">
        <strong>${escapeHtml(data.productName)}</strong>
      </div>
      <div style="margin-top:2px;font-size:12px;color:#777;">
        ${escapeHtml(data.customerName)}${pedido}
      </div>
      <p style="margin:14px 0 0;font-size:14px;line-height:1.6;color:#111;">${comentario}</p>
    </div>
    <p style="margin-top:20px;">
      <a href="${storefrontUrl}/admin/avaliacoes" style="display:inline-block;background:#0b0b0d;color:#fff;text-decoration:none;font-size:13px;font-weight:600;padding:12px 18px;">
        Abrir avaliações no painel
      </a>
    </p>`;

  return {
    subject: `Avaliação ${nota}/5 para conferir: ${data.productName.replace(/[\r\n]+/g, ' ')}`,
    html: layout(storeName, 'Avaliação para conferir', body, storefrontUrl),
  };
}

export interface CupomDeBoasVindas {
  code: string;
  percent: number;
}

export interface ProdutoDaVitrine {
  name: string;
  slug: string;
  price: number;
}

const P = 'color:#333;font-size:14px;line-height:1.6;';

function botao(href: string, rotulo: string): string {
  return `
    <p style="margin:28px 0;">
      <a href="${href}"
         style="display:inline-block;background:#0b0b0d;color:#fff;text-decoration:none;
                padding:14px 28px;font-size:12px;font-weight:bold;letter-spacing:2px;
                text-transform:uppercase;">${rotulo}</a>
    </p>`;
}

/** Rodapé de todo e-mail da newsletter: o porquê e a saída de um clique. */
function rodapeDaNewsletter(descadastroUrl: string): string {
  return `
    <p style="color:#888;font-size:12px;line-height:1.6;margin-top:24px;">
      Você recebeu este e-mail porque se cadastrou na newsletter do site.
      <a href="${escapeHtml(descadastroUrl)}" style="color:#888;text-decoration:underline;">Não quero mais receber</a>
    </p>`;
}

/**
 * Boas-vindas (D0). Sem cupom configurado e válido, o bloco some e o assunto
 * deixa de falar em desconto: ninguém recebe promessa sem cupom.
 */
export function newsletterBoasVindasTemplate(
  storeName: string,
  storefrontUrl: string,
  d: { cupom: CupomDeBoasVindas | null; descadastroUrl: string }
): EmailTemplate {
  const cupom = d.cupom
    ? `
    <p style="${P}">
      Que bom ter você aqui. Prometemos um presente, e ele está aqui embaixo:
      <strong>${Number(d.cupom.percent)}% de desconto</strong> na sua primeira compra.
    </p>
    <div style="border:2px dashed #0b0b0d;padding:20px;text-align:center;margin:24px 0;">
      <p style="margin:0;color:#888;font-size:11px;letter-spacing:2px;text-transform:uppercase;">Seu cupom</p>
      <p style="margin:8px 0;font-size:24px;font-weight:800;letter-spacing:3px;color:#0b0b0d;">${escapeHtml(d.cupom.code)}</p>
      <p style="margin:0;color:#555;font-size:12px;">${Number(d.cupom.percent)}% na primeira compra · digite no carrinho</p>
    </div>`
    : `<p style="${P}">Que bom ter você aqui. A partir de agora você fica sabendo dos lançamentos antes de todo mundo.</p>`;

  const regra = d.cupom
    ? `<p style="color:#888;font-size:12px;line-height:1.6;">O cupom vale uma vez por CPF, para quem ainda não comprou na loja.</p>`
    : '';

  const body = `
    ${cupom}
    <p style="${P}">
      Leggings, tops e shorts feitos para treinar pesado sem ficar transparente no agachamento.
      As novidades da semana estão na loja.
    </p>
    ${botao(`${storefrontUrl}/produtos`, 'Ver as novidades')}
    ${regra}
    ${rodapeDaNewsletter(d.descadastroUrl)}`;

  return {
    subject: d.cupom ? `Seu cupom de ${Number(d.cupom.percent)}% chegou` : 'Bem-vinda à NO EXCUSE',
    html: layout(storeName, 'Bem-vinda à NO EXCUSE', body, storefrontUrl),
  };
}

/**
 * Quem somos + tamanhos (D3). O texto vem de Configurações > Quem somos, o
 * mesmo da página da loja; sem ele, o e-mail aponta para a página.
 */
export function newsletterQuemSomosTemplate(
  storeName: string,
  storefrontUrl: string,
  d: { cupom: CupomDeBoasVindas | null; descadastroUrl: string; titulo: string | null; texto: string | null }
): EmailTemplate {
  const paragrafos = (d.texto ?? '')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p style="${P}">${escapeHtml(p)}</p>`)
    .join('');

  const historia =
    paragrafos ||
    `<p style="${P}">A nossa história está na página
      <a href="${storefrontUrl}/quem-somos" style="color:#0b0b0d;">Quem somos</a>.</p>`;

  const linhas = [
    ['P', '83–88'],
    ['M', '89–94'],
    ['G', '95–99'],
    ['GG', '100–105'],
  ]
    .map(
      ([t, b]) => `
      <tr>
        <td style="padding:6px 0;border-bottom:1px solid #eee;font-size:14px;color:#111;">${t}</td>
        <td style="padding:6px 0;border-bottom:1px solid #eee;font-size:14px;color:#111;text-align:right;">${b}</td>
      </tr>`
    )
    .join('');

  const lembrete = d.cupom
    ? `<p style="${P}">Seu cupom <strong>${escapeHtml(d.cupom.code)}</strong> continua valendo na primeira compra.</p>`
    : '';

  const body = `
    <h2 style="margin:0 0 12px;font-size:18px;color:#111;">${escapeHtml(d.titulo || 'Quem está por trás da NO EXCUSE')}</h2>
    ${historia}
    <h2 style="margin:28px 0 12px;font-size:18px;color:#111;">Acerte o tamanho de primeira</h2>
    <p style="${P}">Tops vão do P ao GG. Meça o busto na parte mais cheia:</p>
    <table role="presentation" style="width:100%;border-collapse:collapse;margin-top:8px;">
      <tr>
        <th style="text-align:left;font-size:12px;color:#888;padding-bottom:6px;">Tamanho</th>
        <th style="text-align:right;font-size:12px;color:#888;padding-bottom:6px;">Busto (cm)</th>
      </tr>
      ${linhas}
    </table>
    <p style="${P}margin-top:16px;">
      Leggings e shorts vão do PP ao GG. A tabela de cada um está na página da peça, junto da foto.
    </p>
    ${botao(`${storefrontUrl}/produtos`, 'Escolher minha peça')}
    ${lembrete}
    ${rodapeDaNewsletter(d.descadastroUrl)}`;

  return {
    subject: 'Quem está por trás da NO EXCUSE',
    html: layout(storeName, 'Prazer!', body, storefrontUrl),
  };
}

/**
 * As mais pedidas (D7). Só vai para quem ainda não comprou — quem decide isso
 * é o serviço da newsletter. Sem fotos: as imagens dos produtos são dataURL no
 * banco e não abrem em cliente de e-mail.
 */
export function newsletterMaisPedidasTemplate(
  storeName: string,
  storefrontUrl: string,
  d: { cupom: CupomDeBoasVindas | null; descadastroUrl: string; produtos: ProdutoDaVitrine[] }
): EmailTemplate {
  const vitrine =
    d.produtos.length > 0
      ? `
    <p style="${P}">
      Ainda escolhendo? Estas são as que mais saíram nos últimos 30 dias, e todas têm tamanho em estoque agora.
    </p>
    <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin-top:12px;">
      ${d.produtos
        .map(
          (p) => `
      <tr>
        <td style="padding:10px 0;border-bottom:1px solid #eee;">
          <a href="${storefrontUrl}/produtos/${encodeURIComponent(p.slug)}" style="color:#0b0b0d;text-decoration:none;font-size:14px;font-weight:600;">${escapeHtml(p.name)}</a>
          <span style="color:#888;font-size:14px;"> — ${money(p.price)}</span>
        </td>
      </tr>`
        )
        .join('')}
    </table>`
      : `<p style="${P}">Ainda escolhendo? As novidades estão todas na loja.</p>`;

  const lembrete = d.cupom
    ? `<p style="${P}margin-top:20px;">Seu cupom <strong>${escapeHtml(d.cupom.code)}</strong> dá ${Number(d.cupom.percent)}% na primeira compra.</p>`
    : '';

  const body = `
    ${vitrine}
    ${lembrete}
    ${botao(`${storefrontUrl}/produtos`, 'Ver todas')}
    ${rodapeDaNewsletter(d.descadastroUrl)}`;

  return {
    subject: 'As peças que mais saem na NO EXCUSE',
    html: layout(storeName, 'As mais pedidas', body, storefrontUrl),
  };
}
