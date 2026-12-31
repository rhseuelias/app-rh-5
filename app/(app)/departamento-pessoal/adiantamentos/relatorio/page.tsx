import { Fragment } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase-server";
import type { Colaborador, Empresa, Unidade } from "@/types/db";
import { rotuloCompetencia } from "@/lib/beneficios-calculos";
import { competenciaAtualSP, deslocarCompetencia, EMPRESAS_VT, moedaVT } from "@/lib/vale-transporte";
import { montarLinhasRelatorio, type LinhaAdiantamento } from "@/lib/adiantamentos";
import RelatorioUmaPagina from "@/components/RelatorioUmaPagina";
import ImprimirBotao from "@/components/ImprimirBotao";
import GerarAdiantamentosBotao from "@/components/GerarAdiantamentosBotao";

export const dynamic = "force-dynamic";

function dataHora(iso: string): string {
  return new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });
}

export default async function RelatorioAdiantamentosPage({ searchParams }: { searchParams: { competencia?: string; empresa?: string; modo?: string; sit?: string; un?: string } }) {
  const competencia = /^\d{4}-(0[1-9]|1[0-2])$/.test(searchParams.competencia ?? "")
    ? (searchParams.competencia as string)
    : competenciaAtualSP();

  const supabase = createClient();
  const [empresasRes, unidadesRes, colaboradoresRes, salvosRes] = await Promise.all([
    supabase.from("empresas").select("*"),
    supabase.from("unidades").select("*"),
    supabase.from("colaboradores").select("*"),
    supabase.from("adiantamentos_mensais").select("*").eq("competencia", competencia),
  ]);
  if (colaboradoresRes.error) {
    return (
      <div className="card">
        <p className="text-sm text-red-700">Não foi possível carregar os colaboradores.</p>
      </div>
    );
  }

  const empresaPorId = new Map(((empresasRes.data ?? []) as Empresa[]).map((e) => [e.id, e]));
  const unidadePorId = new Map(((unidadesRes.data ?? []) as Unidade[]).map((u) => [u.id, u]));

  // Mês salvo (gerado antes) tem prioridade; senão mostra a prévia com a lista de hoje.
  const tabelaFaltando = !!salvosRes.error;
  const salvos = tabelaFaltando ? [] : (salvosRes.data ?? []);
  const jaSalvo = salvos.length > 0;
  const geradoEm = jaSalvo ? (salvos as { gerado_em: string }[]).map((s) => s.gerado_em).sort().slice(-1)[0] : null;

  const todasBrutas: LinhaAdiantamento[] = jaSalvo
    ? (salvos as Record<string, unknown>[]).map((s) => ({
        id: String(s.colaborador_id ?? s.id),
        nome: String(s.nome ?? ""),
        cargo: String(s.cargo ?? ""),
        matricula: String(s.matricula ?? ""),
        empresa: String(s.empresa ?? ""),
        unidade: String(s.unidade ?? ""),
        pct: s.pct === null || s.pct === undefined ? null : Number(s.pct),
        valor: s.valor === null || s.valor === undefined ? null : Number(s.valor),
        temAdiantamento: s.tem_adiantamento !== false,
        recebeVt: !!s.recebe_vt,
        descontoVt: s.desconto_vt === null || s.desconto_vt === undefined ? null : Number(s.desconto_vt),
      }))
    : montarLinhasRelatorio((colaboradoresRes.data ?? []) as Colaborador[], empresaPorId, unidadePorId);

  // Quem já foi desligado sai do relatório, mesmo que o mês tenha sido salvo antes do desligamento.
  const desligados = new Set(((colaboradoresRes.data ?? []) as Colaborador[]).filter((c) => c.status === "desligado").map((c) => c.id));
  const todas = todasBrutas.filter((l) => !desligados.has(l.id));

  const empresasComDados = Array.from(new Set(todas.map((l) => l.empresa)));
  const outras = empresasComDados.filter((e) => !(EMPRESAS_VT as readonly string[]).includes(e)).sort((a, b) => a.localeCompare(b, "pt-BR"));
  const empresasOrdem: string[] = [...EMPRESAS_VT, ...outras];

  const filtro = searchParams.empresa && empresasOrdem.includes(searchParams.empresa) ? searchParams.empresa : "todas";
  const sit = ["ambos", "ad", "vt"].includes(searchParams.sit ?? "") ? (searchParams.sit as string) : "todos";
  const unidadesDisponiveis = Array.from(new Set(todas.filter((l) => filtro === "todas" || l.empresa === filtro).map((l) => l.unidade))).sort((a, b) => a.localeCompare(b, "pt-BR"));
  const unEscolhidas = (searchParams.un ?? "").split("|").filter((u) => unidadesDisponiveis.includes(u));
  const linhasFiltradas = todas
    .filter((l) => filtro === "todas" || l.empresa === filtro)
    .filter((l) => unEscolhidas.length === 0 || unEscolhidas.includes(l.unidade))
    .filter((l) => {
      const ad = l.temAdiantamento !== false;
      const vt = !!l.recebeVt;
      if (sit === "ambos") return ad || vt; // os dois, só adiantamento ou só VT
      if (sit === "ad") return ad;
      if (sit === "vt") return vt && !ad;
      return true;
    });

  // empresa -> unidade -> linhas
  const grupos = new Map<string, Map<string, LinhaAdiantamento[]>>();
  for (const l of linhasFiltradas) {
    if (!grupos.has(l.empresa)) grupos.set(l.empresa, new Map());
    const porUnidade = grupos.get(l.empresa)!;
    if (!porUnidade.has(l.unidade)) porUnidade.set(l.unidade, []);
    porUnidade.get(l.unidade)!.push(l);
  }
  const ordem = empresasOrdem.filter((e) => grupos.has(e));

  const resumo = ordem.map((empresa) => {
    const linhas = Array.from(grupos.get(empresa)!.values()).flat();
    return {
      empresa,
      quantidade: linhas.length,
      total: linhas.reduce((s, l) => s + (l.valor ?? 0), 0),
      desconto: linhas.reduce((s, l) => s + (l.descontoVt ?? 0), 0),
      semValor: linhas.filter((l) => l.temAdiantamento !== false && l.valor === null).length,
    };
  });
  const quantidadeTotal = resumo.reduce((s, r) => s + r.quantidade, 0);
  const valorTotal = resumo.reduce((s, r) => s + r.total, 0);
  const descontoTotal = resumo.reduce((s, r) => s + r.desconto, 0);
  const semValorTotal = resumo.reduce((s, r) => s + r.semValor, 0);

  const soNomes = searchParams.modo === "nomes";
  const soAd = sit === "ad"; // só adiantamento: esconde tudo de vale transporte
  const href = (comp: string, emp: string = filtro, nomes: boolean = soNomes, situacao: string = sit, unids: string[] = unEscolhidas) =>
    `/departamento-pessoal/adiantamentos/relatorio?competencia=${comp}${emp !== "todas" ? `&empresa=${encodeURIComponent(emp)}` : ""}${nomes ? "&modo=nomes" : ""}${situacao !== "todos" ? `&sit=${situacao}` : ""}${unids.length ? `&un=${encodeURIComponent(unids.join("|"))}` : ""}`;
  const alternarUnidade = (u: string) => (unEscolhidas.includes(u) ? unEscolhidas.filter((x) => x !== u) : [...unEscolhidas, u]);

  return (
    <RelatorioUmaPagina>
      <div className="flex flex-wrap items-end justify-between gap-4 print:hidden">
        <div>
          <Link href="/departamento-pessoal/adiantamentos" className="text-xs font-medium text-brand-600 hover:underline">
            ← Adiantamentos
          </Link>
          <h1 className="text-3xl font-semibold text-slate-900">Relatório de adiantamentos</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 rounded-xl border border-brand-300 bg-white px-1 py-1">
            <Link href={href(deslocarCompetencia(competencia, -1))} className="rounded-lg px-3 py-1.5 text-sm hover:bg-brand-50" aria-label="Mês anterior">
              ‹
            </Link>
            <span className="min-w-[140px] text-center text-sm font-semibold">{rotuloCompetencia(competencia)}</span>
            <Link href={href(deslocarCompetencia(competencia, 1))} className="rounded-lg px-3 py-1.5 text-sm hover:bg-brand-50" aria-label="Próximo mês">
              ›
            </Link>
          </div>
          {!tabelaFaltando && <GerarAdiantamentosBotao competencia={competencia} rotulo={rotuloCompetencia(competencia)} jaSalvo={jaSalvo} />}
          <ImprimirBotao />
        </div>
      </div>

      {tabelaFaltando && (
        <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 print:hidden">
          Para salvar os meses, rode o arquivo <b>migration_039_adiantamentos_mensais.sql</b> no Supabase. Enquanto isso, o relatório mostra a lista de hoje.
        </div>
      )}

      <div
        className={`rounded-xl border px-4 py-2.5 text-sm print:hidden ${jaSalvo ? "border-emerald-300 bg-emerald-50 text-emerald-900" : "border-stone-300 bg-stone-50 text-stone-700"}`}
      >
        {jaSalvo ? (
          <>
            ✅ <b>{rotuloCompetencia(competencia)} salvo</b> em {dataHora(geradoEm as string)}. Esta lista não muda mais, mesmo que o cadastro mude.
          </>
        ) : (
          <>
            ⚠️ <b>Prévia:</b> {rotuloCompetencia(competencia)} ainda não foi gerado. Os dados abaixo são da lista de hoje. Toque em “Gerar e salvar” para guardar este mês.
          </>
        )}
      </div>

      {empresasOrdem.some((e) => empresasComDados.includes(e)) && (
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <span className="text-sm font-semibold text-stone-600">Empresa:</span>
          {["todas", ...empresasOrdem.filter((e) => empresasComDados.includes(e))].map((e) => (
            <Link
              key={e}
              href={href(competencia, e, soNomes, sit, [])}
              aria-current={filtro === e ? "true" : undefined}
              className={`rounded-full border px-4 py-1.5 text-sm font-semibold no-underline ${filtro === e ? "bg-ink-900 text-white border-ink-900" : "bg-white border-brand-200"}`}
            >
              {e === "todas" ? "Todas as empresas" : e}
            </Link>
          ))}
        </div>
      )}

      {unidadesDisponiveis.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <span className="text-sm font-semibold text-stone-600">Unidades:</span>
          <Link
            href={href(competencia, filtro, soNomes, sit, [])}
            aria-current={unEscolhidas.length === 0 ? "true" : undefined}
            className={`rounded-full border px-4 py-1.5 text-sm font-semibold no-underline ${unEscolhidas.length === 0 ? "bg-ink-900 text-white border-ink-900" : "bg-white border-brand-200"}`}
          >
            Todas
          </Link>
          {unidadesDisponiveis.map((u) => {
            const ativa = unEscolhidas.includes(u);
            return (
              <Link
                key={u}
                href={href(competencia, filtro, soNomes, sit, alternarUnidade(u))}
                aria-current={ativa ? "true" : undefined}
                className={`rounded-full border px-4 py-1.5 text-sm font-semibold no-underline ${ativa ? "bg-ink-900 text-white border-ink-900" : "bg-white border-brand-200"}`}
              >
                {u}
              </Link>
            );
          })}
          {unEscolhidas.length > 0 && (
            <span className="text-sm text-stone-600">
              {unEscolhidas.length} {unEscolhidas.length === 1 ? "unidade escolhida" : "unidades escolhidas"}
            </span>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <span className="text-sm font-semibold text-stone-600">Mostrar:</span>
        {[
          { nomes: false, rotulo: "Com valores" },
          { nomes: true, rotulo: "Só a situação (sem valores)" },
        ].map((o) => (
          <Link
            key={o.rotulo}
            href={href(competencia, filtro, o.nomes)}
            aria-current={soNomes === o.nomes ? "true" : undefined}
            className={`rounded-full border px-4 py-1.5 text-sm font-semibold no-underline ${soNomes === o.nomes ? "bg-ink-900 text-white border-ink-900" : "bg-white border-brand-200"}`}
          >
            {o.rotulo}
          </Link>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <span className="text-sm font-semibold text-stone-600">Quem:</span>
        {[
          { v: "todos", rotulo: "Todos" },
          { v: "ambos", rotulo: "Adiantamento e VT" },
          { v: "ad", rotulo: "Só adiantamento (todos)" },
          { v: "vt", rotulo: "Só VT" },
        ].map((o) => (
          <Link
            key={o.v}
            href={href(competencia, filtro, soNomes, o.v)}
            aria-current={sit === o.v ? "true" : undefined}
            className={`rounded-full border px-4 py-1.5 text-sm font-semibold no-underline ${sit === o.v ? "bg-ink-900 text-white border-ink-900" : "bg-white border-brand-200"}`}
          >
            {o.rotulo}
          </Link>
        ))}
      </div>

      <div className="hidden print:block">
        <p className="font-display text-2xl font-semibold uppercase">
          Relatório de adiantamentos · {rotuloCompetencia(competencia)}
        </p>
      </div>

      <div className="fora-da-impressao grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="card !py-3">
          <p className="text-2xl font-display font-semibold tabular-nums">{quantidadeTotal}</p>
          <p className="text-sm text-stone-600">colaboradores</p>
        </div>
        {resumo.map((r) => (
          <div key={r.empresa} className="card !py-3">
            <p className="text-2xl font-display font-semibold tabular-nums">{r.quantidade}</p>
            <p className="text-sm text-stone-600">{r.empresa}</p>
          </div>
        ))}
      </div>

      {quantidadeTotal === 0 && (
        <div className="card">
          <p className="text-sm text-stone-600">
            {jaSalvo || todas.length > 0 ? "Ninguém neste filtro." : "Ninguém está marcado para receber adiantamento ou vale transporte. Marque na tela de Adiantamentos."}
          </p>
        </div>
      )}

      {ordem.map((empresa) => {
        const porUnidade = grupos.get(empresa)!;
        const r = resumo.find((x) => x.empresa === empresa)!;
        const unidades = Array.from(porUnidade.keys()).sort((a, b) => a.localeCompare(b, "pt-BR"));
        return (
          <section key={empresa} className="card !p-0 overflow-hidden break-inside-avoid">
            <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-brand-200 bg-brand-50 px-4 py-3">
              <h2 className="text-xl font-semibold">{empresa}</h2>
              <p className="text-sm text-stone-600">
                {r.quantidade} {r.quantidade === 1 ? "colaborador" : "colaboradores"}
                {soNomes ? "" : soAd ? ` · adiantamento ${moedaVT(r.total)}` : ` · adiantamento ${moedaVT(r.total)} · desconto de VT ${moedaVT(r.desconto)}`}
              </p>
            </header>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-brand-200 text-left text-xs uppercase tracking-wider text-stone-500">
                  <th className="px-4 py-2">Colaborador</th>
                  {soNomes ? (
                    <>
                      <th className="px-4 py-2">Adiantamento</th>
                      {!soAd && <th className="px-4 py-2">Vale transporte</th>}
                    </>
                  ) : (
                    <>
                      <th className="px-4 py-2">Cargo</th>
                      <th className="px-4 py-2">Matrícula</th>
                      {!soAd && <th className="px-4 py-2">Situação</th>}
                      <th className="px-4 py-2 text-right">%</th>
                      <th className="px-4 py-2 text-right">Adiantamento</th>
                      {!soAd && <th className="px-4 py-2 text-right">Desconto VT</th>}
                    </>
                  )}
                </tr>
              </thead>
              <tbody>
                {unidades.map((un) => {
                  const linhas = (porUnidade.get(un) ?? []).slice().sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
                  const cols = soNomes ? (soAd ? 2 : 3) : soAd ? 5 : 7;
                  const subgrupos = soAd
                    ? [{ chave: "ad", titulo: "Adiantamento", itens: linhas.filter((l) => l.temAdiantamento !== false) }].filter((g) => g.itens.length > 0)
                    : [
                    { chave: "ambos", titulo: "Adiantamento e vale transporte", itens: linhas.filter((l) => l.temAdiantamento !== false && l.recebeVt) },
                    { chave: "ad", titulo: "Só adiantamento", itens: linhas.filter((l) => l.temAdiantamento !== false && !l.recebeVt) },
                    { chave: "vt", titulo: "Só vale transporte", itens: linhas.filter((l) => l.temAdiantamento === false && l.recebeVt) },
                  ].filter((g) => g.itens.length > 0);
                  return (
                    <Fragment key={un}>
                      <tr className="bg-stone-50">
                        <td colSpan={cols} className="px-4 py-2.5 text-lg font-extrabold uppercase tracking-wide text-red-600">
                          {un} · {linhas.length}
                        </td>
                      </tr>
                      {subgrupos.map((g) => (
                        <Fragment key={g.chave}>
                          {sit === "ambos" && (
                            <tr className="border-b border-brand-200 bg-brand-50">
                              <td colSpan={cols} className="px-4 py-1.5 text-sm font-bold uppercase tracking-wide">
                                {g.titulo} · {g.itens.length}
                              </td>
                            </tr>
                          )}
                          {g.itens.map((l) => (
                            <tr key={l.id + l.nome} className="border-b border-brand-100 last:border-b-0">
                              <td className="px-4 py-2 font-semibold uppercase">{l.nome}</td>
                              {soNomes ? (
                                <>
                                  <td className="px-4 py-2">{l.temAdiantamento !== false ? <b>Tem adiantamento</b> : <span className="text-stone-400">—</span>}</td>
                                  {!soAd && <td className="px-4 py-2">{l.recebeVt ? <b>Tem VT</b> : <span className="text-stone-400">—</span>}</td>}
                                </>
                              ) : (
                                <>
                                  <td className="px-4 py-2 uppercase text-stone-600">{l.cargo || "—"}</td>
                                  <td className="px-4 py-2 text-stone-600">{l.matricula || "—"}</td>
                                  {!soAd && (<td className="px-4 py-2 text-stone-600">
                                    {[l.temAdiantamento !== false ? "Adiantamento" : "", l.recebeVt ? "VT" : ""].filter(Boolean).join(" + ")}
                                  </td>)}
                                  <td className="px-4 py-2 text-right tabular-nums">{l.temAdiantamento !== false && l.pct ? `${l.pct}%` : "—"}</td>
                                  <td className="px-4 py-2 text-right tabular-nums">{l.temAdiantamento === false || l.valor === null ? "—" : moedaVT(l.valor)}</td>
                                  {!soAd && <td className="px-4 py-2 text-right tabular-nums">{l.descontoVt == null ? "—" : moedaVT(l.descontoVt)}</td>}
                                </>
                              )}
                            </tr>
                          ))}
                        </Fragment>
                      ))}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </section>
        );
      })}

      {quantidadeTotal > 0 && soNomes && (
        <p className="text-sm text-stone-600">
          Total {filtro === "todas" ? "geral" : `de ${filtro}`}: <b>{quantidadeTotal}</b> {quantidadeTotal === 1 ? "colaborador" : "colaboradores"}.
        </p>
      )}

      {quantidadeTotal > 0 && !soNomes && (
        <p className="text-sm text-stone-600">
          Total {filtro === "todas" ? "geral" : `de ${filtro}`}: adiantamento <b>{moedaVT(valorTotal)}</b>{soAd ? "" : <> e desconto de VT <b>{moedaVT(descontoTotal)}</b></>}, para {quantidadeTotal} {quantidadeTotal === 1 ? "colaborador" : "colaboradores"}.
          {semValorTotal > 0 &&
            ` ${semValorTotal} ${semValorTotal === 1 ? "colaborador está" : "colaboradores estão"} sem valor: a unidade não tem % de adiantamento definido (ou falta o salário no cadastro).`}
          {" "}Adiantamento = salário base × % da unidade. Desconto de VT = 6% do salário base, só para quem recebe VT e tem o desconto marcado no cadastro. Quem for desligado ou afastado sai da lista sozinho.
        </p>
      )}
    </RelatorioUmaPagina>
  );
}
