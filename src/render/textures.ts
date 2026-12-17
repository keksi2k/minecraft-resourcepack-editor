import { bytesBlob } from '../blob';
import * as THREE from 'three';
import type { AssetStore } from '../assets/AssetStore';
import { parseMixTexture, texturePath, type MixLayer } from '../models/resourceLocation';
import { drawAnimationFrame, frameAt, parseAnimation, subscribeTicks, type TextureAnimation } from './animation';
import { permutationFiles, recolor, texturePermutation, type TexturePermutation } from '../models/atlasPermutations';

export interface TexInfo {
  /** First animation frame (or the whole image). */
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  /** Has partially transparent pixels (needs blending instead of alpha-cutout). */
  translucent: boolean;
  frames: number;
  missing: boolean;
  /** For animated textures: the whole sprite sheet and its resolved animation. */
  sheet?: HTMLCanvasElement;
  animation?: TextureAnimation;
  /** Makes an animated texture redraw its current frame on the next tick (after live edits). */
  invalidate?: () => void;
}

const cache = new Map<string, Promise<TexInfo>>();
const threeCache = new WeakMap<TexInfo, THREE.Texture>();

function hasTranslucency(pixels: Uint8ClampedArray): boolean {
  for (let i = 3; i < pixels.length; i += 4) if (pixels[i] > 0 && pixels[i] < 255) return true;
  return false;
}

function canvasOf(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function missingTexture(): TexInfo {
  const c = canvasOf(16, 16);
  const g = c.getContext('2d')!;
  g.fillStyle = '#000';
  g.fillRect(0, 0, 16, 16);
  g.fillStyle = '#f800f8';
  g.fillRect(0, 0, 8, 8);
  g.fillRect(8, 8, 8, 8);
  const pixels = g.getImageData(0, 0, 16, 16).data;
  return { canvas: c, width: 16, height: 16, pixels, translucent: false, frames: 1, missing: true };
}

async function decode(bytes: Uint8Array, mcmeta: any): Promise<TexInfo> {
  return decodeBitmap(await createImageBitmap(bytesBlob(bytes, 'image/png')), mcmeta);
}

async function decodeBitmap(bmp: ImageBitmap, mcmeta: any): Promise<TexInfo> {
  const animation = parseAnimation(mcmeta?.animation, bmp.width, bmp.height);
  const fw = animation?.fw ?? bmp.width;
  const fh = animation?.fh ?? bmp.height;

  const frame0 = canvasOf(fw, fh);
  const g = frame0.getContext('2d')!;
  let sheet: HTMLCanvasElement | undefined;
  let translucent: boolean;
  if (animation) {
    sheet = canvasOf(bmp.width, bmp.height);
    const sg = sheet.getContext('2d')!;
    sg.drawImage(bmp, 0, 0);
    drawAnimationFrame(g, sheet, animation, 0);
    // a later frame may be translucent even if the first isn't
    translucent = hasTranslucency(sg.getImageData(0, 0, bmp.width, bmp.height).data);
  } else {
    g.drawImage(bmp, 0, 0);
    translucent = false;
  }
  bmp.close();
  const pixels = g.getImageData(0, 0, fw, fh).data;
  return {
    canvas: frame0,
    width: fw,
    height: fh,
    pixels,
    translucent: translucent || hasTranslucency(pixels),
    frames: animation ? animation.frames.length : 1,
    missing: false,
    sheet,
    animation,
  };
}

/** Exact pixels of a PNG: palette colours must match the template's to the bit. */
async function readPixels(store: AssetStore, path: string): Promise<ImageData> {
  const bmp = await createImageBitmap(bytesBlob(store.get(path)!, 'image/png'), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const g = canvasOf(bmp.width, bmp.height).getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0);
  bmp.close();
  return g.getImageData(0, 0, g.canvas.width, g.canvas.height);
}

/** A texture the game generates for its atlas: the template in the palette's colours. */
async function decodePermutation(store: AssetStore, { template, key, palette }: TexturePermutation): Promise<TexInfo> {
  const [image, from, to] = await Promise.all([template, key, palette].map((p) => readPixels(store, p)));
  const pixels = recolor(image.data, from.data, to.data);
  if (!pixels) return missingTexture();
  const bmp = await createImageBitmap(new ImageData(new Uint8ClampedArray(pixels), image.width, image.height));
  return decodeBitmap(bmp, store.json(`${template}.mcmeta`));
}

/** A texture put together from others (see `mixTextureId`), in the size of the first layer. */
async function decodeMix(store: AssetStore, layers: MixLayer[]): Promise<TexInfo> {
  const infos = await Promise.all(layers.map((l) => loadTexture(store, l.texture)));
  const first = infos.find((i) => !i.missing);
  if (!first) return missingTexture();
  const { width: w, height: h } = first;
  const canvas = canvasOf(w, h);
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingEnabled = false;
  layers.forEach((l, i) => {
    const src = infos[i];
    if (src.missing) return;
    if (l.quarter === undefined) return g.drawImage(src.canvas, 0, 0, w, h);
    const [qx, qy] = [l.quarter % 2, l.quarter >> 1];
    g.drawImage(src.canvas, (qx * src.width) / 2, (qy * src.height) / 2, src.width / 2, src.height / 2, (qx * w) / 2, (qy * h) / 2, w / 2, h / 2);
  });
  const pixels = g.getImageData(0, 0, w, h).data;
  return { canvas, width: w, height: h, pixels, translucent: hasTranslucency(pixels), frames: 1, missing: false };
}

/**
 * Textures that aren't part of the pack, only shown in previews (a player skin or cape you load):
 * `__custom:<name>`. A new picture gets a new id, so caches keyed by id stay right.
 */
export const CUSTOM_NS = '__custom';
const custom = new Map<string, Uint8Array>();
let customCount = 0;

export function addCustomTexture(name: string, png: Uint8Array): string {
  const id = `${CUSTOM_NS}:${name}_${++customCount}`;
  custom.set(id, png);
  return id;
}

export const isCustomTexture = (id: string) => id.startsWith(`${CUSTOM_NS}:`);

export function loadTexture(store: AssetStore, textureId: string): Promise<TexInfo> {
  if (isCustomTexture(textureId)) {
    let p = cache.get(textureId);
    const bytes = custom.get(textureId);
    if (!p) cache.set(textureId, (p = bytes ? decode(bytes, undefined).catch(() => missingTexture()) : Promise.resolve(missingTexture())));
    return p;
  }
  const mix = parseMixTexture(textureId);
  if (mix) {
    // cached per id and the revisions of the textures it's made of
    const key = `${textureId}|${mix.map((l) => store.rev(texturePath(l.texture))).join('|')}`;
    let p = cache.get(key);
    if (!p) cache.set(key, (p = decodeMix(store, mix).catch(() => missingTexture())));
    return p;
  }
  const path = texturePath(textureId);
  const permutation = store.has(path) ? undefined : texturePermutation(store, textureId);
  const files = permutation ? permutationFiles(permutation) : [path, `${path}.mcmeta`];
  const key = `${path}|${files.map((f) => store.rev(f)).join('|')}`;
  let p = cache.get(key);
  if (!p) {
    const bytes = store.get(path);
    p = (
      permutation
        ? decodePermutation(store, permutation)
        : bytes
          ? decode(bytes, store.json(`${path}.mcmeta`))
          : Promise.resolve(missingTexture())
    ).catch(() => missingTexture());
    cache.set(key, p);
  }
  return p;
}

/**
 * three.js texture for a TexInfo. Animated textures get their own canvas that follows the shared
 * tick clock, so every mesh using them animates in sync (like the in-game texture atlas).
 */
export function threeTexture(info: TexInfo): THREE.Texture {
  let t = threeCache.get(info);
  if (!t) {
    const anim = info.animation;
    const sheet = info.sheet;
    if (anim && sheet) {
      const canvas = canvasOf(anim.fw, anim.fh);
      const ctx = canvas.getContext('2d')!;
      drawAnimationFrame(ctx, sheet, anim, 0);
      const tex = new THREE.CanvasTexture(canvas);
      let shown = '';
      info.invalidate = () => (shown = '');
      subscribeTicks((ticks) => {
        const f = frameAt(anim, ticks);
        const key = anim.interpolate ? `${f.current}:${Math.round(f.progress * 16)}` : String(f.current);
        if (key === shown) return;
        shown = key;
        drawAnimationFrame(ctx, sheet, anim, ticks);
        tex.needsUpdate = true;
      });
      t = tex;
    } else {
      t = new THREE.CanvasTexture(info.canvas);
    }
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    t.colorSpace = THREE.SRGBColorSpace;
    threeCache.set(info, t);
  }
  return t;
}

/**
 * Live preview while a texture is edited: writes pixels straight into the decoded texture that the
 * 3D views already use, so every model shows the change at once without being rebuilt. The pixels
 * must keep the image size. `restore` puts the original back (when editing is cancelled); saving
 * bumps the file's revision, which replaces this texture anyway.
 */
export async function previewTexture(store: AssetStore, path: string) {
  const m = /^assets\/([^/]+)\/textures\/(.+)\.png$/.exec(path);
  if (!m) return undefined;
  const info = await loadTexture(store, `${m[1]}:${m[2]}`);
  if (info.missing) return undefined;
  const target = info.sheet ?? info.canvas;
  const g = target.getContext('2d', { willReadFrequently: true })!;
  const original = g.getImageData(0, 0, target.width, target.height);
  const apply = (data: Uint8ClampedArray, width: number, height: number) => {
    if (width !== target.width || height !== target.height) return;
    g.putImageData(new ImageData(data as Uint8ClampedArray<ArrayBuffer>, width, height), 0, 0);
    if (info.sheet && info.animation) {
      drawAnimationFrame(info.canvas.getContext('2d')!, info.sheet, info.animation, 0);
      info.invalidate?.();
    }
    info.pixels.set(info.canvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, info.width, info.height).data);
    const tex = threeCache.get(info);
    if (tex) tex.needsUpdate = true;
  };
  return { apply, restore: () => apply(original.data, original.width, original.height) };
}
