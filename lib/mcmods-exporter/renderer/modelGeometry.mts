import * as THREE from 'three'
import { splitId, parseLocation } from "./modelDefinition.mts"
import type { ModelElement, ModelFace, Vec3, Vec4, FaceDirection } from './modelDefinition.mts'

export function faceGeometry(element: ModelElement, direction: FaceDirection, face: ModelFace): THREE.BufferGeometry {
  const [x1, y1, z1] = element.from.map((value) => value - 8) as Vec3
  const [x2, y2, z2] = element.to.map((value) => value - 8) as Vec3
  const points: Record<FaceDirection, Vec3[]> = {
    down: [[x1, y1, z2], [x1, y1, z1], [x2, y1, z1], [x2, y1, z2]],
    up: [[x1, y2, z1], [x1, y2, z2], [x2, y2, z2], [x2, y2, z1]],
    north: [[x2, y1, z1], [x1, y1, z1], [x1, y2, z1], [x2, y2, z1]],
    south: [[x1, y1, z2], [x2, y1, z2], [x2, y2, z2], [x1, y2, z2]],
    west: [[x1, y1, z1], [x1, y1, z2], [x1, y2, z2], [x1, y2, z1]],
    east: [[x2, y1, z2], [x2, y1, z1], [x2, y2, z1], [x2, y2, z2]],
  }
  const vertices = points[direction].map(([x, y, z]) => new THREE.Vector3(x, y, z))
  if (element.rotation) rotateElement(vertices, element.rotation)

  const uv = face.uv ?? defaultUv(element, direction)
  let uvPoints: Array<[number, number]> = [
    [uv[0] / 16, 1 - uv[3] / 16],
    [uv[2] / 16, 1 - uv[3] / 16],
    [uv[2] / 16, 1 - uv[1] / 16],
    [uv[0] / 16, 1 - uv[1] / 16],
  ]
  const turns = (((face.rotation ?? 0) / 90) % 4 + 4) % 4
  for (let index = 0; index < turns; index++) uvPoints = [uvPoints[3]!, ...uvPoints.slice(0, 3)]

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices.flatMap((point) => point.toArray()), 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvPoints.flat(), 2))
  geometry.setIndex([0, 1, 2, 0, 2, 3])
  geometry.computeVertexNormals()
  return geometry
}

function rotateElement(points: THREE.Vector3[], rotation: NonNullable<ModelElement['rotation']>) {
  const origin = new THREE.Vector3(...rotation.origin.map((value) => value - 8) as Vec3)
  const angle = THREE.MathUtils.degToRad(rotation.angle)
  const matrix = new THREE.Matrix4()
  if (rotation.axis === 'x') matrix.makeRotationX(angle)
  else if (rotation.axis === 'y') matrix.makeRotationY(angle)
  else matrix.makeRotationZ(angle)
  points.forEach((point) => point.sub(origin).applyMatrix4(matrix).add(origin))
}

function defaultUv(element: ModelElement, direction: FaceDirection): Vec4 {
  const [x1, y1, z1] = element.from
  const [x2, y2, z2] = element.to
  if (direction === 'down' || direction === 'up') return [x1, z1, x2, z2]
  if (direction === 'north' || direction === 'south') return [x1, 16 - y2, x2, 16 - y1]
  return [z1, 16 - y2, z2, 16 - y1]
}

export function minecraftTintColor(
  blockId: string,
  textureId: string,
  tintIndex: number | undefined,
  state: Record<string, string>,
): number | undefined {
  if (tintIndex === undefined) return undefined
  const path = splitId(blockId).path
  const texturePath = parseLocation(textureId).path

  if (path === 'lily_pad') return 0x208030
  if (path === 'spruce_leaves') return 0x619961
  if (path === 'birch_leaves') return 0x80a755
  if (path.includes('leaves') || path.includes('vine') || texturePath.includes('leaves')) return 0x48b518
  if (path.includes('water')) return 0x3f76e4
  if (path === 'redstone_wire') return redstoneTint(Number(state.power ?? 0))
  if (path.includes('stem')) return stemTint(Number(state.age ?? 0))
  if (
    path === 'grass_block'
    || path.includes('grass')
    || path.includes('fern')
    || path === 'sugar_cane'
    || texturePath.includes('grass')
  ) return 0x91bd59

  // Unknown modded tint handlers cannot be reproduced without executing the
  // mod. White preserves authored texture colors instead of guessing.
  return 0xffffff
}

function redstoneTint(rawPower: number): number {
  const power = Math.min(15, Math.max(0, Number.isFinite(rawPower) ? rawPower : 0)) / 15
  const red = power === 0 ? 0.3 : power * 0.6 + 0.4
  const green = Math.max(0, power * power * 0.7 - 0.5)
  const blue = Math.max(0, power * power * 0.6 - 0.7)
  return (Math.round(red * 255) << 16) | (Math.round(green * 255) << 8) | Math.round(blue * 255)
}

function stemTint(rawAge: number): number {
  const age = Math.min(7, Math.max(0, Number.isFinite(rawAge) ? rawAge : 0))
  const red = age * 32
  const green = 255 - age * 8
  const blue = age * 4
  return (red << 16) | (green << 8) | blue
}

