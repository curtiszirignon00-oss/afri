// Panneau « Personnaliser » du tableau de bord : style, couleur, image de fond.
// Les changements s'appliquent en direct ; « Réinitialiser » revient au style d'origine.

import { useEffect, useRef, useState } from 'react';
import { X, Check, ImagePlus, Trash2, RotateCcw, Palette, Sparkles, LayoutDashboard, Link2 } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  ACCENT_PRESETS, DEFAULT_THEME, accentSurface, compressImage, glassBackground, isDarkColor,
  type DashboardTheme, type DashboardStyle,
} from './dashboardTheme';

interface Props {
  open: boolean;
  theme: DashboardTheme;
  onChange: (theme: DashboardTheme) => void;
  onClose: () => void;
}

const STYLES: { id: DashboardStyle; label: string; desc: string; icon: typeof LayoutDashboard }[] = [
  { id: 'classic', label: 'Classique', desc: 'Fond clair, sections séparées par des filets', icon: LayoutDashboard },
  { id: 'glass', label: 'Verre', desc: 'Fond coloré ou photo, panneaux en verre dépoli', icon: Sparkles },
];

export default function DashboardCustomizer({ open, theme, onChange, onClose }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const set = (patch: Partial<DashboardTheme>) => onChange({ ...theme, ...patch });
  const surface = accentSurface(theme.accent);

  const onFile = async (file?: File) => {
    if (!file) return;
    setBusy(true);
    try {
      const dataUrl = await compressImage(file);
      if (dataUrl.length > 3_000_000) throw new Error('Image trop lourde, même compressée. Essayez une autre photo.');
      set({ image: dataUrl });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const applyUrl = () => {
    const u = urlDraft.trim();
    if (!u.startsWith('https://')) { toast.error('Collez un lien d’image commençant par https://'); return; }
    set({ image: u });
    setUrlDraft('');
  };

  return (
    <>
      <div className="fixed inset-0 z-[60] bg-navy-900/50" onClick={onClose} aria-hidden="true" />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby="dash-custom-title"
        className="fixed z-[61] inset-x-0 bottom-0 max-h-[88vh] rounded-t-2xl sm:inset-x-auto sm:top-0 sm:bottom-0 sm:right-0 sm:max-h-none sm:w-[400px] sm:rounded-none bg-white text-navy-900 shadow-2xl flex flex-col"
      >
        <header className="flex items-center gap-3 px-5 py-4 border-b border-navy-700/10">
          <div className="w-9 h-9 bg-navy-700 rounded-lg flex items-center justify-center shrink-0">
            <Palette className="w-4 h-4 text-brand-400" aria-hidden="true" />
          </div>
          <div className="flex-1 min-w-0">
            <h2 id="dash-custom-title" className="font-extrabold text-navy-700">Personnaliser</h2>
            <p className="text-xs text-slate-500">Enregistré sur cet appareil</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" className="w-10 h-10 flex items-center justify-center rounded-full text-slate-500 hover:text-navy-700 hover:bg-navy-700/5">
            <X className="w-5 h-5" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-7 pb-[calc(env(safe-area-inset-bottom)+1.25rem)]">
          {/* Aperçu */}
          <div
            className="h-24 rounded-xl overflow-hidden relative ring-1 ring-navy-700/10"
            style={theme.style === 'glass' ? glassBackground(theme) : { background: '#fff' }}
            aria-hidden="true"
          >
            {theme.style === 'glass' ? (
              <div className="absolute inset-3 rounded-lg glass-card" />
            ) : (
              <div
                className="absolute inset-x-3 top-3 h-10 rounded-lg"
                style={theme.image
                  ? { backgroundImage: `linear-gradient(135deg, rgba(6,18,32,0.82), rgba(6,18,32,0.66)), url("${theme.image}")`, backgroundSize: 'cover', backgroundPosition: 'center' }
                  : { background: `linear-gradient(135deg, ${surface.bg}, ${surface.end})` }}
              >
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-extrabold" style={{ color: theme.image ? '#fff' : surface.fg }}>
                  1 250 000 FCFA
                </span>
              </div>
            )}
            {theme.style === 'classic' && (
              <div className="absolute inset-x-3 bottom-3 space-y-1.5">
                <div className="h-px bg-navy-700/10" /><div className="h-px bg-navy-700/10" />
              </div>
            )}
          </div>

          {/* Style */}
          <section>
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-brand-700 mb-2">Style</h3>
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Style du tableau de bord">
              {STYLES.map(s => {
                const on = theme.style === s.id;
                const Icon = s.icon;
                return (
                  <button
                    key={s.id}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    onClick={() => set({ style: s.id })}
                    className={`text-left rounded-xl p-3 border transition-colors ${on ? 'border-brand-500 bg-brand-50' : 'border-navy-700/15 hover:border-brand-500'}`}
                  >
                    <span className="flex items-center gap-2 font-bold text-navy-700 text-sm">
                      <Icon className={`w-4 h-4 ${on ? 'text-brand-600' : 'text-slate-400'}`} aria-hidden="true" />
                      {s.label}
                      {on && <Check className="w-4 h-4 ml-auto text-brand-600" aria-hidden="true" />}
                    </span>
                    <span className="block mt-1 text-xs text-slate-500 leading-snug">{s.desc}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Couleur */}
          <section>
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-brand-700 mb-1">Couleur</h3>
            <p className="text-xs text-slate-500 mb-3">
              {theme.style === 'glass' ? 'Teinte le fond (sans image) et le menu.' : 'Bandeau de la vue d’ensemble, courbe et menu.'}
            </p>
            <div className="flex flex-wrap gap-2.5">
              {ACCENT_PRESETS.map(p => {
                const on = theme.accent.toLowerCase() === p.value.toLowerCase();
                return (
                  <button
                    key={p.value}
                    type="button"
                    onClick={() => set({ accent: p.value })}
                    title={p.name}
                    aria-label={p.name}
                    aria-pressed={on}
                    className={`w-9 h-9 rounded-full flex items-center justify-center ring-offset-2 transition ${on ? 'ring-2 ring-brand-500' : 'ring-1 ring-navy-700/15 hover:ring-brand-500'}`}
                    style={{ background: p.value }}
                  >
                    {on && <Check className={`w-4 h-4 ${isDarkColor(p.value) ? 'text-white' : 'text-navy-900'}`} aria-hidden="true" />}
                  </button>
                );
              })}
              <label
                className="relative w-9 h-9 rounded-full ring-1 ring-navy-700/15 hover:ring-brand-500 cursor-pointer overflow-hidden"
                title="Couleur personnalisée"
                style={{ background: 'conic-gradient(#ef4444, #f59e0b, #22c55e, #06b6d4, #6366f1, #d946ef, #ef4444)' }}
              >
                <span className="sr-only">Couleur personnalisée</span>
                <input
                  type="color"
                  value={theme.accent}
                  onChange={e => set({ accent: e.target.value })}
                  className="absolute inset-0 opacity-0 cursor-pointer"
                />
              </label>
            </div>
          </section>

          {theme.style === 'classic' && !theme.image && surface.adjusted && (
            <p className="-mt-4 text-xs text-slate-500">
              Teinte légèrement {surface.dark ? 'foncée' : 'éclaircie'} dans le bandeau pour que les montants restent lisibles.
            </p>
          )}

          {/* Image de fond */}
          <section>
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-brand-700 mb-1">Image de fond</h3>
            <p className="text-xs text-slate-500 mb-3">
              {theme.style === 'glass' ? 'Remplit toute la page, assombrie pour garder le texte lisible.' : 'S’affiche dans le bandeau de la vue d’ensemble.'}
            </p>

            {theme.image ? (
              <div className="flex items-center gap-3">
                <img src={theme.image} alt="" className="w-20 h-14 rounded-lg object-cover ring-1 ring-navy-700/10" />
                <div className="flex flex-col gap-1.5">
                  <button type="button" onClick={() => fileRef.current?.click()} className="inline-flex items-center gap-1.5 text-sm font-semibold text-navy-700 hover:text-brand-700">
                    <ImagePlus className="w-4 h-4" aria-hidden="true" /> Changer
                  </button>
                  <button type="button" onClick={() => set({ image: null })} className="inline-flex items-center gap-1.5 text-sm font-semibold text-red-600 hover:text-red-700">
                    <Trash2 className="w-4 h-4" aria-hidden="true" /> Retirer
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                disabled={busy}
                className="w-full h-20 rounded-xl border border-dashed border-navy-700/25 hover:border-brand-500 text-sm font-semibold text-navy-700 flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <ImagePlus className="w-5 h-5 text-brand-500" aria-hidden="true" />
                {busy ? 'Préparation…' : 'Choisir une photo'}
              </button>
            )}
            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={e => onFile(e.target.files?.[0])} />

            <div className="mt-3 flex items-center gap-2">
              <label htmlFor="dash-img-url" className="sr-only">Lien d’une image</label>
              <div className="relative flex-1">
                <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
                <input
                  id="dash-img-url"
                  type="url"
                  value={urlDraft}
                  onChange={e => setUrlDraft(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && applyUrl()}
                  placeholder="…ou collez le lien d’une image"
                  className="w-full h-10 pl-9 pr-3 rounded-lg border border-navy-700/15 text-sm focus:outline-none focus:border-brand-500"
                />
              </div>
              <button type="button" onClick={applyUrl} disabled={!urlDraft.trim()} className="h-10 px-3 rounded-lg border border-navy-700/15 text-sm font-semibold text-navy-700 hover:border-brand-500 disabled:opacity-50">
                OK
              </button>
            </div>
          </section>
        </div>

        <footer className="flex items-center gap-2 px-5 py-4 border-t border-navy-700/10 pb-[calc(env(safe-area-inset-bottom)+1rem)]">
          <button
            type="button"
            onClick={() => onChange(DEFAULT_THEME)}
            className="inline-flex items-center gap-1.5 h-10 px-4 rounded-lg border border-navy-700/15 text-sm font-semibold text-navy-700 hover:border-brand-500"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" /> Réinitialiser
          </button>
          <button
            type="button"
            onClick={onClose}
            className="ml-auto h-10 px-5 rounded-lg bg-brand-500 text-navy-900 text-sm font-bold hover:bg-brand-600 hover:text-white"
          >
            Terminé
          </button>
        </footer>
      </aside>
    </>
  );
}
