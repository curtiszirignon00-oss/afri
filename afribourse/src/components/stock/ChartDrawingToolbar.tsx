import { useState, useEffect, useRef, type ComponentType, type RefObject } from 'react';
import {
  MousePointer2,
  TrendingUp,
  ArrowUpRight,
  ArrowLeftRight,
  MoveRight,
  Minus,
  SeparatorVertical,
  Layers,
  BarChart2,
  Square,
  Circle,
  Highlighter,
  Type,
  Trash2,
  Eraser,
  Ruler,
  Crosshair,
  MessageSquare,
  Triangle,
  Paintbrush,
  Spline,
  Undo2,
  Repeat,
  List,
  X,
  BarChart3,
  Waypoints,
  Columns3,
  Radius,
  GitFork,
  LineChart,
  Fan,
  Target,
  ArrowBigUp,
  ArrowBigDown,
  MoveUpRight,
  ChevronRight,
} from 'lucide-react';
import { getToolLabel } from '../../utils/drawingTools';
import type { DrawingInfo } from '../../hooks/useStockChart';

interface DrawingTool {
  type: string;
  icon: ComponentType<{ className?: string }>;
  label: string;
  /** Précision affichée sous le libellé dans le menu */
  hint?: string;
}

interface ToolFamily {
  id: string;
  label: string;
  tools: DrawingTool[];
}

interface ChartDrawingToolbarProps {
  onToolSelect: (toolType: string) => void;
  onDeleteSelected: () => void;
  onClearAll: () => void;
  onUndo: () => void;
  canUndo: boolean;
  drawings: DrawingInfo[];
  onRemoveDrawing: (id: string) => void;
  continuousMode: boolean;
  onToggleContinuous: () => void;
  activeTool?: string | null;
  theme?: 'light' | 'dark';
  /** Zone dans laquelle la barre est affichée (conteneur du graphique) */
  boundsRef: RefObject<HTMLElement | null>;
}

/** Outils rangés par famille, comme sur les plateformes de trading : un bouton par famille */
const FAMILIES: ToolFamily[] = [
  {
    id: 'lines',
    label: 'Lignes',
    tools: [
      { type: 'TrendLine',      icon: TrendingUp,        label: 'Droite de tendance' },
      { type: 'Ray',            icon: ArrowUpRight,      label: 'Rayon' },
      { type: 'ExtendedLine',   icon: ArrowLeftRight,    label: 'Ligne étendue' },
      { type: 'HorizontalLine', icon: Minus,             label: 'Ligne horizontale', hint: 'Support / résistance' },
      { type: 'HorizontalRay',  icon: MoveRight,         label: 'Rayon horizontal' },
      { type: 'VerticalLine',   icon: SeparatorVertical, label: 'Ligne verticale' },
      { type: 'CrossLine',      icon: Crosshair,         label: 'Réticule de prix' },
    ],
  },
  {
    id: 'channels',
    label: 'Canaux et fourchettes',
    tools: [
      { type: 'ParallelChannel',   icon: Layers,    label: 'Canal parallèle', hint: '3 clics' },
      { type: 'RegressionChannel', icon: LineChart, label: 'Canal de régression', hint: 'Tendance des clôtures ± 2 écarts-types' },
      { type: 'Pitchfork',         icon: GitFork,   label: 'Fourchette d\'Andrews', hint: 'Pivot puis deux extrémités' },
    ],
  },
  {
    id: 'fib',
    label: 'Fibonacci et Gann',
    tools: [
      { type: 'FibRetracement', icon: BarChart2, label: 'Retracement de Fibonacci', hint: 'Niveaux réglables' },
      { type: 'FibExtension',   icon: BarChart3, label: 'Extension de Fibonacci', hint: 'Projection au-delà du mouvement' },
      { type: 'FibFan',         icon: Waypoints, label: 'Éventail de Fibonacci' },
      { type: 'FibTimeZones',   icon: Columns3,  label: 'Zones temporelles de Fibonacci' },
      { type: 'FibArcs',        icon: Radius,    label: 'Arcs de Fibonacci' },
      { type: 'GannFan',        icon: Fan,       label: 'Éventail de Gann', hint: 'Pentes 1×8 à 8×1' },
    ],
  },
  {
    id: 'shapes',
    label: 'Formes et dessin libre',
    tools: [
      { type: 'Rectangle',   icon: Square,      label: 'Rectangle' },
      { type: 'Circle',      icon: Circle,      label: 'Cercle', hint: 'Centre puis rayon' },
      { type: 'Triangle',    icon: Triangle,    label: 'Triangle' },
      { type: 'Path',        icon: Spline,      label: 'Chemin multi-points' },
      { type: 'Brush',       icon: Paintbrush,  label: 'Pinceau libre' },
      { type: 'Highlighter', icon: Highlighter, label: 'Surligneur' },
    ],
  },
  {
    id: 'measure',
    label: 'Mesure et prévision',
    tools: [
      { type: 'PriceRange', icon: Ruler,  label: 'Mesure (prix et durée)', hint: 'Variation, % et nombre de séances' },
      { type: 'Position',   icon: Target, label: 'Position (objectif / stop)', hint: 'Entrée, objectif, stop : ratio risque/rendement' },
    ],
  },
  {
    id: 'notes',
    label: 'Annotations et flèches',
    tools: [
      { type: 'Arrow',         icon: MoveUpRight,   label: 'Flèche' },
      { type: 'ArrowMarkUp',   icon: ArrowBigUp,    label: 'Marque haussière ▲' },
      { type: 'ArrowMarkDown', icon: ArrowBigDown,  label: 'Marque baissière ▼' },
      { type: 'Text',          icon: Type,          label: 'Texte' },
      { type: 'Callout',       icon: MessageSquare, label: 'Bulle de texte' },
    ],
  },
];

const FAMILY_TOOLS_KEY = 'afribourse:drawings:family-tools';

/** Dernier outil utilisé dans chaque famille (affiché sur le bouton de la famille) */
function loadFamilyChoices(): Record<string, string> {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(FAMILY_TOOLS_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveFamilyChoices(choices: Record<string, string>) {
  try { window.localStorage.setItem(FAMILY_TOOLS_KEY, JSON.stringify(choices)); } catch { /* stockage indisponible */ }
}

export default function ChartDrawingToolbar({
  onToolSelect,
  onDeleteSelected,
  onClearAll,
  onUndo,
  canUndo,
  drawings,
  onRemoveDrawing,
  continuousMode,
  onToggleContinuous,
  activeTool,
  theme = 'light',
  boundsRef,
}: ChartDrawingToolbarProps) {
  const isDark = theme === 'dark';
  const [showList, setShowList] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  /** Famille dont le menu est ouvert */
  const [openFamily, setOpenFamily] = useState<string | null>(null);
  const [familyChoice, setFamilyChoice] = useState<Record<string, string>>(loadFamilyChoices);
  const rootRef = useRef<HTMLDivElement>(null);
  /** Position verticale du menu ouvert : aligné sur le bouton de sa famille */
  const [menuTop, setMenuTop] = useState(0);

  // ── Hauteur disponible : les boutons défilent si la zone du graphique est trop courte ──
  const [boundsHeight, setBoundsHeight] = useState(0);
  useEffect(() => {
    const bounds = boundsRef.current;
    if (!bounds) return;
    const measure = () => setBoundsHeight(bounds.getBoundingClientRect().height);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(bounds);
    return () => observer.disconnect();
  }, [boundsRef]);
  const toolsMaxHeight = boundsHeight > 0 ? Math.max(160, boundsHeight - 12) : undefined;

  // Fermer le menu d'une famille au clic extérieur ou avec Échap
  useEffect(() => {
    if (!openFamily) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpenFamily(null);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpenFamily(null); };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [openFamily]);

  const bgClass    = isDark ? 'bg-navy-900 border-slate-600' : 'bg-white border-navy-700/10';
  const btnClass   = isDark
    ? 'text-slate-400 hover:bg-slate-700 hover:text-slate-100'
    : 'text-slate-500 hover:bg-navy-700/[0.05] hover:text-navy-700';
  const activeClass = isDark ? 'bg-navy-800 text-brand-400' : 'bg-navy-50 text-navy-700';
  const divClass   = isDark ? 'bg-slate-600' : 'bg-slate-200';
  const textClass  = isDark ? 'text-slate-100' : 'text-navy-900';
  const mutedClass = isDark ? 'text-slate-400' : 'text-slate-500';
  const menuItemHover = isDark ? 'hover:bg-slate-700' : 'hover:bg-navy-700/[0.05]';

  const currentToolOf = (family: ToolFamily): DrawingTool =>
    family.tools.find(t => t.type === familyChoice[family.id]) ?? family.tools[0];

  const chooseTool = (family: ToolFamily, tool: DrawingTool) => {
    const next = { ...familyChoice, [family.id]: tool.type };
    setFamilyChoice(next);
    saveFamilyChoices(next);
    setOpenFamily(null);
    setShowList(false);
    onToolSelect(tool.type);
  };

  const isCursorActive = !activeTool || activeTool === 'cursor';

  const handleClearAll = () => {
    onClearAll();
    setConfirmClear(false);
    setShowList(false);
  };

  /** Ouvre / ferme le menu d'une famille, aligné sur son bouton */
  const toggleFamily = (familyId: string, anchor: HTMLElement) => {
    if (openFamily === familyId) { setOpenFamily(null); return; }
    const root = rootRef.current?.getBoundingClientRect();
    const box = anchor.getBoundingClientRect();
    setMenuTop(root ? box.top - root.top : 0);
    setOpenFamily(familyId);
    setShowList(false);
  };

  const FamilyButton = ({ family }: { family: ToolFamily }) => {
    const current = currentToolOf(family);
    const Icon = current.icon;
    const familyActive = family.tools.some(t => t.type === activeTool);
    const isOpen = openFamily === family.id;
    return (
      <div className="relative">
        {/* Clic : arme l'outil affiché. Le chevron (ou le clic droit) ouvre la liste de la famille. */}
        <button
          type="button"
          onClick={() => {
            setOpenFamily(null);
            setShowList(false);
            onToolSelect(current.type);
          }}
          onContextMenu={(e) => { e.preventDefault(); toggleFamily(family.id, e.currentTarget); }}
          title={`${current.label} — ${family.label}`}
          aria-label={current.label}
          aria-pressed={familyActive}
          className={`w-8 h-8 flex items-center justify-center rounded transition-colors ${
            familyActive || isOpen ? activeClass : btnClass
          }`}
        >
          <Icon className="w-[15px] h-[15px]" />
        </button>
        <button
          type="button"
          onClick={(e) => toggleFamily(family.id, e.currentTarget.parentElement ?? e.currentTarget)}
          title={`Autres outils : ${family.label}`}
          aria-label={`Ouvrir la famille ${family.label}`}
          aria-expanded={isOpen}
          aria-haspopup="menu"
          className={`absolute -right-1 bottom-0 w-3.5 h-4 flex items-end justify-end rounded-sm ${
            isOpen ? (isDark ? 'text-brand-400' : 'text-navy-700') : mutedClass
          } hover:text-brand-500`}
        >
          <ChevronRight className="w-2.5 h-2.5" strokeWidth={3} />
        </button>
      </div>
    );
  };

  const openedFamily = FAMILIES.find(f => f.id === openFamily) ?? null;
  // Le menu reste dans la zone du graphique : estimation de sa hauteur (en-tête + lignes)
  const menuEstimate = openedFamily ? 40 + openedFamily.tools.length * 46 : 0;
  const clampedMenuTop = boundsHeight > 0 ? Math.max(0, Math.min(menuTop, boundsHeight - menuEstimate)) : menuTop;

  return (
    <div ref={rootRef} className="relative z-10 w-10 flex-shrink-0" role="toolbar" aria-label="Outils de dessin" aria-orientation="vertical">
      <div className={`rounded-xl border ${bgClass}`} style={{ width: '40px' }}>
        <div
          className="flex flex-col items-center gap-0.5 px-1 py-1"
          style={{ maxHeight: toolsMaxHeight, overflowY: 'auto', scrollbarWidth: 'none' }}
        >
          {/* Curseur / sélection */}
          <button
            type="button"
            onClick={() => { setOpenFamily(null); onToolSelect('cursor'); }}
            title="Sélectionner (curseur) — Échap"
            aria-label="Curseur"
            className={`w-8 h-8 flex items-center justify-center rounded transition-colors ${
              isCursorActive ? activeClass : btnClass
            }`}
          >
            <MousePointer2 className="w-[15px] h-[15px]" />
          </button>

          <div className={`w-5 h-px ${divClass} my-0.5`} />

          {FAMILIES.map(f => <FamilyButton key={f.id} family={f} />)}

          <div className={`w-5 h-px ${divClass} my-0.5`} />

          {/* Mode continu : garde l'outil actif après chaque tracé */}
          <button
            type="button"
            onClick={onToggleContinuous}
            title={continuousMode
              ? 'Mode continu actif : l\'outil reste armé après chaque tracé'
              : 'Mode continu : garder l\'outil armé après chaque tracé'}
            aria-pressed={continuousMode}
            className={`w-8 h-8 flex items-center justify-center rounded transition-colors ${
              continuousMode ? activeClass : btnClass
            }`}
          >
            <Repeat className="w-[15px] h-[15px]" />
          </button>

          {/* Annuler */}
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="Annuler (Ctrl+Z)"
            aria-label="Annuler"
            className={`w-8 h-8 flex items-center justify-center rounded transition-colors ${btnClass} disabled:opacity-30 disabled:hover:bg-transparent`}
          >
            <Undo2 className="w-[15px] h-[15px]" />
          </button>

          {/* Liste des tracés */}
          <button
            type="button"
            onClick={() => { setShowList(v => !v); setConfirmClear(false); setOpenFamily(null); }}
            title="Gérer les tracés"
            aria-label="Gérer les tracés"
            className={`relative w-8 h-8 flex items-center justify-center rounded transition-colors ${
              showList ? activeClass : btnClass
            }`}
          >
            <List className="w-[15px] h-[15px]" />
            {drawings.length > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-[3px] flex items-center justify-center rounded-full bg-navy-700 text-white text-[9px] font-semibold leading-none">
                {drawings.length}
              </span>
            )}
          </button>

          <div className={`w-5 h-px ${divClass} my-0.5`} />

          <button
            type="button"
            onClick={onDeleteSelected}
            title="Supprimer la sélection (Suppr)"
            aria-label="Supprimer la sélection"
            className={`w-8 h-8 flex items-center justify-center rounded transition-colors ${btnClass}`}
          >
            <Trash2 className="w-[15px] h-[15px]" />
          </button>
          <button
            type="button"
            onClick={() => { setConfirmClear(true); setShowList(true); setOpenFamily(null); }}
            disabled={drawings.length === 0}
            title="Effacer tous les tracés"
            aria-label="Effacer tous les tracés"
            className={`w-8 h-8 flex items-center justify-center rounded transition-colors ${btnClass} hover:!text-red-500 disabled:opacity-30 disabled:hover:bg-transparent`}
          >
            <Eraser className="w-[15px] h-[15px]" />
          </button>
        </div>
      </div>

      {/* Menu d'une famille d'outils */}
      {openedFamily && (
        <div
          role="menu"
          aria-label={openedFamily.label}
          className={`absolute left-full ml-1.5 w-64 rounded-lg border shadow-lg ${bgClass} overflow-hidden`}
          style={{ top: clampedMenuTop }}
        >
          <p className={`px-3 pt-2.5 pb-1.5 text-[11px] font-bold uppercase tracking-wider ${isDark ? 'text-brand-400' : 'text-brand-700'}`}>
            {openedFamily.label}
          </p>
          <ul className="pb-1.5">
            {openedFamily.tools.map(tool => {
              const Icon = tool.icon;
              const isActive = activeTool === tool.type;
              return (
                <li key={tool.type}>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => chooseTool(openedFamily, tool)}
                    className={`w-full flex items-start gap-2.5 px-3 py-2 text-left transition-colors ${
                      isActive ? activeClass : menuItemHover
                    }`}
                  >
                    <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${isActive ? '' : mutedClass}`} />
                    <span className="min-w-0">
                      <span className={`block text-xs font-semibold ${textClass}`}>{tool.label}</span>
                      {tool.hint && <span className={`block text-[11px] leading-snug ${mutedClass}`}>{tool.hint}</span>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Panneau de gestion des tracés */}
      {showList && (
        <div className={`absolute left-full top-0 ml-1.5 w-56 rounded-lg border shadow-lg ${bgClass} overflow-hidden`}>
          <div className={`flex items-center justify-between px-3 py-2 border-b ${isDark ? 'border-slate-600' : 'border-slate-200'}`}>
            <span className={`text-xs font-semibold ${textClass}`}>
              Tracés ({drawings.length})
            </span>
            <button
              type="button"
              onClick={() => { setShowList(false); setConfirmClear(false); }}
              className={`p-0.5 rounded ${btnClass}`}
              title="Fermer"
              aria-label="Fermer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {drawings.length === 0 ? (
            <p className={`px-3 py-4 text-xs ${mutedClass}`}>
              Aucun tracé. Choisissez un outil, puis cliquez sur le graphique.
            </p>
          ) : (
            <>
              <ul className="max-h-56 overflow-y-auto py-1">
                {drawings.map((d, i) => (
                  <li
                    key={d.id}
                    className={`flex items-center justify-between gap-2 px-3 py-1.5 ${
                      isDark ? 'hover:bg-slate-700' : 'hover:bg-slate-50'
                    }`}
                  >
                    <span className={`text-xs truncate ${textClass}`}>
                      <span className={mutedClass}>{i + 1}.</span> {getToolLabel(d.toolType)}
                      {d.pane === 'osc' && <span className={mutedClass}> · indicateurs</span>}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRemoveDrawing(d.id)}
                      title="Supprimer ce tracé"
                      aria-label="Supprimer ce tracé"
                      className={`p-1 rounded flex-shrink-0 ${mutedClass} hover:text-red-500 ${
                        isDark ? 'hover:bg-slate-600' : 'hover:bg-slate-200'
                      }`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </li>
                ))}
              </ul>

              <div className={`px-3 py-2 border-t ${isDark ? 'border-slate-600' : 'border-slate-200'}`}>
                {confirmClear ? (
                  <div className="space-y-1.5">
                    <p className={`text-xs ${textClass}`}>Effacer les {drawings.length} tracés ?</p>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        onClick={handleClearAll}
                        className="flex-1 px-2 py-1 text-xs font-medium rounded bg-red-600 text-white hover:bg-red-700 transition-colors"
                      >
                        Effacer
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClear(false)}
                        className={`flex-1 px-2 py-1 text-xs rounded ${btnClass} ${isDark ? 'bg-slate-700' : 'bg-slate-100'}`}
                      >
                        Annuler
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClear(true)}
                    className={`w-full px-2 py-1 text-xs rounded ${mutedClass} hover:text-red-500 ${
                      isDark ? 'hover:bg-slate-700' : 'hover:bg-slate-100'
                    } transition-colors`}
                  >
                    Tout effacer
                  </button>
                )}
              </div>
            </>
          )}

          <p className={`px-3 py-2 text-[10px] leading-relaxed border-t ${mutedClass} ${isDark ? 'border-slate-600' : 'border-slate-200'}`}>
            Double-cliquez un tracé pour changer sa couleur.
          </p>
        </div>
      )}
    </div>
  );
}
