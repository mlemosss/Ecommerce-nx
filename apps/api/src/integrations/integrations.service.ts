import { Injectable } from '@nestjs/common';
import { tresDSLigado } from '../checkout-protecao/protecao.service';

interface PendingIntegration {
  key: string;
  name: string;
  codeReady: boolean;
  configured: boolean;
  missingEnvVars: string[];
  instructions: string[];
  envExample: string;
}

function hasEnv(name: string): boolean {
  return Boolean(process.env[name] && process.env[name]!.trim().length > 0);
}

function missing(names: string[]): string[] {
  return names.filter((n) => !hasEnv(n));
}

@Injectable()
export class IntegrationsService {
  listPending(): PendingIntegration[] {
    const asaasVars = ['ASAAS_API_KEY', 'ASAAS_ENV', 'ASAAS_WEBHOOK_TOKEN'];
    const shopeeVars = ['SHOPEE_PARTNER_ID', 'SHOPEE_PARTNER_KEY', 'SHOPEE_ENV', 'API_PUBLIC_URL', 'ADMIN_PUBLIC_URL'];
    const metaVars = ['META_ACCESS_TOKEN', 'META_CATALOG_ID'];
    const captchaVars = ['TURNSTILE_SITE_KEY', 'TURNSTILE_SECRET_KEY'];
    const alertaVars = ['RESEND_API_KEY', 'EMAIL_COPIA_PEDIDO'];

    return [
      {
        key: 'asaas',
        name: 'Asaas — confirmação de pagamento (Pix/cartão/boleto)',
        codeReady: true,
        configured: missing(asaasVars).length === 0,
        missingEnvVars: missing(asaasVars),
        instructions: [
          'Crie (ou acesse) sua conta em asaas.com e pegue a API Key em Configurações > Integrações > API Key.',
          'Cadastre um webhook em Configurações > Integrações > Webhooks apontando para https://noexcuse-api.vercel.app/api/webhooks/asaas, com um token de sua escolha.',
          'Me envie a API Key, se é sandbox ou produção, e o token do webhook que você cadastrou — eu configuro as variáveis na Vercel.',
        ],
        envExample: 'ASAAS_API_KEY=sua_chave_aqui\nASAAS_ENV=production\nASAAS_WEBHOOK_TOKEN=um_token_qualquer_que_voce_escolher',
      },
      {
        key: 'captcha',
        name: 'Checkout — verificação anti-robô no cartão (Cloudflare Turnstile)',
        codeReady: true,
        configured: missing(captchaVars).length === 0,
        missingEnvVars: missing(captchaVars),
        instructions: [
          'Crie uma conta gratuita em cloudflare.com e abra Turnstile > Add widget.',
          'Em Hostname, coloque noexcusenx.com.br e www.noexcusenx.com.br. Em Mode, escolha Managed.',
          'Na Vercel, no projeto noexcuse-api, abra Settings > Environment Variables e cole a Site Key e a Secret Key nas duas variáveis abaixo. A Secret Key não deve ir por mensagem para ninguém.',
          'Faça um novo deploy do projeto noexcuse-api. A verificação aparece no checkout quando a cliente escolhe cartão.',
        ],
        envExample: 'TURNSTILE_SITE_KEY=chave_do_site\nTURNSTILE_SECRET_KEY=chave_secreta',
      },
      {
        key: 'asaas-3ds',
        name: 'Checkout — confirmação do banco no cartão (3D Secure)',
        codeReady: true,
        configured: tresDSLigado(),
        missingEnvVars: tresDSLigado() ? [] : ['ASAAS_3DS'],
        instructions: [
          'Peça ao suporte do Asaas para habilitar 3D Secure na sua conta de produção e espere a confirmação.',
          'No webhook que já existe no Asaas, marque também os eventos PAYMENT_CREDIT_CARD_CAPTURE_REFUSED, PAYMENT_CREDIT_CARD_THREE_D_SECURE_CHALLENGE_FAILED e PAYMENT_REPROVED_BY_RISK_ANALYSIS.',
          'Só depois disso, na Vercel, no projeto noexcuse-api, crie a variável abaixo e faça um novo deploy. Ligada antes da hora, ela impede as compras no cartão.',
        ],
        envExample: 'ASAAS_3DS=1',
      },
      {
        key: 'alertas-checkout',
        name: 'Checkout — avisos por e-mail (recusas de cartão, revisão, contestação)',
        codeReady: true,
        configured: missing(alertaVars).length === 0,
        missingEnvVars: missing(alertaVars),
        instructions: [
          'Na Vercel, no projeto noexcuse-api, abra Settings > Environment Variables.',
          'Em EMAIL_COPIA_PEDIDO, coloque o e-mail de quem cuida dos pedidos. RESEND_API_KEY é a mesma dos e-mails automáticos.',
          'Faça um novo deploy do projeto noexcuse-api.',
        ],
        envExample: 'EMAIL_COPIA_PEDIDO=quem-cuida-dos-pedidos@exemplo.com',
      },
      {
        key: 'shopee',
        name: 'Shopee — anunciar produtos',
        codeReady: true,
        configured: missing(shopeeVars).length === 0,
        missingEnvVars: missing(shopeeVars),
        instructions: [
          'Crie uma conta de desenvolvedor em open.shopee.com e registre um app pra obter Partner ID e Partner Key.',
          'Me envie o Partner ID e o Partner Key — eu configuro as variáveis na Vercel.',
          'Depois de configurado, entre em Gerencial > Shopee no admin e clique em "Conectar com Shopee" pra autorizar com a conta da sua loja.',
        ],
        envExample:
          'SHOPEE_PARTNER_ID=seu_partner_id\nSHOPEE_PARTNER_KEY=sua_partner_key\nSHOPEE_ENV=live\nAPI_PUBLIC_URL=https://noexcuse-api.vercel.app/api\nADMIN_PUBLIC_URL=https://ecommerce-nx-admin-j76r.vercel.app/admin',
      },
      {
        key: 'meta',
        name: 'Meta (Facebook/Instagram) — catálogo de produtos',
        codeReady: true,
        configured: missing(metaVars).length === 0,
        missingEnvVars: missing(metaVars),
        instructions: [
          'No Meta Commerce Manager, crie um catálogo e copie o Catalog ID.',
          'Gere um Access Token com permissão de catálogo (via Meta Business Suite ou um app no developers.facebook.com).',
          'Me envie o Catalog ID e o Access Token — eu configuro as variáveis na Vercel.',
        ],
        envExample: 'META_ACCESS_TOKEN=seu_token_aqui\nMETA_CATALOG_ID=seu_catalog_id',
      },
      {
        key: 'resend',
        name: 'E-mails automáticos (pedido, pagamento, envio, carrinho, avaliação) — Resend',
        codeReady: true,
        configured: hasEnv('RESEND_API_KEY'),
        missingEnvVars: hasEnv('RESEND_API_KEY') ? [] : ['RESEND_API_KEY'],
        instructions: [
          'Crie uma conta em resend.com e verifique o domínio de e-mail da loja (ou use o domínio de testes deles pra começar).',
          'Gere uma API Key em resend.com/api-keys.',
          'Me envie a API Key — eu configuro a variável na Vercel e os 5 e-mails automáticos (já implementados em Gerencial > Fluxo de e-mails) passam a ser enviados de verdade.',
        ],
        envExample: 'RESEND_API_KEY=sua_chave_aqui',
      },
      {
        key: 'focus-nfe',
        name: 'Nota fiscal automática — Focus NFe',
        codeReady: false,
        configured: hasEnv('FOCUS_NFE_TOKEN'),
        missingEnvVars: hasEnv('FOCUS_NFE_TOKEN') ? [] : ['FOCUS_NFE_TOKEN'],
        instructions: [
          'Crie uma conta em focusnfe.com.br e contrate o plano adequado ao seu volume de vendas.',
          'Cadastre sua empresa e o certificado digital A1 no painel da Focus NFe.',
          'Pegue o token de acesso (sandbox pra testar, produção depois) em Configurações > Token de acesso.',
          'Me envie o token — eu construo a emissão automática de nota ao concluir uma venda e configuro a variável.',
        ],
        envExample: 'FOCUS_NFE_TOKEN=seu_token_aqui\nFOCUS_NFE_ENV=production',
      },
      {
        key: 'melhor-envio',
        name: 'Etiqueta de envio automática — Melhor Envio',
        codeReady: false,
        configured: hasEnv('MELHOR_ENVIO_TOKEN'),
        missingEnvVars: hasEnv('MELHOR_ENVIO_TOKEN') ? [] : ['MELHOR_ENVIO_TOKEN'],
        instructions: [
          'Crie uma conta em melhorenvio.com.br e cadastre o endereço de origem (de onde os pacotes saem).',
          'Cadastre uma aplicação em Painel > Integrações > Gerar novo token, ou gere um token direto pra uso próprio.',
          'Me envie o token — eu construo a geração automática de etiqueta e o campo de rastreio no admin, e configuro a variável.',
        ],
        envExample: 'MELHOR_ENVIO_TOKEN=seu_token_aqui\nMELHOR_ENVIO_ENV=production',
      },
    ];
  }
}
