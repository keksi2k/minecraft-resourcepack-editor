import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import type { AssetStore, Source } from '../assets/AssetStore';
import { MOBS, type MobDef } from '../entities/catalog';
import { texturePath } from '../models/resourceLocation';
import { downloadBlob } from '../pack/exportPack';
import { buildMobObject, mobDeps, pickTexture, type MobAnimator, type TexturePick } from '../render/entityMesh';
import { mobLayers, type MobOptions } from '../entities/equipment';
import { MOTIONS, type Motion } from '../entities/motion';
import { MobLookPanel } from './MobLookPanel';
import { mobThumbnail } from '../render/thumbnails';
import { isCustomTexture } from '../render/textures';
import { useT, type TFunction } from '../i18n';
import { useApp } from '../state/appStore';
import { eventsLinkedTo } from '../sounds/soundLinks';
import { AssetActions, Btn, SourceBadge, useInView } from './common';
import { ObjectViewer } from './ItemViewer';
import { SoundEventRow, useSoundLinks } from './SoundsView';
import { TextureThumb } from './TexturesView';
import { EntityUVTemplate, UVOverlay } from './UVOverlay';
import { EditorPanel } from './EditorPanel';
import { useEditing } from '../state/editorStore';

const RANK: Record<Source, number> = { vanilla: 0, pack: 1, edited: 2 };

/** Mob name from Minecraft's language files (in the UI language), plus the translated variant. */
export function mobName(names: Record<string, string>, mob: MobDef, t: TFunction): string {
  const base = names[`entity.minecraft.${mob.entity}`] ?? (mob.entity === 'player' ? t('mobs.player') : mob.entity.replace(/_/g, ' '));
  const variant = mob.variantLang ? names[mob.variantLang] ?? mob.variantLang.split('.').pop() : mob.variant && t(`mobs.variant.${mob.variant}`);
  const extras = [variant, mob.babyOf && t('mobs.baby')].filter(Boolean);
  return extras.length ? `${base} (${extras.join(', ')})` : base;
}

function mobSource(store: AssetStore, mob: MobDef): Source {
  let s: Source = 'vanilla';
  for (const d of mobDeps(mob)) {
    const src = store.source(d);
    if (src && RANK[src] > RANK[s]) s = src;
  }
  return s;
}

export function MobThumb({ store, mob, className = 'h-16 w-16' }: { store: AssetStore; mob: MobDef; className?: string }) {
  const [ref, inView] = useInView<HTMLDivElement>();
  const [url, setUrl] = useState<string>();
  const revision = useApp((s) => s.revision);
  useEffect(() => {
    if (!inView) return;
    let alive = true;
    mobThumbnail(store, mob).then((u) => alive && setUrl(u), (e) => console.error(e));
    return () => {
      alive = false;
    };
  }, [inView, store, mob, revision]);
  return (
    <div ref={ref} className={`flex items-center justify-center ${className}`}>
      {url && <img src={url} alt="" className="h-full w-full object-contain" draggable={false} />}
    </div>
  );
}

export function MobsView() {
  const { store, revision, names, selectedMob, selectMob } = useApp();
  const t = useT();
  const [query, setQuery] = useState('');
  const [babies, setBabies] = useState(true);
  const q = useDeferredValue(query.trim().toLowerCase());
  const editing = useEditing('mobs');
  const mobs = useMemo(
    () =>
      store
        ? MOBS.filter((m) => babies || !m.babyOf)
            .map((m) => ({ mob: m, name: mobName(names, m, t), source: mobSource(store, m) }))
            .filter((m) => !q || m.name.toLowerCase().includes(q) || m.mob.id.includes(q))
        : [],
    [store, revision, q, names, t, babies],
  );
  const current = MOBS.find((m) => m.id === selectedMob);
  if (!store) return null;

  return (
    <div className="flex h-full">
      {editing && <EditorPanel />}
      <section className={`min-w-0 flex-1 flex-col ${editing ? 'hidden' : 'flex'}`}>
        <div className="flex items-center gap-2 border-b border-neutral-800 p-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('mobs.search')}
            className="w-64 rounded-sm bg-neutral-800 px-2 py-1 text-sm outline-hidden focus:ring-1 focus:ring-emerald-500"
          />
          <label className="flex items-center gap-1 text-xs">
            <input type="checkbox" checked={babies} onChange={(e) => setBabies(e.target.checked)} />
            {t('mobs.showBabies')}
          </label>
          <span className="ml-auto text-xs text-neutral-500">{t('mobs.count', { count: mobs.length })}</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(110px,1fr))] gap-1.5">
            {mobs.map(({ mob, name, source }) => {
              const ring = source === 'edited' ? 'ring-amber-500' : source === 'pack' ? 'ring-sky-600' : 'ring-transparent';
              return (
                <button
                  key={mob.id}
                  onClick={() => selectMob(mob.id)}
                  className={`flex flex-col items-center gap-1 rounded p-2 ring-1 ${ring} ${
                    selectedMob === mob.id ? 'bg-neutral-600' : 'bg-neutral-800 hover:bg-neutral-700'
                  }`}
                >
                  <MobThumb store={store} mob={mob} className="h-20 w-20" />
                  <span className="w-full truncate text-center text-[11px] text-neutral-300">{name}</span>
                </button>
              );
            })}
          </div>
        </div>
      </section>
      {current && (
        <aside className="w-[460px] shrink-0 overflow-y-auto border-l border-neutral-800 bg-neutral-950">
          <MobDetail store={store} mob={current} onClose={() => selectMob(undefined)} />
        </aside>
      )}
    </div>
  );
}

function MobDetail({ store, mob, onClose }: { store: AssetStore; mob: MobDef; onClose: () => void }) {
  const names = useApp((s) => s.names);
  const soundEvents = useApp((s) => s.soundEvents);
  const revision = useApp((s) => s.revision);
  const t = useT();
  const links = useSoundLinks();
  const sounds = useMemo(() => eventsLinkedTo(soundEvents, links, `minecraft:${mob.entity}`), [soundEvents, links, mob.entity]);
  const [uvFor, setUvFor] = useState<number | undefined>(0);
  const [pick, setPick] = useState<TexturePick>();
  const [options, setOptions] = useState<MobOptions>({});
  const [motion, setMotion] = useState<Motion>('still');
  useEffect(() => {
    setPick(undefined);
    setOptions({});
  }, [mob.id]);
  const layers = useMemo(() => mobLayers(store, mob, options), [store, mob, options, revision]);
  const animate = (obj: { userData: { animate?: MobAnimator } }, seconds: number) => obj.userData.animate?.(seconds * 20, motion);
  const onPick = (hits: Parameters<typeof pickTexture>[0]) => {
    const p = pickTexture(hits);
    setPick(p);
    if (p) setUvFor(p.layer);
  };
  const depsKey = mobDeps(mob, store, options)
    .map((d) => store.rev(d))
    .join('.');

  const downloadRender = async () => {
    const url = await mobThumbnail(store, mob, 512, options);
    downloadBlob(await (await fetch(url)).blob(), `${mob.id}.png`);
  };

  return (
    <div>
      <div className="flex items-start gap-3 p-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-lg font-semibold">{mobName(names, mob, t)}</h2>
            <SourceBadge source={mobSource(store, mob)} />
          </div>
          <div className="font-mono text-xs text-neutral-400">minecraft:{mob.entity}</div>
        </div>
        <button onClick={onClose} className="text-neutral-500 hover:text-neutral-200" title={t('actions.close')}>
          ✕
        </button>
      </div>
      <div className="px-3">
        <div className="h-80">
          <ObjectViewer
            fit
            buildKey={`${mob.id}|${depsKey}|${JSON.stringify(options)}`}
            build={() => buildMobObject(store, mob, options)}
            onPick={onPick}
            marker={motion === 'still' ? pick?.point : undefined}
            animate={animate}
          />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {MOTIONS.map((m) => (
            <button
              key={m}
              onClick={() => setMotion(m)}
              className={`rounded-sm px-2 py-0.5 text-[11px] ${motion === m ? 'bg-emerald-700' : 'bg-neutral-800 hover:bg-neutral-700'}`}
            >
              {t(`mobs.motion.${m}`)}
            </button>
          ))}
        </div>
        <div className="mt-1 flex items-center">
          <span className="text-[11px] text-neutral-500">{t('mobs.staticPose')} {t('mobs.pickHint')}</span>
          <span className="ml-auto">
            <Btn onClick={() => void downloadRender()} title={t('mobs.renderTitle')}>
              {t('actions.render')}
            </Btn>
          </span>
        </div>
      </div>

      <MobLookPanel store={store} mob={mob} value={options} onChange={setOptions} />

      <section className="border-t border-neutral-800 p-3">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">{t('mobs.textures')}</h3>
        <div className="flex flex-col gap-3">
          {layers.map((layer, i) => {
            // a skin or cape you loaded isn't part of the pack
            if (isCustomTexture(layer.texture)) return null;
            const path = texturePath(layer.texture);
            const src = store.source(path);
            return (
              <div key={i} className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <TextureThumb store={store} path={path} className="checker h-10 w-10 shrink-0 rounded-sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-mono text-xs">{layer.texture.replace('minecraft:entity/', '')}</span>
                      <SourceBadge source={src} />
                      {layer.emissive && <span className="text-[10px] text-neutral-500">{t('mobs.emissive')}</span>}
                    </div>
                    <div className="mt-1 flex flex-wrap gap-1">
                      <AssetActions path={path} source={src} load={async () => store.get(path)} kind="texture" vanillaAvailable={store.vanilla.has(path)} />
                      <Btn onClick={() => setUvFor(uvFor === i ? undefined : i)} title={t('mobs.uvTitle')}>
                        {uvFor === i ? t('mobs.uvHide') : t('mobs.uvShow')}
                      </Btn>
                    </div>
                  </div>
                </div>
                {uvFor === i && <UVOverlay store={store} path={path} modelKey={layer.model} pick={pick?.layer === i ? pick : undefined} />}
                {uvFor === i && <EntityUVTemplate store={store} model={layer.model} texture={layer.texture} />}
              </div>
            );
          })}
        </div>
      </section>

      <section className="border-t border-neutral-800 p-3">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">{t('mobs.sounds')}</h3>
        {sounds.length === 0 ? (
          <div className="text-xs text-neutral-500">{t('mobs.noSounds')}</div>
        ) : (
          <div className="flex flex-col gap-1">
            {sounds.map((e) => (
              <SoundEventRow key={e.id} event={e} compact />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

