// Rodapé do cartão do aluno em "Ver Resultados": libera uma tentativa além do
// limite da prova (ex.: outra pessoa fez no lugar do aluno).
import React from 'react';
import { RotateCcw } from 'lucide-react';

interface Props {
  nome: string;
  usadas: number;
  limiteBase: number;
  extras: number;
  ocupado: boolean;
  onAlterar: (extras: number) => void;
}

export function TentativaExtra({ nome, usadas, limiteBase, extras, ocupado, onAlterar }: Props) {
  const restam = limiteBase + extras - usadas;
  const liberada = extras > 0 && restam > 0;

  if (liberada) {
    return (
      <div className="flex items-center justify-between gap-3 bg-blue-50 border border-blue-200 rounded-xl pl-3 pr-1.5 py-1.5">
        <p className="text-xs font-bold text-blue-900">
          Tentativa extra liberada, ainda não usada.{restam > 1 ? ` Restam ${restam} no total.` : ''}
        </p>
        <button type="button" disabled={ocupado} aria-label={`Cancelar a tentativa extra de ${nome}`}
          onClick={() => onAlterar(Math.max(0, usadas - limiteBase))}
          className="shrink-0 min-h-11 px-3 rounded-lg text-xs font-bold text-blue-900 underline underline-offset-2 hover:bg-blue-100 disabled:opacity-50">
          Cancelar
        </button>
      </div>
    );
  }

  return (
    <>
      {restam > 0 && (
        <p className="text-[11px] text-gray-500">
          {restam === 1 ? 'Ainda resta 1' : `Ainda restam ${restam}`} de {limiteBase + extras} tentativas.
        </p>
      )}
      <button type="button" disabled={ocupado} aria-label={`Liberar mais 1 tentativa para ${nome}`}
        onClick={() => onAlterar(Math.max(0, usadas - limiteBase) + 1)}
        className="w-full min-h-11 flex items-center justify-center gap-1.5 rounded-xl text-xs font-bold border border-blue-300 bg-white text-blue-800 hover:bg-blue-50 disabled:opacity-50">
        <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
        Liberar mais 1 tentativa
      </button>
    </>
  );
}
