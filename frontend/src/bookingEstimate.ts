/** Visual-only booking total (service after discount + draft extras). */

export function sumExtraAmounts(rows: { amount: string }[]): number {
  return rows.reduce((sum, row) => {
    const value = Number(row.amount);
    return sum + (Number.isFinite(value) && value > 0 ? value : 0);
  }, 0);
}

export function bookingServiceNet(subtotal: number, discount: number): number {
  const cut = Number.isFinite(discount) ? discount : 0;
  return Math.max(0, (Number.isFinite(subtotal) ? subtotal : 0) - cut);
}

export function bookingAttendanceTotal(
  serviceNet: number,
  extrasTotal: number,
): number {
  const extras = Number.isFinite(extrasTotal) && extrasTotal > 0 ? extrasTotal : 0;
  return bookingServiceNet(serviceNet, 0) + extras;
}

/** Copy for the booking form estimate line (not billing/OS). */
export function bookingEstimateDetail(extrasTotal: number): string {
  return extrasTotal > 0
    ? "Inclui serviço e valores extras."
    : "Somente o valor do serviço.";
}
