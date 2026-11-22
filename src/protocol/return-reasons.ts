/** Return Reason Codes (Req 3.31). Any other byte is structurally valid. */
export const ReturnReason = {
  NONE: 0x00,
  CUSTOMER_REFUSED: 0x01,
  SITE_NOT_READY: 0x02,
  EXCESS_ORDER: 0x03,
  REJECTED_QUALITY: 0x04,
  HYDRATION_EXPIRED: 0x05,
  OTHER: 0x06,
} as const;

export type KnownReturnReasonName = keyof typeof ReturnReason;

/** A Return Reason Code is any byte 0x00-0xFF. */
export type ReturnReasonCode = number;

export const RETURN_REASON_NAMES: Readonly<Record<number, KnownReturnReasonName>> = {
  0x00: "NONE",
  0x01: "CUSTOMER_REFUSED",
  0x02: "SITE_NOT_READY",
  0x03: "EXCESS_ORDER",
  0x04: "REJECTED_QUALITY",
  0x05: "HYDRATION_EXPIRED",
  0x06: "OTHER",
};

export const RETURN_REASON_LABELS: Readonly<Record<number, string>> = {
  0x00: "none",
  0x01: "Customer refused",
  0x02: "Site not ready",
  0x03: "Excess order",
  0x04: "Rejected, quality",
  0x05: "Hydration expired",
  0x06: "Other",
};

/** Structural validity: every byte value is accepted (Req 3.31). */
export function isStructurallyValidReturnReason(code: number): boolean {
  return Number.isInteger(code) && code >= 0 && code <= 0xff;
}
