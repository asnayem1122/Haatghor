import { z } from "zod";

/**
 * Money is stored exclusively as integer paisa (1 BDT = 100 paisa).
 */
export const paisaSchema = z.number().int().nonnegative().safe();

export type Paisa = z.infer<typeof paisaSchema>;

export function takaToPaisa(taka: number): Paisa {
  if (!Number.isFinite(taka) || taka < 0) {
    throw new RangeError("Taka amount must be a finite non-negative number.");
  }
  const paisa = Math.round(taka * 100);
  return paisaSchema.parse(paisa);
}

export function formatBdtFromPaisa(paisa: Paisa): string {
  const validPaisa = paisaSchema.parse(paisa);
  const wholeTaka = Math.floor(validPaisa / 100);
  const remainderPaisa = validPaisa % 100;
  const formattedTaka = wholeTaka.toLocaleString("en-BD");
  return remainderPaisa === 0
    ? `৳${formattedTaka}`
    : `৳${formattedTaka}.${String(remainderPaisa).padStart(2, "0")}`;
}
