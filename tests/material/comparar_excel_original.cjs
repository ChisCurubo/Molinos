/**
 * Comprueba que las fórmulas del Excel nuevo reproducen un viaje REAL del Excel original de agosto
 * (hoja 'DETALLADAO 15,1', 'INF GINA 15,1' y 'COSTEO 15,1'). No toca la BD ni el servidor.
 * Uso:  node tests/material/comparar_excel_original.cjs "<ruta>/BARRANQUILLA 15 corregido 13 de agosto para hacer pdf.xlsx"
 */
const ExcelJS = require('exceljs');
const val = (c) => { const v = c.value; return v && typeof v === 'object' && 'result' in v ? v.result : v; };
const num = (x) => { const v = Number(x); return Number.isFinite(v) ? v : 0; };
(async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(process.argv[2]);
  const det = wb.getWorksheet('DETALLADAO 15,1');
  const inf = wb.getWorksheet('INF GINA 15,1');
  const cos = wb.getWorksheet('COSTEO 15,1');
  let H = 0, I = 0, Q = 0, K = 0, malFila = 0;
  for (let r = 3; r <= 14; r++) {
    const D = num(val(det.getCell(`D${r}`))), E = num(val(det.getCell(`E${r}`))), G = num(val(det.getCell(`G${r}`))), J = num(val(det.getCell(`J${r}`)));
    const L = num(val(det.getCell(`L${r}`))), Nn = num(val(det.getCell(`N${r}`))), O = num(val(det.getCell(`O${r}`))), P = num(val(det.getCell(`P${r}`)));
    // fórmulas del DETALLADO nuevo
    const F = D * E, Hh = D - F, Ii = Hh * G, Kk = J > 0 ? J * Ii : 0, Pp = Kk + L + Nn + O + P;
    const ok = (a, b) => Math.abs(a - b) < 0.01;
    if (!(ok(F, num(val(det.getCell(`F${r}`)))) && ok(Hh, num(val(det.getCell(`H${r}`)))) && ok(Ii, num(val(det.getCell(`I${r}`)))) && ok(Kk, num(val(det.getCell(`K${r}`)))) && ok(Pp, num(val(det.getCell(`Q${r}`)))))) malFila++;
    H += Hh; I += Ii; Q += Pp; K += Kk;
  }
  const vendido = num(val(det.getCell('H21'))), queda = num(val(det.getCell('H22')));
  const total = vendido + queda;
  const primPorT = H / total, primViaje = primPorT * vendido;
  const costoPorT = Q / total, costoViaje = costoPorT * vendido;
  const maquilaLote = H * 400000, maquilaViaje = (maquilaLote / total) * vendido;
  const fila = (nombre, excel, mio) => console.log(`${nombre.padEnd(46)} excel=${String(Math.round(excel * 1000) / 1000).padStart(16)}  backend=${String(Math.round(mio * 1000) / 1000).padStart(16)}  ${Math.abs(excel - mio) < 0.01 ? 'IGUAL' : 'DIFERENTE'}`);
  console.log('Filas de volquetas donde mis fórmulas difieren del original:', malFila, 'de 12');
  fila('Toneladas compradas secas (H15)', num(val(det.getCell('H15'))), H);
  fila('Total gramos de volquetas (I15)', num(val(det.getCell('I15'))), I);
  fila('Costo total del material (Q15)', num(val(det.getCell('Q15'))), Q);
  fila('Material primario por t de concentrado (J20)', num(val(det.getCell('J20'))), primPorT);
  fila('Material primario gastado en el viaje (J21)', num(val(det.getCell('J21'))), primViaje);
  fila('Costo por t de concentrado (J28)', num(val(det.getCell('J28'))), costoPorT);
  fila('Costo del viaje 15,1 = valor con gastos (J29)', num(val(det.getCell('J29'))), costoViaje);
  fila('Costo que queda (J30)', num(val(det.getCell('J30'))), costoPorT * queda);
  fila('Maquila del viaje (COSTEO H5)', num(val(cos.getCell('H5'))), maquilaViaje);
  fila('Total viaje (COSTEO H6)', num(val(cos.getCell('H6'))), costoViaje + maquilaViaje);
  fila('Au gramos que salieron (INF I5)', num(val(inf.getCell('I5'))), num(val(inf.getCell('C4'))) * num(val(inf.getCell('H4'))));
  console.log('\nDonde NO coinciden por diseño:');
  console.log('  Gramos comprados: el Excel usa 610 (lo que reporta GINA, digitado a mano); el backend calcula', I.toFixed(2), '(Σ secas × tenor de las volquetas).');
  console.log('  Excedente y flete: el Excel los calcula con tarifa fija en la hoja (100000 $/t, y 60000 en una fila); el backend usa lo guardado en cada entrada.');
  console.log('  Maquila: Excel = ton primarias del viaje × 400000 =', maquilaViaje.toFixed(2), '(igual al backend proporcional).');
})();
