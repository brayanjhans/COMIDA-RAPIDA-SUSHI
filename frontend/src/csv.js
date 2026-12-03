// CSV seguro para Excel: cada celda va entre comillas y, si empieza como fórmula (= + - @ o un
// tabulador o salto de línea), se le antepone un apóstrofo. Así una nota de un cliente como
// "=HYPERLINK(...)" se ve como texto y no se ejecuta al abrir el archivo.
const FORMULA = /^[=+\-@\t\r]/;

export function csvCell(value) {
  let s = String(value ?? '');
  // Los números que el sistema calcula (ventas, cantidades) se dejan tal cual, incluidos los negativos
  if (FORMULA.test(s) && !(typeof value === 'number' || /^-?\d+(\.\d+)?$/.test(s))) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/** Filas → texto CSV (con BOM para que Excel lea bien las tildes y separado por ";"). */
export const toCsv = (rows) => '﻿' + rows.map((row) => row.map(csvCell).join(';')).join('\r\n');
