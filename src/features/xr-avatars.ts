import {
  BufferAttribute, BufferGeometry, Group, InstancedMesh,
  LineBasicMaterial, LineSegments, Matrix4, MeshBasicMaterial, SphereGeometry,
  type WebGLRenderer,
} from 'three';

const JOINTS = [
  'wrist', 'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  ...['index', 'middle', 'ring', 'pinky'].flatMap((finger) => [
    `${finger}-finger-metacarpal`, `${finger}-finger-phalanx-proximal`,
    `${finger}-finger-phalanx-intermediate`, `${finger}-finger-phalanx-distal`, `${finger}-finger-tip`,
  ]),
] as XRHandJoint[];
const BONES = JOINTS.flatMap((_, index) => {
  if (index === 0) return [];
  return [[index === 1 || (index >= 5 && (index - 5) % 5 === 0) ? 0 : index - 1, index]];
});

/** Articulated hands follow the tracked joints; the controllers have no 3D model. */
export function createXRAvatars(renderer: WebGLRenderer, rig: Group) {
  const avatars = [0, 1].map((index) => {
    const hand = renderer.xr.getHand(index);
    const tracked = new Group();
    tracked.name = 'xr-hand-model';
    const joints = new InstancedMesh(new SphereGeometry(1, 8, 6), new MeshBasicMaterial({ color: '#f4f7ff' }), JOINTS.length);
    joints.count = 0; joints.frustumCulled = false;
    const positions = new Float32Array(BONES.length * 6);
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(positions, 3));
    geometry.setDrawRange(0, 0);
    const bones = new LineSegments(geometry, new LineBasicMaterial({ color: '#c4eaff' }));
    bones.frustumCulled = false;
    tracked.add(joints, bones); hand.add(tracked); rig.add(hand);
    return { hand, tracked, joints, bones, positions };
  });
  const matrix = new Matrix4();
  return {
    update() {
      for (const { hand, joints, bones, positions } of avatars) {
        if (!hand.visible) continue;
        let count = 0;
        for (const name of JOINTS) {
          const joint = hand.joints[name];
          if (!joint?.visible) continue;
          const radius = joint.jointRadius ?? .008;
          matrix.makeScale(radius, radius, radius).setPosition(joint.position);
          joints.setMatrixAt(count++, matrix);
        }
        joints.count = count; joints.instanceMatrix.needsUpdate = true;
        let points = 0;
        for (const [a, b] of BONES) {
          const from = hand.joints[JOINTS[a]], to = hand.joints[JOINTS[b]];
          if (!from?.visible || !to?.visible) continue;
          from.position.toArray(positions, points++ * 3);
          to.position.toArray(positions, points++ * 3);
        }
        bones.geometry.setDrawRange(0, points);
        bones.geometry.attributes.position.needsUpdate = true;
      }
    },
    dispose() {
      for (const { hand, tracked } of avatars) {
        const geometries = new Set<BufferGeometry>(), materials = new Set<MeshBasicMaterial | LineBasicMaterial>();
        tracked.traverse((object) => {
          const mesh = object as LineSegments;
          if (mesh.geometry) geometries.add(mesh.geometry);
          if (mesh.material) {
            for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(material as MeshBasicMaterial);
          }
        });
        tracked.traverse((object) => { if (object instanceof InstancedMesh) object.dispose(); });
        for (const geometry of geometries) geometry.dispose();
        for (const material of materials) material.dispose();
        tracked.removeFromParent(); hand.removeFromParent();
      }
    },
  };
}
