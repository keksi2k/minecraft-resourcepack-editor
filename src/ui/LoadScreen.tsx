import { useMemo, useState } from 'react';
import { APP_VERSION } from '../update/updateCheck';
import { suggestVersion } from '../mojang/versions';
import { loadPackZip, type LoadedPack } from '../pack/loadPack';
import { folderSupported, pickPackFolder } from '../pack/folder';
import { useLocale, useT } from '../i18n';
import { useApp } from '../state/appStore';
import { Btn, LanguageSelect } from './common';

export function LoadScreen() {
  const { manifest, phase, status, progress, error, open, resumable, resume, discardSession } = useApp();
  const t = useT();
  const locale = useLocale((s) => s.locale);
  const [pack, setPack] = useState<LoadedPack | null>(null);
  const [packError, setPackError] = useState<string>();
  const [versionId, setVersionId] = useState('');
  const [snapshots, setSnapshots] = useState(false);
  const [dragging, setDragging] = useState(false);

  const versions = useMemo(
    () => manifest?.versions.filter((v) => v.type === 'release' || (snapshots && v.type === 'snapshot')) ?? [],
    [manifest, snapshots],
  );
  const selected = versionId || (manifest ? suggestVersion(pack?.meta?.format, manifest) : '');
  // a pack for an older version can be opened with the newest one and upgraded right away
  const latest = manifest?.latest.release;
  const oldPack = !!pack && pack.meta?.format !== undefined && !!manifest && suggestVersion(pack.meta.format, manifest) !== latest;
  const openAndUpgrade = async () => {
    if (!latest) return;
    await open(pack, latest);
    if (useApp.getState().phase === 'ready') useApp.getState().setUpgradeOpen(true);
  };

  const accept = async (file: File | undefined) => {
    if (!file) return;
    setPackError(undefined);
    try {
      const p = await loadPackZip(file);
      if (!p.files.has('pack.mcmeta') && ![...p.files.keys()].some((k) => k.startsWith('assets/'))) {
        throw new Error(t('load.notAPack'));
      }
      setPack(p);
      setVersionId('');
    } catch (e) {
      setPackError((e as Error).message);
    }
  };

  const openFolder = async () => {
    setPackError(undefined);
    try {
      const p = await pickPackFolder();
      if (!p) return;
      if (!p.files.has('pack.mcmeta') && ![...p.files.keys()].some((k) => k.startsWith('assets/'))) throw new Error(t('load.notAPack'));
      setPack(p);
      setVersionId('');
    } catch (e) {
      setPackError((e as Error).message);
    }
  };

  if (phase === 'loading') {
    return (
      <div className="flex h-screen flex-col items-center justify-center gap-4">
        <div className="text-lg">{status}</div>
        <div className="h-2 w-96 overflow-hidden rounded-sm bg-neutral-800">
          <div
            className={`h-full bg-emerald-500 transition-all ${progress === undefined ? 'w-1/3 animate-pulse' : ''}`}
            style={progress !== undefined ? { width: `${Math.round(progress * 100)}%` } : undefined}
          />
        </div>
        <div className="text-xs text-neutral-500">{t('load.cacheHint')}</div>
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-6 p-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-3xl font-bold">
          {t('app.title')} <span className="align-middle text-sm font-normal text-neutral-500">{APP_VERSION}</span>
        </h1>
        <LanguageSelect />
      </div>
      <p className="text-sm text-neutral-400">{t('app.tagline')}</p>

      {resumable && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-emerald-800 bg-emerald-950/60 p-4">
          <div className="min-w-0 flex-1">
            <div className="font-semibold">{t('load.resumeTitle')}</div>
            <div className="text-xs text-neutral-300">
              {t('load.resumeInfo', {
                name: resumable.packName,
                version: resumable.versionId,
                edits: t('header.edits', { count: resumable.editCount }),
                date: new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(resumable.savedAt),
              })}
            </div>
          </div>
          <Btn tone="primary" disabled={!manifest} onClick={() => void resume()}>
            {t('load.resume')}
          </Btn>
          <Btn onClick={() => void discardSession()}>{t('load.discardSession')}</Btn>
        </div>
      )}

      <label
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void accept(e.dataTransfer.files[0]);
        }}
        className={`flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed p-10 text-center ${
          dragging ? 'border-emerald-400 bg-emerald-950' : 'border-neutral-600 hover:border-neutral-400'
        }`}
      >
        <input type="file" accept=".zip" className="hidden" onChange={(e) => void accept(e.target.files?.[0])} />
        {pack ? (
          <>
            <div className="text-lg font-semibold">
              {pack.folder && '📁 '}
              {pack.name}
            </div>
            <div className="text-sm text-neutral-400">{pack.meta?.description || t('load.noDescription')}</div>
            <div className="text-xs text-neutral-500">
              {t('load.fileInfo', { count: pack.files.size, format: pack.meta?.format ?? '?' })}
            </div>
          </>
        ) : (
          <>
            <div className="text-lg">{t('load.dropTitle')}</div>
            <div className="text-sm text-neutral-500">{t('load.dropHint')}</div>
          </>
        )}
      </label>
      <div className="-mt-3 flex flex-wrap items-center gap-2 text-xs text-neutral-400">
        {folderSupported() ? (
          <>
            <Btn onClick={() => void openFolder()}>{t('folder.open')}</Btn>
            <span>{t('folder.openHint')}</span>
          </>
        ) : (
          <span className="rounded-sm border border-amber-800 bg-amber-950 px-2 py-1 text-amber-200">ⓘ {t('folder.unsupported')}</span>
        )}
      </div>
      {packError && <div className="rounded-sm bg-red-950 p-3 text-sm text-red-200">{packError}</div>}

      <div className="flex flex-wrap items-center gap-3">
        <span className="text-sm">{t('load.versionLabel')}</span>
        <select
          value={selected}
          onChange={(e) => setVersionId(e.target.value)}
          className="rounded-sm bg-neutral-800 px-2 py-1 text-sm"
          disabled={!manifest}
        >
          {versions.map((v) => (
            <option key={v.id} value={v.id}>
              {v.id}
              {v.type === 'snapshot' ? t('load.snapshotSuffix') : ''}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1 text-xs text-neutral-400">
          <input type="checkbox" checked={snapshots} onChange={(e) => setSnapshots(e.target.checked)} />
          {t('load.showSnapshots')}
        </label>
      </div>
      {pack?.meta?.format !== undefined && !versionId && (
        <div className="-mt-4 text-xs text-neutral-500">{t('load.suggested', { format: pack.meta.format })}</div>
      )}
      {oldPack && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-900/70 bg-amber-950/40 p-3 text-xs">
          <span className="min-w-0 flex-1 text-amber-200">{t('upgrade.loadHint', { version: suggestVersion(pack!.meta!.format, manifest!), latest: latest! })}</span>
          <Btn tone="primary" onClick={() => void openAndUpgrade()}>
            {t('upgrade.loadButton', { latest: latest! })}
          </Btn>
        </div>
      )}

      <div className="flex gap-3">
        <Btn tone="primary" disabled={!pack || !selected} onClick={() => void open(pack, selected)}>
          {t('load.openPack')}
        </Btn>
        <Btn disabled={!selected} onClick={() => void open(null, selected)} title={t('load.newPackTitle')}>
          {t('load.newPack')}
        </Btn>
      </div>
      {error && <div className="rounded-sm bg-red-950 p-3 text-sm text-red-200">{error}</div>}
    </div>
  );
}
