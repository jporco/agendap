export function partnerIds(job: { partner_ids?: number[] }) {
  return job.partner_ids || [];
}

export function assignedTo(
  job: { technician: number; partner_ids?: number[] },
  technician: number,
) {
  return job.technician === technician || partnerIds(job).includes(technician);
}

export function isShared(job: { partner_ids?: number[] }) {
  return partnerIds(job).length > 0;
}
