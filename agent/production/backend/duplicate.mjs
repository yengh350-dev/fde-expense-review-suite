const merchantKey = (name) =>
  name.normalize("NFKC").toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");

function oneEdit(first, second) {
  if (Math.abs(first.length - second.length) > 1) return false;
  const [shorter, longer] = first.length <= second.length ? [first, second] : [second, first];
  let index = 0;
  while (index < shorter.length && shorter[index] === longer[index]) index++;
  if (longer.length !== shorter.length)
    return shorter.slice(index) === longer.slice(index + 1);
  if (index === shorter.length) return false;
  if (shorter.slice(index + 1) === longer.slice(index + 1)) return true;
  return shorter[index] === longer[index + 1] &&
    shorter[index + 1] === longer[index] &&
    shorter.slice(index + 2) === longer.slice(index + 2);
}

function consecutiveSerials(first, second) {
  const a = first.match(/^(.*?)([0-9]+)$/);
  const b = second.match(/^(.*?)([0-9]+)$/);
  if (!a || !b || a[1] !== b[1] || a[2].length !== b[2].length) return false;
  const distance = BigInt(a[2]) - BigInt(b[2]);
  return distance === 1n || distance === -1n;
}

// The database first restricts candidates to the same department, category, amount and date window.
export function similarInvoice(claim, candidates) {
  const invoice = claim.invoice_key;
  const supplier = merchantKey(claim.merchant);
  if (invoice.length < 8 || supplier.length < 4) return false;
  return candidates.some((candidate) => {
    const other = candidate.invoice_key;
    return other.length >= 8 && supplier === merchantKey(candidate.merchant) &&
      oneEdit(invoice, other) && !consecutiveSerials(invoice, other);
  });
}
