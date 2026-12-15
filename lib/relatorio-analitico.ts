import { createClient } from "@/lib/supabase-server";
import type { Colaborador, Empresa, FolhaCompetencia, FolhaLancamento, FolhaTipo, Unidade } from "@/types/db";
import { colaboradorAtivoFolha } from "@/lib/folha-calculos";
import { carregarPontoComHeranca } from "@/lib/ponto-herdado";
import type { ColunaRel, GrupoRel, LinhaRel, OpcaoEscopo, RelatorioAnalitico } from "@/lib/relatorio-analitico-tipos";
import type { LinhaMovimento, VerbaModelo } from "@/lib/xlsx-movimento-variavel";

const pad = (n: number) => String(n).padStart(2, "0");
const MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];

export function fmt2(n: number): string {
  return n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Mês atual no horário de Brasília (o servidor roda em UTC)
export function competenciaAtualSP(): string {
  const partes = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit" }).formatToParts(
    new Date()
  );
  const ano = partes.find((x) => x.type === "year")?.value ?? "";
  const mes = partes.find((x) => x.type === "month")?.value ?? "";
  return `${ano}-${mes}`;
}

// A folha de SETEMBRO cobre de 22/08 a 21/09
export function periodoTexto(comp: string): string {
  const [a, m] = comp.split("-").map(Number);
  const ini = new Date(a, m - 2, 22);
  const fim = new Date(a, m - 1, 21);
  return `${pad(ini.getDate())}/${pad(ini.getMonth() + 1)} – ${pad(fim.getDate())}/${pad(fim.getMonth() + 1)}/${String(fim.getFullYear()).slice(2)}`;
}

export function rotuloMesCompleto(comp: string): string {
  const [a, m] = comp.split("-").map(Number);
  const nome = MESES[(m || 1) - 1] ?? comp;
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)}/${a}`;
}

function titulo(s: string): string {
  return s
    .toLowerCase()
    .split(" ")
    .map((p) => (p.length <= 2 ? p : p.charAt(0).toUpperCase() + p.slice(1)))
    .join(" ");
}

interface Func {
  id: string;
  nome: string;
  empresa: string;
  unidade: string | null;
}

function semUnidade(f: Func): boolean {
  return !f.unidade || f.unidade.toUpperCase() === f.empresa.toUpperCase();
}

function rotuloUnidade(f: Func): string {
  return semUnidade(f) ? f.empresa : `${f.empresa}-${titulo(f.unidade as string)}`;
}

function casaEscopo(f: Func, chave: string): boolean {
  if (chave === "todas") return true;
  if (chave.startsWith("e:")) return f.empresa === chave.slice(2);
  if (chave.startsWith("s:")) return f.empresa === chave.slice(2) && semUnidade(f);
  if (chave.startsWith("u:")) {
    const [emp, uni] = chave.slice(2).split("|");
    return f.empresa === emp && f.unidade === uni;
  }
  return true;
}

// "17 - hora extra 50% - Referência" -> código 17, rótulo "hora extra 50%"
function partirNome(nome: string, codigo: string | null) {
  const m = /^\s*(\d+)\s*-\s*(.+?)(?:\s+-\s+(Valor|Refer[eê]ncia))?\s*$/i.exec(nome);
  if (m) return { codigo: m[1], rotulo: m[2] };
  return { codigo: (codigo ?? "").trim(), rotulo: nome };
}

export async function montarRelatorioAnalitico(
  competencia: string,
  escopo: string
): Promise<{ erro: string } | { relatorio: RelatorioAnalitico; opcoes: OpcaoEscopo[] }> {
  const supabase = createClient();

  const [empresasRes, unidadesRes, colaboradoresRes, competenciaRes, tiposRes] = await Promise.all([
    supabase.from("empresas").select("*"),
    supabase.from("unidades").select("*"),
    supabase.from("colaboradores").select("*"),
    supabase.from("folha_competencias").select("*").eq("competencia", competencia).maybeSingle(),
    supabase.from("folha_tipos").select("*").eq("ativo", true).order("ordem"),
  ]);
  const falha = empresasRes.error ?? unidadesRes.error ?? colaboradoresRes.error ?? competenciaRes.error ?? tiposRes.error;
  if (falha) return { erro: `Não foi possível ler os dados: ${falha.message}` };

  const empresas = (empresasRes.data ?? []) as Empresa[];
  const unidadePorId = new Map(((unidadesRes.data ?? []) as Unidade[]).map((u) => [u.id, u.nome]));
  const empresaPorId = new Map(empresas.map((e) => [e.id, e.nome]));
  const ordemEmpresa = new Map(empresas.map((e, i) => [e.nome, i]));
  const competenciaRow = competenciaRes.data as FolhaCompetencia | null;

  const todos: Func[] = ((colaboradoresRes.data ?? []) as Colaborador[])
    .filter((c) => colaboradorAtivoFolha(c) && c.tipo !== "PJ")
    .map((c) => ({
      id: c.id,
      nome: c.nome,
      empresa: c.empresa_id ? empresaPorId.get(c.empresa_id) ?? "SEM EMPRESA" : "SEM EMPRESA",
      unidade: c.unidade_id ? unidadePorId.get(c.unidade_id) ?? null : null,
    }))
    .sort(
      (a, b) =>
        (ordemEmpresa.get(a.empresa) ?? 999) - (ordemEmpresa.get(b.empresa) ?? 999) ||
        rotuloUnidade(a).localeCompare(rotuloUnidade(b), "pt-BR") ||
        a.nome.localeCompare(b.nome, "pt-BR")
    );

  // opções do seletor (mesmas dos botões da planilha)
  const opcoes: OpcaoEscopo[] = [{ chave: "todas", rotulo: "Geral — todas as unidades" }];
  const nomesEmpresa: string[] = [];
  todos.forEach((f) => {
    if (!nomesEmpresa.includes(f.empresa)) nomesEmpresa.push(f.empresa);
  });
  for (const e of nomesEmpresa) {
    const doEmp = todos.filter((f) => f.empresa === e);
    const unidades = Array.from(new Set(doEmp.filter((f) => !semUnidade(f)).map((f) => f.unidade as string))).sort((a, b) =>
      a.localeCompare(b, "pt-BR")
    );
    if (unidades.length === 0) {
      opcoes.push({ chave: `e:${e}`, rotulo: e });
      continue;
    }
    opcoes.push({ chave: `e:${e}`, rotulo: `${e} (todas as unidades)` });
    unidades.forEach((u) => opcoes.push({ chave: `u:${e}|${u}`, rotulo: `${e}-${titulo(u)}` }));
    if (doEmp.some(semUnidade)) opcoes.push({ chave: `s:${e}`, rotulo: `${e}-sem unidade` });
  }
  const escopoValido = opcoes.some((o) => o.chave === escopo) ? escopo : "todas";
  const escopoRotulo = opcoes.find((o) => o.chave === escopoValido)?.rotulo ?? "Geral";

  const noEscopo = todos.filter((f) => casaEscopo(f, escopoValido));

  // colunas (só proventos e descontos) e valores do mês
  const tipos = ((tiposRes.data ?? []) as FolhaTipo[]).filter((t) => t.categoria === "provento" || t.categoria === "desconto");
  const colunasBase: ColunaRel[] = tipos
    .map((t, i) => ({ t, i }))
    .sort((a, b) => (a.t.categoria === b.t.categoria ? a.i - b.i : a.t.categoria === "provento" ? -1 : 1))
    .map(({ t }) => {
      const p = partirNome(t.nome, t.codigo);
      return {
        id: t.id,
        nome: t.nome,
        codigo: p.codigo,
        rotulo: p.rotulo,
        grupo: t.categoria as "provento" | "desconto",
        formato: (["moeda", "texto", "sim_nao"].includes(t.formato) ? t.formato : "texto") as ColunaRel["formato"],
        horas: /refer[eê]ncia/i.test(t.nome),
        destaque: p.codigo === "431",
      };
    });

  const valoresPor: Record<string, Record<string, FolhaLancamento>> = {};
  const pontoPor: Record<string, string> = {};
  // Ponto / Observações: vale o do mês ou, se não houver, o do mês anterior mais recente (igual à tela de lançamentos)
  if (noEscopo.length > 0) {
    const pontos = await carregarPontoComHeranca(
      supabase,
      competencia,
      noEscopo.map((f) => f.id)
    );
    for (const [colabId, p] of Object.entries(pontos)) pontoPor[colabId] = p.texto;
  }
  if (competenciaRow && noEscopo.length > 0) {
    const ids = noEscopo.map((f) => f.id);
    const lancRes = await supabase.from("folha_lancamentos").select("*").eq("competencia_id", competenciaRow.id).in("colaborador_id", ids);
    for (const l of (lancRes.data ?? []) as FolhaLancamento[]) (valoresPor[l.colaborador_id] ??= {})[l.tipo_id] = l;
  }

  function celula(col: ColunaRel, colabId: string): { texto: string; numero: number } {
    const l = valoresPor[colabId]?.[col.id];
    if (!l) return { texto: "", numero: 0 };
    if (col.formato === "moeda") {
      const n = l.valor ?? 0;
      return { texto: n !== 0 ? fmt2(n) : "", numero: n };
    }
    if (col.formato === "sim_nao") return { texto: /^(sim|s|true|1)$/i.test((l.valor_texto ?? "").trim()) ? "SIM" : "", numero: 0 };
    return { texto: l.valor_texto ?? "", numero: 0 };
  }

  // agrupa por unidade
  const porRotulo = new Map<string, Func[]>();
  for (const f of noEscopo) {
    const r = rotuloUnidade(f);
    if (!porRotulo.has(r)) porRotulo.set(r, []);
    porRotulo.get(r)!.push(f);
  }

  const grupos: GrupoRel[] = [];
  for (const [rotulo, funcs] of Array.from(porRotulo.entries())) {
    const linhasBrutas = funcs.map((f) => {
      const valores: Record<string, string> = {};
      const numeros: Record<string, number> = {};
      let totalP = 0;
      let totalD = 0;
      for (const col of colunasBase) {
        const c = celula(col, f.id);
        if (c.texto !== "") valores[col.id] = c.texto;
        if (col.formato === "moeda") {
          numeros[col.id] = c.numero;
          if (!col.horas) {
            if (col.grupo === "provento") totalP += c.numero;
            else totalD += c.numero;
          }
        }
      }
      return { f, valores, numeros, totalP, totalD };
    });

    const colunas = colunasBase.filter((col) => linhasBrutas.some((l) => (l.valores[col.id] ?? "") !== ""));
    const linhas: LinhaRel[] = linhasBrutas.map((l) => ({
      id: l.f.id,
      nome: l.f.nome,
      ponto: pontoPor[l.f.id] ?? "",
      valores: l.valores,
      numeros: l.numeros,
      totalP: l.totalP,
      totalD: l.totalD,
    }));
    const totaisColuna: Record<string, number> = {};
    for (const col of colunas) {
      if (col.formato === "moeda") totaisColuna[col.id] = linhas.reduce((a, l) => a + (l.numeros[col.id] ?? 0), 0);
    }
    grupos.push({
      rotulo,
      empresa: funcs[0].empresa,
      colunas,
      linhas,
      totaisColuna,
      totalP: linhas.reduce((a, l) => a + l.totalP, 0),
      totalD: linhas.reduce((a, l) => a + l.totalD, 0),
    });
  }

  const resumoColunas = colunasBase
    .filter((col) => col.formato === "moeda")
    .map((col) => ({ coluna: col, total: grupos.reduce((a, g) => a + (g.totaisColuna[col.id] ?? 0), 0) }))
    .filter((x) => x.total !== 0);

  const agora = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date());

  return {
    opcoes,
    relatorio: {
      competencia,
      rotuloMes: rotuloMesCompleto(competencia),
      periodo: periodoTexto(competencia),
      escopoRotulo,
      mesFechado: competenciaRow?.fechado ?? false,
      grupos,
      resumoUnidades: grupos.map((g) => ({ rotulo: g.rotulo, funcionarios: g.linhas.length, totalP: g.totalP, totalD: g.totalD })),
      resumoColunas,
      totalFuncionarios: noEscopo.length,
      totalP: grupos.reduce((a, g) => a + g.totalP, 0),
      totalD: grupos.reduce((a, g) => a + g.totalD, 0),
      geradoEm: agora,
    },
  };
}

// ---------------------------------------------------------------------------
// Excel "Movimento Variável" (modelo da contabilidade, para importar em outro sistema)
// ---------------------------------------------------------------------------
function codigoNormalizado(c: string | null | undefined): string {
  const s = (c ?? "").trim();
  return /^\d+$/.test(s) ? String(Number(s)) : s;
}

// código da coluna: o campo "código" ou o número no começo do nome ("17 - hora extra 50% - Referência")
function codigoDoTipo(t: FolhaTipo): string {
  const direto = codigoNormalizado(t.codigo);
  if (direto) return direto;
  const m = /^\s*(\d+)\s*-/.exec(t.nome);
  return m ? codigoNormalizado(m[1]) : "";
}

// Colunas EXATAS do modelo da contabilidade (arquivo MovVariavel_13.xlsx), na ordem dele.
// Atenção: os espaços do cabeçalho são copiados letra por letra do modelo (alguns têm dois, outros um).
// O sistema que importa recusa cabeçalho diferente e coluna que não existe no modelo.
// (a lista fica aqui, e não importada do gerador, porque o gerador usa "zlib" e só pode rodar no servidor)
const COLUNAS_PADRAO: VerbaModelo[] = [
  { codigo: "107", cabecalho: "107 - desconto farmácia - Valor" },
  { codigo: "42", cabecalho: "42 - comissão s/ vendas  - Valor" },
  { codigo: "431", cabecalho: "431 - desconto de vale avulso - Valor" },
  { codigo: "17", cabecalho: "17 - hora extra 50%  - Referência" },
  { codigo: "183", cabecalho: "183 - vale transporte custo da empresa - Valor" },
  { codigo: "170", cabecalho: "170 - assistência médica total pago pela empresa - Valor" },
  { codigo: "385", cabecalho: "385 - desconto quebra de caixa  - Valor" },
  { codigo: "555", cabecalho: "555 - reembolso de despesas - Valor" },
  { codigo: "442", cabecalho: "442 - gratificação - folha  - Valor" },
  { codigo: "22", cabecalho: "22 - hora extra 100%  - Referência" },
];

function formatarDocumento(d: string): string {
  const n = d.replace(/\D/g, "");
  if (n.length === 11) return n.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4");
  if (n.length === 14) return n.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, "$1.$2.$3/$4-$5");
  return d.trim();
}

// a matrícula vai exatamente como está no cadastro (o modelo mantém o zero à esquerda, ex.: 050)
function matriculaSemZeros(m: string): string {
  return m.trim();
}

// número da folha em texto, como no modelo: dinheiro "140,29"; horas "06:34"
function textoDaColuna(n: number | null, cabecalho: string): string | null {
  if (n === null || !Number.isFinite(n)) return null;
  if (/Refer[eê]ncia/i.test(cabecalho)) {
    const min = Math.round(n * 60);
    return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
  }
  return n.toFixed(2).replace(".", ",");
}

// nome em maiúsculas, como no modelo (mantém os acentos)
function semAcento(n: string): string {
  return n.toUpperCase().replace(/\s+/g, " ").trim();
}

// valor numérico de uma célula da folha (horas "04:15" viram 4,25; texto que não é número fica de fora)
function numeroDaCelula(t: FolhaTipo, l: FolhaLancamento | undefined): { n: number | null; ignorado: boolean } {
  if (!l || t.formato === "sim_nao") return { n: null, ignorado: false };
  if (t.formato === "moeda") return { n: l.valor && l.valor !== 0 ? l.valor : null, ignorado: false };
  const tx = (l.valor_texto ?? "").trim();
  if (!tx) return { n: null, ignorado: false };
  const hm = /^(\d+):([0-5]\d)(?::[0-5]\d)?$/.exec(tx);
  if (hm) {
    const h = Math.round((Number(hm[1]) + Number(hm[2]) / 60) * 100) / 100;
    return { n: h !== 0 ? h : null, ignorado: false };
  }
  const n = Number(tx.replace(/\./g, "").replace(",", "."));
  if (Number.isFinite(n)) return { n: n !== 0 ? n : null, ignorado: false };
  return { n: null, ignorado: true };
}

function listar(nomes: string[], limite = 6): string {
  return nomes.length <= limite ? nomes.join(", ") : `${nomes.slice(0, limite).join(", ")} e mais ${nomes.length - limite}`;
}

export interface MovimentoVariavelDados {
  linhas: LinhaMovimento[];
  verbas: VerbaModelo[];
  escopoRotulo: string;
  avisos: string[];
}

export async function montarMovimentoVariavel(
  competencia: string,
  escopo: string
): Promise<{ erro: string } | { dados: MovimentoVariavelDados }> {
  const supabase = createClient();

  const [empresasRes, unidadesRes, colaboradoresRes, competenciaRes, tiposRes] = await Promise.all([
    supabase.from("empresas").select("*"),
    supabase.from("unidades").select("*"),
    supabase.from("colaboradores").select("*"),
    supabase.from("folha_competencias").select("*").eq("competencia", competencia).maybeSingle(),
    supabase.from("folha_tipos").select("*").eq("ativo", true).order("ordem"),
  ]);
  const falha = empresasRes.error ?? unidadesRes.error ?? colaboradoresRes.error ?? competenciaRes.error ?? tiposRes.error;
  if (falha) return { erro: `Não foi possível ler os dados: ${falha.message}` };

  const competenciaRow = competenciaRes.data as FolhaCompetencia | null;
  if (!competenciaRow) return { erro: "Esse mês ainda não tem lançamentos." };

  const empresas = (empresasRes.data ?? []) as Empresa[];
  const unidadePorId = new Map(((unidadesRes.data ?? []) as Unidade[]).map((u) => [u.id, u.nome]));
  const empresaPorId = new Map(empresas.map((e) => [e.id, e.nome]));

  type ColabExport = Colaborador & { matricula?: string | null };
  const pessoas = ((colaboradoresRes.data ?? []) as ColabExport[])
    .filter((c) => colaboradorAtivoFolha(c) && c.tipo !== "PJ")
    .map((c) => ({
      c,
      f: {
        id: c.id,
        nome: c.nome,
        empresa: c.empresa_id ? empresaPorId.get(c.empresa_id) ?? "SEM EMPRESA" : "SEM EMPRESA",
        unidade: c.unidade_id ? unidadePorId.get(c.unidade_id) ?? null : null,
      } as Func,
    }));

  // mesmo filtro de unidade do relatório (e do seletor)
  const todosF = pessoas.map((p) => p.f);
  const opcoes: { chave: string; rotulo: string }[] = [{ chave: "todas", rotulo: "Geral — todas as unidades" }];
  const nomesEmpresa: string[] = [];
  todosF.forEach((f) => {
    if (!nomesEmpresa.includes(f.empresa)) nomesEmpresa.push(f.empresa);
  });
  for (const e of nomesEmpresa) {
    const doEmp = todosF.filter((f) => f.empresa === e);
    const unidades = Array.from(new Set(doEmp.filter((f) => !semUnidade(f)).map((f) => f.unidade as string)));
    if (unidades.length === 0) {
      opcoes.push({ chave: `e:${e}`, rotulo: e });
      continue;
    }
    opcoes.push({ chave: `e:${e}`, rotulo: `${e} (todas as unidades)` });
    unidades.forEach((u) => opcoes.push({ chave: `u:${e}|${u}`, rotulo: `${e}-${titulo(u)}` }));
    if (doEmp.some(semUnidade)) opcoes.push({ chave: `s:${e}`, rotulo: `${e}-sem unidade` });
  }
  const escopoValido = opcoes.some((o) => o.chave === escopo) ? escopo : "todas";
  const escopoRotulo = opcoes.find((o) => o.chave === escopoValido)?.rotulo ?? "Geral";

  const noEscopo = pessoas
    .filter((p) => casaEscopo(p.f, escopoValido))
    .sort((a, b) => a.c.nome.localeCompare(b.c.nome, "pt-BR"));
  if (noEscopo.length === 0) return { erro: "Nenhum funcionário encontrado para este filtro." };

  const tipos = ((tiposRes.data ?? []) as FolhaTipo[]).filter((t) => t.categoria === "provento" || t.categoria === "desconto");

  const { data: lancData, error: lancErro } = await supabase
    .from("folha_lancamentos")
    .select("*")
    .eq("competencia_id", competenciaRow.id)
    .in(
      "colaborador_id",
      noEscopo.map((p) => p.c.id)
    );
  if (lancErro) return { erro: `Não foi possível ler os lançamentos: ${lancErro.message}` };
  const lancPor: Record<string, Record<string, FolhaLancamento>> = {};
  for (const l of (lancData ?? []) as FolhaLancamento[]) (lancPor[l.colaborador_id] ??= {})[l.tipo_id] = l;

  // colunas: sempre as do arquivo padrão, na ordem dele (o sistema que importa só aceita estas).
  // Para cada uma, soma os tipos da folha que tenham o mesmo código.
  const comCodigo = tipos.map((t) => ({ t, codigo: codigoDoTipo(t) })).filter((x) => x.codigo !== "");
  const semCodigo = tipos.filter((t) => codigoDoTipo(t) === "");
  const codigosPadrao = new Set(COLUNAS_PADRAO.map((c) => c.codigo));
  const foraDoPadrao = comCodigo.filter((x) => !codigosPadrao.has(x.codigo));
  const verbas: VerbaModelo[] = COLUNAS_PADRAO;

  const ignorados = new Set<string>();
  const linhas: LinhaMovimento[] = noEscopo.map(({ c }) => ({
    cpf: formatarDocumento(c.cpf_cnpj ?? ""),
    nome: semAcento(c.nome),
    matricula: matriculaSemZeros(c.matricula ?? ""),
    valores: COLUNAS_PADRAO.map((col) => {
      let soma: number | null = null;
      for (const { t, codigo } of comCodigo) {
        if (codigo !== col.codigo) continue;
        const r = numeroDaCelula(t, lancPor[c.id]?.[t.id]);
        if (r.ignorado) ignorados.add(t.nome.trim());
        if (r.n !== null) soma = (soma ?? 0) + r.n;
      }
      return textoDaColuna(soma, col.cabecalho);
    }),
  }));

  const avisos: string[] = [];
  const semMatricula = noEscopo.filter((p) => !(p.c.matricula ?? "").trim()).map((p) => p.c.nome);
  if (semMatricula.length > 0) avisos.push(`Sem matrícula: ${listar(semMatricula)}`);
  const semCpf = noEscopo.filter((p) => !(p.c.cpf_cnpj ?? "").trim()).map((p) => p.c.nome);
  if (semCpf.length > 0) avisos.push(`Sem CPF: ${listar(semCpf)}`);
  const foraPadrao = foraDoPadrao
    .filter(({ t }) => noEscopo.some((p) => lancPor[p.c.id]?.[t.id] && numeroDaCelula(t, lancPor[p.c.id][t.id]).n !== null))
    .map(({ t }) => t.nome);
  if (foraPadrao.length > 0)
    avisos.push(`Colunas que não existem no arquivo padrão de importação (ficaram de fora): ${listar(foraPadrao)}`);
  const foraSemCodigo = semCodigo
    .filter((t) => noEscopo.some((p) => lancPor[p.c.id]?.[t.id] && numeroDaCelula(t, lancPor[p.c.id][t.id]).n !== null))
    .map((t) => t.nome);
  if (foraSemCodigo.length > 0) avisos.push(`Colunas com valores mas sem código (ficaram de fora): ${listar(foraSemCodigo)}`);
  if (ignorados.size > 0) avisos.push(`Texto que não é número ou hora foi deixado em branco em: ${listar(Array.from(ignorados))}`);

  return { dados: { linhas, verbas, escopoRotulo, avisos } };
}
