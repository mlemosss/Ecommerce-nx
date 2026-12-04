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
  /** `motivo`: por que o cupom não vale (vem pronto da API). */
  cupom: { code: string | null; percent: number; valido: boolean; motivo: string | null };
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
                  className="input-field flex-1 uppercase"
                />
                <input
                  value={percentual}
                  onChange={(e) => setPercentual(e.target.value.replace(/\D/g, ''))}
                  placeholder="%"
                  inputMode="numeric"
                  className="input-field !w-20"
                />
              </div>
              {painel.cupom.code && (
                <p className={`text-xs ${painel.cupom.valido ? 'text-emerald-700' : 'text-red-600'}`}>
                  {painel.cupom.valido
                    ? `${painel.cupom.code} confere com Cupons: ativo, ${painel.cupom.percent}%, só primeira compra e com usos sobrando.`
                    : `${painel.cupom.motivo ?? `${painel.cupom.code} não vale em Cupons.`} Os e-mails saem sem cupom e a home não promete desconto até você corrigir.`}
                </p>
              )}
              <p className="text-xs text-black/50">
                Crie o cupom em Cupons de porcentagem, com o mesmo percentual daqui e &quot;só primeira compra&quot;
                (trava por CPF). O mesmo código vai para todas,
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
              className="input-field mt-2"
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
