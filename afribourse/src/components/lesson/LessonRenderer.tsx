// Rendu des leçons de l'Académie (blocs content_json), aux couleurs du logo.
//
// Les leçons ont été rédigées avec des emojis en tête de titre, des encadrés
// « intro : » suivis de lignes qui sont en fait une liste, des « Terme : définition »
// sans mise en gras… Ce rendu « lit » le contenu et en corrige la FORME à l'affichage,
// sans toucher au texte en base :
//   - emoji de tête retiré des titres (remplacé par une icône pour les encadrés) ;
//   - numérotation « 1.1 » des sections mise en avant ;
//   - « Terme : définition » / « Terme — définition » → terme en gras ;
//   - encadré « intro : » + lignes → paragraphe + liste à puces ;
//   - « 👉 conclusion » → flèche + texte en gras.
import React from 'react';
import {
    ArrowRight, BookMarked, Check, AlertCircle, Lightbulb, NotebookPen, Quote, Sparkles, Target,
    type LucideIcon,
} from 'lucide-react';
import type { ContentBlock } from '../../data/brvm2026News';
import { ChartById } from '../charts/SGBCICharts';
import InvestorProfileQuiz from '../InvestorProfileQuiz';
import SilentErrorBoundary from '../SilentErrorBoundary';

// ── Lecture « intelligente » du texte ─────────────────────────────────────────

// Emojis, drapeaux, sélecteurs de variante et espaces en tête de chaîne
const LEADING_EMOJI = /^(?:[\p{Extended_Pictographic}\p{Regional_Indicator}\u{FE0F}\u{200D}\u{20E3}]|\s)+/u;

/** Retire les emojis décoratifs en tête (« 🎯 Objectif » → « Objectif »). */
export function stripLeadingEmoji(html: string): string {
    return (html ?? '').replace(LEADING_EMOJI, '').trim();
}

/** « 1.2 Marché primaire… » → { num: '1.2', text: 'Marché primaire…' } */
function splitSectionNumber(text: string): { num: string | null; text: string } {
    const m = text.match(/^(\d+(?:\.\d+)*)\.?\s*[—–:-]?\s+(.+)$/s);
    return m ? { num: m[1], text: m[2] } : { num: null, text };
}

/** Met en gras le terme d'une ligne « Terme : définition » s'il ne l'est pas déjà. */
function emphasizeTerm(html: string): string {
    const s = (html ?? '').trim();
    if (!s || /^<(strong|b)\b/i.test(s)) return s;
    // « Terme : … » (deux-points français, terme court sans balise)
    // Un « terme » reste court : au plus 5 mots (sinon c'est une phrase, on n'y touche pas)
    const isTerm = (t: string) => t.trim().split(/\s+/).length <= 5 && !/\d\s*$/.test(t);
    const colon = s.match(/^([^:<>.!?]{2,48}?)\s*:\s+(.+)$/s);
    if (colon && isTerm(colon[1])) return `<strong>${colon[1].trim()}</strong> : ${colon[2]}`;
    // « Terme — … »
    const dash = s.match(/^([^—<>.!?]{2,60}?)\s+—\s+(.+)$/s);
    if (dash && isTerm(dash[1])) return `<strong>${dash[1].trim()}</strong> — ${dash[2]}`;
    return s;
}

/** « 👉 Texte » → texte marqué comme conclusion (flèche + gras). */
function splitPointer(html: string): { pointer: boolean; text: string } {
    const s = (html ?? '').trim();
    const m = s.match(/^(?:<strong>\s*)?👉\s*/u);
    if (!m) return { pointer: false, text: s };
    return { pointer: true, text: s.replace(/👉\s*/u, '') };
}

const Html = ({ as: Tag = 'span', html, className }: { as?: React.ElementType; html: string; className?: string }) =>
    <Tag className={className} dangerouslySetInnerHTML={{ __html: html }} />;

/** Paragraphe « 👉 … » rendu comme une conclusion. */
function Pointer({ html, className = '' }: { html: string; className?: string }) {
    return (
        <p className={`flex items-start gap-2.5 font-semibold text-navy-700 ${className}`}>
            <ArrowRight className="w-5 h-5 text-brand-600 shrink-0 mt-[3px]" aria-hidden="true" />
            <Html html={html} />
        </p>
    );
}

// ── Styles communs ────────────────────────────────────────────────────────────

const P = 'text-[17px] leading-[1.75] text-slate-700 [&_strong]:font-semibold [&_strong]:text-navy-700 [&_em]:text-slate-600 [&_a]:text-brand-700 [&_a]:underline [&_a]:underline-offset-2';
const LI = `${P} flex items-start gap-3`;

function Bullets({ items, tone = 'brand' }: { items: string[]; tone?: 'brand' | 'navy' }) {
    return (
        <ul className="space-y-2.5">
            {items.map((item, j) => {
                const { pointer, text } = splitPointer(item);
                return pointer ? <li key={j}><Pointer html={text} className="text-[17px] leading-[1.75]" /></li> : (
                    <li key={j} className={LI}>
                        <span className={`mt-[11px] h-1.5 w-1.5 shrink-0 rounded-full ${tone === 'brand' ? 'bg-brand-500' : 'bg-navy-700'}`} aria-hidden="true" />
                        <Html html={emphasizeTerm(text)} />
                    </li>
                );
            })}
        </ul>
    );
}

const CALLOUT: Record<'info' | 'warn' | 'ok' | 'note', { box: string; title: string; icon: LucideIcon }> = {
    info: { box: 'border-navy-700 bg-navy-50/60', title: 'text-navy-700', icon: Lightbulb },
    warn: { box: 'border-brand-500 bg-brand-50/70', title: 'text-brand-800', icon: AlertCircle },
    ok: { box: 'border-navy-700 bg-navy-50/60', title: 'text-navy-700', icon: Check },
    note: { box: 'border-slate-300 bg-slate-100/70', title: 'text-slate-600', icon: NotebookPen },
};

/** Icône d'encadré selon le titre (« À retenir », « Exemple »…) ou, à défaut, selon la variante. */
function calloutIcon(title: string, variant: keyof typeof CALLOUT): LucideIcon {
    const t = title.toLowerCase();
    if (t.includes('retenir') || t.includes('essentiel')) return BookMarked;
    if (t.includes('exemple') || t.includes('cas ')) return Sparkles;
    if (t.includes('objectif') || t.includes('étape')) return Target;
    if (t.includes('attention') || t.includes('piège') || t.includes('erreur')) return AlertCircle;
    return CALLOUT[variant].icon;
}

// ── Rendu ─────────────────────────────────────────────────────────────────────

interface Props {
    blocks: ContentBlock[];
    onModuleComplete?: () => void;
}

export default function LessonRenderer({ blocks, onModuleComplete }: Props) {
    return (
        <div className="lesson max-w-[72ch] space-y-6">
            {(blocks ?? []).filter(Boolean).map((block, i) => (
                <SilentErrorBoundary key={i} name={`Lesson:${block.type}`}>
                    <LessonBlock block={block} onModuleComplete={onModuleComplete} />
                </SilentErrorBoundary>
            ))}
        </div>
    );
}

function LessonBlock({ block, onModuleComplete }: { block: ContentBlock; onModuleComplete?: () => void }) {
    switch (block.type) {
        case 'section-title': {
            const { num, text } = splitSectionNumber(stripLeadingEmoji(block.text));
            return (
                <h2 className="!mt-16 first:!mt-0 pt-8 border-t border-navy-700/10 flex items-baseline gap-4 text-2xl md:text-[1.9rem] font-extrabold text-navy-700 leading-tight tracking-tight">
                    {num && <span className="font-mono text-xl md:text-2xl text-brand-600 tabular-nums shrink-0">{num}</span>}
                    <Html html={text} />
                </h2>
            );
        }

        case 'heading': {
            const html = stripLeadingEmoji(block.text);
            return block.level === 1
                ? <Html as="h2" html={html} className="!mt-12 text-2xl md:text-[1.75rem] font-extrabold text-navy-700 leading-tight tracking-tight" />
                : <Html as="h3" html={html} className="!mt-10 text-xl md:text-[1.35rem] font-bold text-navy-700 leading-snug" />;
        }

        case 'paragraph': {
            const { pointer, text } = splitPointer(block.text);
            if (pointer) return <Pointer html={text} className="text-[17px] leading-[1.75]" />;
            // Paragraphe court se terminant par « : » = annonce de liste → légèrement appuyé
            const lead = text.length < 120 && /:\s*(<\/\w+>)?\s*$/.test(text);
            return <Html as="p" html={text} className={`${P} ${lead ? 'font-medium text-navy-700' : ''}`} />;
        }

        case 'list':
            return <Bullets items={block.items} />;

        case 'ordered-list':
            return (
                <ol className="space-y-3.5">
                    {block.items.map((item, j) => (
                        <li key={j} className={LI}>
                            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-navy-700 text-[13px] font-bold text-white tabular-nums" aria-hidden="true">
                                {j + 1}
                            </span>
                            <Html html={emphasizeTerm(item)} className="pt-px" />
                        </li>
                    ))}
                </ol>
            );

        case 'objectives':
            return (
                <section className="py-6 border-y border-navy-700/10">
                    <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-brand-700 mb-3">
                        <Target className="w-4 h-4 text-brand-500" aria-hidden="true" />
                        <Html html={stripLeadingEmoji(block.title ?? 'Objectifs pédagogiques')} />
                    </p>
                    <Html as="p" html={block.subtitle ?? 'À la fin de ce module, vous serez capable :'} className="text-[17px] font-semibold text-navy-700 mb-4" />
                    <ul className="space-y-2.5">
                        {block.items.map((item, j) => (
                            <li key={j} className={LI}>
                                <Check className="w-5 h-5 text-brand-600 shrink-0 mt-[3px]" aria-hidden="true" />
                                <Html html={item} />
                            </li>
                        ))}
                    </ul>
                </section>
            );

        case 'callout': {
            const style = CALLOUT[block.variant] ?? CALLOUT.note;
            const title = stripLeadingEmoji(block.title);
            const Icon = calloutIcon(title, block.variant);
            const paras = (block.paragraphs ?? []).filter(p => p && p.trim());
            // « La BRVM permet : » + lignes courtes = une liste mal formée → on la reconstruit
            const asList = paras.length >= 3 && /:\s*(<\/\w+>)?\s*$/.test(paras[0]) && paras.slice(1).every(p => p.length < 260);
            return (
                <aside className={`border-l-4 rounded-r-xl px-5 py-4 ${style.box}`}>
                    <p className={`flex items-center gap-2 text-sm font-bold uppercase tracking-wide mb-2 ${style.title}`}>
                        <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <Html html={title} />
                    </p>
                    <div className="space-y-2.5">
                        {asList ? (
                            <>
                                <Html as="p" html={paras[0]} className={`${P} font-medium`} />
                                <Bullets items={paras.slice(1)} tone="navy" />
                            </>
                        ) : paras.map((p, j) => {
                            const { pointer, text } = splitPointer(p);
                            return pointer
                                ? <Pointer key={j} html={text} className="text-[17px] leading-[1.75]" />
                                : <Html key={j} as="p" html={text} className={P} />;
                        })}
                    </div>
                </aside>
            );
        }

        case 'analogy':
            return (
                <aside className="border-l-4 border-brand-500 bg-brand-50/60 rounded-r-xl px-5 py-4">
                    <p className="flex items-center gap-2 text-sm font-bold uppercase tracking-wide text-brand-800 mb-2">
                        <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <Html html={stripLeadingEmoji(block.title)} />
                    </p>
                    {block.intro && <Html as="p" html={block.intro} className={`${P} font-medium mb-2.5`} />}
                    <Bullets items={block.items} />
                    {block.conclusion && (
                        <div className="mt-4 pt-3 border-t border-brand-200">
                            <Pointer html={splitPointer(block.conclusion).text} className="text-[17px] leading-[1.75]" />
                        </div>
                    )}
                </aside>
            );

        case 'highlight':
            return <Html html={block.text} className={`block border-l-4 border-brand-500 bg-brand-50/60 rounded-r-xl px-5 py-4 ${P}`} />;

        case 'pull-quote':
            return (
                <figure className="my-2 flex gap-4">
                    <Quote className="w-7 h-7 text-brand-500 shrink-0" aria-hidden="true" />
                    <Html as="blockquote" html={block.text} className="text-xl md:text-[1.4rem] font-semibold italic text-navy-700 leading-snug" />
                </figure>
            );

        case 'table':
            return (
                <figure className="overflow-x-auto -mx-1 px-1">
                    {block.caption && <figcaption className="text-sm font-semibold text-slate-500 mb-2">{block.caption}</figcaption>}
                    <table className="w-full text-[15px] leading-relaxed border-collapse">
                        {block.headers && (
                            <thead>
                                <tr className="border-b-2 border-navy-700">
                                    {block.headers.map((h, j) => (
                                        <th key={j} scope="col" className="text-left px-3 py-2.5 text-xs font-bold uppercase tracking-wide text-navy-700 whitespace-nowrap">{h}</th>
                                    ))}
                                </tr>
                            </thead>
                        )}
                        <tbody>
                            {block.rows.map((row, j) => (
                                <tr key={j} className="border-b border-navy-700/10 align-top">
                                    {row.map((cell, k) => (
                                        <Html key={k} as="td" html={cell}
                                            className={`px-3 py-3 ${k === 0 ? 'font-semibold text-navy-700' : 'text-slate-700'} [&_strong]:text-navy-700`} />
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </figure>
            );

        case 'glossary':
            return (
                <section className="!mt-14 pt-8 border-t border-navy-700/10">
                    <h2 className="flex items-center gap-2 text-xl font-extrabold text-navy-700 mb-4">
                        <BookMarked className="w-5 h-5 text-brand-600" aria-hidden="true" /> Les termes à maîtriser
                    </h2>
                    <dl className="divide-y divide-navy-700/10 border-y border-navy-700/10">
                        {block.items.map((item, j) => (
                            <div key={j} className="py-3 sm:grid sm:grid-cols-[minmax(0,14rem)_1fr] sm:gap-6">
                                <Html as="dt" html={item.term} className="font-bold text-navy-700" />
                                <Html as="dd" html={item.definition} className="text-[16px] leading-relaxed text-slate-600 mt-0.5 sm:mt-0" />
                            </div>
                        ))}
                    </dl>
                </section>
            );

        case 'image':
            return (
                <figure>
                    <img src={block.src} alt={block.caption ?? ''} className="w-full h-auto rounded-xl" loading="lazy" />
                    {block.caption && <figcaption className="mt-2 text-sm text-slate-500 text-center">{block.caption}</figcaption>}
                </figure>
            );

        case 'key-stats':
            return (
                <dl className={`grid gap-6 py-5 border-y border-navy-700/10 ${block.items.length <= 2 ? 'grid-cols-2' : block.items.length === 3 ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-4'}`}>
                    {block.items.map((item, j) => (
                        <div key={j}>
                            <dd className="text-2xl md:text-3xl font-extrabold text-navy-700 tabular-nums">{item.value}</dd>
                            <dt className="text-sm text-slate-500 mt-0.5">{item.label}</dt>
                        </div>
                    ))}
                </dl>
            );

        case 'verdict':
            return (
                <section className="rounded-xl bg-navy-700 px-6 py-5 space-y-3 text-white">
                    <Html as="p" html={stripLeadingEmoji(block.title)} className="text-xs font-bold uppercase tracking-[0.16em] text-brand-400" />
                    {block.items.map((item, j) => (
                        <div key={j}>
                            <Html as="p" html={item.label} className="text-xs font-semibold uppercase tracking-wide text-navy-200" />
                            <Html as="p" html={item.text} className="text-[16px] leading-snug" />
                        </div>
                    ))}
                </section>
            );

        case 'disclaimer':
            return <Html as="p" html={block.text} className="text-sm italic text-slate-500 border-l-2 border-slate-300 pl-4" />;

        case 'chart':
            return <ChartById chartId={block.chartId} />;

        case 'profile-quiz':
            return (
                <section data-profile-quiz className="py-6 border-y border-navy-700/10">
                    <p className="text-xs font-bold uppercase tracking-[0.16em] text-brand-700 mb-1">Exercice pratique</p>
                    <p className="text-xl font-extrabold text-navy-700 mb-5">Découvrez votre profil investisseur</p>
                    <InvestorProfileQuiz onComplete={onModuleComplete} />
                </section>
            );

        default:
            return null;
    }
}
