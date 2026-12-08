import { z } from "zod";
import type { StoreLocale } from "./catalog";

/**
 * Money is stored exclusively as integer paisa (1 BDT = 100 paisa).
 */
export const paisaSchema = z.number().int().nonnegative().safe();

export type Paisa = z.infer<typeof paisaSchema>;

const BENGALI_DIGITS = ["০", "১", "২", "৩", "৪", "৫", "৬", "৭", "৮", "৯"] as const;

function toBengaliDigits(value: string): string {
  return value.replace(/\d/g, (digit) => BENGALI_DIGITS[Number(digit)] ?? digit);
}

export function takaToPaisa(taka: number): Paisa {
  if (!Number.isFinite(taka) || taka < 0) {
    throw new RangeError("Taka amount must be a finite non-negative number.");
  }
  const paisa = Math.round(taka * 100);
  return paisaSchema.parse(paisa);
}

export function formatBdtFromPaisa(
  paisa: Paisa,
  locale: StoreLocale = "en",
): string {
  const validPaisa = paisaSchema.parse(paisa);
  const wholeTaka = Math.floor(validPaisa / 100);
  const remainderPaisa = validPaisa % 100;

  if (locale === "bn") {
    const formattedTaka = toBengaliDigits(wholeTaka.toLocaleString("bn-BD"));
    if (remainderPaisa === 0) {
      return `৳${formattedTaka}`;
    }
    const formattedRemainder = toBengaliDigits(
      String(remainderPaisa).padStart(2, "0"),
    );
    return `৳${formattedTaka}.${formattedRemainder}`;
  }

  const formattedTaka = wholeTaka.toLocaleString("en-BD");
  return remainderPaisa === 0
    ? `৳${formattedTaka}`
    : `৳${formattedTaka}.${String(remainderPaisa).padStart(2, "0")}`;
}
