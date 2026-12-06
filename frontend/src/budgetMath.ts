export function calculateBudgetOptions<T extends { clientId: string; probability: number | null; rank: number | null }>(
  clients: T[],
  shares: readonly number[],
) {
  const ordered = clients
    .filter((client) => typeof client.probability === 'number'
      && Number.isFinite(client.probability)
      && client.probability >= 0 && client.probability <= 1)
    .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.clientId.localeCompare(b.clientId))
  return shares.map((percent) => {
    const count = Math.ceil(ordered.length * percent / 100)
    const selected = ordered.slice(0, count)
    const expected = selected.reduce((total, item) => total + (item.probability ?? 0), 0)
    return { percent, count, selected, expected, threshold: selected.at(-1)?.probability ?? null }
  })
}
