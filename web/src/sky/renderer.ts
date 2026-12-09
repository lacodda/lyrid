/**
 * The star field: every visible star drawn as an instanced point sprite in a
 * single draw call.
 *
 * The shape of this is settled by ADR 0003 and confirmed by measurement in
 * ADR 0009 — 60 fps with all 206,636 stars on integrated graphics, with about
 * a five-fold headroom. The prototype it grew from lives in `web/prototype/`
 * and is the instrument for checking that a change has not cost frames.
 */

import { ERAS, ERA_COLOURS, FLARE, FLARE_YEARS, UNDATED_WEIGHT, boundariesUniform, paletteUniform } from './decades'
import { SkyFailure } from './failure'
import { STRIDE } from './tiles'

/** A star as a tile stores it, and as the GPU receives it. */
export interface Star {
  artistId: number
  x: number
  y: number
  brightness: number
  /** The year the act began; 0 when the canon does not know it. */
  year: number
}

/**
 * A star as the interface points at it: which one, and where. What the halo,
 * a flight and the address need, without the drawing data only a tile has.
 */
export type Place = Pick<Star, 'artistId' | 'x' | 'y'>

/**
 * What the observer's instruments ask of the field.
 *
 * Both are shader uniforms rather than a re-upload: moving the time slider
 * changes one number per frame, and rebuilding a buffer of two hundred
 * thousand stars for each step of a drag would be the whole frame budget.
 */
export interface Instruments {
  /** Colour stars by the era their act began in. */
  lens: boolean
  /** Show the sky as it stood in this year; `null` shows all of it. */
  until: number | null
}

/**
 * How the marked star is drawn.
 *
 * The list is data rather than a switch in two places, so the picker and the
 * shader cannot drift apart: the index here *is* the `u_shape` the shader
 * branches on.
 */
export const HALO_SHAPES = ['ripple', 'star', 'sixfold', 'turning', 'both', 'glow'] as const

export type HaloShape = (typeof HALO_SHAPES)[number]

/** What marks the star whose card is open. */
export interface Halo {
  x: number
  y: number
  shape: HaloShape
  /** Linear RGB, each 0..1. */
  colour: [number, number, number]
}

/** Where the camera is looking. */
export interface Camera {
  /** World coordinates at the centre of the viewport. */
  x: number
  y: number
  /** Pixels per world unit. */
  scale: number
}

// The palette and the time curve are written into the shader from
// `decades.ts`, so the legend, the tests and the sky read one set of numbers.
const glsl = (n: number) => (Number.isInteger(n) ? `${String(n)}.0` : String(n))

const VERTEX = `#version 300 es
precision highp float;
precision highp sampler2D;

// Per instance; the quad itself comes from gl_VertexID, so the buffer holds
// nothing but stars.
in vec2 a_position;
in float a_brightness;
in float a_year;

uniform vec2 u_camera;
uniform float u_scale;
uniform vec2 u_viewport;
uniform float u_time;
uniform float u_twinkle;
// The time machine's year, or 0 when it is off.
uniform float u_until;
// 1 when the era lens is on.
uniform float u_lens;
uniform vec3 u_palette[${String(ERA_COLOURS.length + 1)}];
uniform float u_eras[${String(ERAS.length)}];
// 1 when the fog is over this pass. The field has it and a person's own stars
// do not: those are what the fog is measured from.
uniform float u_fog;
// How much light reaches each place, and where the texture sits on the sky:
// its lowest corner, and one over its span.
uniform sampler2D u_coverage;
uniform vec3 u_coverageMap;

out float v_brightness;
out vec2 v_offset;
out vec3 v_colour;
out float v_lensed;
out float v_lit;

// The same rule as timeWeight() in decades.ts.
float timeWeight(float year, float until) {
  if (year <= 0.0) return ${glsl(UNDATED_WEIGHT)};
  if (year > until) return 0.0;
  return 1.0 + ${glsl(FLARE)} * exp(-(until - year) / ${glsl(FLARE_YEARS)});
}

// The same rule as eraIndex() in decades.ts; the undated colour is last.
vec3 eraColour(float year) {
  if (year <= 0.0) return u_palette[${String(ERA_COLOURS.length)}];
  int index = 0;
  for (int i = 1; i < ${String(ERAS.length)}; i++) {
    if (year >= u_eras[i]) index = i;
  }
  return u_palette[index];
}

void main() {
  float weight = u_until > 0.0 ? timeWeight(a_year, u_until) : 1.0;
  // A star from after the chosen year is not there yet: it is moved outside
  // the clip volume, which costs nothing and draws nothing.
  if (weight <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }

  // Sampled here and not per pixel: a star is a few pixels across, and the fog's
  // edge is soft enough that one value per star is all it can show. Skipped
  // altogether with no fog over the pass, so the creative sky pays nothing.
  float lit = u_fog > 0.5 ? texture(u_coverage, (a_position - u_coverageMap.xy) * u_coverageMap.z).r : 1.0;

  // Size follows brightness and not zoom: stars are points of light, not
  // discs, and swelling them on approach would read as balloons. A star in
  // its first years under the time machine is drawn larger as well as
  // brighter, which is what makes it read as lighting up. A silhouette is a
  // little smaller than the star it will become.
  float size = mix(2.0, 7.0, a_brightness) * min(weight, 1.6) * mix(0.8, 1.0, lit);

  // A per-star phase from its position, so neighbours do not pulse together.
  // What is in the fog holds still: light is what twinkles.
  float phase = a_position.x * 0.7 + a_position.y * 1.3;
  float twinkle = u_twinkle * lit;
  size *= 1.0 - twinkle * 0.1 + twinkle * 0.1 * sin(u_time * 1.7 + phase);

  vec2 corner = vec2(
    (gl_VertexID == 0 || gl_VertexID == 3 || gl_VertexID == 5) ? -1.0 : 1.0,
    (gl_VertexID < 2 || gl_VertexID == 5) ? -1.0 : 1.0
  );

  vec2 screen = (a_position - u_camera) * u_scale;
  gl_Position = vec4((screen + corner * size) / (u_viewport * 0.5), 0.0, 1.0);

  v_brightness = a_brightness * min(weight, 1.0) + max(weight - 1.0, 0.0) * 0.4;
  v_offset = corner;
  v_colour = eraColour(a_year);
  v_lensed = u_lens;
  v_lit = lit;
}`

const FRAGMENT = `#version 300 es
precision highp float;

in float v_brightness;
in vec2 v_offset;
in vec3 v_colour;
in float v_lensed;
in float v_lit;
out vec4 fragment;

void main() {
  // A gaussian falloff rather than a hard disc: the glow is what makes a
  // field of points read as a sky rather than as a scatter plot.
  float distance = length(v_offset);
  float glow = exp(-4.0 * distance * distance);
  if (glow < 0.01) discard;

  // Faint stars stay the mark's azure, bright ones run warm. Under the lens
  // the colour is the era's instead, and brightness still sets how much of it
  // shows, so the hubs stay the hubs.
  vec3 natural = mix(vec3(0.29, 0.56, 0.91), vec3(1.0, 0.94, 0.85), v_brightness * v_brightness);
  vec3 colour = mix(natural, v_colour, v_lensed);
  float alpha = glow * (0.35 + 0.65 * clamp(v_brightness, 0.0, 1.0));

  // In the fog a star is a grey silhouette: its place and its weight show, and
  // neither its colour nor anything the lens would say about it.
  vec3 silhouette = vec3(0.42, 0.47, 0.56);
  float faint = glow * (0.2 + 0.3 * clamp(v_brightness, 0.0, 1.0));
  fragment = vec4(mix(silhouette, colour, v_lit) * glow, mix(faint, alpha, v_lit));
}`

/**
 * A route through the sky: the stops joined in order.
 *
 * Its own tiny program for the same reason the halo has one: the field is a
 * single measured draw call, and a route is a handful of segments.
 */
const ROUTE_VERTEX = `#version 300 es
precision highp float;

in vec2 a_point;
uniform vec2 u_camera;
uniform float u_scale;
uniform vec2 u_viewport;

void main() {
  vec2 screen = (a_point - u_camera) * u_scale;
  gl_Position = vec4(screen / (u_viewport * 0.5), 0.0, 1.0);
}`

const ROUTE_FRAGMENT = `#version 300 es
precision highp float;

uniform vec3 u_colour;
out vec4 fragment;

void main() {
  fragment = vec4(u_colour, 0.55);
}`

/**
 * A gathering: every star of a station marked at once, so a label's roster or
 * a city's people can be seen together on the sky itself.
 *
 * Points rather than quads: a roster is hundreds to thousands of stars, and a
 * point sprite is one vertex each. Each is a ring of a fixed size in pixels,
 * open in the middle so the star under it still shows, in the gold the
 * dossier's own map marks them with.
 */
const GATHER_VERTEX = `#version 300 es
precision highp float;

in vec2 a_point;
uniform vec2 u_camera;
uniform float u_scale;
uniform vec2 u_viewport;
// The ring's size in pixels: a gathering's, or the smaller one that marks
// where each of the ship's routes leads.
uniform float u_size;

void main() {
  vec2 screen = (a_point - u_camera) * u_scale;
  gl_Position = vec4(screen / (u_viewport * 0.5), 0.0, 1.0);
  gl_PointSize = u_size;
}`

const GATHER_FRAGMENT = `#version 300 es
precision highp float;

uniform vec3 u_colour;
out vec4 fragment;

void main() {
  float r = length(gl_PointCoord * 2.0 - 1.0);
  float ring = smoothstep(0.5, 0.68, r) * (1.0 - smoothstep(0.82, 1.0, r));
  if (ring <= 0.0) discard;
  fragment = vec4(u_colour, 0.85 * ring);
}`

/** The gathering's gold, the same #e0a040 the dossier's map marks a roster with. */
const GATHER_COLOUR: [number, number, number] = [0.878, 0.627, 0.251]

/**
 * An echo: a star not heard yet that an open star reflects, marked wherever it
 * is so there is always a next step in sight.
 *
 * A dashed ring round a trace of light, a fixed size in pixels like the
 * gathering's rings, breathing slowly. Grey, because it is not lit yet, and
 * dashed, so it does not read as one of the gathering's solid gold rings.
 */
const ECHO_VERTEX = `#version 300 es
precision highp float;

in vec2 a_point;
uniform vec2 u_camera;
uniform float u_scale;
uniform vec2 u_viewport;
uniform float u_time;
uniform float u_twinkle;
out float v_breath;

void main() {
  vec2 screen = (a_point - u_camera) * u_scale;
  gl_Position = vec4(screen / (u_viewport * 0.5), 0.0, 1.0);
  gl_PointSize = 15.0;
  // From its position, so the echoes in a view do not pulse in step.
  float phase = a_point.x * 0.7 + a_point.y * 1.3;
  v_breath = mix(0.8, 0.65 + 0.35 * sin(u_time * 0.9 + phase), u_twinkle);
}`

const ECHO_FRAGMENT = `#version 300 es
precision highp float;

in float v_breath;
uniform vec3 u_colour;
out vec4 fragment;

void main() {
  vec2 offset = gl_PointCoord * 2.0 - 1.0;
  float distance = length(offset);
  float ring = smoothstep(0.62, 0.72, distance) * (1.0 - smoothstep(0.84, 0.96, distance));
  float dashes = step(0.0, sin(atan(offset.y, offset.x) * 5.0));
  float trace = exp(-26.0 * distance * distance) * 0.5;
  float light = ring * dashes + trace;
  if (light <= 0.01) discard;
  fragment = vec4(u_colour * light, light * v_breath);
}`

/** An echo's grey: the fog's, a little brighter, because it is there to be noticed. */
const ECHO_COLOUR: [number, number, number] = [0.68, 0.74, 0.86]

/**
 * The ship's routes: a line from where it stands to each star it can hop to.
 *
 * Strong at the ship and faint where the route arrives, so a fan of them reads
 * as ways out of one place rather than a web between equals. `a_along` runs
 * from 0 at the ship to 1 at the star.
 */
const HYPER_VERTEX = `#version 300 es
precision highp float;

in vec2 a_point;
in float a_along;
uniform vec2 u_camera;
uniform float u_scale;
uniform vec2 u_viewport;
out float v_along;

void main() {
  vec2 screen = (a_point - u_camera) * u_scale;
  gl_Position = vec4(screen / (u_viewport * 0.5), 0.0, 1.0);
  v_along = a_along;
}`

const HYPER_FRAGMENT = `#version 300 es
precision highp float;

in float v_along;
uniform vec3 u_colour;
out vec4 fragment;

void main() {
  fragment = vec4(u_colour, mix(0.5, 0.14, v_along));
}`

/**
 * The ship: one point sprite where it stands, or where it is on its way.
 *
 * A diamond, the one shape on the sky that is not round, so it is never taken
 * for a star, an echo or a ring. Its size is in pixels like every marker's,
 * and it beats slowly unless motion is unwanted.
 */
const SHIP_VERTEX = `#version 300 es
precision highp float;

uniform vec2 u_position;
uniform vec2 u_camera;
uniform float u_scale;
uniform vec2 u_viewport;

void main() {
  vec2 screen = (u_position - u_camera) * u_scale;
  gl_Position = vec4(screen / (u_viewport * 0.5), 0.0, 1.0);
  gl_PointSize = 22.0;
}`

const SHIP_FRAGMENT = `#version 300 es
precision highp float;

uniform vec3 u_colour;
uniform float u_time;
uniform float u_twinkle;
out vec4 fragment;

void main() {
  vec2 offset = gl_PointCoord * 2.0 - 1.0;
  float diamond = abs(offset.x) + abs(offset.y);
  float outline = smoothstep(0.6, 0.7, diamond) * (1.0 - smoothstep(0.84, 0.96, diamond));
  float core = exp(-28.0 * dot(offset, offset));
  float beat = mix(1.0, 0.8 + 0.2 * sin(u_time * 2.0), u_twinkle);
  float light = (outline + core * 0.9) * beat;
  if (light <= 0.01) discard;
  fragment = vec4(u_colour * light, light);
}`

/** The ship's mint: apart from the route's blue, the echo's grey and the gathering's gold. */
const SHIP_COLOUR: [number, number, number] = [0.6, 0.94, 0.84]

/** The size of the gathering's rings and of the smaller ones at the ends of the ship's routes, in pixels. */
const GATHER_SIZE = 13
const ROUTE_END_SIZE = 9

/**
 * What the far instruments put on the sky: the threads of a field the telescope
 * has shown, and a ring round each star a probe has read. Violet, which no other
 * mark here is (ADR 0036).
 */
const FAR_COLOUR: [number, number, number] = [0.74, 0.66, 0.98]
/** Where along a route's fade the threads are drawn: even from end to end, and fainter than a route is at the ship. */
const THREAD_ALONG = 0.4

/** The ship, as the renderer needs it: where it stands, and where its routes lead. */
export interface ShipLayer {
  x: number
  y: number
  routes: readonly { x: number; y: number }[]
}

/** Where the ship is drawn this frame, and whether its routes are: not while it is on its way. */
export interface ShipFrame {
  x: number
  y: number
  routes: boolean
}

/** One person's fog, as the renderer needs it. See `fog.ts`. */
export interface FogLayer {
  /** `side * side` values, 0..255. */
  coverage: Uint8Array
  side: number
  originX: number
  originY: number
  span: number
  /** Their open stars, as (x, y, brightness, year) quadruples. */
  packed: Float32Array
  echoPoints: readonly { x: number; y: number }[]
  /** The threads the telescope has shown, as (x, y) pairs, two to a thread. */
  threads: Float32Array
  /** The stars those threads join, as (x, y, brightness, year) quadruples. */
  hubs: Float32Array
  /** The stars probes have read. */
  read: ReadonlyMap<number, { x: number; y: number }>
}

/**
 * The halo around the one star being looked at.
 *
 * A second, single-instance pass rather than a flag on every star: the field
 * is one instanced draw call whose cost was measured (ADR 0009), and adding a
 * per-star uniform comparison to it would spend that budget on 206,636 stars
 * to change one. This pass draws one quad.
 *
 * Its size is in **pixels, not world units**, so the halo stays the same size
 * on screen at every zoom — a marker of "this one", not an object in the sky
 * that grows as you approach.
 */
const HALO_VERTEX = `#version 300 es
precision highp float;

uniform vec2 u_position;
uniform vec2 u_camera;
uniform float u_scale;
uniform vec2 u_viewport;

out vec2 v_offset;

void main() {
  vec2 corner = vec2(
    (gl_VertexID == 0 || gl_VertexID == 3 || gl_VertexID == 5) ? -1.0 : 1.0,
    (gl_VertexID < 2 || gl_VertexID == 5) ? -1.0 : 1.0
  );

  vec2 screen = (u_position - u_camera) * u_scale;
  gl_Position = vec4((screen + corner * 26.0) / (u_viewport * 0.5), 0.0, 1.0);
  v_offset = corner;
}`

const HALO_FRAGMENT = `#version 300 es
precision highp float;

in vec2 v_offset;
uniform float u_time;
uniform float u_twinkle;
uniform int u_shape;
uniform vec3 u_colour;
out vec4 fragment;

// A soft core, so the star itself reads as lit rather than covered. Every
// shape keeps it: without one the marked star goes dark at the centre of its
// own marker.
float core(float distance) {
  return exp(-9.0 * distance * distance) * 0.8;
}

// A ring travelling outwards and fading as it goes, which draws the eye even
// where the sky is crowded.
float ripple(float distance, float phase) {
  float radius = mix(0.45, 0.95, phase);
  return exp(-90.0 * (distance - radius) * (distance - radius)) * (1.0 - phase * 0.65);
}

// A steady ring, for a marker that does not move.
float ring(float distance) {
  return exp(-110.0 * (distance - 0.62) * (distance - 0.62)) * 0.7;
}

// Four spikes along the axes: the shape a lens makes of a bright point, and
// the one people draw when asked to draw a star.
//
// The breath argument runs 0..1 and lengthens the spikes as well as
// brightening them. Length is what makes the pulse read as breathing rather
// than as flickering:
// a star that only changes brightness looks like a fault in the display, while
// one that also reaches further looks alive.
float spikes(vec2 offset, float distance, int count, float breath) {
  float angle = atan(offset.y, offset.x);
  // cos(count * angle) peaks once per spike; the power sharpens each peak into
  // a needle rather than a lobe.
  float arms = pow(abs(cos(float(count) * 0.5 * angle)), 24.0);
  // A smaller falloff reaches further, so this is the spikes growing outwards.
  float reach = mix(2.9, 1.7, breath);
  return arms * exp(-reach * distance * distance) * mix(0.62, 0.95, breath);
}

// A slowly turning halo: the same spikes, rotating.
float turning(vec2 offset, float distance, float seconds, float breath) {
  float turn = seconds * 0.35;
  vec2 spun = vec2(offset.x * cos(turn) - offset.y * sin(turn), offset.x * sin(turn) + offset.y * cos(turn));
  return spikes(spun, distance, 4, breath);
}

void main() {
  float distance = length(v_offset);
  if (distance > 1.0) discard;

  // Motion is the pulse; without it every shape holds still.
  float phase = 0.5 + 0.5 * sin(u_time * 2.2);

  // The spikes breathe on their own, much slower clock: about five seconds a
  // cycle against the ripple's three. A marker is meant to be noticed once and
  // then lived with, so it should not keep asking for attention.
  //
  // Smoothed with smoothstep so it lingers at full and at rest rather than
  // sweeping evenly through the middle — a sine alone reads as mechanical.
  float breath = smoothstep(0.0, 1.0, 0.5 + 0.5 * sin(u_time * 1.25));
  // Held at three-quarters when motion is unwanted: the shape at its most
  // legible, simply not moving.
  breath = mix(0.75, breath, u_twinkle);

  float halo = core(distance);
  if (u_shape == 0) {
    halo += mix(ring(distance), ripple(distance, phase), u_twinkle);
  } else if (u_shape == 1) {
    halo += spikes(v_offset, distance, 4, breath);
  } else if (u_shape == 2) {
    halo += spikes(v_offset, distance, 6, breath);
  } else if (u_shape == 3) {
    halo += turning(v_offset, distance, u_time * u_twinkle, breath);
  } else if (u_shape == 4) {
    // Ring and spikes together: the loudest of the set.
    halo += mix(ring(distance), ripple(distance, phase), u_twinkle) * 0.7;
    halo += spikes(v_offset, distance, 4, breath) * 0.7;
  } else {
    // Nothing but the glow: the quietest marker that is still a marker.
    halo += exp(-3.0 * distance * distance) * mix(0.32, 0.5, breath);
  }

  if (halo < 0.01) discard;
  fragment = vec4(u_colour * halo, halo * 0.85);
}`

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) throw new SkyFailure('graphics', 'could not create a shader')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader)
    gl.deleteShader(shader)
    throw new SkyFailure('graphics', log ?? 'shader failed to compile')
  }
  return shader
}

/** Draws a star field. One instance per canvas. */
export class SkyRenderer {
  private readonly gl: WebGL2RenderingContext
  private readonly program: WebGLProgram
  private readonly buffer: WebGLBuffer
  private readonly uniforms: Record<
    'camera' | 'scale' | 'viewport' | 'time' | 'twinkle' | 'until' | 'lens' | 'palette' | 'eras' | 'fog' | 'coverage' | 'coverageMap',
    WebGLUniformLocation | null
  >
  private readonly route: WebGLProgram
  private readonly routeUniforms: Record<'camera' | 'scale' | 'viewport' | 'colour', WebGLUniformLocation | null>
  private readonly routeVao: WebGLVertexArrayObject | null
  private readonly routeBuffer: WebGLBuffer
  private routePoints = 0
  private readonly gather: WebGLProgram
  private readonly gatherUniforms: Record<'camera' | 'scale' | 'viewport' | 'colour' | 'size', WebGLUniformLocation | null>
  private readonly gatherVao: WebGLVertexArrayObject | null
  private readonly gatherBuffer: WebGLBuffer
  private gatherPoints = 0
  // The ship: its routes as line pairs, the rings where they lead (drawn with
  // the gathering's program), and the marker itself.
  private readonly hyper: WebGLProgram
  private readonly hyperUniforms: Record<'camera' | 'scale' | 'viewport' | 'colour', WebGLUniformLocation | null>
  private readonly hyperVao: WebGLVertexArrayObject | null
  private readonly hyperBuffer: WebGLBuffer
  private hyperVertices = 0
  private readonly routeEndVao: WebGLVertexArrayObject | null
  private readonly routeEndBuffer: WebGLBuffer
  private routeEnds = 0
  private readonly ship: WebGLProgram
  private readonly shipUniforms: Record<'position' | 'camera' | 'scale' | 'viewport' | 'time' | 'twinkle' | 'colour', WebGLUniformLocation | null>
  private readonly echo: WebGLProgram
  private readonly echoUniforms: Record<'camera' | 'scale' | 'viewport' | 'time' | 'twinkle' | 'colour', WebGLUniformLocation | null>
  private readonly echoVao: WebGLVertexArrayObject | null
  private readonly echoBuffer: WebGLBuffer
  private echoPoints = 0
  // What the far instruments have shown: threads drawn with the routes'
  // program and rings with the gathering's, each over a buffer of its own.
  private readonly threadVao: WebGLVertexArrayObject | null
  private readonly threadBuffer: WebGLBuffer
  private threadVertices = 0
  private readonly hubVao: WebGLVertexArrayObject | null
  private readonly hubBuffer: WebGLBuffer
  private hubInstances = 0
  private readonly readVao: WebGLVertexArrayObject | null
  private readonly readBuffer: WebGLBuffer
  private readPoints = 0
  // A person's own stars: the field's program over a buffer of their own, so
  // they are drawn whatever the zoom. The pyramid's levels filter by
  // brightness, and what someone finds for themselves is mostly dim.
  private readonly fieldVao: WebGLVertexArrayObject | null
  private readonly mineVao: WebGLVertexArrayObject | null
  private readonly mineBuffer: WebGLBuffer
  private mineInstances = 0
  private readonly coverage: WebGLTexture
  private fogged = false
  private coverageMap: [number, number, number] = [0, 0, 1]
  private readonly halo: WebGLProgram
  private readonly haloUniforms: Record<
    'position' | 'camera' | 'scale' | 'viewport' | 'time' | 'twinkle' | 'shape' | 'colour',
    WebGLUniformLocation | null
  >
  // The field's vertex array carries per-instance attributes; the halo has
  // none, and binding an empty one keeps those divisors out of its draw.
  private readonly emptyVao: WebGLVertexArrayObject | null
  private instances = 0

  constructor(canvas: HTMLCanvasElement) {
    // `alpha: false` lets the compositor skip a blend with the page, and
    // antialiasing buys nothing for round glows.
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false })
    if (!gl) throw new SkyFailure('no-webgl2', 'WebGL2 is not available')
    this.gl = gl

    const program = gl.createProgram()
    if (!program) throw new SkyFailure('graphics', 'could not create a program')
    gl.attachShader(program, compile(gl, gl.VERTEX_SHADER, VERTEX))
    gl.attachShader(program, compile(gl, gl.FRAGMENT_SHADER, FRAGMENT))
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new SkyFailure('graphics', gl.getProgramInfoLog(program) ?? 'program failed to link')
    }
    this.program = program
    gl.useProgram(program)

    const buffer = gl.createBuffer()
    if (!buffer) throw new SkyFailure('graphics', 'could not create a buffer')
    this.buffer = buffer

    // Interleaved (x, y, brightness, year), which is what `upload` packs.
    const bytes = STRIDE * 4
    const position = gl.getAttribLocation(program, 'a_position')
    const brightness = gl.getAttribLocation(program, 'a_brightness')
    const year = gl.getAttribLocation(program, 'a_year')
    const describeStars = (stars: WebGLBuffer) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, stars)
      gl.enableVertexAttribArray(position)
      gl.vertexAttribPointer(position, 2, gl.FLOAT, false, bytes, 0)
      gl.vertexAttribDivisor(position, 1)
      gl.enableVertexAttribArray(brightness)
      gl.vertexAttribPointer(brightness, 1, gl.FLOAT, false, bytes, 8)
      gl.vertexAttribDivisor(brightness, 1)
      gl.enableVertexAttribArray(year)
      gl.vertexAttribPointer(year, 1, gl.FLOAT, false, bytes, 12)
      gl.vertexAttribDivisor(year, 1)
    }

    const mineBuffer = gl.createBuffer()
    if (!mineBuffer) throw new SkyFailure('graphics', 'could not create a buffer')
    this.mineBuffer = mineBuffer
    this.mineVao = gl.createVertexArray()
    gl.bindVertexArray(this.mineVao)
    describeStars(mineBuffer)

    const hubBuffer = gl.createBuffer()
    if (!hubBuffer) throw new SkyFailure('graphics', 'could not create a buffer')
    this.hubBuffer = hubBuffer
    this.hubVao = gl.createVertexArray()
    gl.bindVertexArray(this.hubVao)
    describeStars(hubBuffer)

    const vao = gl.createVertexArray()
    this.fieldVao = vao
    gl.bindVertexArray(vao)
    describeStars(buffer)

    this.uniforms = {
      camera: gl.getUniformLocation(program, 'u_camera'),
      scale: gl.getUniformLocation(program, 'u_scale'),
      viewport: gl.getUniformLocation(program, 'u_viewport'),
      time: gl.getUniformLocation(program, 'u_time'),
      twinkle: gl.getUniformLocation(program, 'u_twinkle'),
      until: gl.getUniformLocation(program, 'u_until'),
      lens: gl.getUniformLocation(program, 'u_lens'),
      palette: gl.getUniformLocation(program, 'u_palette'),
      eras: gl.getUniformLocation(program, 'u_eras'),
      fog: gl.getUniformLocation(program, 'u_fog'),
      coverage: gl.getUniformLocation(program, 'u_coverage'),
      coverageMap: gl.getUniformLocation(program, 'u_coverageMap'),
    }
    // Constant for the life of the page, so set once rather than per frame.
    gl.uniform3fv(this.uniforms.palette, paletteUniform())
    gl.uniform1fv(this.uniforms.eras, boundariesUniform())
    gl.uniform1i(this.uniforms.coverage, 0)

    // Something valid from the first frame: a sampler with no texture behind it
    // is a warning per draw, even in a branch that is never taken.
    const coverage = gl.createTexture()
    if (!coverage) throw new SkyFailure('graphics', 'could not create a texture')
    this.coverage = coverage
    gl.bindTexture(gl.TEXTURE_2D, coverage)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 1, 1, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(1))

    const halo = gl.createProgram()
    if (!halo) throw new SkyFailure('graphics', 'could not create a program')
    gl.attachShader(halo, compile(gl, gl.VERTEX_SHADER, HALO_VERTEX))
    gl.attachShader(halo, compile(gl, gl.FRAGMENT_SHADER, HALO_FRAGMENT))
    gl.linkProgram(halo)
    if (!gl.getProgramParameter(halo, gl.LINK_STATUS)) {
      throw new SkyFailure('graphics', gl.getProgramInfoLog(halo) ?? 'the halo program failed to link')
    }
    this.halo = halo
    this.haloUniforms = {
      position: gl.getUniformLocation(halo, 'u_position'),
      camera: gl.getUniformLocation(halo, 'u_camera'),
      scale: gl.getUniformLocation(halo, 'u_scale'),
      viewport: gl.getUniformLocation(halo, 'u_viewport'),
      time: gl.getUniformLocation(halo, 'u_time'),
      twinkle: gl.getUniformLocation(halo, 'u_twinkle'),
      shape: gl.getUniformLocation(halo, 'u_shape'),
      colour: gl.getUniformLocation(halo, 'u_colour'),
    }
    this.emptyVao = gl.createVertexArray()

    const route = gl.createProgram()
    if (!route) throw new SkyFailure('graphics', 'could not create a program')
    gl.attachShader(route, compile(gl, gl.VERTEX_SHADER, ROUTE_VERTEX))
    gl.attachShader(route, compile(gl, gl.FRAGMENT_SHADER, ROUTE_FRAGMENT))
    gl.linkProgram(route)
    if (!gl.getProgramParameter(route, gl.LINK_STATUS)) {
      throw new SkyFailure('graphics', gl.getProgramInfoLog(route) ?? 'the route program failed to link')
    }
    this.route = route
    this.routeUniforms = {
      camera: gl.getUniformLocation(route, 'u_camera'),
      scale: gl.getUniformLocation(route, 'u_scale'),
      viewport: gl.getUniformLocation(route, 'u_viewport'),
      colour: gl.getUniformLocation(route, 'u_colour'),
    }
    const routeBuffer = gl.createBuffer()
    if (!routeBuffer) throw new SkyFailure('graphics', 'could not create a buffer')
    this.routeBuffer = routeBuffer
    this.routeVao = gl.createVertexArray()
    gl.bindVertexArray(this.routeVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, routeBuffer)
    const point = gl.getAttribLocation(route, 'a_point')
    gl.enableVertexAttribArray(point)
    gl.vertexAttribPointer(point, 2, gl.FLOAT, false, 8, 0)

    const gather = gl.createProgram()
    if (!gather) throw new SkyFailure('graphics', 'could not create a program')
    gl.attachShader(gather, compile(gl, gl.VERTEX_SHADER, GATHER_VERTEX))
    gl.attachShader(gather, compile(gl, gl.FRAGMENT_SHADER, GATHER_FRAGMENT))
    gl.linkProgram(gather)
    if (!gl.getProgramParameter(gather, gl.LINK_STATUS)) {
      throw new SkyFailure('graphics', gl.getProgramInfoLog(gather) ?? 'the gathering program failed to link')
    }
    this.gather = gather
    this.gatherUniforms = {
      camera: gl.getUniformLocation(gather, 'u_camera'),
      scale: gl.getUniformLocation(gather, 'u_scale'),
      viewport: gl.getUniformLocation(gather, 'u_viewport'),
      colour: gl.getUniformLocation(gather, 'u_colour'),
      size: gl.getUniformLocation(gather, 'u_size'),
    }
    const gatherBuffer = gl.createBuffer()
    if (!gatherBuffer) throw new SkyFailure('graphics', 'could not create a buffer')
    this.gatherBuffer = gatherBuffer
    this.gatherVao = gl.createVertexArray()
    gl.bindVertexArray(this.gatherVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, gatherBuffer)
    const gathered = gl.getAttribLocation(gather, 'a_point')
    gl.enableVertexAttribArray(gathered)
    gl.vertexAttribPointer(gathered, 2, gl.FLOAT, false, 8, 0)

    // The rings at the ends of the ship's routes: the gathering's program over
    // a buffer of their own.
    const routeEndBuffer = gl.createBuffer()
    if (!routeEndBuffer) throw new SkyFailure('graphics', 'could not create a buffer')
    this.routeEndBuffer = routeEndBuffer
    this.routeEndVao = gl.createVertexArray()
    gl.bindVertexArray(this.routeEndVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, routeEndBuffer)
    gl.enableVertexAttribArray(gathered)
    gl.vertexAttribPointer(gathered, 2, gl.FLOAT, false, 8, 0)

    const hyper = gl.createProgram()
    if (!hyper) throw new SkyFailure('graphics', 'could not create a program')
    gl.attachShader(hyper, compile(gl, gl.VERTEX_SHADER, HYPER_VERTEX))
    gl.attachShader(hyper, compile(gl, gl.FRAGMENT_SHADER, HYPER_FRAGMENT))
    gl.linkProgram(hyper)
    if (!gl.getProgramParameter(hyper, gl.LINK_STATUS)) {
      throw new SkyFailure('graphics', gl.getProgramInfoLog(hyper) ?? 'the routes program failed to link')
    }
    this.hyper = hyper
    this.hyperUniforms = {
      camera: gl.getUniformLocation(hyper, 'u_camera'),
      scale: gl.getUniformLocation(hyper, 'u_scale'),
      viewport: gl.getUniformLocation(hyper, 'u_viewport'),
      colour: gl.getUniformLocation(hyper, 'u_colour'),
    }
    const hyperBuffer = gl.createBuffer()
    if (!hyperBuffer) throw new SkyFailure('graphics', 'could not create a buffer')
    this.hyperBuffer = hyperBuffer
    this.hyperVao = gl.createVertexArray()
    gl.bindVertexArray(this.hyperVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, hyperBuffer)
    // Interleaved (x, y, along).
    const hyperPoint = gl.getAttribLocation(hyper, 'a_point')
    gl.enableVertexAttribArray(hyperPoint)
    gl.vertexAttribPointer(hyperPoint, 2, gl.FLOAT, false, 12, 0)
    const along = gl.getAttribLocation(hyper, 'a_along')
    gl.enableVertexAttribArray(along)
    gl.vertexAttribPointer(along, 1, gl.FLOAT, false, 12, 8)

    const threadBuffer = gl.createBuffer()
    if (!threadBuffer) throw new SkyFailure('graphics', 'could not create a buffer')
    this.threadBuffer = threadBuffer
    this.threadVao = gl.createVertexArray()
    gl.bindVertexArray(this.threadVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, threadBuffer)
    gl.enableVertexAttribArray(hyperPoint)
    gl.vertexAttribPointer(hyperPoint, 2, gl.FLOAT, false, 12, 0)
    gl.enableVertexAttribArray(along)
    gl.vertexAttribPointer(along, 1, gl.FLOAT, false, 12, 8)

    const readBuffer = gl.createBuffer()
    if (!readBuffer) throw new SkyFailure('graphics', 'could not create a buffer')
    this.readBuffer = readBuffer
    this.readVao = gl.createVertexArray()
    gl.bindVertexArray(this.readVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, readBuffer)
    gl.enableVertexAttribArray(gathered)
    gl.vertexAttribPointer(gathered, 2, gl.FLOAT, false, 8, 0)

    const ship = gl.createProgram()
    if (!ship) throw new SkyFailure('graphics', 'could not create a program')
    gl.attachShader(ship, compile(gl, gl.VERTEX_SHADER, SHIP_VERTEX))
    gl.attachShader(ship, compile(gl, gl.FRAGMENT_SHADER, SHIP_FRAGMENT))
    gl.linkProgram(ship)
    if (!gl.getProgramParameter(ship, gl.LINK_STATUS)) {
      throw new SkyFailure('graphics', gl.getProgramInfoLog(ship) ?? 'the ship program failed to link')
    }
    this.ship = ship
    this.shipUniforms = {
      position: gl.getUniformLocation(ship, 'u_position'),
      camera: gl.getUniformLocation(ship, 'u_camera'),
      scale: gl.getUniformLocation(ship, 'u_scale'),
      viewport: gl.getUniformLocation(ship, 'u_viewport'),
      time: gl.getUniformLocation(ship, 'u_time'),
      twinkle: gl.getUniformLocation(ship, 'u_twinkle'),
      colour: gl.getUniformLocation(ship, 'u_colour'),
    }

    const echo = gl.createProgram()
    if (!echo) throw new SkyFailure('graphics', 'could not create a program')
    gl.attachShader(echo, compile(gl, gl.VERTEX_SHADER, ECHO_VERTEX))
    gl.attachShader(echo, compile(gl, gl.FRAGMENT_SHADER, ECHO_FRAGMENT))
    gl.linkProgram(echo)
    if (!gl.getProgramParameter(echo, gl.LINK_STATUS)) {
      throw new SkyFailure('graphics', gl.getProgramInfoLog(echo) ?? 'the echo program failed to link')
    }
    this.echo = echo
    this.echoUniforms = {
      camera: gl.getUniformLocation(echo, 'u_camera'),
      scale: gl.getUniformLocation(echo, 'u_scale'),
      viewport: gl.getUniformLocation(echo, 'u_viewport'),
      time: gl.getUniformLocation(echo, 'u_time'),
      twinkle: gl.getUniformLocation(echo, 'u_twinkle'),
      colour: gl.getUniformLocation(echo, 'u_colour'),
    }
    const echoBuffer = gl.createBuffer()
    if (!echoBuffer) throw new SkyFailure('graphics', 'could not create a buffer')
    this.echoBuffer = echoBuffer
    this.echoVao = gl.createVertexArray()
    gl.bindVertexArray(this.echoVao)
    gl.bindBuffer(gl.ARRAY_BUFFER, echoBuffer)
    const echoed = gl.getAttribLocation(echo, 'a_point')
    gl.enableVertexAttribArray(echoed)
    gl.vertexAttribPointer(echoed, 2, gl.FLOAT, false, 8, 0)

    gl.bindVertexArray(vao)

    // Additive blending, because light adds: overlapping stars brighten
    // rather than occlude. Nothing here needs a depth buffer.
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE)
  }

  /** Replaces the field. `packed` is (x, y, brightness, year) quadruples. */
  upload(packed: Float32Array): void {
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, this.buffer)
    this.gl.bufferData(this.gl.ARRAY_BUFFER, packed, this.gl.STATIC_DRAW)
    this.instances = packed.length / STRIDE
  }

  /** Replaces the route: its stops in order, as world coordinates. */
  setRoute(points: readonly { x: number; y: number }[]): void {
    const gl = this.gl
    const data = new Float32Array(points.flatMap(point => [point.x, point.y]))
    gl.bindBuffer(gl.ARRAY_BUFFER, this.routeBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    this.routePoints = points.length
  }

  /** Replaces the gathering: the stars to mark together, as world coordinates. */
  setGathering(points: readonly { x: number; y: number }[]): void {
    const gl = this.gl
    const data = new Float32Array(points.flatMap(point => [point.x, point.y]))
    gl.bindBuffer(gl.ARRAY_BUFFER, this.gatherBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
    this.gatherPoints = points.length
  }

  /**
   * Puts one person's fog over the sky, or takes it away.
   *
   * Uploaded when it changes, which is when a star opens: the coverage is a
   * megabyte, and the frame only ever reads it.
   */
  setFog(fog: FogLayer | null): void {
    const gl = this.gl
    this.fogged = fog !== null
    if (fog) {
      gl.bindTexture(gl.TEXTURE_2D, this.coverage)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, fog.side, fog.side, 0, gl.RED, gl.UNSIGNED_BYTE, fog.coverage)
      this.coverageMap = [fog.originX, fog.originY, 1 / fog.span]
    }
    const packed = fog?.packed ?? new Float32Array(0)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.mineBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, packed, gl.DYNAMIC_DRAW)
    this.mineInstances = packed.length / STRIDE

    const points = fog?.echoPoints ?? []
    gl.bindBuffer(gl.ARRAY_BUFFER, this.echoBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(points.flatMap(point => [point.x, point.y])), gl.DYNAMIC_DRAW)
    this.echoPoints = points.length

    // Interleaved (x, y, along), as the routes' program reads a line.
    const threads = fog?.threads ?? new Float32Array(0)
    const ends = threads.length / 2
    const vertices = new Float32Array(ends * 3)
    for (let end = 0; end < ends; end++) {
      vertices[end * 3] = threads[end * 2] ?? 0
      vertices[end * 3 + 1] = threads[end * 2 + 1] ?? 0
      vertices[end * 3 + 2] = THREAD_ALONG
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.threadBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.DYNAMIC_DRAW)
    this.threadVertices = ends
    const hubs = fog?.hubs ?? new Float32Array(0)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.hubBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, hubs, gl.DYNAMIC_DRAW)
    this.hubInstances = hubs.length / STRIDE

    const read = [...(fog?.read.values() ?? [])]
    gl.bindBuffer(gl.ARRAY_BUFFER, this.readBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(read.flatMap(star => [star.x, star.y])), gl.DYNAMIC_DRAW)
    this.readPoints = read.length
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
  }

  /**
   * Puts the ship's routes on the sky, from where it stands, or takes them
   * away. Uploaded when the ship moves; the marker itself is placed per frame,
   * so it can fly between two stars.
   */
  setShip(ship: ShipLayer | null): void {
    const gl = this.gl
    const routes = ship?.routes ?? []
    const lines = ship ? routes.flatMap(route => [ship.x, ship.y, 0, route.x, route.y, 1]) : []
    gl.bindBuffer(gl.ARRAY_BUFFER, this.hyperBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(lines), gl.DYNAMIC_DRAW)
    this.hyperVertices = lines.length / 3
    gl.bindBuffer(gl.ARRAY_BUFFER, this.routeEndBuffer)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(routes.flatMap(route => [route.x, route.y])), gl.DYNAMIC_DRAW)
    this.routeEnds = routes.length
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer)
  }

  resize(width: number, height: number): void {
    this.gl.viewport(0, 0, width, height)
  }

  /**
   * Draws one frame.
   *
   * `twinkle` is 0 or 1 rather than a boolean so the caller can honour
   * `prefers-reduced-motion` without a branch in the shader.
   */
  draw(
    camera: Camera,
    viewport: [number, number],
    seconds: number,
    twinkle: number,
    marked?: Halo | null,
    instruments: Instruments = { lens: false, until: null },
    ship: ShipFrame | null = null
  ): void {
    const gl = this.gl
    gl.clearColor(0.027, 0.031, 0.051, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    if (this.instances === 0) return

    gl.useProgram(this.program)
    gl.uniform2f(this.uniforms.camera, camera.x, camera.y)
    gl.uniform1f(this.uniforms.scale, camera.scale)
    gl.uniform2f(this.uniforms.viewport, viewport[0], viewport[1])
    gl.uniform1f(this.uniforms.time, seconds)
    gl.uniform1f(this.uniforms.twinkle, twinkle)
    gl.uniform1f(this.uniforms.until, instruments.until ?? 0)
    gl.uniform1f(this.uniforms.lens, instruments.lens ? 1 : 0)
    gl.uniform1f(this.uniforms.fog, this.fogged ? 1 : 0)
    gl.uniform3f(this.uniforms.coverageMap, ...this.coverageMap)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.coverage)

    // The whole sky, one call.
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.instances)

    // The stars of a field the telescope has shown, under the fog like the
    // rest: half lit, and there from any distance.
    if (this.hubInstances > 0) {
      gl.bindVertexArray(this.hubVao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.hubInstances)
      gl.bindVertexArray(this.fieldVao)
    }

    // A person's own stars over it, out of the fog they are the measure of.
    if (this.mineInstances > 0) {
      gl.uniform1f(this.uniforms.fog, 0)
      gl.bindVertexArray(this.mineVao)
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.mineInstances)
      gl.bindVertexArray(this.fieldVao)
    }

    // What the far instruments have shown, under every mark the person has a
    // nearer hold on: the threads of a field, and the stars a probe has read.
    if (this.threadVertices > 0) {
      gl.bindVertexArray(this.threadVao)
      gl.useProgram(this.hyper)
      gl.uniform2f(this.hyperUniforms.camera, camera.x, camera.y)
      gl.uniform1f(this.hyperUniforms.scale, camera.scale)
      gl.uniform2f(this.hyperUniforms.viewport, viewport[0], viewport[1])
      gl.uniform3f(this.hyperUniforms.colour, ...FAR_COLOUR)
      gl.drawArrays(gl.LINES, 0, this.threadVertices)
      gl.bindVertexArray(this.fieldVao)
    }
    if (this.readPoints > 0) {
      gl.bindVertexArray(this.readVao)
      gl.useProgram(this.gather)
      gl.uniform2f(this.gatherUniforms.camera, camera.x, camera.y)
      gl.uniform1f(this.gatherUniforms.scale, camera.scale)
      gl.uniform2f(this.gatherUniforms.viewport, viewport[0], viewport[1])
      gl.uniform3f(this.gatherUniforms.colour, ...FAR_COLOUR)
      gl.uniform1f(this.gatherUniforms.size, ROUTE_END_SIZE)
      gl.drawArrays(gl.POINTS, 0, this.readPoints)
      gl.bindVertexArray(this.fieldVao)
    }

    // The echoes over those, and under everything that marks one star.
    if (this.echoPoints > 0) {
      const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null
      gl.bindVertexArray(this.echoVao)
      gl.useProgram(this.echo)
      gl.uniform2f(this.echoUniforms.camera, camera.x, camera.y)
      gl.uniform1f(this.echoUniforms.scale, camera.scale)
      gl.uniform2f(this.echoUniforms.viewport, viewport[0], viewport[1])
      gl.uniform1f(this.echoUniforms.time, seconds)
      gl.uniform1f(this.echoUniforms.twinkle, twinkle)
      gl.uniform3f(this.echoUniforms.colour, ...ECHO_COLOUR)
      gl.drawArrays(gl.POINTS, 0, this.echoPoints)
      gl.bindVertexArray(vao)
    }

    // The route over the field and under the halo: a line is context, the
    // halo is the one star being looked at.
    if (this.routePoints > 1) {
      const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null
      gl.bindVertexArray(this.routeVao)
      gl.useProgram(this.route)
      gl.uniform2f(this.routeUniforms.camera, camera.x, camera.y)
      gl.uniform1f(this.routeUniforms.scale, camera.scale)
      gl.uniform2f(this.routeUniforms.viewport, viewport[0], viewport[1])
      gl.uniform3f(this.routeUniforms.colour, 0.55, 0.75, 1.0)
      gl.drawArrays(gl.LINE_STRIP, 0, this.routePoints)
      gl.bindVertexArray(vao)
    }

    // The gathering over the route: rings round stars a reader asked to see
    // together, and still under the one marked star.
    if (this.gatherPoints > 0) {
      const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null
      gl.bindVertexArray(this.gatherVao)
      gl.useProgram(this.gather)
      gl.uniform2f(this.gatherUniforms.camera, camera.x, camera.y)
      gl.uniform1f(this.gatherUniforms.scale, camera.scale)
      gl.uniform2f(this.gatherUniforms.viewport, viewport[0], viewport[1])
      gl.uniform3f(this.gatherUniforms.colour, ...GATHER_COLOUR)
      gl.uniform1f(this.gatherUniforms.size, GATHER_SIZE)
      gl.drawArrays(gl.POINTS, 0, this.gatherPoints)
      gl.bindVertexArray(vao)
    }

    // The ship over the marks and under the halo: its routes once it stands
    // still, the rings where they lead, and the marker wherever it is.
    if (ship) {
      const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null
      if (ship.routes && this.hyperVertices > 0) {
        gl.bindVertexArray(this.hyperVao)
        gl.useProgram(this.hyper)
        gl.uniform2f(this.hyperUniforms.camera, camera.x, camera.y)
        gl.uniform1f(this.hyperUniforms.scale, camera.scale)
        gl.uniform2f(this.hyperUniforms.viewport, viewport[0], viewport[1])
        gl.uniform3f(this.hyperUniforms.colour, ...SHIP_COLOUR)
        gl.drawArrays(gl.LINES, 0, this.hyperVertices)

        gl.bindVertexArray(this.routeEndVao)
        gl.useProgram(this.gather)
        gl.uniform2f(this.gatherUniforms.camera, camera.x, camera.y)
        gl.uniform1f(this.gatherUniforms.scale, camera.scale)
        gl.uniform2f(this.gatherUniforms.viewport, viewport[0], viewport[1])
        gl.uniform3f(this.gatherUniforms.colour, ...SHIP_COLOUR)
        gl.uniform1f(this.gatherUniforms.size, ROUTE_END_SIZE)
        gl.drawArrays(gl.POINTS, 0, this.routeEnds)
      }
      gl.bindVertexArray(this.emptyVao)
      gl.useProgram(this.ship)
      gl.uniform2f(this.shipUniforms.position, ship.x, ship.y)
      gl.uniform2f(this.shipUniforms.camera, camera.x, camera.y)
      gl.uniform1f(this.shipUniforms.scale, camera.scale)
      gl.uniform2f(this.shipUniforms.viewport, viewport[0], viewport[1])
      gl.uniform1f(this.shipUniforms.time, seconds)
      gl.uniform1f(this.shipUniforms.twinkle, twinkle)
      gl.uniform3f(this.shipUniforms.colour, ...SHIP_COLOUR)
      gl.drawArrays(gl.POINTS, 0, 1)
      gl.bindVertexArray(vao)
    }

    // The marked star last, so its halo sits over its neighbours rather than
    // under them. One quad; the field's cost is untouched.
    if (marked) {
      const vao = gl.getParameter(gl.VERTEX_ARRAY_BINDING) as WebGLVertexArrayObject | null
      gl.bindVertexArray(this.emptyVao)
      gl.useProgram(this.halo)
      gl.uniform2f(this.haloUniforms.position, marked.x, marked.y)
      gl.uniform2f(this.haloUniforms.camera, camera.x, camera.y)
      gl.uniform1f(this.haloUniforms.scale, camera.scale)
      gl.uniform2f(this.haloUniforms.viewport, viewport[0], viewport[1])
      gl.uniform1f(this.haloUniforms.time, seconds)
      gl.uniform1f(this.haloUniforms.twinkle, twinkle)
      gl.uniform1i(this.haloUniforms.shape, HALO_SHAPES.indexOf(marked.shape))
      gl.uniform3f(this.haloUniforms.colour, ...marked.colour)
      gl.drawArrays(gl.TRIANGLES, 0, 6)
      gl.bindVertexArray(vao)
    }
  }

  /** How many stars the last upload put on the GPU. */
  get starCount(): number {
    return this.instances
  }
}
