// Menu des indicateurs techniques, façon TradingView : recherche, favoris, catégories.
import { useMemo, useState } from 'react';
import { Search, Star, Lock, Check, Settings2, X as XClose, Info } from 'lucide-react';
import {
  INDICATORS, CATEGORY_LABELS, type IndicatorCategory, type IndicatorDef,
} from '../../utils/indicatorRegistry';

/** Repères et volume : pas des indicateurs calculés, mais activables depuis le même menu */
const MARKER_ITEMS = [
  { id: 'volume', name: 'Volume', description: 'Histogramme des titres échangés par séance.' },
  { id: 'dividends', name: 'Dividendes', description: 'Repères A (annonce) et D (détachement).' },
  { id: 'results', name: 'Publications de résultats', description: 'R (annuels), T1, S1, T3, T4.' },
];

interface PickerItem { id: string; name: string; description: string; premium: boolean; def?: IndicatorDef }

const ALL_ITEMS: PickerItem[] = [
  ...MARKER_ITEMS.map(m => ({ ...m, premium: false })),
  ...INDICATORS.map(d => ({ id: d.id, name: d.name, description: d.description, premium: d.premium, def: d })),
];

const CATEGORY_ORDER: IndicatorCategory[] = ['ma', 'trend', 'momentum', 'volatility', 'volume', 'brvm'];

/** Recherche insensible aux accents et à la casse */
const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

interface Props {
  active: string[];
  favorites: string[];
  isPremium: boolean;
  skipIdle: boolean;
  onToggle: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onToggleSkipIdle: () => void;
  onOpenSettings: (id: string) => void;
  onClose: () => void;
}

export default function IndicatorPicker({
  active, favorites, isPremium, skipIdle, onToggle, onToggleFavorite, onToggleSkipIdle, onOpenSettings, onClose,
}: Props) {
  const [query, setQuery] = useState('');
  const q = normalize(query.trim());

  const matches = useMemo(() => {
    if (!q) return ALL_ITEMS;
    return ALL_ITEMS.filter(item => normalize(`${item.name} ${item.description} ${item.id}`).includes(q));
  }, [q]);

  const favoriteItems = ALL_ITEMS.filter(item => favorites.includes(item.id));

  const Row = ({ item }: { item: PickerItem }) => {
    const locked = item.premium && !isPremium;
    const isActive = active.includes(item.id);
    const isFav = favorites.includes(item.id);
    const configurable = !!item.def && item.def.params.length > 0;
    return (
      <li className="flex items-stretch gap-1 rounded-lg hover:bg-navy-700/[0.04]">
        <button
          type="button"
          onClick={() => onToggleFavorite(item.id)}
          aria-pressed={isFav}
          aria-label={isFav ? `Retirer ${item.name} des favoris` : `Ajouter ${item.name} aux favoris`}
          title={isFav ? 'Retirer des favoris' : 'Ajouter aux favoris'}
          className={`shrink-0 w-8 flex items-center justify-center rounded-l-lg transition-colors ${isFav ? 'text-brand-500' : 'text-slate-300 hover:text-brand-500'}`}
        >
          <Star className="w-4 h-4" fill={isFav ? 'currentColor' : 'none'} aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => { if (!locked) onToggle(item.id); }}
          disabled={locked}
          aria-pressed={isActive}
          title={locked ? 'Disponible avec un abonnement Premium' : item.description}
          className="min-w-0 flex-1 flex items-center gap-2 py-2 pr-2 text-left disabled:cursor-not-allowed"
        >
          <span className="min-w-0 flex-1">
            <span className={`block text-[13px] font-semibold truncate ${locked ? 'text-slate-400' : 'text-navy-700'}`}>{item.name}</span>
            <span className="block text-[11px] leading-snug text-slate-500 truncate">{item.description}</span>
          </span>
          {locked
            ? <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
            : isActive && <Check className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />}
        </button>
        {isActive && configurable && (
          <button
            type="button"
            onClick={() => onOpenSettings(item.id)}
            aria-label={`Réglages de ${item.name}`}
            title="Réglages"
            className="shrink-0 w-8 flex items-center justify-center rounded-r-lg text-slate-500 hover:text-navy-700"
          >
            <Settings2 className="w-4 h-4" aria-hidden="true" />
          </button>
        )}
      </li>
    );
  };

  const Section = ({ title, items }: { title: string; items: PickerItem[] }) =>
    items.length === 0 ? null : (
      <section>
        <p className="px-2 pb-1 text-[11px] font-bold uppercase tracking-wider text-brand-700">{title}</p>
        <ul className="grid md:grid-cols-2 gap-x-3">
          {items.map(item => <Row key={item.id} item={item} />)}
        </ul>
      </section>
    );

  return (
    <div className="absolute left-0 right-0 top-full mt-1 z-30 max-h-[70vh] flex flex-col rounded-xl bg-white ring-1 ring-navy-700/10 shadow-2xl shadow-navy-900/15">
      <div className="p-4 pb-3 space-y-3 border-b border-navy-700/10">
        <div className="flex items-center justify-between">
          <h4 className="text-base font-extrabold text-navy-700">Indicateurs techniques</h4>
          <button type="button" onClick={onClose} aria-label="Fermer les indicateurs" className="p-1 rounded text-slate-400 hover:text-navy-700">
            <XClose className="w-4 h-4" />
          </button>
        </div>
        <label className="relative block">
          <span className="sr-only">Rechercher un indicateur</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Rechercher : RSI, MACD, Bollinger, liquidité…"
            autoFocus
            className="w-full h-10 pl-9 pr-3 rounded-lg border border-navy-700/15 text-sm text-navy-900 placeholder:text-slate-400 focus:outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20"
          />
        </label>
        <label className="flex items-start gap-2.5 cursor-pointer select-none">
          <input type="checkbox" checked={skipIdle} onChange={onToggleSkipIdle} className="mt-0.5 h-4 w-4 accent-brand-500" />
          <span className="text-xs text-slate-600 leading-snug">
            <span className="font-semibold text-navy-700">Ignorer les séances sans échange</span> (recommandé à la BRVM).
            Les jours sans transaction, ou recopiés de la veille, aplatissent sinon moyennes et oscillateurs.
          </span>
        </label>
      </div>

      <div className="overflow-y-auto p-3 space-y-4">
        {q ? (
          matches.length > 0
            ? <Section title={`Résultats (${matches.length})`} items={matches} />
            : <p className="px-2 py-6 text-center text-sm text-slate-500">Aucun indicateur ne correspond à « {query} ».</p>
        ) : (
          <>
            {favoriteItems.length > 0 ? (
              <Section title="Favoris" items={favoriteItems} />
            ) : (
              <p className="flex items-center gap-2 px-2 text-xs text-slate-500">
                <Star className="w-3.5 h-3.5 text-brand-500 shrink-0" aria-hidden="true" />
                Cliquez sur l'étoile d'un indicateur pour le retrouver ici.
              </p>
            )}
            <Section title="Volume et repères" items={ALL_ITEMS.filter(i => !i.def)} />
            {CATEGORY_ORDER.map(cat => (
              <Section key={cat} title={CATEGORY_LABELS[cat]} items={ALL_ITEMS.filter(i => i.def?.category === cat)} />
            ))}
          </>
        )}
      </div>

      {!isPremium && (
        <p className="flex items-center gap-2 px-4 py-2.5 border-t border-navy-700/10 text-xs text-slate-600">
          <Info className="w-3.5 h-3.5 text-brand-600 shrink-0" aria-hidden="true" />
          Les indicateurs marqués d'un cadenas sont réservés aux abonnés Premium. Volume, repères et outils BRVM sont gratuits.
        </p>
      )}
    </div>
  );
}
