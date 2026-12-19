'use client';

import { useEffect, useRef, useState } from 'react';
import { TopBar } from '../../components/top-bar';
import { api } from '../../lib/api';
import { formatPrice } from '../../lib/format';

interface DiaDoResumo {
  dia: string;
  views: number;
  sessoes: number;
  pedidos: number;
}

interface CanalDoResumo {
  canal: string;
  sessoes: number;
  views: number;
  pedidos: number;
  receita: number;
  conversao: number | null;
  gasto: number;
  retorno: number | null;
  custoPorVenda: number | null;
  custoPorVisitante: number | null;
}

/** Onde a lojista gasta hoje. Rótulo livre viraria relatório em pedaços. */
const CANAIS_COM_GASTO = ['Meta Ads', 'Google Ads'];

interface CampanhaDoResumo {
  canal: string;
  campanha: string;
  pedidos: number;
  receita: number;
}

/** Um lote de malas (campanha do QR). `*PorMala` é nulo com zero malas: não há divisão. */
interface LoteDoResumo {
  campanha: string;
  malas: number;
  custoPorMala: number;
  pedidos: number;
  receita: number;
  custoTotal: number;
  pedidosPorMala: number | null;
  receitaPorMala: number | null;
  receitaMenosCusto: number;
}

interface Resumo {
  de: string;
  ate: string;
  canais: CanalDoResumo[];
  campanhas: CampanhaDoResumo[];
  /** Opcional: um admin novo pode falar com uma API que ainda não manda os lotes. */
  lotes?: LoteDoResumo[];
  views: number;
  sessoes: number;
  pedidos: number;
  pedidosPagos: number;
  receita: number;
  conversao: number | null;
  ticketMedio: number | null;
  gastoEmAnuncio: number;
  porDia: DiaDoResumo[];
  paginas: { rota: string; views: number }[];
}

/** Hoje e ontem em Brasília, no formato do campo de data. */
function diaEmBrasilia(deslocamento = 0): string {
  const agora = new Date();
  const local = new Date(agora.getTime() - 3 * 60 * 60 * 1000);
  local.setUTCDate(local.getUTCDate() + deslocamento);
  return local.toISOString().slice(0, 10);
}

const ATALHOS = [
  { label: 'Hoje', de: () => diaEmBrasilia(), ate: () => diaEmBrasilia() },
  { label: 'Ontem', de: () => diaEmBrasilia(-1), ate: () => diaEmBrasilia(-1) },
  { label: '7 dias', de: () => diaEmBrasilia(-6), ate: () => diaEmBrasilia() },
  { label: '30 dias', de: () => diaEmBrasilia(-29), ate: () => diaEmBrasilia() },
  { label: '90 dias', de: () => diaEmBrasilia(-89), ate: () => diaEmBrasilia() },
];

/** "2026-08-19" → "19/08". Sem `new Date`, que desloca o dia pelo fuso. */
function diaCurto(iso: string): string {
  const [, mes, dia] = iso.split('-');
  return `${dia}/${mes}`;
}

/**
 * Visitas e vendas na mesma tela.
 *
 * A loja já tinha Clarity, Pixel e GTM — e nenhum deles responde, aqui dentro,
 * a pergunta que a lojista faz de manhã: quantas pessoas entraram e quantas
 * compraram. Para saber isso ela abriria três sites de terceiros e juntaria os
 * números de cabeça.
 *
 * Visita sozinha não decide nada: mil visitas é ótimo ou péssimo dependendo de
 * quantas viraram pedido. É a razão entre as duas que diz se vale gastar em
 * anúncio — por isso as duas moram no mesmo lugar.
 */
export default function MetricasPage() {
  const [de, setDe] = useState(() => diaEmBrasilia(-29));
  const [ate, setAte] = useState(() => diaEmBrasilia());
  const [resumo, setResumo] = useState<Resumo | null>(null);
  const [erro, setErro] = useState('');
  const [gastoDia, setGastoDia] = useState(() => diaEmBrasilia(-1));
  const [gastoCanal, setGastoCanal] = useState(CANAIS_COM_GASTO[0]);
  const [gastoValor, setGastoValor] = useState('');
  const [salvandoGasto, setSalvandoGasto] = useState(false);
  const [loteCampanha, setLoteCampanha] = useState('mala-2026-12');
  const [loteMalas, setLoteMalas] = useState('');
  const [loteCusto, setLoteCusto] = useState('');
  const [salvandoLote, setSalvandoLote] = useState(false);
  // Erro e confirmação do lote ficam junto do formulário: o banner do topo fica
  // fora da tela quando a lojista está preenchendo o lote.
  const [erroLote, setErroLote] = useState('');
  const [avisoLote, setAvisoLote] = useState('');
  const [recarregar, setRecarregar] = useState(0);
  // Depois de salvar um lote, recarrega sem apagar a tela: apagar desmontava o
  // formulário, jogava o scroll ao topo e escondia a confirmação.
  const manterTela = useRef(false);

  useEffect(() => {
    if (manterTela.current) {
      manterTela.current = false;
      // Um erro antigo (ex.: de um gasto) não deve sobreviver a um lote salvo.
      setErro('');
    } else {
      setResumo(null);
      setErro('');
      // A confirmação do lote vale para a tela em que foi dada, não para outro período.
      setAvisoLote('');
    }
    api
      .get<Resumo>(`/metrics/resumo?de=${de}&ate=${ate}`)
      .then(setResumo)
      .catch(() => setErro('Não foi possível carregar as métricas.'));
  }, [de, ate, recarregar]);

  /**
   * Lança o gasto do dia.
   *
   * Relançar o mesmo dia substitui, não soma — conferir duas vezes o mesmo dia
   * é o que qualquer pessoa faz ao copiar do painel do Meta, e somar dobraria o
   * custo e faria a campanha parecer o dobro de cara.
   */
  async function lancarGasto(e: React.FormEvent) {
    e.preventDefault();
    const valor = Number(gastoValor.replace(',', '.'));
    if (!Number.isFinite(valor) || valor < 0) return;

    setAvisoLote('');
    setSalvandoGasto(true);
    try {
      await api.post('/metrics/gasto', { dia: gastoDia, canal: gastoCanal, valor });
      setGastoValor('');
      setRecarregar((n) => n + 1);
    } catch {
      setErro('Não consegui salvar o gasto.');
    } finally {
      setSalvandoGasto(false);
    }
  }

  /**
   * Cadastra o lote de malas. Regravar a mesma campanha substitui os números,
   * não soma (mesma regra do gasto: corrigir um erro de digitação não dobra o frete).
   *
   * A campanha segue o formato do QR (minúsculas, números, hífen); normalizamos
   * aqui para "Mala 2026-12" não virar um lote que nenhum pedido encontra.
   */
  const lotes = resumo?.lotes ?? [];

  async function salvarLote(e: React.FormEvent) {
    e.preventDefault();
    setErroLote('');
    setAvisoLote('');
    const campanha = loteCampanha.trim().toLowerCase().replace(/\s+/g, '-');
    const malasTexto = loteMalas.trim();
    const custoTexto = loteCusto.trim();
    if (!/^[a-z0-9-]{1,60}$/.test(campanha)) {
      setErroLote('A campanha só aceita minúsculas, números e hífen (ex.: mala-2026-12).');
      return;
    }
    if (!/^\d+$/.test(malasTexto)) {
      setErroLote('Informe a quantidade de malas com números inteiros, sem negativo.');
      return;
    }
    const malas = Number(malasTexto);
    if (malas > 10000) {
      setErroLote('Máximo 10.000 malas.');
      return;
    }
    if (!custoTexto) {
      setErroLote('Informe o frete por mala, ex.: 12,50.');
      return;
    }
    if (!/^\d+([.,]\d+)?$/.test(custoTexto)) {
      setErroLote('Frete por mala inválido: use só números, ex.: 12,50.');
      return;
    }
    if (!/^\d+([.,]\d{1,2})?$/.test(custoTexto)) {
      setErroLote('Use no máximo 2 casas decimais, ex.: 12,50.');
      return;
    }
    const custoPorMala = Number(custoTexto.replace(',', '.'));
    if (custoPorMala > 10000) {
      setErroLote('Máximo R$ 10.000,00.');
      return;
    }

    setSalvandoLote(true);
    try {
      await api.post('/metrics/malas', { campanha, malas, custoPorMala });
      setLoteCampanha(campanha);
      setLoteMalas('');
      setLoteCusto('');
      setAvisoLote(
        `Lote salvo: ${campanha} · ${malas} ${malas === 1 ? 'mala' : 'malas'} · ${formatPrice(custoPorMala)} por mala`
      );
      manterTela.current = true;
      setRecarregar((n) => n + 1);
    } catch (err) {
      // A API explica o que recusou; melhor que um aviso genérico.
      setErroLote(err instanceof Error && err.message ? err.message : 'Não consegui salvar o lote.');
    } finally {
      setSalvandoLote(false);
    }
  }

  function aplicarAtalho(atalho: (typeof ATALHOS)[number]) {
    setDe(atalho.de());
    setAte(atalho.ate());
  }

  const atalhoAtivo = ATALHOS.find((a) => a.de() === de && a.ate() === ate)?.label;
  const umDiaSo = de === ate;

  const maiorDia = Math.max(1, ...(resumo?.porDia.map((d) => d.views) ?? [1]));

  return (
    <div>
      <TopBar title="Métricas" />

      <div className="px-4 pt-4">
        <div className="flex flex-wrap gap-1.5">
          {ATALHOS.map((a) => (
            <button
              key={a.label}
              type="button"
              onClick={() => aplicarAtalho(a)}
              className={`rounded-full px-3 py-1.5 text-xs font-semibold ${
                atalhoAtivo === a.label ? 'bg-ink text-white' : 'bg-black/5 text-black/60'
              }`}
            >
              {a.label}
            </button>
          ))}
        </div>

        {/* Intervalo livre, para quando o atalho não serve: o dia em que a
            campanha entrou no ar, a semana da promoção, o fim de semana que
            rendeu. Data de fim antes da de início devolveria vazio sem
            explicar, então os campos se ajustam um ao outro. */}
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-black/60">
          <label className="flex items-center gap-1.5">
            De
            <input
              type="date"
              value={de}
              max={ate}
              onChange={(e) => e.target.value && setDe(e.target.value)}
              className="rounded-lg border border-black/10 px-2 py-1"
            />
          </label>
          <label className="flex items-center gap-1.5">
            até
            <input
              type="date"
              value={ate}
              min={de}
              max={diaEmBrasilia()}
              onChange={(e) => e.target.value && setAte(e.target.value)}
              className="rounded-lg border border-black/10 px-2 py-1"
            />
          </label>
          {umDiaSo && <span className="text-black/45">— um dia só</span>}
        </div>

        {erro && <p className="mt-3 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600">{erro}</p>}
        {!resumo && !erro && <p className="mt-6 text-sm text-black/50">Carregando...</p>}

        {resumo && (
          <>
            <div className="mt-4 grid grid-cols-2 gap-2">
              <div className="card !p-3">
                <p className="text-xs text-black/45">Visitantes</p>
                <p className="mt-1 text-2xl font-black">{resumo.sessoes}</p>
                <p className="text-xs text-black/45">{resumo.views} páginas vistas</p>
              </div>
              <div className="card !p-3">
                <p className="text-xs text-black/45">Pedidos pagos</p>
                <p className="mt-1 text-2xl font-black">{resumo.pedidosPagos}</p>
                <p className="text-xs text-black/45">
                  {resumo.pedidos} {resumo.pedidos === 1 ? 'pedido no total' : 'pedidos no total'}
                </p>
              </div>
              <div className="card !p-3">
                <p className="text-xs text-black/45">Conversão</p>
                <p className="mt-1 text-2xl font-black">
                  {resumo.conversao === null ? '—' : `${resumo.conversao.toFixed(1)}%`}
                </p>
                <p className="text-xs text-black/45">de cada 100 visitantes</p>
              </div>
              <div className="card !p-3">
                <p className="text-xs text-black/45">Receita</p>
                <p className="mt-1 text-2xl font-black">{formatPrice(resumo.receita)}</p>
                <p className="text-xs text-black/45">
                  {resumo.ticketMedio === null
                    ? 'sem venda no período'
                    : `${formatPrice(resumo.ticketMedio)} por pedido`}
                </p>
              </div>
            </div>

            {/* Barra por dia. Um gráfico de verdade traria uma biblioteca
                inteira para desenhar trinta retângulos. */}
            {/* Com um dia só, uma barra sozinha não compara com nada e ocupa
                espaço dizendo o que os cartões acima já disseram. */}
            {!umDiaSo && (
              <>
            <h2 className="mt-8 text-sm font-semibold uppercase tracking-wide text-black/50">
              Dia a dia
            </h2>
            <div className="card mt-3 !p-3">
              {resumo.porDia.length === 0 && (
                <p className="text-sm text-black/50">
                  Ainda sem visitas registradas. A contagem começa agora — volte amanhã.
                </p>
              )}
              <div className="space-y-1.5">
                {resumo.porDia.map((d) => (
                  <div key={d.dia} className="flex items-center gap-2 text-xs">
                    <span className="w-12 shrink-0 text-black/45">{diaCurto(d.dia)}</span>
                    <div className="h-4 flex-1 rounded-sm bg-black/5">
                      <div
                        className="h-4 rounded-sm bg-ink"
                        style={{ width: `${Math.round((d.views / maiorDia) * 100)}%` }}
                      />
                    </div>
                    <span className="w-8 shrink-0 text-right font-semibold">{d.views}</span>
                    <span className="w-16 shrink-0 text-right text-black/45">
                      {d.pedidos > 0 ? `${d.pedidos} pedido${d.pedidos > 1 ? 's' : ''}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            </div>
              </>
            )}

            {/* De onde veio, separando o que foi pago do que não foi. É a
                pergunta que decide orçamento — e a única resposta que a lojista
                pode conferir, porque o Meta e o Google contam a mesma venda
                cada um para si. */}
            <h2 className="mt-8 text-sm font-semibold uppercase tracking-wide text-black/50">
              De onde veio
            </h2>
            <div className="card mt-3 !p-0 overflow-x-auto">
              {resumo.canais.length === 0 ? (
                <p className="p-3 text-sm text-black/50">Nada registrado neste período.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-black/10 text-left text-xs text-black/45">
                      <th className="p-3 font-normal">Canal</th>
                      <th className="p-3 text-right font-normal">Visitantes</th>
                      <th className="p-3 text-right font-normal">Pedidos</th>
                      <th className="p-3 text-right font-normal">Conversão</th>
                      <th className="p-3 text-right font-normal">Gasto</th>
                      <th className="p-3 text-right font-normal">Receita</th>
                      <th className="p-3 text-right font-normal">Retorno</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resumo.canais.map((c) => (
                      <tr key={c.canal} className="border-b border-black/5 last:border-0">
                        <td className="p-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                              c.canal.endsWith('Ads')
                                ? 'bg-amber-100 text-amber-800'
                                : c.canal === 'Mala (QR)'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-black/5 text-black/60'
                            }`}
                          >
                            {c.canal}
                          </span>
                        </td>
                        <td className="p-3 text-right font-semibold">{c.sessoes}</td>
                        <td className="p-3 text-right font-semibold">{c.pedidos}</td>
                        <td className="p-3 text-right">
                          {c.conversao === null ? '—' : `${c.conversao.toFixed(1)}%`}
                        </td>
                        <td className="p-3 text-right">
                          {c.gasto > 0 ? formatPrice(c.gasto) : '—'}
                        </td>
                        <td className="p-3 text-right font-semibold">{formatPrice(c.receita)}</td>
                        <td className="p-3 text-right">
                          {c.retorno === null ? (
                            '—'
                          ) : (
                            <span
                              className={`font-semibold ${
                                c.retorno >= 1 ? 'text-green-700' : 'text-red-600'
                              }`}
                            >
                              {c.retorno.toFixed(1)}x
                            </span>
                          )}
                          {c.custoPorVenda !== null && (
                            <span className="block text-xs font-normal text-black/45">
                              {formatPrice(c.custoPorVenda)} por venda
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            {/* O custo não chega sozinho: puxar da API do Meta e do Google
                exigiria dois fluxos de autorização, tokens que expiram e uma
                conta com verificação em duas etapas. A lojista já abre esses
                painéis todo dia — um campo resolve hoje, e a integração pode vir
                quando o volume justificar. */}
            <form onSubmit={lancarGasto} className="card mt-3 !p-3">
              <p className="text-sm font-semibold">Lançar gasto de anúncio</p>
              <p className="mt-1 text-xs text-black/55">
                Copie do painel do Meta ou do Google, um dia por vez. Sem isso, três pedidos vindos
                do Meta Ads não dizem se deu lucro.
              </p>
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <label className="flex flex-col gap-1 text-xs text-black/60">
                  Dia
                  <input
                    type="date"
                    value={gastoDia}
                    max={diaEmBrasilia()}
                    onChange={(e) => setGastoDia(e.target.value)}
                    className="rounded-lg border border-black/10 px-2 py-1.5 text-sm"
                  />
                </label>
                <label className="flex flex-col gap-1 text-xs text-black/60">
                  Canal
                  <select
                    value={gastoCanal}
                    onChange={(e) => setGastoCanal(e.target.value)}
                    className="rounded-lg border border-black/10 px-2 py-1.5 text-sm"
                  >
                    {CANAIS_COM_GASTO.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-xs text-black/60">
                  Valor (R$)
                  <input
                    inputMode="decimal"
                    placeholder="30,00"
                    value={gastoValor}
                    onChange={(e) => setGastoValor(e.target.value)}
                    className="w-28 rounded-lg border border-black/10 px-2 py-1.5 text-sm"
                  />
                </label>
                <button
                  type="submit"
                  disabled={salvandoGasto || !gastoValor.trim()}
                  className="rounded-lg bg-ink px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
                >
                  {salvandoGasto ? 'Salvando...' : 'Salvar'}
                </button>
              </div>
              <p className="mt-2 text-xs text-black/45">
                Lançar o mesmo dia de novo substitui o valor, não soma.
              </p>
            </form>

            <p className="mt-2 text-xs leading-relaxed text-black/45">
              Contagem da própria loja, pelo último clique antes da compra. Não vai bater com o
              painel do Meta nem com o do Google: cada um deles credita a si qualquer venda que
              aconteça depois de um clique seu, então os dois contam a mesma venda e os dois contam
              a mais. Aqui cada venda tem uma origem só.
            </p>

            <h2 className="mt-8 text-sm font-semibold uppercase tracking-wide text-black/50">
              Malas de provas
            </h2>
            <div className="card mt-3 !p-3">
              <p className="text-xs text-black/50">
                Informe quantas malas saíram e o frete de ida e volta de cada uma. A campanha é a
                do QR (ex.: mala-2026-12). Salvar de novo o mesmo lote substitui os números.
              </p>

              <form onSubmit={salvarLote} className="mt-3 grid grid-cols-3 gap-2">
                <input
                  value={loteCampanha}
                  onChange={(e) => {
                    setLoteCampanha(e.target.value);
                    setErroLote('');
                    setAvisoLote('');
                  }}
                  aria-label="Campanha do lote"
                  placeholder="mala-2026-12"
                  className="input-field"
                />
                <input
                  value={loteMalas}
                  onChange={(e) => {
                    setLoteMalas(e.target.value);
                    setErroLote('');
                    setAvisoLote('');
                  }}
                  inputMode="numeric"
                  aria-label="Malas enviadas"
                  placeholder="Malas"
                  className="input-field"
                />
                <input
                  value={loteCusto}
                  onChange={(e) => {
                    setLoteCusto(e.target.value);
                    setErroLote('');
                    setAvisoLote('');
                  }}
                  inputMode="decimal"
                  aria-label="Frete por mala"
                  placeholder="Frete/mala R$"
                  className="input-field"
                />
                <button
                  type="submit"
                  disabled={salvandoLote}
                  className="col-span-3 rounded-lg bg-ink px-3 py-2 text-xs font-semibold text-white disabled:opacity-40"
                >
                  {salvandoLote ? 'Salvando...' : 'Salvar lote'}
                </button>
              </form>
              <p className="mt-1 text-xs text-black/45">
                Use o mesmo nome do QR da carta (utm_campaign): mala-2026-12.
              </p>
              {erroLote && (
                <p role="alert" className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600">
                  {erroLote}
                </p>
              )}
              {avisoLote && (
                <p role="status" className="mt-2 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                  {avisoLote}
                </p>
              )}

              {lotes.length === 0 ? (
                <p className="mt-3 text-xs text-black/45">Nenhum lote cadastrado ainda.</p>
              ) : (
                <>
                  <p className="mt-3 text-xs text-black/45">
                    Pedidos e receita seguem o período escolhido; as malas são o lote inteiro.
                  </p>
                  <ul className="mt-2 space-y-2">
                    {lotes.map((l) => (
                      <li key={l.campanha} className="rounded-lg border border-black/10 p-2 text-sm">
                        <p className="font-semibold">
                          {l.campanha} · {l.malas} {l.malas === 1 ? 'mala' : 'malas'}
                        </p>
                        <p className="text-xs text-black/60">
                          {l.pedidos === 0
                            ? 'sem pedidos ainda'
                            : `${l.pedidos} ${l.pedidos === 1 ? 'pedido' : 'pedidos'} · receita ${formatPrice(l.receita)}`}{' '}
                          · frete {formatPrice(l.custoTotal)}
                        </p>
                        <p className="text-xs text-black/60">
                          {l.pedidosPorMala === null || l.receitaPorMala === null
                            ? 'Sem malas informadas: por mala —'
                            : `${l.pedidosPorMala.toFixed(2).replace('.', ',')} pedido/mala · ${formatPrice(l.receitaPorMala)}/mala`}{' '}
                          ·{' '}
                          <strong className={l.receitaMenosCusto < 0 ? 'text-red-600' : 'text-emerald-700'}>
                            resultado {formatPrice(l.receitaMenosCusto)}
                          </strong>
                        </p>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>

            {resumo.campanhas.length > 0 && (
              <>
                <h2 className="mt-8 text-sm font-semibold uppercase tracking-wide text-black/50">
                  Por campanha
                </h2>
                <div className="card mt-3 !p-3">
                  <ul className="space-y-1.5 text-sm">
                    {resumo.campanhas.map((c) => (
                      <li
                        key={`${c.canal}-${c.campanha}`}
                        className="flex items-baseline justify-between gap-3"
                      >
                        <span className="truncate text-black/70">
                          {c.campanha}
                          <span className="ml-2 text-xs text-black/40">{c.canal}</span>
                        </span>
                        <span className="shrink-0 font-semibold">
                          {c.pedidos}× · {formatPrice(c.receita)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </>
            )}

            <h2 className="mt-8 text-sm font-semibold uppercase tracking-wide text-black/50">
              Páginas mais vistas
            </h2>
            <div className="card mt-3 !p-3">
              {resumo.paginas.length === 0 && (
                <p className="text-sm text-black/50">Nada registrado ainda.</p>
              )}
              <ul className="space-y-1.5 text-sm">
                {resumo.paginas.map((p) => (
                  <li key={p.rota} className="flex items-baseline justify-between gap-3">
                    <span className="truncate text-black/70">{p.rota}</span>
                    <span className="shrink-0 font-semibold">{p.views}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="card mt-3">
              <p className="text-sm font-semibold">O que estes números são</p>
              <p className="mt-1 text-sm leading-relaxed text-black/60">
                Contagem própria da loja, sem cookie e sem identificar ninguém.{' '}
                <strong>Visitantes</strong> conta abas abertas, não pessoas — quem volta amanhã conta
                de novo. Suas próprias visitas ao site entram na conta; o painel, não.
              </p>
              <p className="mt-2 text-sm leading-relaxed text-black/60">
                Para ver onde a cliente clicou e até onde rolou a página, o Clarity continua sendo o
                lugar — ele grava a navegação, o que aqui não é feito de propósito.
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
