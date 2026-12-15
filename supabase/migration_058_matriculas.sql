-- migration_058: cadastra a matrícula de 8 colaboradores (casando pelo CPF, só números).
-- Rode tudo no Supabase (SQL Editor). A tabela do final mostra o resultado de cada linha.
-- Os nomes dos colaboradores NÃO mudam.

CREATE TEMP TABLE lista(cpf text, matricula text, nome_planilha text);
INSERT INTO lista VALUES
    ('46572172830','7','ANY GABRIELY CANDIDO SANTOS'),
    ('25343492878','4','CLAUDIA DE OLIVEIRA SANTOS'),
    ('07313538626','1','ELIZIANE OLIVEIRA TORRES DA SILVA'),
    ('35308465894','20','GLEDSON CLEBER DA SILVA'),
    ('35421513866','19','IVAN BRUNO CARRASCO CAVALCANTE DA SILVA'),
    ('02412145644','18','MONALLYSA KISSILA MACHADO REIS'),
    ('31949094871','12','POLLYANA APARECIDA CASTRO CINTRA'),
    ('33033257828','15','WIDEANE ARAUJO SANTOS');

UPDATE colaboradores c
SET matricula = l.matricula
FROM lista l
WHERE regexp_replace(coalesce(c.cpf_cnpj,''), '\D', '', 'g') = l.cpf;

SELECT l.matricula, l.nome_planilha,
       CASE WHEN count(c.id) = 1 THEN 'OK' WHEN count(c.id) = 0 THEN 'NAO ACHEI PELO CPF' ELSE 'VARIOS COM ESSE CPF' END AS situacao,
       string_agg(c.nome || ' (' || coalesce(c.status,'') || ')', '; ') AS colaborador_no_app
FROM lista l
LEFT JOIN colaboradores c ON regexp_replace(coalesce(c.cpf_cnpj,''), '\D', '', 'g') = l.cpf
GROUP BY l.matricula, l.nome_planilha
ORDER BY situacao DESC, l.nome_planilha;
