import { useEffect, useMemo, useState } from 'react';
import type { AssetStore } from '../assets/AssetStore';
import { availablePatterns, availableSherds, DYE, PATTERNED, POT_SIDES, specialLayers, type SpecialOptions } from '../entities/specials';
import type { ItemState, StateSwitch } from '../models/itemDefinition';
import { appearanceKey, itemStages, itemStateSwitches, itemVariant, type ItemEntry } from '../models/items';
import type { DisplayContext } from '../models/modelResolver';
import { modelPath, textureLabel, texturePath } from '../models/resourceLocation';
import { blockStatePath as blockStatePathOf } from '../scenes/sandbox';
import { downloadBlob } from '../pack/exportPack';
import { itemThumbnail } from '../render/thumbnails';
import { eventsLinkedTo } from '../sounds/soundLinks';
import { useT, type MessageKey, type TFunction } from '../i18n';
import { useApp } from '../state/appStore';
import { AssetActions, Btn, SourceBadge } from './common';
import { ItemThumb } from './ItemsView';
import { CONTEXTS, itemGlows, ItemViewer } from './ItemViewer';
import { SoundEventRow, useSoundLinks } from './SoundsView';
import { TextureThumb } from './TexturesView';
import { texturePermutation } from '../models/atlasPermutations';
import { BlockVariantsSection, CustomNamesSection } from './ItemExtras';
import { CustomModelSection } from './CustomModelSection';
import { CitSection } from './CitSection';
import { ModelUVTemplates } from './UVTemplateExport';

export function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-neutral-800 p-3">
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-neutral-400">{title}</h3>
      {children}
    </section>
  );
}

export function ItemDetail({ store, item }: { store: AssetStore; item: ItemEntry }) {
  const { soundEvents, select, revision } = useApp();
  const t = useT();
  const [context, setContext] = useState<DisplayContext>('gui');
  const links = useSoundLinks();
  const sounds = useMemo(() => eventsLinkedTo(soundEvents, links, item.id), [soundEvents, links, item.id]);
  const [state, setState] = useState<ItemState>({});
  const [options, setOptions] = useState<SpecialOptions>({});
  const [playing, setPlaying] = useState(false);
  const [night, setNight] = useState(false);
  const [glint, setGlint] = useState(false);
  // OptiFine emissive textures: the viewer can show them glowing in the dark
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const glows = useMemo(() => itemGlows(store, item, state), [store, item, state, revision]);
  useEffect(() => {
    setState({});
    setOptions({});
    setPlaying(false);
  }, [item.id]);
  const stages = useMemo(() => itemStages(store, item), [store, item]);
  // the item in the previewed state (in use, pulled …)
  const shown = useMemo(() => itemVariant(store, item, state), [store, item, state]);
  const switches = useMemo(
    () => itemStateSwitches(store, item.id, state, context === 'none' ? 'gui' : context),
    [store, item, state, context],
  );
  const stageIndex = useMemo(() => {
    const key = appearanceKey(shown.models);
    return stages.findIndex((s) => s.key === key);
  }, [stages, shown]);
  useEffect(() => {
    if (!playing || stages.length < 2) return;
    const id = setTimeout(() => setState(stages[(stageIndex + 1) % stages.length].state), Math.max(60, Math.min(400, 4000 / stages.length)));
    return () => clearTimeout(id);
  }, [playing, stages, stageIndex]);
  const patterned = shown.models.find((m) => m.ref.special && PATTERNED.has(m.ref.special.type))?.ref.special;
  const opts = patterned ? options : undefined;
  // pattern textures in use belong to the item's textures while previewed
  const textures = useMemo(() => {
    if (!patterned) return shown.textures;
    const extra = specialLayers(patterned, options)?.map((l) => l.texture) ?? [];
    return [...new Set([...shown.textures, ...extra])];
  }, [shown.textures, patterned, options]);

  const downloadRender = async () => {
    const url = await itemThumbnail(store, shown, 512, opts);
    if (url) downloadBlob(await (await fetch(url)).blob(), `${item.id.split(':')[1]}.png`);
  };

  return (
    <div>
      <div className="flex items-start gap-3 p-3">
        <ItemThumb store={store} item={item} className="checker h-16 w-16 shrink-0 rounded-sm p-1" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-lg font-semibold">{item.name}</h2>
            <SourceBadge source={item.source} />
          </div>
          <div className="truncate font-mono text-xs text-neutral-400">{item.id}</div>
        </div>
        <button onClick={() => select(undefined)} className="text-neutral-500 hover:text-neutral-200" title={t('actions.close')}>
          ✕
        </button>
      </div>

      <div className="px-3">
        <div className="h-72">
          {/* night is left out without glowing textures, so adding one rebuilds the view */}
          <ItemViewer store={store} item={item} context={context} options={opts} state={state} night={glows ? night : undefined} glint={glint} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1">
          {CONTEXTS.map((id) => (
            <button
              key={id}
              onClick={() => setContext(id)}
              className={`rounded-sm px-2 py-0.5 text-[11px] ${context === id ? 'bg-emerald-700' : 'bg-neutral-800 hover:bg-neutral-700'}`}
            >
              {t(`items.contexts.${id}`)}
            </button>
          ))}
          {glows && (
            <button
              onClick={() => setNight(!night)}
              title={t('optifine.itemNightTitle')}
              className={`rounded-sm px-2 py-0.5 text-[11px] ${night ? 'bg-indigo-700' : 'bg-neutral-800 hover:bg-neutral-700'}`}
            >
              🌙 {t('optifine.night')}
            </button>
          )}
          <button
            onClick={() => setGlint(!glint)}
            title={t('items.glintTitle')}
            aria-pressed={glint}
            className={`rounded-sm px-2 py-0.5 text-[11px] ${glint ? 'bg-fuchsia-800' : 'bg-neutral-800 hover:bg-neutral-700'}`}
          >
            ✨ {t('items.glint')}
          </button>
          <span className="ml-auto">
            <Btn onClick={() => void downloadRender()} title={t('items.renderTitle')}>
              {t('actions.render')}
            </Btn>
          </span>
        </div>
      </div>

      {stages.length > 0 && (
        <Section title={t('items.stages', { count: stages.length })}>
          <StageStrip
            stages={stages}
            info={t('items.stagesInfo')}
            current={stageIndex}
            playing={playing}
            onPlay={setPlaying}
            onPick={(s) => {
              setPlaying(false);
              setState(s.state);
            }}
            title={(s, i) => `${i + 1}: ${s.item.textures.join('\n')}`}
            thumb={(s) => <ItemThumb store={store} item={s.item} className="checker aspect-square w-full rounded-xs" />}
          />
        </Section>
      )}

      {switches.length > 0 && (
        <Section title={t('items.states')}>
          <StateEditor
            switches={switches}
            value={state}
            onChange={(s) => {
              setPlaying(false);
              setState(s);
            }}
          />
        </Section>
      )}

      {patterned?.type === 'decorated_pot' ? (
        <Section title={t('items.sherds')}>
          <SherdEditor store={store} value={options} onChange={setOptions} />
        </Section>
      ) : patterned ? (
        <Section title={t('items.patterns')}>
          <PatternEditor store={store} kind={patterned.type as 'banner' | 'shield'} value={options} onChange={setOptions} />
        </Section>
      ) : null}

      <Section title={t('items.textures', { count: textures.length })}>
        <div className="flex flex-col gap-2">
          {textures.map((id) => (
            <TextureRow key={id} store={store} id={id} />
          ))}
          {textures.length === 0 && <div className="text-xs text-neutral-500">{t('items.noTextures')}</div>}
        </div>
      </Section>

      {shown.models.some((m) => m.model.kind === 'elements') && (
        <Section title={t('uvTemplate.title')}>
          <ModelUVTemplates store={store} models={shown.models.map((m) => m.model)} name={item.id.split(':')[1]} revision={revision} />
        </Section>
      )}

      <CustomNamesSection store={store} item={item} />
      <CustomModelSection store={store} item={item} />
      <CitSection store={store} item={item} />
      <BlockVariantsSection store={store} item={item} />

      <Section title={t('items.models')}>
        <div className="flex flex-col gap-3">
          <FileRow store={store} path={item.defPath} label={t('items.itemDefinition')} />
          {store.has(blockStatePathOf(item.id)) && <FileRow store={store} path={blockStatePathOf(item.id)} label={t('items.blockstate')} />}
          {shown.models.map(({ ref, model }, i) => (
            <div key={i} className="rounded-sm bg-neutral-900 p-2">
              <div className="mb-1 text-xs">
                {ref.special && specialLayers(ref.special) ? t('items.kind.special') : t(`items.kind.${model.kind}`)}
                {ref.special && <span className="text-neutral-400"> ({ref.special.type})</span>}
              </div>
              {model.chain.map((m) => (
                <FileRow key={m} store={store} path={modelPath(m)} label={m} />
              ))}
            </div>
          ))}
        </div>
      </Section>

      <Section title={t('items.relatedSounds')}>
        {sounds.length === 0 ? (
          <div className="text-xs text-neutral-500">{t('items.noRelatedSounds', { name: item.id.split(':')[1] })}</div>
        ) : (
          <div className="flex flex-col gap-1">
            {sounds.map((e) => (
              <SoundEventRow key={e.id} event={e} compact />
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}

function TextureActions({ store, path }: { store: AssetStore; path: string }) {
  return (
    <AssetActions path={path} source={store.source(path)} load={async () => store.get(path)} kind="texture" vanillaAvailable={store.vanilla.has(path)} />
  );
}

/** A texture of the item. One the game generates can't be edited itself, only the files it's made from. */
export function TextureRow({ store, id }: { store: AssetStore; id: string }) {
  const t = useT();
  const path = texturePath(id);
  const generated = store.has(path) ? undefined : texturePermutation(store, id);
  const name = (file: string) => file.replace(/^assets\/[^/]+\/textures\//, '').replace(/\.png$/, '');
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <TextureThumb store={store} path={path} className="checker h-10 w-10 shrink-0 rounded-sm" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate font-mono text-xs" title={path}>{textureLabel(id)}</span>
            {generated ? <span className="shrink-0 text-[10px] text-neutral-500">{t('items.generated')}</span> : <SourceBadge source={store.source(path)} />}
          </div>
          {generated ? (
            <p className="mt-1 text-[11px] text-neutral-400">{t('items.generatedInfo', { template: name(generated.template), palette: name(generated.palette) })}</p>
          ) : (
            <div className="mt-1">
              <TextureActions store={store} path={path} />
            </div>
          )}
        </div>
      </div>
      {generated &&
        ([generated.template, generated.palette, generated.key] as const).map((file) => (
          <div key={file} className="ml-6 flex items-center gap-2">
            <TextureThumb store={store} path={file} className="checker h-8 w-8 shrink-0 rounded-sm" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="truncate font-mono text-[11px]">{name(file)}</span>
                <SourceBadge source={store.source(file)} />
              </div>
              <div className="mt-1">
                <TextureActions store={store} path={file} />
              </div>
            </div>
          </div>
        ))}
    </div>
  );
}

/** Thumbnails of every stage of an item or plant; the shown one is highlighted, and they can play in turn. */
export function StageStrip<S extends { key: string }>({ stages, info, current, playing, onPlay, onPick, title, thumb }: {
  stages: S[];
  info: string;
  current: number;
  playing: boolean;
  onPlay: (playing: boolean) => void;
  onPick: (stage: S) => void;
  title: (stage: S, index: number) => string;
  thumb: (stage: S) => React.ReactNode;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-2 text-xs">
      <div className="flex items-start gap-2">
        <p className="flex-1 text-neutral-400">{info}</p>
        <Btn onClick={() => onPlay(!playing)}>{playing ? `⏸ ${t('items.pauseStages')}` : `▶ ${t('items.playStages')}`}</Btn>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(44px,1fr))] gap-1">
        {stages.map((s, i) => (
          <button
            key={s.key}
            onClick={() => onPick(s)}
            title={title(s, i)}
            className={`relative rounded-sm p-0.5 ring-1 ${i === current ? 'bg-neutral-600 ring-emerald-500' : 'bg-neutral-800 ring-transparent hover:bg-neutral-700'}`}
          >
            {thumb(s)}
            <span className="absolute bottom-0 right-0.5 font-mono text-[9px] text-neutral-400">{i + 1}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Name of a switch's property, e.g. "In use" or "Has lodestone_tracker"; unknown ones as in the file. */
function propertyLabel(t: TFunction, s: StateSwitch): string {
  const key = `items.property.${s.property.replace(/\//g, '_')}` as MessageKey;
  const text = t(key, s.params);
  return text === key ? s.property : text;
}

function optionLabel(t: TFunction, s: StateSwitch, value: string): string {
  const o = s.options.find((x) => x.value === value);
  if (o?.when) return o.when.join(', ');
  if (o?.threshold !== undefined) return `≥ ${o.threshold}`;
  if (value === 'fallback' && s.kind === 'range_dispatch') {
    const min = s.options.find((x) => x.threshold !== undefined)?.threshold;
    return min === undefined ? t('items.otherState') : `< ${min}`;
  }
  return t('items.otherState');
}

/** Preview of the item's dynamic states: conditions as checkboxes, selects as lists, ranges as sliders. */
function StateEditor({ switches, value, onChange }: { switches: StateSwitch[]; value: ItemState; onChange: (s: ItemState) => void }) {
  const t = useT();
  return (
    <div className="flex flex-col gap-2 text-xs">
      <p className="text-neutral-400">{t('items.statesInfo')}</p>
      {switches.map((s) => {
        const current = value[s.key] ?? s.default;
        const set = (v: string) => onChange({ ...value, [s.key]: v });
        const index = Math.max(0, s.options.findIndex((o) => o.value === current));
        return (
          <label key={s.key} className="flex items-center gap-2" title={`${s.kind} ${s.property} ${JSON.stringify(s.params)}`}>
            <span className="w-36 shrink-0 truncate text-neutral-400">{propertyLabel(t, s)}</span>
            {s.kind === 'condition' && s.options.length === 2 ? (
              <input type="checkbox" checked={current === 'true'} onChange={(e) => set(String(e.target.checked))} />
            ) : s.kind === 'range_dispatch' ? (
              <>
                <input
                  type="range"
                  min={0}
                  max={s.options.length - 1}
                  value={index}
                  onChange={(e) => set(s.options[Number(e.target.value)].value)}
                  className="min-w-0 flex-1"
                />
                <span className="w-14 shrink-0 text-right font-mono">{optionLabel(t, s, current)}</span>
              </>
            ) : (
              <select value={current} onChange={(e) => set(e.target.value)} className="min-w-0 max-w-56 rounded-sm bg-neutral-800 px-1 py-0.5">
                {s.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {s.kind === 'condition' ? t(o.value === 'true' ? 'items.stateOn' : 'items.stateOff') : optionLabel(t, s, o.value)}
                  </option>
                ))}
              </select>
            )}
          </label>
        );
      })}
      {Object.keys(value).length > 0 && (
        <div>
          <Btn onClick={() => onChange({})}>{t('items.restingState')}</Btn>
        </div>
      )}
    </div>
  );
}

const COLORS = Object.keys(DYE);
const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;

function ColorSelect({ value, onChange, none }: { value: string | undefined; onChange: (c: string | undefined) => void; none?: string }) {
  const names = useApp((s) => s.names);
  return (
    <span className="flex items-center gap-1">
      <span className="inline-block h-3 w-3 rounded-xs ring-1 ring-neutral-600" style={{ background: value ? hex(DYE[value]) : 'transparent' }} />
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)} className="rounded-sm bg-neutral-800 px-1 py-0.5 text-xs">
        {none && <option value="">{none}</option>}
        {COLORS.map((c) => (
          <option key={c} value={c}>
            {names[`color.minecraft.${c}`] ?? c.replace(/_/g, ' ')}
          </option>
        ))}
      </select>
    </span>
  );
}

/** Preview-only pattern layers for banners and shields (in game they come from item components). */
function PatternEditor({ store, kind, value, onChange }: {
  store: AssetStore;
  kind: 'banner' | 'shield';
  value: SpecialOptions;
  onChange: (o: SpecialOptions) => void;
}) {
  const t = useT();
  const names = useApp((s) => s.names);
  const all = useMemo(() => availablePatterns(store.list(`assets/minecraft/textures/entity/${kind}/`), kind), [store, kind]);
  const layers = value.patterns ?? [];
  const setLayers = (patterns: NonNullable<SpecialOptions['patterns']>) => onChange({ ...value, patterns });
  const update = (i: number, change: Partial<(typeof layers)[number]>) => setLayers(layers.map((x, j) => (j === i ? { ...x, ...change } : x)));
  const move = (i: number, d: number) => {
    const next = [...layers];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    setLayers(next);
  };
  const small = 'rounded-sm bg-neutral-800 px-1.5 hover:bg-neutral-700 disabled:opacity-30';

  return (
    <div className="flex flex-col gap-2 text-xs">
      <p className="text-neutral-400">{t('items.patternsInfo')}</p>
      {kind === 'shield' && (
        <label className="flex items-center gap-2">
          <span className="text-neutral-400">{t('items.baseColor')}</span>
          <ColorSelect value={value.baseColor} onChange={(baseColor) => onChange({ ...value, baseColor })} none={t('items.noBaseColor')} />
        </label>
      )}
      {layers.map((l, i) => (
        <div key={i} className="flex flex-wrap items-center gap-1.5" title={names[`block.minecraft.banner.${l.pattern}.${l.color}`]}>
          <span className="w-4 text-right text-neutral-500">{i + 1}</span>
          <select value={l.pattern} onChange={(e) => update(i, { pattern: e.target.value })} className="max-w-40 rounded-sm bg-neutral-800 px-1 py-0.5">
            {all.map((p) => (
              <option key={p} value={p}>
                {p.replace(/_/g, ' ')}
              </option>
            ))}
          </select>
          <ColorSelect value={l.color} onChange={(color) => update(i, { color: color ?? 'white' })} />
          <button className={small} disabled={i === 0} onClick={() => move(i, -1)} title={t('items.moveUp')}>
            ↑
          </button>
          <button className={small} disabled={i === layers.length - 1} onClick={() => move(i, 1)} title={t('items.moveDown')}>
            ↓
          </button>
          <button className={small} onClick={() => setLayers(layers.filter((_, j) => j !== i))} title={t('items.removePattern')}>
            ✕
          </button>
        </div>
      ))}
      <div>
        <Btn
          onClick={() => setLayers([...layers, { pattern: all.includes('creeper') ? 'creeper' : all[0], color: 'black' }])}
          disabled={all.length === 0 || layers.length >= 16}
        >
          {t('items.addPattern')}
        </Btn>
      </div>
    </div>
  );
}

/** Preview-only pottery sherds per side of a decorated pot. */
function SherdEditor({ store, value, onChange }: { store: AssetStore; value: SpecialOptions; onChange: (o: SpecialOptions) => void }) {
  const t = useT();
  const names = useApp((s) => s.names);
  const all = useMemo(() => availableSherds(store.list('assets/minecraft/textures/entity/decorated_pot/')), [store]);
  const label = (p: string) => names[`item.minecraft.${p.replace(/_pattern$/, '_sherd')}`] ?? p.replace(/_/g, ' ');
  return (
    <div className="flex flex-col gap-2 text-xs">
      <p className="text-neutral-400">{t('items.sherdsInfo')}</p>
      {POT_SIDES.map((side) => (
        <label key={side} className="flex items-center gap-2">
          <span className="w-14 text-neutral-400">{t(`items.side.${side}`)}</span>
          <select
            value={value.sherds?.[side] ?? ''}
            onChange={(e) => onChange({ ...value, sherds: { ...value.sherds, [side]: e.target.value || undefined } })}
            className="max-w-56 rounded-sm bg-neutral-800 px-1 py-0.5"
          >
            <option value="">{t('items.plainSide')}</option>
            {all.map((p) => (
              <option key={p} value={p}>
                {label(p)}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

export function FileRow({ store, path, label }: { store: AssetStore; path: string; label: string }) {
  return (
    <div className="flex items-center gap-2 py-0.5">
      <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-neutral-300" title={path}>
        {label}
      </span>
      <SourceBadge source={store.source(path)} />
      <AssetActions
        path={path}
        source={store.source(path)}
        load={async () => store.get(path)}
        kind="file"
        vanillaAvailable={store.vanilla.has(path)}
      />
    </div>
  );
}
