# Newsletter (Projeto 1 da régua) — Plano de implementação

> **Para agentes:** SUB-SKILL OBRIGATÓRIA: use superpowers:subagent-driven-development (recomendado) ou
> superpowers:executing-plans para executar este plano tarefa por tarefa. Os passos usam checkbox (`- [ ]`).

**Objetivo:** o formulário da home passa a guardar o e-mail, mandar boas-vindas com cupom (D0), "quem somos +
tamanhos" (D3) e "as mais pedidas" (D7, só para quem não comprou), com descadastro de um clique e uma tela
Newsletter no admin.

**Arquitetura:** módulo Nest novo `apps/api/src/newsletter/` (serviço + controller), tabela
`newsletter_subscribers`, dois campos novos em `StoreSettings`. D0 sai no próprio cadastro; D3/D7 entram no
varredor existente (`EmailSchedulerService.runScheduled`, cron da Vercel a cada 30 min). Os textos ficam em
`email-templates.ts`, o envio em `EmailService.sendNewsletter`. Loja: formulário de verdade, home sem promessa
quando não há cupom, `/descadastro` aceita `?t=`. Admin: página `/newsletter`.

**Stack:** NestJS + Prisma (Postgres/Neon), Next 15 (loja e admin), Jest, Resend.

**Desenho aprovado:** `docs/superpowers/specs/2026-12-03-regua-relacionamento-newsletter-design.md`

## Restrições globais

- Todo texto ao usuário em português do Brasil, no tom dos e-mails existentes.
- E-mail repetido: não duplica, não reinicia a sequência, não reenvia cupom, e responde igual a cadastro novo.
- Quem saiu e se cadastra de novo volta a ficar ativa, sem repetir a sequência.
- Cupom: `welcomeCouponCode` + `welcomeCouponPercent` em Configurações. Só aparece se o código existir em Cupons,
  estiver ativo e dentro de `startsAt`/`expiresAt`. Sem isso, o e-mail sai sem cupom e a home não promete desconto.
- **Nenhum texto diz que o cupom vence** (código compartilhado não vence por pessoa).
- Tabela do top no D3: P 83–88, M 89–94, G 95–99, GG 100–105 (busto, cm).
- D7: as 3 mais vendidas em 30 dias (pedidos `pago`/`enviado`) com alguma variação em estoque; **pulado se há pedido
  pago com o mesmo e-mail**. Sem fotos: as imagens dos produtos são dataURL base64 no banco e não abrem em e-mail.
- Interruptores `newsletter_d0`, `newsletter_d3`, `newsletter_d7` em Fluxo de e-mails, ligados por padrão. Etapa
  desligada é **pulada** (avança), para não disparar atrasado quando religarem.
- Falha de envio de uma inscrita não trava as outras; a etapa dela fica para a próxima rodada.
- Frase de consentimento sob o botão: "Ao se cadastrar você aceita receber novidades e promoções da NO EXCUSE por
  e-mail. Dá para sair a qualquer momento, pelo link no fim de cada e-mail."
- CSV exporta **só ativas** (quem saiu não pode ir para público do Meta).
- Testes da API: `npx nx test api --testPathPattern=<um padrão> --skip-nx-cache` (um padrão por vez; `a|b` quebra no
  Windows). Loja: `npx nx test storefront --testPathPattern=<um>`. Python não existe na máquina.
- Trabalhar na branch `feat/newsletter` saindo de `claude/loja-roupas-academia-cpyyty`. **Push em
  `claude/loja-roupas-academia-cpyyty` publica em produção: só com o OK do usuário (Tarefa 9).**
- Todo commit termina com:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01Vbesapp5K4uokEp7vkdabd
  ```

---

### Tarefa 1: Tabela, campos de cupom e migration

**Arquivos:**
- Modificar: `apps/api/prisma/schema.prisma` (model `StoreSettings`, perto de `stockAlertCouponPercent`; model novo no fim)
- Criar: `apps/api/prisma/migrations/20261203150000_add_newsletter/migration.sql`
- Modificar: `apps/api/src/settings/dto/settings.dto.ts` (depois de `stockAlertCouponPercent`)

**Interfaces:**
- Produz: `prisma.newsletterSubscriber` com campos `id, email, source, consentedAt, step, nextSendAt,
  unsubscribedAt, unsubscribeToken, createdAt`; `storeSettings.welcomeCouponCode: string | null`,
  `storeSettings.welcomeCouponPercent: number`.

- [ ] **Passo 1: branch**

```bash
git checkout -b feat/newsletter
```

- [ ] **Passo 2: schema.** Em `StoreSettings`, logo depois de `stockAlertCouponPercent Int @default(0)`:

```prisma
  // Cupom do e-mail de boas-vindas da newsletter. Vazio = e-mail sem cupom e
  // home sem promessa de desconto.
  welcomeCouponCode       String?
  welcomeCouponPercent    Int     @default(0)
```

No fim do arquivo:

```prisma
/// Quem deixou o e-mail no formulário da home. `step` é a PRÓXIMA etapa da
/// sequência ('d3', 'd7' ou 'fim'); `nextSendAt` é quando ela vence.
model NewsletterSubscriber {
  id               String    @id @default(cuid())
  email            String    @unique
  source           String    @default("home")
  consentedAt      DateTime
  step             String    @default("d3")
  nextSendAt       DateTime?
  unsubscribedAt   DateTime?
  unsubscribeToken String    @unique
  createdAt        DateTime  @default(now())

  @@index([unsubscribedAt, step, nextSendAt])
  @@map("newsletter_subscribers")
}
```

- [ ] **Passo 3: migration** `apps/api/prisma/migrations/20261203150000_add_newsletter/migration.sql`:

```sql
ALTER TABLE "store_settings" ADD COLUMN "welcomeCouponCode" TEXT;
ALTER TABLE "store_settings" ADD COLUMN "welcomeCouponPercent" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "newsletter_subscribers" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'home',
    "consentedAt" TIMESTAMP(3) NOT NULL,
    "step" TEXT NOT NULL DEFAULT 'd3',
    "nextSendAt" TIMESTAMP(3),
    "unsubscribedAt" TIMESTAMP(3),
    "unsubscribeToken" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "newsletter_subscribers_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "newsletter_subscribers_email_key" ON "newsletter_subscribers"("email");
CREATE UNIQUE INDEX "newsletter_subscribers_unsubscribeToken_key" ON "newsletter_subscribers"("unsubscribeToken");
CREATE INDEX "newsletter_subscribers_unsubscribedAt_step_nextSendAt_idx" ON "newsletter_subscribers"("unsubscribedAt", "step", "nextSendAt");
```

Antes de gravar, confira com `grep -n '@@map("store_settings")' apps/api/prisma/schema.prisma` que o nome da tabela
de configurações é mesmo `store_settings`; se for outro, use o nome que estiver lá.

- [ ] **Passo 4: DTO.** Em `settings.dto.ts`, depois de `stockAlertCouponPercent`:

```ts
  /** Cupom do e-mail de boas-vindas da newsletter. Vazio = sem cupom e sem promessa na home. */
  @IsOptional()
  @IsString()
  welcomeCouponCode?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  welcomeCouponPercent?: number;
```

- [ ] **Passo 5: validar e gerar o client**

```bash
DATABASE_URL="postgresql://x:y@localhost:5432/z" npx prisma validate --schema apps/api/prisma/schema.prisma
DATABASE_URL="postgresql://x:y@localhost:5432/z" npx prisma generate --schema apps/api/prisma/schema.prisma
```
Esperado: "The schema ... is valid" e "Generated Prisma Client".

- [ ] **Passo 6: commit**

```bash
git add apps/api/prisma apps/api/src/settings/dto/settings.dto.ts
git commit -m "Newsletter: tabela de inscritas e cupom de boas-vindas nas Configurações"
```

---

### Tarefa 2: Os três e-mails (templates)

**Arquivos:**
- Modificar: `apps/api/src/email/email-templates.ts` (acrescentar no fim; `escapeHtml`, `money` e `layout` já existem no arquivo)
- Teste: `apps/api/src/email/newsletter-templates.spec.ts`

**Interfaces:**
- Produz:
  ```ts
  export interface CupomDeBoasVindas { code: string; percent: number }
  export interface ProdutoDaVitrine { name: string; slug: string; price: number }
  export function newsletterBoasVindasTemplate(storeName: string, storefrontUrl: string,
    d: { cupom: CupomDeBoasVindas | null; descadastroUrl: string }): EmailTemplate
  export function newsletterQuemSomosTemplate(storeName: string, storefrontUrl: string,
    d: { cupom: CupomDeBoasVindas | null; descadastroUrl: string; titulo: string | null; texto: string | null }): EmailTemplate
  export function newsletterMaisPedidasTemplate(storeName: string, storefrontUrl: string,
    d: { cupom: CupomDeBoasVindas | null; descadastroUrl: string; produtos: ProdutoDaVitrine[] }): EmailTemplate
  ```

- [ ] **Passo 1: teste que falha** — `apps/api/src/email/newsletter-templates.spec.ts`:

```ts
import {
  newsletterBoasVindasTemplate,
  newsletterMaisPedidasTemplate,
  newsletterQuemSomosTemplate,
} from './email-templates';

const URL = 'https://www.noexcusenx.com.br';
const SAIR = `${URL}/descadastro?t=tok123`;
const CUPOM = { code: 'BEMVINDA10', percent: 10 };

describe('e-mails da newsletter', () => {
  it('D0 com cupom: assunto e código no corpo', () => {
    const t = newsletterBoasVindasTemplate('NO EXCUSE', URL, { cupom: CUPOM, descadastroUrl: SAIR });
    expect(t.subject).toBe('Seu cupom de 10% chegou');
    expect(t.html).toContain('BEMVINDA10');
  });

  it('D0 sem cupom: não promete desconto', () => {
    const t = newsletterBoasVindasTemplate('NO EXCUSE', URL, { cupom: null, descadastroUrl: SAIR });
    expect(t.subject).toBe('Bem-vinda à NO EXCUSE');
    expect(t.html).not.toMatch(/cupom|desconto/i);
  });

  it('todo e-mail tem o link de descadastro', () => {
    const d0 = newsletterBoasVindasTemplate('NO EXCUSE', URL, { cupom: null, descadastroUrl: SAIR });
    const d3 = newsletterQuemSomosTemplate('NO EXCUSE', URL, { cupom: null, descadastroUrl: SAIR, titulo: null, texto: null });
    const d7 = newsletterMaisPedidasTemplate('NO EXCUSE', URL, { cupom: null, descadastroUrl: SAIR, produtos: [] });
    for (const t of [d0, d3, d7]) expect(t.html).toContain(`href="${SAIR}"`);
  });

  it('D3 escapa o texto do Quem somos e mantém os parágrafos', () => {
    const t = newsletterQuemSomosTemplate('NO EXCUSE', URL, {
      cupom: null,
      descadastroUrl: SAIR,
      titulo: 'Prazer, Isa e Lay',
      texto: 'Primeiro <b>parágrafo</b>.\n\nSegundo.',
    });
    expect(t.html).toContain('Prazer, Isa e Lay');
    expect(t.html).toContain('Primeiro &lt;b&gt;parágrafo&lt;/b&gt;.');
    expect(t.html).toContain('Segundo.');
  });

  it('D3 traz a tabela de busto do top', () => {
    const t = newsletterQuemSomosTemplate('NO EXCUSE', URL, { cupom: null, descadastroUrl: SAIR, titulo: null, texto: null });
    for (const faixa of ['83–88', '89–94', '95–99', '100–105']) expect(t.html).toContain(faixa);
  });

  it('D7 lista as peças com link e preço, e nenhum e-mail diz que o cupom vence', () => {
    const t = newsletterMaisPedidasTemplate('NO EXCUSE', URL, {
      cupom: CUPOM,
      descadastroUrl: SAIR,
      produtos: [{ name: 'Legging Canelada Preta', slug: 'legging-canelada-preta', price: 189.9 }],
    });
    expect(t.html).toContain(`${URL}/produtos/legging-canelada-preta`);
    expect(t.html).toContain('R$ 189,90');
    expect(t.html).not.toMatch(/vence|expira|48h/i);
  });
});
```

- [ ] **Passo 2: rodar e ver falhar**

`npx nx test api --testPathPattern=newsletter-templates --skip-nx-cache` → FAIL (funções não exportadas).

- [ ] **Passo 3: implementar** — acrescentar ao fim de `email-templates.ts`:

```ts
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
      <a href="${descadastroUrl}" style="color:#888;text-decoration:underline;">Não quero mais receber</a>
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
      <strong>${d.cupom.percent}% de desconto</strong> na sua primeira compra.
    </p>
    <div style="border:2px dashed #0b0b0d;padding:20px;text-align:center;margin:24px 0;">
      <p style="margin:0;color:#888;font-size:11px;letter-spacing:2px;text-transform:uppercase;">Seu cupom</p>
      <p style="margin:8px 0;font-size:24px;font-weight:800;letter-spacing:3px;color:#0b0b0d;">${escapeHtml(d.cupom.code)}</p>
      <p style="margin:0;color:#555;font-size:12px;">${d.cupom.percent}% na primeira compra · digite no carrinho</p>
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
    subject: d.cupom ? `Seu cupom de ${d.cupom.percent}% chegou` : 'Bem-vinda à NO EXCUSE',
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
    ? `<p style="${P}margin-top:20px;">Seu cupom <strong>${escapeHtml(d.cupom.code)}</strong> dá ${d.cupom.percent}% na primeira compra.</p>`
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
```

- [ ] **Passo 4: rodar e ver passar** — mesmo comando, 6 testes PASS.

- [ ] **Passo 5: commit**

```bash
git add apps/api/src/email/email-templates.ts apps/api/src/email/newsletter-templates.spec.ts
git commit -m "Newsletter: e-mails de boas-vindas, quem somos e mais pedidas"
```

---

### Tarefa 3: `EmailService.sendNewsletter` e os interruptores

**Arquivos:**
- Modificar: `apps/api/src/email/email.service.ts` (`dispatch` passa a devolver `boolean`; método novo)
- Modificar: `apps/api/src/email-flow/email-flow.service.ts` (3 entradas em `STEP_DEFINITIONS`)
- Teste: `apps/api/src/email/newsletter-envio.spec.ts`

**Interfaces:**
- Consome: templates da Tarefa 2.
- Produz:
  ```ts
  export type EtapaDaNewsletter = 'd0' | 'd3' | 'd7';
  export type ResultadoDoEnvio = 'enviado' | 'desligado' | 'falhou';
  // EmailService
  sendNewsletter(etapa: EtapaDaNewsletter, to: string,
    d: { token: string; cupom: CupomDeBoasVindas | null; produtos?: ProdutoDaVitrine[] }): Promise<ResultadoDoEnvio>
  ```

- [ ] **Passo 1: teste que falha** — `apps/api/src/email/newsletter-envio.spec.ts`:

```ts
import { EmailService } from './email.service';

function montar(opcoes: { ligada?: boolean; respostaOk?: boolean } = {}) {
  const prisma = {
    storeSettings: {
      findUnique: jest.fn(async () => ({ storeName: 'NO EXCUSE', aboutHeadline: 'Prazer, Isa e Lay', aboutBody: 'Texto.' })),
    },
  };
  const emailFlow = { isEnabled: jest.fn(async () => opcoes.ligada ?? true) };
  const service = new EmailService(prisma as never, emailFlow as never);
  const fetchMock = jest.fn(async () => ({
    ok: opcoes.respostaOk ?? true,
    status: opcoes.respostaOk === false ? 500 : 200,
    json: async () => ({ id: 'x' }),
    text: async () => 'erro',
  }));
  global.fetch = fetchMock as never;
  return { service, emailFlow, fetchMock };
}

beforeEach(() => {
  process.env.RESEND_API_KEY = 'teste';
  process.env.STOREFRONT_URL = 'https://www.noexcusenx.com.br';
});

describe('EmailService.sendNewsletter', () => {
  it('etapa desligada: não envia e diz "desligado"', async () => {
    const t = montar({ ligada: false });
    await expect(t.service.sendNewsletter('d3', 'a@b.com', { token: 'tk', cupom: null })).resolves.toBe('desligado');
    expect(t.emailFlow.isEnabled).toHaveBeenCalledWith('newsletter_d3');
    expect(t.fetchMock).not.toHaveBeenCalled();
  });

  it('envia com o link de descadastro do token', async () => {
    const t = montar();
    await expect(t.service.sendNewsletter('d0', 'a@b.com', { token: 'tk 1', cupom: null })).resolves.toBe('enviado');
    const corpo = JSON.parse((t.fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(corpo.to).toEqual(['a@b.com']);
    expect(corpo.html).toContain('https://www.noexcusenx.com.br/descadastro?t=tk%201');
  });

  it('D3 usa o texto do Quem somos das Configurações', async () => {
    const t = montar();
    await t.service.sendNewsletter('d3', 'a@b.com', { token: 'tk', cupom: null });
    const corpo = JSON.parse((t.fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(corpo.html).toContain('Prazer, Isa e Lay');
  });

  it('Resend recusou: "falhou", para a etapa ficar para a próxima rodada', async () => {
    const t = montar({ respostaOk: false });
    await expect(t.service.sendNewsletter('d7', 'a@b.com', { token: 'tk', cupom: null, produtos: [] })).resolves.toBe('falhou');
  });
});
```

- [ ] **Passo 2: rodar e ver falhar** — `npx nx test api --testPathPattern=newsletter-envio --skip-nx-cache` → FAIL
  (`sendNewsletter is not a function`).

- [ ] **Passo 3: `dispatch` devolve se enviou.** Em `email.service.ts`, mudar a assinatura para
  `Promise<boolean>`: `return false;` no ramo sem `RESEND_API_KEY`, `return false;` depois do `logger.error` de
  `!res.ok`, `return true;` depois do `logger.log` de sucesso, `return false;` no `catch`. Os outros chamadores
  ignoram o retorno e continuam iguais.

- [ ] **Passo 4: método novo.** Acrescentar aos imports de `./email-templates`:
  `newsletterBoasVindasTemplate, newsletterQuemSomosTemplate, newsletterMaisPedidasTemplate, CupomDeBoasVindas,
  ProdutoDaVitrine`. Antes da classe:

```ts
export type EtapaDaNewsletter = 'd0' | 'd3' | 'd7';
export type ResultadoDoEnvio = 'enviado' | 'desligado' | 'falhou';
```

E dentro da classe, depois de `sendAbandonedCartReminder`:

```ts
  /**
   * Uma etapa da newsletter. Diferente dos outros envios, devolve o resultado:
   * quem chama precisa saber se avança a inscrita (enviado ou etapa desligada)
   * ou se tenta de novo na próxima rodada (falhou). Etapa desligada avança — se
   * ficasse parada, religar o interruptor dispararia meses de D3 atrasado.
   */
  async sendNewsletter(
    etapa: EtapaDaNewsletter,
    to: string,
    d: { token: string; cupom: CupomDeBoasVindas | null; produtos?: ProdutoDaVitrine[] }
  ): Promise<ResultadoDoEnvio> {
    if (!(await this.emailFlow.isEnabled(`newsletter_${etapa}`))) return 'desligado';

    const { storeName } = await this.getSender();
    const url = this.getStorefrontUrl();
    const descadastroUrl = `${url}/descadastro?t=${encodeURIComponent(d.token)}`;

    let template: EmailTemplate;
    if (etapa === 'd0') {
      template = newsletterBoasVindasTemplate(storeName, url, { cupom: d.cupom, descadastroUrl });
    } else if (etapa === 'd3') {
      const settings = await this.prisma.storeSettings.findUnique({ where: { id: SETTINGS_ID } });
      template = newsletterQuemSomosTemplate(storeName, url, {
        cupom: d.cupom,
        descadastroUrl,
        titulo: settings?.aboutHeadline ?? null,
        texto: settings?.aboutBody ?? null,
      });
    } else {
      template = newsletterMaisPedidasTemplate(storeName, url, {
        cupom: d.cupom,
        descadastroUrl,
        produtos: d.produtos ?? [],
      });
    }

    return (await this.dispatch(to, template)) ? 'enviado' : 'falhou';
  }
```

- [ ] **Passo 5: interruptores.** Em `email-flow.service.ts`, acrescentar ao fim de `STEP_DEFINITIONS`:

```ts
  {
    key: 'newsletter_d0',
    order: 8,
    name: 'Newsletter — boas-vindas',
    description:
      'Dá as boas-vindas a quem se cadastrou na newsletter da home, com o cupom de primeira compra (se configurado na tela Newsletter).',
    trigger: 'Enviado na hora do cadastro.',
    defaultEnabled: true,
  },
  {
    key: 'newsletter_d3',
    order: 9,
    name: 'Newsletter — quem somos',
    description: 'Apresenta a marca (texto do Quem somos) e ensina a acertar o tamanho do top.',
    trigger: 'Enviado 3 dias depois do cadastro.',
    defaultEnabled: true,
  },
  {
    key: 'newsletter_d7',
    order: 10,
    name: 'Newsletter — mais pedidas',
    description:
      'Mostra as 3 peças que mais venderam em 30 dias e têm estoque. Quem já comprou com o mesmo e-mail não recebe.',
    trigger: 'Enviado 7 dias depois do cadastro.',
    defaultEnabled: true,
  },
```

- [ ] **Passo 6: rodar e ver passar** — o novo spec (4 PASS) e depois o que já existia de e-mail:
  `npx nx test api --testPathPattern=email --skip-nx-cache`.

- [ ] **Passo 7: commit**

```bash
git add apps/api/src/email apps/api/src/email-flow
git commit -m "Newsletter: envio por etapa com interruptor em Fluxo de e-mails"
```

---

### Tarefa 4: `NewsletterService` — cadastro, descadastro e cupom

**Arquivos:**
- Criar: `apps/api/src/newsletter/newsletter.service.ts`
- Teste: `apps/api/src/newsletter/newsletter-cadastro.spec.ts`

**Interfaces:**
- Consome: `EmailService.sendNewsletter` (Tarefa 3), `prisma.newsletterSubscriber` (Tarefa 1).
- Produz (classe `NewsletterService`, construtor `(prisma: PrismaService, email: EmailService)`):
  ```ts
  cupomDeBoasVindas(agora?: Date): Promise<CupomDeBoasVindas | null>
  subscribe(email: string, source?: string, agora?: Date): Promise<{ ok: true }>
  unsubscribe(token: string, agora?: Date): Promise<{ email: string }>   // NotFoundException se o token não existe
  ```

- [ ] **Passo 1: teste que falha** — `apps/api/src/newsletter/newsletter-cadastro.spec.ts`:

```ts
import { NotFoundException } from '@nestjs/common';
import { NewsletterService } from './newsletter.service';

const AGORA = new Date('2026-12-03T12:00:00.000Z');
const DIA = 24 * 60 * 60 * 1000;

function montar(opcoes: {
  existente?: Record<string, unknown> | null;
  settings?: Record<string, unknown> | null;
  cupom?: Record<string, unknown> | null;
} = {}) {
  const prisma = {
    newsletterSubscriber: {
      findUnique: jest.fn(async () => opcoes.existente ?? null),
      create: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'n1', ...data })),
      update: jest.fn(async () => ({})),
    },
    storeSettings: {
      findUnique: jest.fn(async () => opcoes.settings ?? { welcomeCouponCode: 'bemvinda10', welcomeCouponPercent: 10 }),
    },
    coupon: {
      findUnique: jest.fn(async () =>
        opcoes.cupom === undefined ? { active: true, startsAt: null, expiresAt: null } : opcoes.cupom
      ),
    },
  };
  const email = { sendNewsletter: jest.fn(async () => 'enviado') };
  const service = new NewsletterService(prisma as never, email as never);
  return { service, prisma, email };
}

describe('cupom de boas-vindas', () => {
  it('configurado e ativo em Cupons: devolve código em maiúsculas', async () => {
    const t = montar();
    await expect(t.service.cupomDeBoasVindas(AGORA)).resolves.toEqual({ code: 'BEMVINDA10', percent: 10 });
  });

  it('código que não existe em Cupons: sem cupom', async () => {
    const t = montar({ cupom: null });
    await expect(t.service.cupomDeBoasVindas(AGORA)).resolves.toBeNull();
  });

  it('cupom inativo ou vencido: sem cupom', async () => {
    await expect(montar({ cupom: { active: false, startsAt: null, expiresAt: null } }).service.cupomDeBoasVindas(AGORA)).resolves.toBeNull();
    await expect(
      montar({ cupom: { active: true, startsAt: null, expiresAt: new Date(AGORA.getTime() - 1) } }).service.cupomDeBoasVindas(AGORA)
    ).resolves.toBeNull();
  });

  it('percentual zero: sem cupom', async () => {
    const t = montar({ settings: { welcomeCouponCode: 'X', welcomeCouponPercent: 0 } });
    await expect(t.service.cupomDeBoasVindas(AGORA)).resolves.toBeNull();
  });
});

describe('cadastro', () => {
  it('novo: grava minúsculo, agenda D3 em 3 dias e manda o D0 com o cupom', async () => {
    const t = montar();
    await expect(t.service.subscribe('  Ana@Exemplo.COM ', 'home', AGORA)).resolves.toEqual({ ok: true });

    const { data } = (t.prisma.newsletterSubscriber.create.mock.calls[0] as unknown as [{ data: Record<string, unknown> }])[0];
    expect(data.email).toBe('ana@exemplo.com');
    expect(data.step).toBe('d3');
    expect(data.nextSendAt).toEqual(new Date(AGORA.getTime() + 3 * DIA));
    expect(typeof data.unsubscribeToken).toBe('string');
    expect((data.unsubscribeToken as string).length).toBeGreaterThanOrEqual(32);

    expect(t.email.sendNewsletter).toHaveBeenCalledWith('d0', 'ana@exemplo.com', {
      token: data.unsubscribeToken,
      cupom: { code: 'BEMVINDA10', percent: 10 },
    });
  });

  it('repetido e ativo: não grava, não manda nada, responde igual', async () => {
    const t = montar({ existente: { id: 'n1', email: 'ana@exemplo.com', unsubscribedAt: null } });
    await expect(t.service.subscribe('ana@exemplo.com', 'home', AGORA)).resolves.toEqual({ ok: true });
    expect(t.prisma.newsletterSubscriber.create).not.toHaveBeenCalled();
    expect(t.prisma.newsletterSubscriber.update).not.toHaveBeenCalled();
    expect(t.email.sendNewsletter).not.toHaveBeenCalled();
  });

  it('quem tinha saído volta a ficar ativa, sem repetir a sequência nem o cupom', async () => {
    const t = montar({ existente: { id: 'n1', email: 'ana@exemplo.com', unsubscribedAt: new Date('2026-11-01') } });
    await t.service.subscribe('ana@exemplo.com', 'home', AGORA);
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { unsubscribedAt: null, consentedAt: AGORA },
    });
    expect(t.email.sendNewsletter).not.toHaveBeenCalled();
  });

  it('dois cadastros simultâneos (P2002): responde ok sem mandar outro D0', async () => {
    const t = montar();
    t.prisma.newsletterSubscriber.create.mockRejectedValueOnce(Object.assign(new Error('dup'), { code: 'P2002' }));
    await expect(t.service.subscribe('ana@exemplo.com', 'home', AGORA)).resolves.toEqual({ ok: true });
    expect(t.email.sendNewsletter).not.toHaveBeenCalled();
  });

  it('falha no e-mail não derruba o cadastro', async () => {
    const t = montar();
    t.email.sendNewsletter.mockRejectedValueOnce(new Error('resend fora'));
    await expect(t.service.subscribe('ana@exemplo.com', 'home', AGORA)).resolves.toEqual({ ok: true });
  });
});

describe('descadastro', () => {
  it('token válido: marca a saída e devolve o e-mail', async () => {
    const t = montar({ existente: { id: 'n1', email: 'ana@exemplo.com', unsubscribedAt: null } });
    await expect(t.service.unsubscribe('tk', AGORA)).resolves.toEqual({ email: 'ana@exemplo.com' });
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { unsubscribedAt: AGORA },
    });
  });

  it('clicar de novo no link: continua ok e não regrava a data', async () => {
    const t = montar({ existente: { id: 'n1', email: 'ana@exemplo.com', unsubscribedAt: new Date('2026-11-01') } });
    await expect(t.service.unsubscribe('tk', AGORA)).resolves.toEqual({ email: 'ana@exemplo.com' });
    expect(t.prisma.newsletterSubscriber.update).not.toHaveBeenCalled();
  });

  it('token inválido: 404', async () => {
    const t = montar({ existente: null });
    await expect(t.service.unsubscribe('nao-existe', AGORA)).rejects.toBeInstanceOf(NotFoundException);
  });
});
```

- [ ] **Passo 2: rodar e ver falhar** — `npx nx test api --testPathPattern=newsletter-cadastro --skip-nx-cache` → FAIL
  (módulo não encontrado).

- [ ] **Passo 3: implementar** — `apps/api/src/newsletter/newsletter.service.ts`:

```ts
import { forwardRef, Inject, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { EmailService } from '../email/email.service';
import { CupomDeBoasVindas } from '../email/email-templates';

const SETTINGS_ID = 'singleton';
export const DIA_MS = 24 * 60 * 60 * 1000;

function novoToken(): string {
  return randomBytes(24).toString('base64url');
}

@Injectable()
export class NewsletterService {
  private readonly logger = new Logger(NewsletterService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => EmailService))
    private readonly email: EmailService
  ) {}

  /**
   * O cupom só existe para a newsletter se existir em Cupons, ativo e dentro
   * das datas. Prometer um código que dá "cupom inválido" no carrinho é pior
   * do que não prometer nada.
   */
  async cupomDeBoasVindas(agora = new Date()): Promise<CupomDeBoasVindas | null> {
    const s = await this.prisma.storeSettings.findUnique({
      where: { id: SETTINGS_ID },
      select: { welcomeCouponCode: true, welcomeCouponPercent: true },
    });
    const code = s?.welcomeCouponCode?.trim().toUpperCase();
    const percent = s?.welcomeCouponPercent ?? 0;
    if (!code || percent <= 0) return null;

    const cupom = await this.prisma.coupon.findUnique({
      where: { code },
      select: { active: true, startsAt: true, expiresAt: true },
    });
    if (!cupom || !cupom.active) return null;
    if (cupom.startsAt && cupom.startsAt > agora) return null;
    if (cupom.expiresAt && cupom.expiresAt <= agora) return null;
    return { code, percent };
  }

  /**
   * Cadastro pela home. A resposta é sempre a mesma — novo, repetido ou de
   * volta —, para o formulário não virar um jeito de descobrir quem está na
   * lista. Repetido não recomeça a sequência nem ganha outro cupom.
   */
  async subscribe(emailBruto: string, source = 'home', agora = new Date()): Promise<{ ok: true }> {
    const email = emailBruto.trim().toLowerCase();

    const existente = await this.prisma.newsletterSubscriber.findUnique({ where: { email } });
    if (existente) {
      if (existente.unsubscribedAt) {
        await this.prisma.newsletterSubscriber.update({
          where: { id: existente.id },
          data: { unsubscribedAt: null, consentedAt: agora },
        });
      }
      return { ok: true };
    }

    let criada: { email: string; unsubscribeToken: string };
    try {
      criada = await this.prisma.newsletterSubscriber.create({
        data: {
          email,
          source,
          consentedAt: agora,
          step: 'd3',
          nextSendAt: new Date(agora.getTime() + 3 * DIA_MS),
          unsubscribeToken: novoToken(),
        },
      });
    } catch (erro) {
      // Dois cliques ao mesmo tempo: o outro já gravou e já mandou o D0.
      if ((erro as { code?: string }).code === 'P2002') return { ok: true };
      throw erro;
    }

    // D0 na hora, e não no cron: a pessoa acabou de pedir o cupom e está com a
    // loja aberta. Falha de e-mail não pode parecer falha de cadastro.
    try {
      const cupom = await this.cupomDeBoasVindas(agora);
      await this.email.sendNewsletter('d0', criada.email, { token: criada.unsubscribeToken, cupom });
    } catch (erro) {
      this.logger.error(`Boas-vindas da newsletter falhou para ${criada.email}: ${erro}`);
    }
    return { ok: true };
  }

  /** Um clique, sem login. Clicar de novo no mesmo link continua dando certo. */
  async unsubscribe(token: string, agora = new Date()): Promise<{ email: string }> {
    const inscrita = await this.prisma.newsletterSubscriber.findUnique({ where: { unsubscribeToken: token } });
    if (!inscrita) throw new NotFoundException('Link não encontrado');
    if (!inscrita.unsubscribedAt) {
      await this.prisma.newsletterSubscriber.update({
        where: { id: inscrita.id },
        data: { unsubscribedAt: agora },
      });
    }
    return { email: inscrita.email };
  }
}
```

Atenção ao mock: `findUnique` serve tanto para `email` quanto para `unsubscribeToken` no teste, e é isso que se quer.

- [ ] **Passo 4: rodar e ver passar** — mesmo comando, 12 PASS.

- [ ] **Passo 5: commit**

```bash
git add apps/api/src/newsletter
git commit -m "Newsletter: cadastro, descadastro e cupom de boas-vindas validado em Cupons"
```

---

### Tarefa 5: D3 e D7 no varredor

**Arquivos:**
- Modificar: `apps/api/src/newsletter/newsletter.service.ts` (métodos `runScheduled` e `maisVendidas`)
- Modificar: `apps/api/src/email/email-scheduler.service.ts`
- Teste: `apps/api/src/newsletter/newsletter-sequencia.spec.ts`

**Interfaces:**
- Produz: `NewsletterService.runScheduled(agora?: Date): Promise<{ enviados: number; pulados: number; falhas: number }>`
- `EmailSchedulerService` recebe `NewsletterService` no construtor (5º parâmetro, `forwardRef`) e devolve
  `newsletterSent` no resultado de `runScheduled`.

- [ ] **Passo 1: teste que falha** — `apps/api/src/newsletter/newsletter-sequencia.spec.ts`:

```ts
import { NewsletterService } from './newsletter.service';

const AGORA = new Date('2026-12-10T12:00:00.000Z');
const DIA = 24 * 60 * 60 * 1000;

function inscrita(campos: Record<string, unknown>) {
  return { id: 'n1', email: 'ana@exemplo.com', unsubscribeToken: 'tk1', unsubscribedAt: null, ...campos };
}

function montar(opcoes: { devidas: Record<string, unknown>[]; pedidosPagos?: number }) {
  const prisma = {
    newsletterSubscriber: {
      findMany: jest.fn(async () => opcoes.devidas),
      update: jest.fn(async () => ({})),
    },
    storeSettings: { findUnique: jest.fn(async () => null) },
    coupon: { findUnique: jest.fn(async () => null) },
    order: { count: jest.fn(async () => opcoes.pedidosPagos ?? 0) },
    orderItem: {
      groupBy: jest.fn(async () => [
        { productId: 'p2', _sum: { quantity: 9 } },
        { productId: 'p1', _sum: { quantity: 5 } },
      ]),
    },
    product: {
      findMany: jest.fn(async () => [
        { id: 'p1', name: 'Top Preto', slug: 'top-preto', price: 129.9 },
        { id: 'p2', name: 'Legging Preta', slug: 'legging-preta', price: 189.9 },
      ]),
    },
  };
  const email = { sendNewsletter: jest.fn(async () => 'enviado') };
  const service = new NewsletterService(prisma as never, email as never);
  return { service, prisma, email };
}

describe('sequência da newsletter no varredor', () => {
  it('só busca ativas com etapa vencida', async () => {
    const t = montar({ devidas: [] });
    await t.service.runScheduled(AGORA);
    expect(t.prisma.newsletterSubscriber.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { unsubscribedAt: null, step: { in: ['d3', 'd7'] }, nextSendAt: { lte: AGORA } },
      })
    );
  });

  it('D3 vencido: envia e agenda o D7 para 4 dias depois', async () => {
    const t = montar({ devidas: [inscrita({ step: 'd3' })] });
    const r = await t.service.runScheduled(AGORA);
    expect(t.email.sendNewsletter).toHaveBeenCalledWith('d3', 'ana@exemplo.com', { token: 'tk1', cupom: null });
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { step: 'd7', nextSendAt: new Date(AGORA.getTime() + 4 * DIA) },
    });
    expect(r).toEqual({ enviados: 1, pulados: 0, falhas: 0 });
  });

  it('D7 para quem não comprou: as mais vendidas na ordem de venda, e encerra', async () => {
    const t = montar({ devidas: [inscrita({ step: 'd7' })] });
    await t.service.runScheduled(AGORA);
    expect(t.email.sendNewsletter).toHaveBeenCalledWith('d7', 'ana@exemplo.com', {
      token: 'tk1',
      cupom: null,
      produtos: [
        { name: 'Legging Preta', slug: 'legging-preta', price: 189.9 },
        { name: 'Top Preto', slug: 'top-preto', price: 129.9 },
      ],
    });
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { step: 'fim', nextSendAt: null },
    });
  });

  it('D7 é pulado para quem já tem pedido pago com o mesmo e-mail', async () => {
    const t = montar({ devidas: [inscrita({ step: 'd7' })], pedidosPagos: 1 });
    const r = await t.service.runScheduled(AGORA);
    expect(t.email.sendNewsletter).not.toHaveBeenCalled();
    expect(t.prisma.order.count).toHaveBeenCalledWith({
      where: {
        customerEmail: { equals: 'ana@exemplo.com', mode: 'insensitive' },
        status: { in: ['pago', 'enviado'] },
      },
    });
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledWith({
      where: { id: 'n1' },
      data: { step: 'fim', nextSendAt: null },
    });
    expect(r).toEqual({ enviados: 0, pulados: 1, falhas: 0 });
  });

  it('etapa desligada: avança sem enviar (não dispara atrasado quando religar)', async () => {
    const t = montar({ devidas: [inscrita({ step: 'd3' })] });
    t.email.sendNewsletter.mockResolvedValueOnce('desligado');
    const r = await t.service.runScheduled(AGORA);
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalled();
    expect(r).toEqual({ enviados: 0, pulados: 1, falhas: 0 });
  });

  it('falha de uma não trava as outras, e a dela fica para a próxima rodada', async () => {
    const t = montar({
      devidas: [inscrita({ id: 'n1', step: 'd3' }), inscrita({ id: 'n2', email: 'bia@exemplo.com', step: 'd3' })],
    });
    t.email.sendNewsletter.mockRejectedValueOnce(new Error('resend fora')).mockResolvedValueOnce('enviado');
    const r = await t.service.runScheduled(AGORA);
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledTimes(1);
    expect(t.prisma.newsletterSubscriber.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'n2' } }));
    expect(r).toEqual({ enviados: 1, pulados: 0, falhas: 1 });
  });

  it('Resend recusou ("falhou"): não avança', async () => {
    const t = montar({ devidas: [inscrita({ step: 'd3' })] });
    t.email.sendNewsletter.mockResolvedValueOnce('falhou');
    const r = await t.service.runScheduled(AGORA);
    expect(t.prisma.newsletterSubscriber.update).not.toHaveBeenCalled();
    expect(r).toEqual({ enviados: 0, pulados: 0, falhas: 1 });
  });
});
```

- [ ] **Passo 2: rodar e ver falhar** — `npx nx test api --testPathPattern=newsletter-sequencia --skip-nx-cache` → FAIL
  (`runScheduled is not a function`).

- [ ] **Passo 3: implementar.** Em `newsletter.service.ts`, no topo:

```ts
import { ProdutoDaVitrine } from '../email/email-templates';

/** Os mesmos status que contam como dinheiro recebido no resto da API. */
const STATUS_PAGOS = ['pago', 'enviado'];
const LOTE = 100;
```

e na classe:

```ts
  /**
   * D3 e D7, no varredor de 30 em 30 minutos. Cada inscrita é independente:
   * se o envio de uma falha, a etapa dela fica como está e volta na próxima
   * rodada; as outras seguem.
   */
  async runScheduled(agora = new Date()): Promise<{ enviados: number; pulados: number; falhas: number }> {
    const resultado = { enviados: 0, pulados: 0, falhas: 0 };
    const devidas = await this.prisma.newsletterSubscriber.findMany({
      where: { unsubscribedAt: null, step: { in: ['d3', 'd7'] }, nextSendAt: { lte: agora } },
      orderBy: { nextSendAt: 'asc' },
      take: LOTE,
    });
    if (devidas.length === 0) return resultado;

    const cupom = await this.cupomDeBoasVindas(agora);
    let vitrine: ProdutoDaVitrine[] | null = null;

    for (const inscrita of devidas) {
      try {
        if (inscrita.step === 'd3') {
          const r = await this.email.sendNewsletter('d3', inscrita.email, { token: inscrita.unsubscribeToken, cupom });
          if (r === 'falhou') {
            resultado.falhas++;
            continue;
          }
          await this.prisma.newsletterSubscriber.update({
            where: { id: inscrita.id },
            data: { step: 'd7', nextSendAt: new Date(agora.getTime() + 4 * DIA_MS) },
          });
          resultado[r === 'enviado' ? 'enviados' : 'pulados']++;
          continue;
        }

        // D7: quem já comprou não precisa de "ainda escolhendo?".
        const pedidosPagos = await this.prisma.order.count({
          where: {
            customerEmail: { equals: inscrita.email, mode: 'insensitive' },
            status: { in: STATUS_PAGOS },
          },
        });
        let r: 'enviado' | 'desligado' | 'falhou' | 'comprou' = 'comprou';
        if (pedidosPagos === 0) {
          vitrine ??= await this.maisVendidas(agora);
          r = await this.email.sendNewsletter('d7', inscrita.email, {
            token: inscrita.unsubscribeToken,
            cupom,
            produtos: vitrine,
          });
        }
        if (r === 'falhou') {
          resultado.falhas++;
          continue;
        }
        await this.prisma.newsletterSubscriber.update({
          where: { id: inscrita.id },
          data: { step: 'fim', nextSendAt: null },
        });
        resultado[r === 'enviado' ? 'enviados' : 'pulados']++;
      } catch (erro) {
        resultado.falhas++;
        this.logger.error(`Newsletter ${inscrita.step} falhou para ${inscrita.email}: ${erro}`);
      }
    }
    return resultado;
  }

  /** As 3 mais vendidas em 30 dias que têm alguma variação em estoque. */
  private async maisVendidas(agora: Date): Promise<ProdutoDaVitrine[]> {
    const grupos = await this.prisma.orderItem.groupBy({
      by: ['productId'],
      where: { order: { status: { in: STATUS_PAGOS }, createdAt: { gte: new Date(agora.getTime() - 30 * DIA_MS) } } },
      _sum: { quantity: true },
      orderBy: { _sum: { quantity: 'desc' } },
      take: 20,
    });
    const ids = grupos.map((g) => g.productId);
    if (ids.length === 0) return [];

    const produtos = await this.prisma.product.findMany({
      where: { id: { in: ids }, active: true, variants: { some: { stock: { gt: 0 } } } },
      select: { id: true, name: true, slug: true, price: true },
    });
    const porId = new Map(produtos.map((p) => [p.id, p]));
    return ids
      .map((id) => porId.get(id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p))
      .slice(0, 3)
      .map(({ name, slug, price }) => ({ name, slug, price }));
  }
```

Se o TypeScript reclamar do `groupBy` com `orderBy` + `take` (exige `orderBy` quando há `take` — já tem), ajuste
o tipo do retorno com `as { productId: string }[]` só na linha do `map`.

- [ ] **Passo 4: rodar e ver passar** — mesmo comando, 7 PASS.

- [ ] **Passo 5: ligar no varredor.** Em `email-scheduler.service.ts`:

```ts
import { NewsletterService } from '../newsletter/newsletter.service';
```

No construtor, depois de `etiqueta`:

```ts
    // Circular como os outros: a newsletter manda e-mail, e é o varredor de
    // e-mails que dispara as etapas D3 e D7.
    @Inject(forwardRef(() => NewsletterService))
    private readonly newsletter: NewsletterService
```

Depois do bloco de `notifyRestocked`:

```ts
    const newsletter = await this.newsletter.runScheduled(now).catch((err) => {
      this.logger.error(`Falha ao processar a newsletter: ${err}`);
      return { enviados: 0, pulados: 0, falhas: 0 };
    });
```

Acrescentar `${newsletter.enviados} e-mails de newsletter` ao `logger.log` e `newsletterSent: newsletter.enviados`
ao objeto devolvido.

Procure specs que constroem `EmailSchedulerService` (`grep -rln "new EmailSchedulerService" apps/api/src`) e passe
um 5º argumento `{ runScheduled: jest.fn(async () => ({ enviados: 0, pulados: 0, falhas: 0 })) } as never`.

- [ ] **Passo 6: commit** (o módulo é registrado na Tarefa 6; o build só fecha lá)

```bash
git add apps/api/src/newsletter apps/api/src/email/email-scheduler.service.ts
git commit -m "Newsletter: D3 e D7 no varredor, D7 pulado para quem já comprou"
```

---

### Tarefa 6: Rotas, módulo, painel e CSV

**Arquivos:**
- Criar: `apps/api/src/newsletter/dto/newsletter.dto.ts`
- Criar: `apps/api/src/newsletter/newsletter.controller.ts`
- Criar: `apps/api/src/newsletter/newsletter.module.ts`
- Criar: `apps/api/src/newsletter/csv.ts`
- Modificar: `apps/api/src/newsletter/newsletter.service.ts` (métodos `painel` e `exportarCsv`)
- Modificar: `apps/api/src/email/email.module.ts` (importar `forwardRef(() => NewsletterModule)`)
- Modificar: `apps/api/src/app/app.module.ts` (importar `NewsletterModule`)
- Teste: `apps/api/src/newsletter/newsletter-painel.spec.ts`

**Interfaces:**
- Rotas:
  - `POST /newsletter` (público, 5 por IP a cada 10 min) `{ email }` → `{ ok: true }`
  - `GET /newsletter/oferta` (público) → `{ percent: number }` (0 = sem cupom válido)
  - `POST /newsletter/descadastro` (público, 20 por IP a cada 10 min) `{ token }` → `{ email }` | 404
  - `GET /newsletter` (admin) → `PainelDaNewsletter`
  - `GET /newsletter/exportar` (admin) → `{ csv: string }`
- Produz:
  ```ts
  export interface InscritaNoPainel { id: string; email: string; source: string; createdAt: Date;
    unsubscribedAt: Date | null; step: string; jaComprou: boolean }
  export interface PainelDaNewsletter { inscritas: InscritaNoPainel[];
    cupom: { code: string | null; percent: number; valido: boolean } }
  export function linhaCsv(celulas: string[]): string
  ```

- [ ] **Passo 1: teste que falha** — `apps/api/src/newsletter/newsletter-painel.spec.ts`:

```ts
import { linhaCsv } from './csv';
import { NewsletterService } from './newsletter.service';

const INSCRITAS = [
  { id: 'n1', email: 'ana@exemplo.com', source: 'home', createdAt: new Date('2026-12-01T10:00:00Z'), unsubscribedAt: null, step: 'd3' },
  { id: 'n2', email: 'bia@exemplo.com', source: 'home', createdAt: new Date('2026-11-20T10:00:00Z'), unsubscribedAt: new Date('2026-11-25'), step: 'd7' },
  { id: 'n3', email: 'cia@exemplo.com', source: 'home', createdAt: new Date('2026-11-10T10:00:00Z'), unsubscribedAt: null, step: 'fim' },
];

function montar() {
  const prisma = {
    newsletterSubscriber: { findMany: jest.fn(async () => INSCRITAS) },
    order: { findMany: jest.fn(async () => [{ customerEmail: 'CIA@exemplo.com' }]) },
    storeSettings: { findUnique: jest.fn(async () => ({ welcomeCouponCode: 'BEMVINDA10', welcomeCouponPercent: 10 })) },
    coupon: { findUnique: jest.fn(async () => null) },
  };
  return { service: new NewsletterService(prisma as never, {} as never), prisma };
}

describe('linhaCsv', () => {
  it('protege contra fórmula e aspas', () => {
    expect(linhaCsv(['=cmd@x.com', 'a"b', 'ok'])).toBe(`"'=cmd@x.com","a""b",ok`);
  });
});

describe('painel da newsletter', () => {
  it('marca quem já comprou (sem diferenciar maiúsculas) e mostra o cupom configurado mas inválido', async () => {
    const t = montar();
    const p = await t.service.painel();
    expect(p.inscritas.find((i) => i.email === 'cia@exemplo.com')?.jaComprou).toBe(true);
    expect(p.inscritas.find((i) => i.email === 'ana@exemplo.com')?.jaComprou).toBe(false);
    expect(p.cupom).toEqual({ code: 'BEMVINDA10', percent: 10, valido: false });
  });

  it('CSV só com ativas', async () => {
    const t = montar();
    const { csv } = await t.service.exportarCsv();
    const linhas = csv.trim().split('\n');
    expect(linhas[0]).toBe('email,inscrita_em,ja_comprou');
    expect(linhas).toHaveLength(3);
    expect(csv).not.toContain('bia@exemplo.com');
    expect(csv).toContain('cia@exemplo.com,2026-11-10,sim');
  });
});
```

- [ ] **Passo 2: rodar e ver falhar** — `npx nx test api --testPathPattern=newsletter-painel --skip-nx-cache` → FAIL.

- [ ] **Passo 3: `csv.ts`**

```ts
/**
 * Uma linha de CSV. Célula que começa com = + - @ ganha um apóstrofo: aberta no
 * Excel, viraria fórmula (e e-mail vem de formulário público).
 */
export function linhaCsv(celulas: string[]): string {
  return celulas
    .map((c) => {
      const segura = /^[=+\-@]/.test(c) ? `'${c}` : c;
      return /[",\n']/.test(segura) ? `"${segura.replace(/"/g, '""')}"` : segura;
    })
    .join(',');
}
```

- [ ] **Passo 4: `painel` e `exportarCsv`** em `newsletter.service.ts` (importar `linhaCsv` de `./csv`):

```ts
export interface InscritaNoPainel {
  id: string;
  email: string;
  source: string;
  createdAt: Date;
  unsubscribedAt: Date | null;
  step: string;
  jaComprou: boolean;
}

export interface PainelDaNewsletter {
  inscritas: InscritaNoPainel[];
  cupom: { code: string | null; percent: number; valido: boolean };
}
```

```ts
  async painel(agora = new Date()): Promise<PainelDaNewsletter> {
    const inscritas = await this.prisma.newsletterSubscriber.findMany({
      orderBy: { createdAt: 'desc' },
      select: { id: true, email: true, source: true, createdAt: true, unsubscribedAt: true, step: true },
    });
    const compradoras = inscritas.length
      ? await this.prisma.order.findMany({
          where: {
            customerEmail: { in: inscritas.map((i) => i.email), mode: 'insensitive' },
            status: { in: STATUS_PAGOS },
          },
          select: { customerEmail: true },
          distinct: ['customerEmail'],
        })
      : [];
    const comprou = new Set(compradoras.map((o) => o.customerEmail.toLowerCase()));

    const s = await this.prisma.storeSettings.findUnique({
      where: { id: SETTINGS_ID },
      select: { welcomeCouponCode: true, welcomeCouponPercent: true },
    });
    const valido = (await this.cupomDeBoasVindas(agora)) !== null;

    return {
      inscritas: inscritas.map((i) => ({ ...i, jaComprou: comprou.has(i.email) })),
      cupom: {
        code: s?.welcomeCouponCode?.trim().toUpperCase() || null,
        percent: s?.welcomeCouponPercent ?? 0,
        valido,
      },
    };
  }

  /** Para público personalizado no Meta. Só ativas: quem saiu não pode ir. */
  async exportarCsv(): Promise<{ csv: string }> {
    const { inscritas } = await this.painel();
    const linhas = inscritas
      .filter((i) => !i.unsubscribedAt)
      .map((i) => linhaCsv([i.email, i.createdAt.toISOString().slice(0, 10), i.jaComprou ? 'sim' : 'nao']));
    return { csv: [linhaCsv(['email', 'inscrita_em', 'ja_comprou']), ...linhas].join('\n') + '\n' };
  }
```

- [ ] **Passo 5: rodar e ver passar** — 3 PASS.

- [ ] **Passo 6: DTOs** — `dto/newsletter.dto.ts`:

```ts
import { IsEmail, IsString, MaxLength } from 'class-validator';

export class InscreverNaNewsletterDto {
  @IsEmail({}, { message: 'Informe um e-mail válido.' })
  @MaxLength(200)
  email!: string;
}

export class DescadastroDto {
  @IsString()
  @MaxLength(100)
  token!: string;
}
```

- [ ] **Passo 7: controller** — `newsletter.controller.ts`:

```ts
import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { Public } from '../auth/public.decorator';
import { LimitePorIp } from '../common/limite-por-ip.guard';
import { DescadastroDto, InscreverNaNewsletterDto } from './dto/newsletter.dto';
import { NewsletterService } from './newsletter.service';

@Controller('newsletter')
export class NewsletterController {
  constructor(private readonly newsletter: NewsletterService) {}

  /**
   * Público, e apertado como o avise-me: esta rota manda e-mail com o domínio
   * da loja, e um script cadastrando mil endereços queimaria a reputação de
   * envio — e aí o "pagamento aprovado" da cliente de verdade cai em spam.
   */
  @Public()
  @UseGuards(
    LimitePorIp({
      max: 5,
      janelaMs: 10 * 60 * 1000,
      mensagem: 'Muitos cadastros seguidos. Espere {minutos} minuto(s) e tente de novo.',
    })
  )
  @Post()
  inscrever(@Body() dto: InscreverNaNewsletterDto) {
    return this.newsletter.subscribe(dto.email, 'home');
  }

  /** A home só promete desconto se o cupom existir de verdade. */
  @Public()
  @Get('oferta')
  async oferta() {
    const cupom = await this.newsletter.cupomDeBoasVindas();
    return { percent: cupom?.percent ?? 0 };
  }

  @Public()
  @UseGuards(
    LimitePorIp({
      max: 20,
      janelaMs: 10 * 60 * 1000,
      mensagem: 'Muitas tentativas. Espere {minutos} minuto(s).',
    })
  )
  @Post('descadastro')
  descadastrar(@Body() dto: DescadastroDto) {
    return this.newsletter.unsubscribe(dto.token);
  }

  /** Lista nominal. Admin — é dado pessoal. */
  @Get()
  painel() {
    return this.newsletter.painel();
  }

  @Get('exportar')
  exportar() {
    return this.newsletter.exportarCsv();
  }
}
```

Confira em `apps/api/src/common/limite-por-ip.guard.ts` que duas chamadas a `LimitePorIp(...)` têm contadores
separados; se compartilharem um mapa global, inclua a rota na chave (leia o arquivo antes de decidir).

- [ ] **Passo 8: módulo e registro**

`newsletter.module.ts`:

```ts
import { forwardRef, Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { EmailModule } from '../email/email.module';
import { NewsletterController } from './newsletter.controller';
import { NewsletterService } from './newsletter.service';

@Module({
  imports: [PrismaModule, forwardRef(() => EmailModule)],
  controllers: [NewsletterController],
  providers: [NewsletterService],
  exports: [NewsletterService],
})
export class NewsletterModule {}
```

Em `email.module.ts`: `import { NewsletterModule } from '../newsletter/newsletter.module';` e
`forwardRef(() => NewsletterModule)` na lista de `imports`. Em `app.module.ts`: importar e incluir `NewsletterModule`
depois de `StockAlertsModule`.

- [ ] **Passo 9: suíte inteira e build**

```bash
npx nx test api --skip-nx-cache
npx nx build api
```
Esperado: todos os testes passam (261 antigos + 32 novos) e o build fecha sem erro.

- [ ] **Passo 10: commit**

```bash
git add apps/api/src
git commit -m "Newsletter: rotas públicas de cadastro e descadastro, painel e CSV no admin"
```

---

### Tarefa 7: Loja — formulário, home e descadastro

**Arquivos:**
- Modificar: `apps/storefront/src/lib/api.ts` (duas funções novas, depois de `registerStockAlert`)
- Modificar: `apps/storefront/src/components/newsletter-form.tsx`
- Modificar: `apps/storefront/src/app/page.tsx` (seção NEWSLETTER, ~linha 263)
- Modificar: `apps/storefront/src/app/descadastro/unsubscribe-client.tsx`
- Teste: `apps/storefront/src/components/newsletter-form.spec.tsx`

**Interfaces:**
- Produz:
  ```ts
  subscribeNewsletter(email: string): Promise<{ ok: boolean; message: string }>
  getNewsletterOffer(): Promise<number>   // percent; 0 se não houver cupom ou a API falhar
  NewsletterForm({ comDesconto }: { comDesconto: boolean })
  ```

- [ ] **Passo 1: teste que falha** — `apps/storefront/src/components/newsletter-form.spec.tsx`:

```tsx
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
```

- [ ] **Passo 2: rodar e ver falhar** — `npx nx test storefront --testPathPattern=newsletter-form` → FAIL. Se o erro
  for de ambiente (`document is not defined`), acrescente `/** @jest-environment jsdom */` na primeira linha do spec
  e rode de novo até a falha ser a esperada (consentimento ausente / prop ignorada).

- [ ] **Passo 3: api.ts** — depois de `registerStockAlert`:

```ts
/** Cadastro na newsletter da home. Como o avise-me: devolve objeto, nunca lança. */
export async function subscribeNewsletter(email: string): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch(`${API_URL}/newsletter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    });
    if (res.ok) return { ok: true, message: '' };
    const body = await res.json().catch(() => ({}));
    const message = Array.isArray(body?.message) ? body.message[0] : body?.message;
    return { ok: false, message: message || 'Não foi possível cadastrar agora. Tente de novo.' };
  } catch {
    return { ok: false, message: 'Não foi possível cadastrar agora. Tente de novo.' };
  }
}

/**
 * O desconto que a home pode prometer. Zero quando não há cupom válido — ou
 * quando a API não responde: na dúvida, não prometer.
 */
export async function getNewsletterOffer(): Promise<number> {
  try {
    const res = await fetch(`${API_URL}/newsletter/oferta`, { next: { revalidate: 60 } });
    if (!res.ok) return 0;
    const body = (await res.json()) as { percent?: number };
    return typeof body.percent === 'number' ? body.percent : 0;
  } catch {
    return 0;
  }
}
```

- [ ] **Passo 4: formulário** — substituir `newsletter-form.tsx` inteiro:

```tsx
'use client';

import { useState, type FormEvent } from 'react';
import { subscribeNewsletter } from '../lib/api';

/**
 * Antes este formulário mostrava "Prontinho!" e jogava o e-mail fora. Agora o
 * "Prontinho!" só aparece depois que a API guardou o cadastro.
 */
export function NewsletterForm({ comDesconto }: { comDesconto: boolean }) {
  const [email, setEmail] = useState('');
  const [estado, setEstado] = useState<'livre' | 'enviando' | 'feito'>('livre');
  const [erro, setErro] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!email || estado === 'enviando') return;
    setEstado('enviando');
    setErro('');
    const r = await subscribeNewsletter(email.trim());
    if (r.ok) {
      setEstado('feito');
    } else {
      setErro(r.message);
      setEstado('livre');
    }
  }

  if (estado === 'feito') {
    return (
      <p role="status" className="border border-ink/15 bg-white px-6 py-4 text-sm font-medium text-ink">
        Prontinho! {comDesconto ? 'Seu cupom está a caminho de' : 'Você vai receber nossas novidades em'} {email}.
      </p>
    );
  }

  return (
    <div className="w-full max-w-md">
      <form onSubmit={handleSubmit} className="flex w-full flex-col gap-3 sm:flex-row">
        <label htmlFor="newsletter-email" className="sr-only">
          Seu melhor e-mail
        </label>
        <input
          id="newsletter-email"
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Seu melhor e-mail"
          className="w-full flex-1 border border-ink/20 bg-white px-5 py-4 text-sm text-ink placeholder:text-ink/50 focus:border-ink focus:outline-none"
        />
        <button type="submit" disabled={estado === 'enviando'} className="btn-primary shrink-0 disabled:opacity-60">
          {estado === 'enviando' ? 'Enviando...' : comDesconto ? 'Quero descontos' : 'Quero receber'}
        </button>
      </form>
      {erro && (
        <p role="alert" className="mt-2 text-sm text-red-600">
          {erro}
        </p>
      )}
      <p className="mt-3 text-xs leading-relaxed text-ink/50">
        Ao se cadastrar você aceita receber novidades e promoções da NO EXCUSE por e-mail. Dá para sair a qualquer
        momento, pelo link no fim de cada e-mail.
      </p>
    </div>
  );
}
```

- [ ] **Passo 5: rodar e ver passar** — 4 PASS.

- [ ] **Passo 6: home.** Em `apps/storefront/src/app/page.tsx`, importar `getNewsletterOffer` de `../lib/api` (junto
  dos imports que já vêm de lá) e, dentro de `HomePage`, perto de onde `settings` é obtido:

```ts
  // Sem cupom válido, a seção não promete desconto — o título das
  // Configurações costuma falar em "10%".
  const ofertaDaNewsletter = await getNewsletterOffer();
  const tituloNewsletter = ofertaDaNewsletter > 0 ? settings.newsletterTitle : 'Novidades em primeira mão';
  const fraseNewsletter =
    ofertaDaNewsletter > 0 ? settings.newsletterSubtitle : 'Lançamentos e reposições direto no seu e-mail.';
```

Na seção NEWSLETTER trocar `{settings.newsletterTitle}` por `{tituloNewsletter}`, `{settings.newsletterSubtitle}`
por `{fraseNewsletter}` e `<NewsletterForm />` por `<NewsletterForm comDesconto={ofertaDaNewsletter > 0} />`.
(Se `settings` vier de um `Promise.all`, coloque `getNewsletterOffer()` no mesmo `Promise.all`.)

- [ ] **Passo 7: descadastro aceita `?t=`.** Substituir `unsubscribe-client.tsx` inteiro:

```tsx
'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3333/api';

type Estado = 'carregando' | 'saiu-carrinho' | 'saiu-newsletter' | 'voltou' | 'erro';

/**
 * Descadastro de um clique, aberto pelo link no rodapé do e-mail.
 *
 * Acontece sozinho ao abrir a página: obrigar a clicar mais uma vez, ou a fazer
 * login, é exatamente o atrito que a LGPD não admite para o direito de oposição.
 *
 * `?c=` é o lembrete de carrinho; `?t=` é a newsletter.
 */
export function UnsubscribeClient() {
  const searchParams = useSearchParams();
  const cartId = searchParams.get('c') ?? '';
  const token = searchParams.get('t') ?? '';
  const [estado, setEstado] = useState<Estado>('carregando');
  const [email, setEmail] = useState('');

  useEffect(() => {
    if (token) {
      fetch(`${API_URL}/newsletter/descadastro`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      })
        .then(async (res) => {
          if (!res.ok) return setEstado('erro');
          const body = (await res.json().catch(() => ({}))) as { email?: string };
          setEmail(body.email ?? '');
          setEstado('saiu-newsletter');
        })
        .catch(() => setEstado('erro'));
      return;
    }
    if (cartId) {
      fetch(`${API_URL}/abandoned-cart/${encodeURIComponent(cartId)}/unsubscribe`, { method: 'POST' })
        .then((res) => setEstado(res.ok ? 'saiu-carrinho' : 'erro'))
        .catch(() => setEstado('erro'));
      return;
    }
    setEstado('erro');
  }, [cartId, token]);

  async function voltarParaLista() {
    const res = await fetch(`${API_URL}/newsletter`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
    }).catch(() => null);
    if (res?.ok) setEstado('voltou');
  }

  return (
    <div className="container-page flex flex-col items-center gap-5 py-28 text-center">
      <p className="eyebrow text-ink/50">Descadastro</p>

      {estado === 'carregando' && (
        <p className="text-sm text-ink/60" role="status">
          Removendo seu e-mail...
        </p>
      )}

      {estado === 'saiu-carrinho' && (
        <>
          <h1 className="section-title">Pronto, você saiu da lista</h1>
          <p className="max-w-md text-sm leading-relaxed text-ink/60">
            Apagamos seu e-mail dos lembretes de carrinho. Você continua recebendo apenas os avisos dos pedidos que
            fizer.
          </p>
        </>
      )}

      {estado === 'saiu-newsletter' && (
        <>
          <h1 className="section-title">Pronto, você saiu da lista</h1>
          <p className="max-w-md text-sm leading-relaxed text-ink/60">
            {email ? <strong>{email}</strong> : 'Seu e-mail'} não vai mais receber novidades e promoções. E-mails dos
            seus pedidos (confirmação, envio, rastreio) continuam chegando normalmente.
          </p>
          <p className="max-w-md text-sm leading-relaxed text-ink/60">
            Se o seu cupom de boas-vindas ainda não foi usado, ele continua valendo.
          </p>
        </>
      )}

      {estado === 'voltou' && (
        <>
          <h1 className="section-title">Que bom, você voltou</h1>
          <p className="max-w-md text-sm leading-relaxed text-ink/60">
            Você volta a receber nossas novidades por e-mail.
          </p>
        </>
      )}

      {estado === 'erro' && (
        <>
          <h1 className="section-title">Link não encontrado</h1>
          <p className="max-w-md text-sm leading-relaxed text-ink/60">
            Esse link de descadastro não é válido. Se você continua recebendo nossos e-mails, responda qualquer um
            deles pedindo para sair, que a gente tira na mão.
          </p>
        </>
      )}

      <Link href="/produtos" className="btn-primary mt-2">
        Voltar para a loja
      </Link>

      {estado === 'saiu-newsletter' && email && (
        <button type="button" onClick={voltarParaLista} className="text-xs text-ink/50 underline underline-offset-2">
          Saiu sem querer? Voltar para a lista
        </button>
      )}
    </div>
  );
}
```

- [ ] **Passo 8: testes e build da loja**

```bash
npx nx test storefront
npx nx build storefront
```
Esperado: 12 testes PASS (8 antigos + 4) e build limpo.

- [ ] **Passo 9: commit**

```bash
git add apps/storefront/src
git commit -m "Loja: newsletter da home grava de verdade, sem prometer cupom que não existe; descadastro da newsletter"
```

---

### Tarefa 8: Admin — tela Newsletter

**Arquivos:**
- Criar: `apps/admin/src/app/newsletter/page.tsx`
- Modificar: `apps/admin/src/components/sidebar.tsx` (item depois de `/clientes`)
- Modificar: `apps/admin/src/app/page.tsx` (item em `tools`, depois de `/avise-me`)

**Interfaces:**
- Consome: `GET /newsletter`, `GET /newsletter/exportar`, `PATCH /settings` com
  `{ welcomeCouponCode, welcomeCouponPercent }`, `GET /email-flow`, `PATCH /email-flow/:key` com `{ enabled }`.

O admin não tem Jest; esta tarefa é verificada pelo build e à mão no Passo 4.

- [ ] **Passo 1: página** — `apps/admin/src/app/newsletter/page.tsx`:

```tsx
'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { TopBar } from '../../components/top-bar';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';

interface Inscrita {
  id: string;
  email: string;
  source: string;
  createdAt: string;
  unsubscribedAt: string | null;
  step: string;
  jaComprou: boolean;
}

interface Painel {
  inscritas: Inscrita[];
  cupom: { code: string | null; percent: number; valido: boolean };
}

interface EtapaDoFluxo {
  key: string;
  name: string;
  trigger: string;
  enabled: boolean;
}

type Filtro = 'ativas' | 'compraram' | 'sairam' | 'todas';

const SETE_DIAS = 7 * 24 * 60 * 60 * 1000;

export default function NewsletterPage() {
  const [painel, setPainel] = useState<Painel | null>(null);
  const [etapas, setEtapas] = useState<EtapaDoFluxo[]>([]);
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('ativas');
  const [codigo, setCodigo] = useState('');
  const [percentual, setPercentual] = useState('');
  const [salvando, setSalvando] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const [p, fluxo] = await Promise.all([
        api.get<Painel>('/newsletter'),
        api.get<EtapaDoFluxo[]>('/email-flow'),
      ]);
      setPainel(p);
      setCodigo(p.cupom.code ?? '');
      setPercentual(p.cupom.percent ? String(p.cupom.percent) : '');
      setEtapas(fluxo.filter((e) => e.key.startsWith('newsletter_')));
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível carregar.');
    }
  }, []);

  useEffect(() => {
    carregar();
  }, [carregar]);

  const numeros = useMemo(() => {
    const todas = painel?.inscritas ?? [];
    const ativas = todas.filter((i) => !i.unsubscribedAt);
    const desde = Date.now() - SETE_DIAS;
    return {
      ativas: ativas.length,
      novas: ativas.filter((i) => new Date(i.createdAt).getTime() >= desde).length,
      compraram: ativas.filter((i) => i.jaComprou).length,
      sairam: todas.length - ativas.length,
    };
  }, [painel]);

  const lista = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return (painel?.inscritas ?? [])
      .filter((i) => {
        if (filtro === 'ativas') return !i.unsubscribedAt;
        if (filtro === 'compraram') return !i.unsubscribedAt && i.jaComprou;
        if (filtro === 'sairam') return Boolean(i.unsubscribedAt);
        return true;
      })
      .filter((i) => !termo || i.email.includes(termo));
  }, [painel, busca, filtro]);

  async function salvarCupom() {
    setSalvando(true);
    setErro('');
    try {
      await api.patch('/settings', {
        welcomeCouponCode: codigo.trim().toUpperCase(),
        welcomeCouponPercent: Number(percentual) || 0,
      });
      await carregar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível salvar o cupom.');
    } finally {
      setSalvando(false);
    }
  }

  async function alternar(etapa: EtapaDoFluxo) {
    try {
      const fluxo = await api.patch<EtapaDoFluxo[]>(`/email-flow/${etapa.key}`, { enabled: !etapa.enabled });
      setEtapas(fluxo.filter((e) => e.key.startsWith('newsletter_')));
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível mudar a etapa.');
    }
  }

  async function exportar() {
    try {
      const { csv } = await api.get<{ csv: string }>('/newsletter/exportar');
      const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `newsletter-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Não foi possível exportar.');
    }
  }

  return (
    <div>
      <TopBar title="Newsletter" />
      <div className="px-4 pt-4 pb-10">
        {erro && <p className="text-sm text-red-600">{erro}</p>}
        {!painel && !erro && <p className="mt-8 text-center text-sm text-black/50">Carregando...</p>}

        {painel && (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { rotulo: 'Inscritas ativas', valor: numeros.ativas },
                { rotulo: 'Novas em 7 dias', valor: numeros.novas },
                { rotulo: 'Já compraram', valor: numeros.compraram },
                { rotulo: 'Saíram', valor: numeros.sairam },
              ].map((n) => (
                <div key={n.rotulo} className="card !p-3">
                  <p className="text-2xl font-bold tabular-nums">{n.valor}</p>
                  <p className="text-[11px] uppercase tracking-wide text-black/50">{n.rotulo}</p>
                </div>
              ))}
            </div>

            <h2 className="mt-6 text-sm font-semibold uppercase tracking-wide text-black/50">Cupom de boas-vindas</h2>
            <div className="card mt-2 space-y-3">
              <div className="flex gap-2">
                <input
                  value={codigo}
                  onChange={(e) => setCodigo(e.target.value)}
                  placeholder="Código (ex.: BEMVINDA10)"
                  className="input flex-1 uppercase"
                />
                <input
                  value={percentual}
                  onChange={(e) => setPercentual(e.target.value.replace(/\D/g, ''))}
                  placeholder="%"
                  inputMode="numeric"
                  className="input w-20"
                />
              </div>
              {painel.cupom.code && (
                <p className={`text-xs ${painel.cupom.valido ? 'text-emerald-700' : 'text-red-600'}`}>
                  {painel.cupom.valido
                    ? `${painel.cupom.code} existe e está ativo em Cupons.`
                    : `${painel.cupom.code} não existe, está inativo ou fora da data em Cupons. Os e-mails saem sem cupom e a home não promete desconto até você criar.`}
                </p>
              )}
              <p className="text-xs text-black/50">
                Crie o cupom em Cupons com &quot;só primeira compra&quot; (trava por CPF). O mesmo código vai para todas,
                então ele não vence por pessoa.
              </p>
              <button type="button" onClick={salvarCupom} disabled={salvando} className="btn-primary w-full">
                {salvando ? 'Salvando...' : 'Salvar cupom'}
              </button>
            </div>

            <h2 className="mt-6 text-sm font-semibold uppercase tracking-wide text-black/50">Sequência</h2>
            <div className="mt-2 space-y-2">
              {etapas.map((e) => (
                <div key={e.key} className="card flex items-center justify-between gap-3 !p-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold">{e.name}</p>
                    <p className="text-xs text-black/55">{e.trigger}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => alternar(e)}
                    className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ${
                      e.enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-neutral-200 text-black/50'
                    }`}
                  >
                    {e.enabled ? 'Ligada' : 'Desligada'}
                  </button>
                </div>
              ))}
            </div>

            <div className="mt-6 flex items-center justify-between">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-black/50">Inscritas</h2>
              <button type="button" onClick={exportar} className="text-xs font-semibold text-accent underline underline-offset-2">
                Exportar CSV (ativas)
              </button>
            </div>
            <input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar e-mail"
              className="input mt-2 w-full"
            />
            <div className="mt-2 flex rounded-full border border-black/10 p-0.5">
              {(
                [
                  ['ativas', 'Ativas'],
                  ['compraram', 'Compraram'],
                  ['sairam', 'Saíram'],
                  ['todas', 'Todas'],
                ] as [Filtro, string][]
              ).map(([chave, rotulo]) => (
                <button
                  key={chave}
                  type="button"
                  onClick={() => setFiltro(chave)}
                  className={`flex-1 rounded-full px-3 py-1.5 text-xs font-semibold ${
                    filtro === chave ? 'bg-ink text-white' : 'text-black/60'
                  }`}
                >
                  {rotulo}
                </button>
              ))}
            </div>
            <div className="mt-2 space-y-2">
              {lista.length === 0 && (
                <p className="rounded-2xl bg-neutral-100 px-4 py-6 text-center text-sm text-black/50">
                  Ninguém aqui ainda.
                </p>
              )}
              {lista.map((i) => (
                <div key={i.id} className="card flex items-center justify-between gap-3 !p-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{i.email}</p>
                    <p className="text-xs text-black/50">
                      {i.unsubscribedAt ? `Saiu em ${formatDate(i.unsubscribedAt)}` : `Desde ${formatDate(i.createdAt)}`}
                      {i.jaComprou ? ' · já comprou' : ''}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
```

Antes de gravar, confira que as classes `input`, `card` e `btn-primary` existem em `apps/admin/src/app/global.css`
(`grep -n "\.input\|\.card\|\.btn-primary" apps/admin/src/app/global.css`); se `input` não existir, use as classes
do campo de texto de `apps/admin/src/app/configuracoes/page.tsx`.

- [ ] **Passo 2: navegação.** Ícone de envelope: `'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1Zm0 1 8 7 8-7'`.
  - `sidebar.tsx`: `{ href: '/newsletter', label: 'Newsletter', icon: '<ícone>' },` depois do item `/clientes`.
  - `app/page.tsx` (`tools`): `{ href: '/newsletter', label: 'Newsletter', icon: '<ícone>', color: 'text-sky-600' },`
    depois do item `/avise-me`.

- [ ] **Passo 3: build do admin** — `npx nx build admin` → limpo.

- [ ] **Passo 4: conferência à mão** (opcional se não houver API local): `npx nx serve api` + `npx nx serve admin`, abrir
  `/admin/newsletter`, ver os quatro números, salvar um código inexistente e ver o aviso vermelho.

- [ ] **Passo 5: commit**

```bash
git add apps/admin/src
git commit -m "Admin: tela Newsletter com números, cupom, sequência e CSV"
```

---

### Tarefa 9: Verificação final e publicação (com OK do usuário)

- [ ] **Passo 1: tudo de novo**

```bash
npx nx test api --skip-nx-cache
npx nx test storefront
npx nx build api
npx nx build storefront
npx nx build admin
```
Esperado: API ~293 testes PASS, loja 12 PASS, três builds limpos.

- [ ] **Passo 2: revisão** — usar superpowers:requesting-code-review sobre `git diff claude/loja-roupas-academia-cpyyty...feat/newsletter`.

- [ ] **Passo 3: pedir OK ao usuário para publicar.** Explicar que o push aplica a migration no Neon (só adiciona
  tabela e duas colunas; nada é apagado).

- [ ] **Passo 4: publicar** (só depois do OK)

```bash
git checkout claude/loja-roupas-academia-cpyyty
git merge --ff-only feat/newsletter
git push origin claude/loja-roupas-academia-cpyyty
```

- [ ] **Passo 5: conferir em produção** (a API leva ~3 min por causa da migration):
  - `curl -s https://<api>/api/newsletter/oferta` → `{"percent":0}` até o cupom ser configurado.
  - `curl -s -o /dev/null -w "%{http_code}" https://<api>/api/newsletter` → `401` (lista é admin).
  - `curl -s -X POST https://<api>/api/newsletter/descadastro -H "Content-Type: application/json" -d '{"token":"nao-existe"}'`
    → 404.
  - Home: a seção mostra "Novidades em primeira mão" enquanto não houver cupom.
  - Não cadastrar e-mail de teste em produção sem o usuário pedir (manda e-mail de verdade).

- [ ] **Passo 6: memória** — atualizar `noexcuse-revisao-pendencias.md`: newsletter publicada; falta a lojista criar o
  cupom em Cupons e preencher a tela Newsletter; Projetos 2 e 3 da régua continuam abertos.
