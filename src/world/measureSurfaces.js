import * as THREE from 'three';

/**
 * Measure the road kit's surface heights by ray-casting the straight road
 * tile: carriageway height, sidewalk height, and where the kerb starts.
 * Writes them onto the layout so cars, people and street furniture stand on
 * the surface instead of sinking into it.
 *
 * The tile is authored along Z (unrotated), so "lateral" is local X.
 */
export function measureSurfaces(layout, am, roadAssetId) {
    const prefab = roadAssetId && am.getPrefab(roadAssetId);
    if (!prefab) return;
    const group = new THREE.Group();
    for (const p of prefab.parts) group.add(new THREE.Mesh(p.geometry, p.material));
    group.updateMatrixWorld(true);

    const ray = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const heightAt = x => {
        ray.set(new THREE.Vector3(x, 50, 0), down);
        const hit = ray.intersectObject(group, true)[0];
        return hit ? hit.point.y : null;
    };

    const road = heightAt(layout.lane);
    const walk = heightAt(layout.sidewalk);
    if (road !== null) layout.roadY = road;
    if (walk !== null) layout.sidewalkY = walk;
    if (road !== null && walk !== null && walk - road > 0.02) {
        // Walk outward from the lane to find the kerb
        for (let x = layout.lane; x < layout.sidewalk; x += 0.1) {
            const y = heightAt(x);
            if (y !== null && y - road > (walk - road) / 2) {
                layout.carriageHalf = x;
                break;
            }
        }
    }
}
