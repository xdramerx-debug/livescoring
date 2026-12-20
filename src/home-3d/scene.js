// src/home-3d/scene.js — 3D-мир главной на three.js.
//
// Стилизованное поле клуба Пестово: остров с 18 лунками (девятки разложены
// по двум кольцам), клубный дом, лес, озёра, море, закатное небо. Поверх
// лунок живут маркеры активных игроков (луч + голова + кольцо), а над
// флажками — HTML-бейджи (их позицию считает main.js через project()).
//
// Мир детерминирован (seeded RNG): одинаковая раскладка на каждом запуске.
'use strict';

import * as THREE from 'three';

// ── Константы раскладки (мировые единицы ≈ «пиксели» CSS3D-слоя) ──────
const ISLAND_R = 560;
const FRONT_R = 340;
const BACK_TEE_R = 85;
const GOLD = 0xc9a84c;

const COL = {
    rough: 0x164024,
    earth: 0x0f2b18,
    fairway: 0x2f7f46,
    green: 0x49a862,
    tee: 0x37904f,
    sand: 0xdcbd77,
    pond: 0x2a7fa6,
    sea: 0x1e5f7a,
    trunk: 0x5a4630,
    leafA: 0x1e5c30,
    leafB: 0x2f7d43,
    walls: 0xf0ead8,
    roof: GOLD,
    fog: 0xe9c58a
};

const SUN_DIR = new THREE.Vector3(0.55, 0.34, -0.76).normalize();

// ── Детерминированный ГПСЧ ─────────────────────────────────────────────
function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function distToSeg(px, pz, ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az;
    const len2 = dx * dx + dz * dz;
    let t = len2 ? ((px - ax) * dx + (pz - az) * dz) / len2 : 0;
    t = clamp(t, 0, 1);
    const cx = ax + dx * t, cz = az + dz * t;
    return Math.hypot(px - cx, pz - cz);
}

// ── Раскладка 18 лунок ─────────────────────────────────────────────────
function layoutHoles() {
    const holeDist = (typeof window !== 'undefined' && typeof window.holeDist === 'function')
        ? window.holeDist : function () { return 400; };
    const holes = [];
    for (let n = 1; n <= 18; n++) {
        const i = n - 1;
        if (i < 9) {
            // Первая девятка: кольцо по внешней части острова, лунки по касательной.
            const a = (i / 9) * Math.PI * 2;
            const len = clamp(holeDist(n, 'wh') * 0.42, 118, 185);
            const width = 46;
            const cx = Math.sin(a) * FRONT_R;
            const cz = Math.cos(a) * FRONT_R;
            const dir = { x: Math.cos(a), z: -Math.sin(a) };
            holes.push({
                n, nine: 'out', len, width, rotY: a,
                center: { x: cx, z: cz }, dir,
                tee: { x: cx - dir.x * len / 2, z: cz - dir.z * len / 2 },
                green: { x: cx + dir.x * len / 2, z: cz + dir.z * len / 2 },
                greenR: 34, poleH: 52
            });
        } else {
            // Вторая девятка: короткие радиальные лунки от клубного дома наружу.
            const k = i - 9;
            const a = (k / 9) * Math.PI * 2 + Math.PI / 9;
            const len = clamp(holeDist(n, 'wh') * 0.2, 66, 92);
            const width = 36;
            const dir = { x: Math.sin(a), z: Math.cos(a) };
            const tee = { x: Math.sin(a) * BACK_TEE_R, z: Math.cos(a) * BACK_TEE_R };
            const green = { x: Math.sin(a) * (BACK_TEE_R + len), z: Math.cos(a) * (BACK_TEE_R + len) };
            holes.push({
                n, nine: 'in', len, width, rotY: a - Math.PI / 2,
                center: { x: (tee.x + green.x) / 2, z: (tee.z + green.z) / 2 }, dir,
                tee, green, greenR: 28, poleH: 44
            });
        }
        const h = holes[holes.length - 1];
        // Боковой элемент: песок у зелёной, озеро у двух лунок.
        h.side = (n % 2) ? 1 : -1;
        h.bunker = {
            x: h.green.x + (-h.dir.z) * h.side * (h.greenR + 8),
            z: h.green.z + (h.dir.x) * h.side * (h.greenR + 8),
            r: 14
        };
        h.pond = null;
        if (n === 5 || n === 14) {
            h.pond = {
                x: h.center.x + (-h.dir.z) * h.side * (h.width / 2 + 44),
                z: h.center.z + (h.dir.x) * h.side * (h.width / 2 + 44),
                r: 40
            };
        }
    }
    return holes;
}

// ── Текстуры ───────────────────────────────────────────────────────────
function makeFlagTexture(n) {
    const c = document.createElement('canvas');
    c.width = 192; c.height = 96;
    const ctx = c.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 192, 96);
    grad.addColorStop(0, '#e9cd77');
    grad.addColorStop(1, '#c9a84c');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 192, 96);
    ctx.strokeStyle = 'rgba(16,35,26,0.55)';
    ctx.lineWidth = 6;
    ctx.strokeRect(3, 3, 186, 90);
    ctx.fillStyle = '#10231a';
    ctx.font = '800 58px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(n), 96, 52);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

function makeCloudTexture() {
    const c = document.createElement('canvas');
    c.width = 256; c.height = 128;
    const ctx = c.getContext('2d');
    const blob = (x, y, r, a) => {
        const g = ctx.createRadialGradient(x, y, 0, x, y, r);
        g.addColorStop(0, 'rgba(255,250,240,' + a + ')');
        g.addColorStop(1, 'rgba(255,250,240,0)');
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    };
    blob(70, 74, 52, 0.95);
    blob(128, 58, 64, 0.9);
    blob(186, 76, 50, 0.9);
    blob(100, 88, 44, 0.75);
    blob(160, 90, 46, 0.75);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

function makeSunTexture() {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,244,214,1)');
    g.addColorStop(0.25, 'rgba(255,220,150,0.75)');
    g.addColorStop(1, 'rgba(255,200,120,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

// ── Геометрия fairway (скруглённый прямоугольник на плоскости XZ) ─────
function fairwayGeometry(len, width) {
    const r = Math.min(width / 2, len / 2);
    const s = new THREE.Shape();
    const x = -len / 2, y = -width / 2;
    s.moveTo(x + r, y);
    s.lineTo(x + len - r, y);
    s.quadraticCurveTo(x + len, y, x + len, y + r);
    s.lineTo(x + len, y + width - r);
    s.quadraticCurveTo(x + len, y + width, x + len - r, y + width);
    s.lineTo(x + r, y + width);
    s.quadraticCurveTo(x, y + width, x, y + width - r);
    s.lineTo(x, y + r);
    s.quadraticCurveTo(x, y, x + r, y);
    const geo = new THREE.ShapeGeometry(s, 6);
    geo.rotateX(-Math.PI / 2);
    return geo;
}

// ── Небо ───────────────────────────────────────────────────────────────
function buildSky(scene) {
    const geo = new THREE.SphereGeometry(4200, 32, 16);
    const mat = new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
            uTop: { value: new THREE.Color(0x123c58) },
            uHorizon: { value: new THREE.Color(0xe9c58a) },
            uSun: { value: SUN_DIR.clone() }
        },
        vertexShader: [
            'varying vec3 vDir;',
            'void main() {',
            '  vDir = normalize(position);',
            '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
            '}'
        ].join('\n'),
        fragmentShader: [
            'uniform vec3 uTop; uniform vec3 uHorizon; uniform vec3 uSun;',
            'varying vec3 vDir;',
            'void main() {',
            '  vec3 d = normalize(vDir);',
            '  float h = clamp(d.y, -0.25, 1.0);',
            '  vec3 col = mix(uHorizon, uTop, smoothstep(0.0, 0.5, h));',
            '  float cosA = max(dot(d, normalize(uSun)), 0.0);',
            '  col += vec3(1.0, 0.82, 0.55) * pow(cosA, 48.0) * 0.9;',
            '  col += vec3(1.0, 0.72, 0.46) * pow(cosA, 7.0) * 0.2;',
            '  gl_FragColor = vec4(col, 1.0);',
            '}'
        ].join('\n')
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    scene.add(mesh);
    return mesh;
}

// ── Остров, море, лунки ────────────────────────────────────────────────
function buildIsland(world, holes) {
    // Скал: цилиндр с отдельными материалами боковины/верхней крышки.
    const cliff = new THREE.Mesh(
        new THREE.CylinderGeometry(ISLAND_R, ISLAND_R * 0.94, 40, 96, 1),
        [
            new THREE.MeshStandardMaterial({ color: COL.earth, roughness: 1 }),
            new THREE.MeshStandardMaterial({ color: COL.rough, roughness: 1 }),
            new THREE.MeshStandardMaterial({ color: COL.earth, roughness: 1 })
        ]
    );
    cliff.position.y = -20;
    cliff.receiveShadow = true;
    world.add(cliff);

    holes.forEach((h) => {
        // Fairway
        const fw = new THREE.Mesh(
            fairwayGeometry(h.len, h.width),
            new THREE.MeshStandardMaterial({ color: COL.fairway, roughness: 0.95 })
        );
        fw.position.set(h.center.x, 0.4, h.center.z);
        fw.rotation.y = h.rotY;
        fw.receiveShadow = true;
        world.add(fw);

        // Зелёная
        const green = new THREE.Mesh(
            new THREE.CircleGeometry(h.greenR, 40),
            new THREE.MeshStandardMaterial({ color: COL.green, roughness: 0.9 })
        );
        green.rotation.x = -Math.PI / 2;
        green.position.set(h.green.x, 0.8, h.green.z);
        green.receiveShadow = true;
        world.add(green);

        // Ти
        const tee = new THREE.Mesh(
            new THREE.BoxGeometry(30, 1.6, h.nine === 'out' ? 18 : 14),
            new THREE.MeshStandardMaterial({ color: COL.tee, roughness: 0.95 })
        );
        tee.position.set(h.tee.x, 0.9, h.tee.z);
        tee.rotation.y = h.rotY;
        tee.receiveShadow = true;
        world.add(tee);

        // Песковая яма
        const bunker = new THREE.Mesh(
            new THREE.CircleGeometry(h.bunker.r, 24),
            new THREE.MeshStandardMaterial({ color: COL.sand, roughness: 1 })
        );
        bunker.rotation.x = -Math.PI / 2;
        bunker.position.set(h.bunker.x, 0.7, h.bunker.z);
        world.add(bunker);

        // Озеро
        if (h.pond) {
            const pond = new THREE.Mesh(
                new THREE.CircleGeometry(h.pond.r, 40),
                new THREE.MeshStandardMaterial({
                    color: COL.pond, roughness: 0.18, metalness: 0.35,
                    transparent: true, opacity: 0.94
                })
            );
            pond.rotation.x = -Math.PI / 2;
            pond.position.set(h.pond.x, 1.1, h.pond.z);
            world.add(pond);
        }
    });
}

// ── Море ───────────────────────────────────────────────────────────────
function buildSea(scene) {
    const sea = new THREE.Mesh(
        new THREE.CircleGeometry(4000, 84),
        new THREE.MeshStandardMaterial({ color: COL.sea, roughness: 0.46, metalness: 0.34 })
    );
    sea.rotation.x = -Math.PI / 2;
    sea.position.y = -17;
    scene.add(sea);
    return sea;
}

// ── Клубный дом ────────────────────────────────────────────────────────
function buildClubhouse(world, pickables) {
    const group = new THREE.Group();

    const walls = new THREE.Mesh(
        new THREE.BoxGeometry(76, 30, 52),
        new THREE.MeshStandardMaterial({ color: COL.walls, roughness: 0.85 })
    );
    walls.position.y = 15;
    walls.castShadow = true;
    walls.receiveShadow = true;
    group.add(walls);

    const roof = new THREE.Mesh(
        new THREE.ConeGeometry(58, 26, 4),
        new THREE.MeshStandardMaterial({ color: COL.roof, roughness: 0.5, metalness: 0.35, flatShading: true })
    );
    roof.rotation.y = Math.PI / 4;
    roof.position.y = 43;
    roof.castShadow = true;
    roof.userData.h3dAction = 'hero';
    group.add(roof);
    pickables.push(roof);

    const door = new THREE.Mesh(
        new THREE.BoxGeometry(13, 17, 2.5),
        new THREE.MeshStandardMaterial({ color: 0x3a2f22, roughness: 0.9 })
    );
    door.position.set(0, 8.5, 26.5);
    group.add(door);

    const winMat = new THREE.MeshStandardMaterial({
        color: 0xffe9b0, emissive: 0xffd98a, emissiveIntensity: 0.85, roughness: 0.4
    });
    [-24, -9, 9, 24].forEach((x) => {
        const w = new THREE.Mesh(new THREE.BoxGeometry(9, 8, 2), winMat);
        w.position.set(x, 17, 26.4);
        group.add(w);
        const wb = new THREE.Mesh(new THREE.BoxGeometry(9, 8, 2), winMat);
        wb.position.set(x, 17, -26.4);
        group.add(wb);
    });

    world.add(group);
    return group;
}

// ── Флажки (волнующийся флаг с номером лунки) ──────────────────────────
function buildFlags(world, holes, pickables) {
    const flags = [];
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.6 });
    holes.forEach((h) => {
        const pole = new THREE.Mesh(
            new THREE.CylinderGeometry(1.7, 1.7, h.poleH, 8),
            poleMat
        );
        pole.position.set(h.green.x, h.poleH / 2, h.green.z);
        pole.castShadow = true;
        world.add(pole);

        const fw = h.nine === 'out' ? 32 : 24;
        const fh = h.nine === 'out' ? 17 : 13;
        const geo = new THREE.PlaneGeometry(fw, fh, 14, 1);
        geo.translate(fw / 2, 0, 0);
        const mat = new THREE.ShaderMaterial({
            side: THREE.DoubleSide,
            uniforms: {
                uTime: { value: 0 },
                uMap: { value: makeFlagTexture(h.n) }
            },
            vertexShader: [
                'uniform float uTime;',
                'varying vec2 vUv;',
                'void main() {',
                '  vUv = uv;',
                '  vec3 p = position;',
                '  p.z += sin(uTime * 5.0 + uv.x * 7.0) * 2.3 * uv.x;',
                '  p.y += sin(uTime * 4.0 + uv.x * 5.0) * 0.7 * uv.x;',
                '  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);',
                '}'
            ].join('\n'),
            fragmentShader: [
                'uniform sampler2D uMap;',
                'varying vec2 vUv;',
                'void main() {',
                '  gl_FragColor = texture2D(uMap, vUv);',
                '}'
            ].join('\n')
        });
        const flag = new THREE.Mesh(geo, mat);
        flag.position.set(h.green.x, h.poleH - fh / 2 - 2, h.green.z);
        flag.rotation.y = h.rotY;
        flag.userData.h3dAction = 'course';
        world.add(flag);
        pickables.push(flag);
        flags.push(mat);
    });
    return flags;
}

// ── Лес (InstancedMesh) ────────────────────────────────────────────────
function buildTrees(world, holes) {
    const rand = mulberry32(20261220);
    const spots = [];

    const blocked = (x, z) => {
        if (Math.hypot(x, z) > ISLAND_R - 18) return true;
        if (Math.abs(x) < 64 && Math.abs(z) < 50) return true; // клубный дом
        for (let i = 0; i < holes.length; i++) {
            const h = holes[i];
            if (distToSeg(x, z, h.tee.x, h.tee.z, h.green.x, h.green.z) < h.width / 2 + 13) return true;
            if (Math.hypot(x - h.green.x, z - h.green.z) < h.greenR + 15) return true;
            if (Math.hypot(x - h.tee.x, z - h.tee.z) < 26) return true;
            if (h.bunker && Math.hypot(x - h.bunker.x, z - h.bunker.z) < h.bunker.r + 12) return true;
            if (h.pond && Math.hypot(x - h.pond.x, z - h.pond.z) < h.pond.r + 14) return true;
        }
        return false;
    };

    const trySpot = (rMin, rMax) => {
        for (let t = 0; t < 46; t++) {
            const ang = rand() * Math.PI * 2;
            const r = rMin + rand() * (rMax - rMin);
            const x = Math.sin(ang) * r, z = Math.cos(ang) * r;
            if (!blocked(x, z)) { spots.push({ x, z, s: 0.75 + rand() * 0.8, rot: rand() * Math.PI * 2, tint: rand() }); return; }
        }
    };

    for (let i = 0; i < 95; i++) trySpot(ISLAND_R - 95, ISLAND_R - 22); // лес по краю
    for (let i = 0; i < 70; i++) trySpot(40, ISLAND_R - 22);           // внутри поля

    const trunkGeo = new THREE.CylinderGeometry(3, 4.6, 16, 6);
    trunkGeo.translate(0, 8, 0);
    const leafGeo1 = new THREE.ConeGeometry(15, 27, 7);
    leafGeo1.translate(0, 30, 0);
    const leafGeo2 = new THREE.ConeGeometry(10, 18, 7);
    leafGeo2.translate(0, 45, 0);

    const trunkMat = new THREE.MeshStandardMaterial({ color: COL.trunk, roughness: 1 });
    const leafMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95, flatShading: true });

    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, spots.length);
    const leaves1 = new THREE.InstancedMesh(leafGeo1, leafMat, spots.length);
    const leaves2 = new THREE.InstancedMesh(leafGeo2, leafMat, spots.length);

    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const e = new THREE.Euler();
    const p = new THREE.Vector3();
    const s = new THREE.Vector3();
    const colorA = new THREE.Color(COL.leafA);
    const colorB = new THREE.Color(COL.leafB);
    const col = new THREE.Color();

    spots.forEach((sp, i) => {
        e.set(0, sp.rot, 0);
        q.setFromEuler(e);
        p.set(sp.x, 0, sp.z);
        s.set(sp.s, sp.s * (0.85 + sp.tint * 0.4), sp.s);
        m.compose(p, q, s);
        trunks.setMatrixAt(i, m);
        leaves1.setMatrixAt(i, m);
        leaves2.setMatrixAt(i, m);
        col.copy(colorA).lerp(colorB, sp.tint);
        leaves1.setColorAt(i, col);
        col.offsetHSL(0, 0, 0.04 * sp.tint);
        leaves2.setColorAt(i, col);
    });
    trunks.instanceMatrix.needsUpdate = true;
    leaves1.instanceMatrix.needsUpdate = true;
    leaves2.instanceMatrix.needsUpdate = true;
    if (leaves1.instanceColor) leaves1.instanceColor.needsUpdate = true;
    if (leaves2.instanceColor) leaves2.instanceColor.needsUpdate = true;
    trunks.castShadow = true;
    leaves1.castShadow = true;
    leaves2.castShadow = true;

    world.add(trunks, leaves1, leaves2);
}

// ── Маркеры активных игроков ───────────────────────────────────────────
function clearGroup(group) {
    while (group.children.length) {
        const obj = group.children[0];
        group.remove(obj);
        if (obj.geometry) obj.geometry.dispose();
        if (obj.material) {
            if (Array.isArray(obj.material)) obj.material.forEach((mm) => mm.dispose());
            else obj.material.dispose();
        }
    }
}

// ── Облака, солнце, частицы ────────────────────────────────────────────
function buildAtmosphere(scene) {
    const rand = mulberry32(777);
    const cloudTex = makeCloudTexture();
    const clouds = [];
    for (let i = 0; i < 9; i++) {
        const mat = new THREE.SpriteMaterial({
            map: cloudTex, transparent: true, opacity: 0.34 + rand() * 0.2,
            depthWrite: false, fog: true
        });
        const sp = new THREE.Sprite(mat);
        const ang = rand() * Math.PI * 2;
        const r = 950 + rand() * 850;
        const sc = 300 + rand() * 260;
        sp.scale.set(sc, sc * 0.4, 1);
        sp.position.set(Math.sin(ang) * r, 540 + rand() * 300, Math.cos(ang) * r);
        sp.userData = { ang, r, y: sp.position.y, speed: 0.004 + rand() * 0.008, sc };
        scene.add(sp);
        clouds.push(sp);
    }

    const sun = new THREE.Sprite(new THREE.SpriteMaterial({
        map: makeSunTexture(), transparent: true, depthWrite: false,
        blending: THREE.AdditiveBlending, fog: false, opacity: 0.8
    }));
    sun.scale.set(430, 430, 1);
    sun.position.copy(SUN_DIR).multiplyScalar(3600);
    scene.add(sun);

    // Золотые частицы над полем.
    const N = 150;
    const positions = new Float32Array(N * 3);
    const ys = new Float32Array(N);
    const randP = mulberry32(4242);
    for (let i = 0; i < N; i++) {
        const ang = randP() * Math.PI * 2;
        const r = 90 + randP() * 470;
        positions[i * 3] = Math.sin(ang) * r;
        ys[i] = 6 + randP() * 170;
        positions[i * 3 + 1] = ys[i];
        positions[i * 3 + 2] = Math.cos(ang) * r;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    const motes = new THREE.Points(geo, new THREE.PointsMaterial({
        color: 0xffe2a0, size: 5, transparent: true, opacity: 0.65,
        blending: THREE.AdditiveBlending, depthWrite: false, fog: false
    }));
    scene.add(motes);

    return { clouds, sun, motes, motesYs: ys };
}

// ── Свет ───────────────────────────────────────────────────────────────
function buildLights(scene) {
    scene.add(new THREE.HemisphereLight(0xffe3b3, 0x1c4a2a, 0.8));
    scene.add(new THREE.AmbientLight(0x88aa99, 0.22));

    const sun = new THREE.DirectionalLight(0xffd9a5, 1.4);
    sun.position.copy(SUN_DIR).multiplyScalar(1600);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -750;
    sun.shadow.camera.right = 750;
    sun.shadow.camera.top = 750;
    sun.shadow.camera.bottom = -750;
    sun.shadow.camera.near = 200;
    sun.shadow.camera.far = 3600;
    sun.shadow.bias = -0.0004;
    scene.add(sun);
    return sun;
}

// ── Публичное API сцены ────────────────────────────────────────────────
export function createWorld(rendererHost) {
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog(COL.fog, 2300, 5200);

    const camera = new THREE.PerspectiveCamera(55, 1, 1, 9000);
    camera.position.set(0, 760, 1360);

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    rendererHost.appendChild(renderer.domElement);

    buildSky(scene);
    buildSea(scene);
    buildLights(scene);

    const world = new THREE.Group(); // «парящий» остров: лёгкое покачивание
    scene.add(world);

    const holes = layoutHoles();
    const pickables = [];
    buildIsland(world, holes);
    buildClubhouse(world, pickables);
    const flags = buildFlags(world, holes, pickables);
    buildTrees(world, holes);

    const markers = new THREE.Group();
    world.add(markers);
    const anim = { beams: [], heads: [], rings: [] };

    const atmosphere = buildAtmosphere(scene);

    // Позиция бейджа над флажком лунки (с учётом покачивания острова).
    const holeAnchor = (n) => {
        const h = holes[n - 1];
        if (!h) return { x: 0, y: 0, z: 0 };
        return { x: h.green.x, y: h.poleH + 18 + world.position.y, z: h.green.z };
    };

    function setActivity(activity) {
        clearGroup(markers);
        anim.beams.length = 0;
        anim.heads.length = 0;
        anim.rings.length = 0;
        // Лучи — динамические цели рейкаста: убираем старые из списка.
        for (let i = pickables.length - 1; i >= 0; i--) {
            if (pickables[i].userData && pickables[i].userData.h3dAction === 'live') pickables.splice(i, 1);
        }
        if (!activity) return;

        holes.forEach((h) => {
            const count = activity.counts[h.n] || 0;
            if (!count) return;
            const phase = h.n * 0.7;

            // Луч
            const beam = new THREE.Mesh(
                new THREE.CylinderGeometry(6, 6, 112, 12, 1, true),
                new THREE.MeshBasicMaterial({
                    color: GOLD, transparent: true, opacity: 0.22,
                    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
                })
            );
            beam.position.set(h.green.x, 56, h.green.z);
            beam.userData.h3dAction = 'live';
            markers.add(beam);
            pickables.push(beam);
            anim.beams.push({ mesh: beam, phase });

            // Кольцо на земле
            const ring = new THREE.Mesh(
                new THREE.RingGeometry(26, 33, 40),
                new THREE.MeshBasicMaterial({
                    color: GOLD, transparent: true, opacity: 0.55,
                    blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide
                })
            );
            ring.rotation.x = -Math.PI / 2;
            ring.position.set(h.green.x, 1.7, h.green.z);
            markers.add(ring);
            anim.rings.push({ mesh: ring, phase });

            // Верхушка луча
            const head = new THREE.Mesh(
                new THREE.SphereGeometry(7, 16, 12),
                new THREE.MeshBasicMaterial({ color: 0xffe9a8 })
            );
            head.position.set(h.green.x, 116, h.green.z);
            markers.add(head);
            anim.heads.push({ mesh: head, baseY: 116, phase });

            // По шару на каждого игрока — цвет кольца раунда
            const players = activity.playersByHole[h.n] || [];
            players.slice(0, 8).forEach((pl, idx) => {
                const ang = (idx / Math.max(1, Math.min(players.length, 8))) * Math.PI * 2 + h.n;
                const ball = new THREE.Mesh(
                    new THREE.SphereGeometry(5, 12, 10),
                    new THREE.MeshBasicMaterial({ color: new THREE.Color('#' + (pl.color || 'ffd166')) })
                );
                ball.position.set(
                    h.green.x + Math.cos(ang) * 15,
                    7,
                    h.green.z + Math.sin(ang) * 15
                );
                markers.add(ball);
                anim.heads.push({ mesh: ball, baseY: 7, phase: h.n + idx });
            });
        });
    }

    function update(t, dt, reduced) {
        // Покачивание острова
        world.position.y = reduced ? 0 : Math.sin(t * 0.55) * 2.4;

        // Флажки
        const timeVal = reduced ? 0 : t;
        for (let i = 0; i < flags.length; i++) flags[i].uniforms.uTime.value = timeVal;

        // Маркеры
        if (!reduced) {
            anim.beams.forEach((b) => {
                const k = 1 + Math.sin(t * 2.4 + b.phase) * 0.08;
                b.mesh.scale.set(k, 1, k);
                b.mesh.material.opacity = 0.18 + (Math.sin(t * 2.4 + b.phase) + 1) * 0.07;
            });
            anim.rings.forEach((r) => {
                const k = 1 + Math.sin(t * 2.4 + r.phase) * 0.1;
                r.mesh.scale.set(k, k, 1);
            });
            anim.heads.forEach((h) => {
                h.mesh.position.y = h.baseY + Math.sin(t * 2.1 + h.phase) * 3.5;
            });
        }

        // Облака дрейфуют по орбите
        atmosphere.clouds.forEach((c) => {
            if (reduced) return;
            c.userData.ang += dt * c.userData.speed;
            c.position.x = Math.sin(c.userData.ang) * c.userData.r;
            c.position.z = Math.cos(c.userData.ang) * c.userData.r;
            c.position.y = c.userData.y + Math.sin(t * 0.3 + c.userData.ang * 3) * 8;
        });

        // Частицы: подъём и оборот
        if (!reduced && atmosphere.motes) {
            atmosphere.motes.rotation.y += dt * 0.02;
            const pos = atmosphere.motes.geometry.attributes.position;
            const arr = pos.array;
            for (let i = 0; i < atmosphere.motesYs.length; i++) {
                let y = arr[i * 3 + 1] + dt * 7;
                if (y > 190) y = 4;
                arr[i * 3 + 1] = y;
            }
            pos.needsUpdate = true;
        }
    }

    function resize(w, h) {
        camera.aspect = w / Math.max(1, h);
        camera.updateProjectionMatrix();
        renderer.setSize(w, h, false);
    }

    function render() {
        renderer.render(scene, camera);
    }

    function dispose() {
        scene.traverse((obj) => {
            if (obj.geometry) obj.geometry.dispose();
            if (obj.material) {
                const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                mats.forEach((mm) => {
                    if (mm.map) mm.map.dispose();
                    mm.dispose();
                });
            }
        });
        renderer.dispose();
        if (renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
    }

    return {
        scene, camera, renderer, world, pickables,
        setActivity, holeAnchor, update, resize, render, dispose
    };
}
