// Redondeo monetario a 2 decimales. Única definición: los services lo importan de aquí.
export const r2 = (n: number): number => Math.round(n * 100) / 100;
