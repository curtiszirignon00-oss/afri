// src/components/profile/PostComposer.tsx
import { useState } from 'react';
import { Send, TrendingUp, X, Loader2, Hash } from 'lucide-react';
import { useCreatePost } from '../../hooks/useSocial';
import type { CreatePostData } from '../../hooks/useSocial';
import { useAuth } from '../../contexts/AuthContext';
import toast from 'react-hot-toast';

const TYPES: { value: CreatePostData['type']; label: string }[] = [
    { value: 'OPINION', label: 'Opinion' },
    { value: 'ANALYSIS', label: 'Analyse' },
    { value: 'QUESTION', label: 'Question' },
    { value: 'TRANSACTION', label: 'Transaction' },
];

const FIELD = 'w-full px-3.5 py-2.5 text-sm text-navy-700 placeholder:text-slate-400 bg-white border border-navy-700/15 rounded-lg focus:outline-none focus:ring-2 focus:ring-brand-500 focus:border-transparent';

/** Éditeur de publication sans carte, posé dans la page (charte AfriBourse). */
export default function PostComposer() {
    const { userProfile } = useAuth();
    const [isExpanded, setIsExpanded] = useState(false);
    const [content, setContent] = useState('');
    const [title, setTitle] = useState('');
    const [type, setType] = useState<CreatePostData['type']>('OPINION');
    const [stockSymbol, setStockSymbol] = useState('');
    const [tags, setTags] = useState<string[]>([]);
    const [tagInput, setTagInput] = useState('');

    const { mutate: createPost, isPending } = useCreatePost();

    const reset = () => {
        setContent('');
        setTitle('');
        setStockSymbol('');
        setTags([]);
        setTagInput('');
        setIsExpanded(false);
    };

    const handleSubmit = () => {
        if (!content.trim()) {
            toast.error('Le contenu ne peut pas être vide');
            return;
        }

        const postData: CreatePostData = {
            type,
            content: content.trim(),
            title: title.trim() || undefined,
            stock_symbol: stockSymbol.trim() || undefined,
            tags: tags.length > 0 ? tags : undefined,
            visibility: 'PUBLIC',
        };

        createPost(postData, {
            onSuccess: () => {
                toast.success('Post publié !');
                reset();
            },
            onError: (error: any) => {
                toast.error(error.response?.data?.error || 'Erreur lors de la publication');
            },
        });
    };

    const addTag = () => {
        const t = tagInput.trim().replace(/^#/, '');
        if (t && !tags.includes(t)) {
            setTags([...tags, t]);
        }
        setTagInput('');
    };

    const initials = `${userProfile?.name?.[0]?.toUpperCase() ?? ''}${userProfile?.lastname?.[0]?.toUpperCase() ?? ''}`;

    return (
        <div className="flex items-start gap-3">
            <div className="w-11 h-11 rounded-full bg-navy-700 flex items-center justify-center text-white font-bold text-sm flex-shrink-0" aria-hidden="true">
                {initials}
            </div>

            <div className="flex-1 min-w-0">
                {!isExpanded ? (
                    <button
                        onClick={() => setIsExpanded(true)}
                        className="w-full text-left px-4 py-3 rounded-full border border-navy-700/15 text-sm text-slate-500 hover:border-brand-500 hover:text-navy-700 transition-colors"
                    >
                        Partagez votre analyse ou votre opinion…
                    </button>
                ) : (
                    <div className="space-y-3">
                        {/* Type */}
                        <div className="flex gap-1.5 flex-wrap" role="radiogroup" aria-label="Type de publication">
                            {TYPES.map((t) => (
                                <button
                                    key={t.value}
                                    role="radio"
                                    aria-checked={type === t.value}
                                    onClick={() => setType(t.value)}
                                    className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-colors ${type === t.value
                                        ? 'bg-navy-700 text-white'
                                        : 'border border-navy-700/15 text-navy-700 hover:border-brand-500'
                                        }`}
                                >
                                    {t.label}
                                </button>
                            ))}
                        </div>

                        <input
                            type="text"
                            placeholder="Titre (optionnel)"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            className={`${FIELD} font-semibold`}
                        />

                        <textarea
                            placeholder="Partagez vos réflexions…"
                            value={content}
                            onChange={(e) => setContent(e.target.value)}
                            rows={4}
                            autoFocus
                            className={`${FIELD} resize-none leading-relaxed`}
                        />

                        <div className="grid sm:grid-cols-2 gap-3">
                            <label className="relative block">
                                <span className="sr-only">Symbole boursier</span>
                                <TrendingUp className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                                <input
                                    type="text"
                                    placeholder="Symbole (ex : SNTS)"
                                    value={stockSymbol}
                                    onChange={(e) => setStockSymbol(e.target.value.toUpperCase())}
                                    maxLength={10}
                                    className={`${FIELD} pl-9 font-mono`}
                                />
                            </label>
                            <label className="relative block">
                                <span className="sr-only">Ajouter un tag</span>
                                <Hash className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
                                <input
                                    type="text"
                                    placeholder="Tag puis Entrée"
                                    value={tagInput}
                                    onChange={(e) => setTagInput(e.target.value)}
                                    onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addTag())}
                                    onBlur={() => tagInput.trim() && addTag()}
                                    className={`${FIELD} pl-9`}
                                />
                            </label>
                        </div>

                        {tags.length > 0 && (
                            <div className="flex flex-wrap gap-1.5">
                                {tags.map((tag) => (
                                    <span key={tag} className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-navy-700/[0.06] text-navy-700 text-xs font-medium">
                                        #{tag}
                                        <button onClick={() => setTags(tags.filter(t => t !== tag))} aria-label={`Retirer ${tag}`} className="hover:text-brand-700">
                                            <X className="w-3 h-3" />
                                        </button>
                                    </span>
                                ))}
                            </div>
                        )}

                        <div className="flex items-center justify-end gap-2 pt-1">
                            <button
                                onClick={reset}
                                className="px-4 py-2 text-sm font-semibold text-slate-500 hover:text-navy-700 rounded-lg"
                            >
                                Annuler
                            </button>
                            <button
                                onClick={handleSubmit}
                                disabled={isPending || !content.trim()}
                                className="px-5 py-2 text-sm font-bold bg-brand-500 text-navy-900 rounded-lg hover:bg-brand-600 hover:text-white disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2 transition-colors"
                            >
                                {isPending ? (
                                    <>
                                        <Loader2 className="w-4 h-4 animate-spin" />
                                        Publication…
                                    </>
                                ) : (
                                    <>
                                        <Send className="w-4 h-4" />
                                        Publier
                                    </>
                                )}
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
