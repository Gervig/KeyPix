import * as THREE from "three";

export type TearUniforms = {
  /** maps the mesh's own vertices into the pack's space, where "up" is +y */
  uPackFromMesh: { value: THREE.Matrix4 };
  /** height of the tear line in pack space */
  uTearY: { value: number };
  /** how far the torn edge zig-zags up and down, in pack space */
  uTearAmp: { value: number };
  /** zig-zag teeth per unit of pack width */
  uTearFreq: { value: number };
  /** +1 keeps what is below the line (the pack), -1 keeps what is above it (the torn-off top) */
  uTearSide: { value: number };
  /** 0 draws the wrapper whole, 1 cuts it along the tear line */
  uTearOn: { value: number };
  /** glow along the torn edge */
  uTearGlow: { value: number };
  uTearColor: { value: THREE.Color };
};

export function createTearUniforms(
  packFromMesh: THREE.Matrix4,
  tearY: number,
  amp: number,
  freq: number,
  side: 1 | -1,
  color: THREE.Color,
): TearUniforms {
  return {
    uPackFromMesh: { value: packFromMesh },
    uTearY: { value: tearY },
    uTearAmp: { value: amp },
    uTearFreq: { value: freq },
    uTearSide: { value: side },
    uTearOn: { value: 0 },
    uTearGlow: { value: 0 },
    uTearColor: { value: color },
  };
}

/**
 * Makes a (standard / physical) material cut along a jagged line, so one wrapper mesh can be drawn twice: once as the
 * pack that stays and once as the strip that rips off. Both halves evaluate the very same line, so they fit together
 * exactly. The material is also made double sided with a darkened inside, so the opened pack looks hollow.
 */
export function applyTearShader(material: THREE.Material, uniforms: TearUniforms): void {
  material.side = THREE.DoubleSide;
  material.customProgramCacheKey = () => "boosterTear";
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);

    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nuniform mat4 uPackFromMesh;\nvarying vec3 vTearPos;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvTearPos = (uPackFromMesh * vec4(position, 1.0)).xyz;");

    let frag = shader.fragmentShader.replace(
      "#include <common>",
      `#include <common>
      uniform float uTearY;
      uniform float uTearAmp;
      uniform float uTearFreq;
      uniform float uTearSide;
      uniform float uTearOn;
      uniform float uTearGlow;
      uniform vec3 uTearColor;
      varying vec3 vTearPos;
      float tearOffset(float x) {
        float k = x * uTearFreq;
        float big = abs(fract(k) - 0.5) * 2.0;
        float small = abs(fract(k * 2.7 + 0.31) - 0.5) * 2.0;
        return (big * 0.75 + small * 0.25 - 0.5) * 2.0 * uTearAmp;
      }`,
    );
    frag = frag.replace(
      "#include <clipping_planes_fragment>",
      `#include <clipping_planes_fragment>
      float tearD = vTearPos.y - (uTearY + tearOffset(vTearPos.x));
      if (uTearOn > 0.5 && tearD * uTearSide > 0.0) discard;`,
    );
    if (frag.includes("#include <emissivemap_fragment>")) {
      frag = frag.replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += uTearColor * smoothstep(0.2, 0.0, abs(tearD)) * uTearGlow;`,
      );
    }
    frag = frag.replace(
      "#include <dithering_fragment>",
      `#include <dithering_fragment>
      if (!gl_FrontFacing) gl_FragColor.rgb *= 0.38;`,
    );
    shader.fragmentShader = frag;
  };
  material.needsUpdate = true;
}
