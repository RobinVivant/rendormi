/** Who asks, as far as counting goes. One home has many IPv6 addresses, all beginning alike, and whoever rents a server can change the end at will: only the beginning counts. */
export function visitor(address: string): string {
  if (!address.includes(':')) return address
  const [left = [], right] = address.toLowerCase().split('::').map((half) => half.split(':').filter(Boolean))
  // « :: » stands for as many zeros as are missing.
  const all = right ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right] : left
  return all.slice(0, 4).map((group) => group.padStart(4, '0')).join('').slice(0, 14)
}

const MOST = 16 * 1024
/** What was sent, if it is small. The rest is not even read: nothing this site expects comes near. */
export async function bodyOf(r: Request): Promise<Record<string, unknown> | null> {
  const parts: Uint8Array[] = [], reader = r.body?.getReader()
  let size = 0
  for (let x = await reader?.read(); x?.value; x = await reader!.read()) {
    size += x.value.length
    if (size > MOST) { await reader!.cancel().catch(() => undefined); return null }
    parts.push(x.value)
  }
  try {
    const x = JSON.parse(Buffer.concat(parts).toString())
    return x && typeof x === 'object' && !Array.isArray(x) ? x : null
  } catch { return null }
}
