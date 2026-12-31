"use client";

import { useEffect, useRef } from "react";

// Área útil de uma folha A4 em pé, com margem de 8 mm (em pixels), com uma pequena folga.
const LARGURA = 733;
const ALTURA = 1035;

const ESTILO = [
  '@media print {',
  '  @page { size: A4 portrait; margin: 8mm; }',
  '  .print\\:hidden { display: none !important; }',
  '  .min-h-screen:not(.print\\:hidden) { min-height: 0 !important; display: block !important; }',
  '  body, .min-h-screen { background: #fff !important; }',
  '}',
  '.imprimindo .print\\:hidden, .imprimindo .fora-da-impressao { display: none !important; }',
  '.imprimindo .print\\:block { display: block !important; }',
  '.imprimindo > * + * { margin-top: 5px !important; }',
  '.imprimindo .font-display.text-2xl { font-size: 15px; line-height: 1.2; }',
  '.imprimindo section { border-radius: 4px; box-shadow: none; overflow: visible; }',
  '.imprimindo section header { padding: 2px 6px; }',
  '.imprimindo section h2 { font-size: 12px; line-height: 1.3; }',
  '.imprimindo section header p { font-size: 10px; line-height: 1.3; }',
  '.imprimindo table { font-size: 10.5px; line-height: 1.25; }',
  '.imprimindo th, .imprimindo td { padding: 1px 5px !important; }',
  '.imprimindo th { font-size: 8.5px; letter-spacing: 0; }',
  '.imprimindo td[colspan] { font-size: 11px; line-height: 1.3; padding-top: 2px !important; }',
  '.imprimindo > p { font-size: 9px; line-height: 1.3; }',
].join("\n");

/** Na hora de imprimir, compacta o relatório e reduz o que for preciso para caber em uma única folha. */
export default function RelatorioUmaPagina({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function ajustar() {
      const el = ref.current;
      if (!el) return;
      el.classList.add("imprimindo");
      // Procura a maior escala (até 100%) que ainda cabe na folha. Ao reduzir, a folha "fica mais larga" e a altura muda.
      const cabe = (e: number) => {
        el.style.width = LARGURA / e + "px";
        return el.scrollHeight * e <= ALTURA;
      };
      let escala = 1;
      if (!cabe(1)) {
        let menor = 0.2;
        let maior = 1;
        for (let i = 0; i < 12; i++) {
          const meio = (menor + maior) / 2;
          if (cabe(meio)) menor = meio;
          else maior = meio;
        }
        escala = menor;
      }
      el.style.width = LARGURA / escala + "px";
      el.style.setProperty("zoom", String(escala));
    }
    function desfazer() {
      const el = ref.current;
      if (!el) return;
      el.classList.remove("imprimindo");
      el.style.width = "";
      el.style.removeProperty("zoom");
    }
    window.addEventListener("beforeprint", ajustar);
    window.addEventListener("afterprint", desfazer);
    return () => {
      window.removeEventListener("beforeprint", ajustar);
      window.removeEventListener("afterprint", desfazer);
    };
  }, []);

  return (
    <div ref={ref} className="space-y-5">
      <style dangerouslySetInnerHTML={{ __html: ESTILO }} />
      {children}
    </div>
  );
}
