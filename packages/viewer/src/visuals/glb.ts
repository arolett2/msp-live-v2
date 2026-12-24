// The JSON inside a .glb file, read and changed. Pure.
interface Gltf { nodes?: { name?: string }[]; materials?: { name?: string }[] }

const JSON_CHUNK = 0x4e4f534a

/** The same file with one material marked, so that a shader can find it: materials have no names on the graphics card.
 * The mark is a light of its own below nothing, which no real material has. */
export function markMaterial(file: ArrayBuffer, name: string): { file: Uint8Array; marked: boolean; nodes: ReadonlySet<string> } {
  const view = new DataView(file), jsonLength = view.getUint32(12, true)
  if (view.getUint32(16, true) !== JSON_CHUNK) throw new Error('the file does not begin with its JSON part')
  const gltf = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 20, jsonLength))) as Gltf, materials = gltf.materials ?? []
  const nodes = new Set((gltf.nodes ?? []).flatMap((node) => node.name ?? [])), marked = materials.some((one) => one.name === name)
  if (!marked) return { file: new Uint8Array(file), marked, nodes }
  gltf.materials = materials.map((one) => (one.name === name
    ? { name, doubleSided: true, pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 0.6 }, emissiveFactor: [-1, -1, -1] } : one))

  const text = new TextEncoder().encode(JSON.stringify(gltf)), padded = Math.ceil(text.length / 4) * 4, rest = new Uint8Array(file, 20 + jsonLength)
  const out = new Uint8Array(20 + padded + rest.length), header = new DataView(out.buffer)
  out.set(new Uint8Array(file, 0, 20))
  header.setUint32(8, out.length, true)
  header.setUint32(12, padded, true)
  out.fill(0x20, 20, 20 + padded)      // JSON is filled up with spaces
  out.set(text, 20)
  out.set(rest, 20 + padded)
  return { file: out, marked, nodes }
}
