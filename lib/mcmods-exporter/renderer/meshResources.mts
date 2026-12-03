import * as THREE from 'three'

function meshMaterials(root: THREE.Object3D, visitMesh?: (mesh: THREE.Mesh) => void) {
  const materials = new Set<THREE.Material>()
  root.traverse(object => {
    if (!(object instanceof THREE.Mesh)) return
    visitMesh?.(object)
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material)
    }
  })
  return materials
}

function materialTextures(materials: Iterable<THREE.Material>) {
  const textures = new Set<THREE.Texture>()
  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value instanceof THREE.Texture) textures.add(value)
    }
  }
  return textures
}

export function meshTextures(root: THREE.Object3D) {
  return materialTextures(meshMaterials(root))
}

export function disposeMeshResources(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>()
  const materials = meshMaterials(root, mesh => {
    if (mesh instanceof THREE.InstancedMesh) mesh.dispose()
    geometries.add(mesh.geometry)
  })
  for (const texture of materialTextures(materials)) texture.dispose()
  for (const material of materials) material.dispose()
  for (const geometry of geometries) geometry.dispose()
}
