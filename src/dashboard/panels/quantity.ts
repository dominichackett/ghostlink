// A quantity split into its number and its unit, for `Num` (Req 48.4).
import { formatQuantity } from "../../copy/format";

export function quantityParts(tenths: number, unit: "yd³" | "m³"): { value: string; unit: string } {
  const [value = "", u = unit] = formatQuantity(tenths, unit).split("\u00A0");
  return { value, unit: u };
}
