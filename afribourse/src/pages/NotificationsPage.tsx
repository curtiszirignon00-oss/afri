// src/pages/NotificationsPage.tsx
import { useState } from 'react';
import {
    Bell, Check, CheckCheck, Heart, MessageCircle, UserPlus, TrendingUp, Award, Star, AlertTriangle,
    ChevronLeft, ChevronRight, Users, UserCheck, UserX, Mail, Info, Loader2, Newspaper,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import {
    useNotifications,
    useMarkNotificationAsRead,
    useMarkAllNotificationsAsRead,
    type Notification
} from '../hooks/useNotifications';
import { internalPath } from '../lib/planComparison';

/** Icône + rubrique par type (charte : pastille bleu marine, icône orange). */
const TYPE_META: Record<string, { icon: typeof Bell; label: string }> = {
    NEW_POST: { icon: TrendingUp, label: 'Publication' },
    NEW_FOLLOWER: { icon: UserPlus, label: 'Abonné' },
    POST_LIKE: { icon: Heart, label: "J'aime" },
    POST_COMMENT: { icon: MessageCircle, label: 'Commentaire' },
    COMMENT_REPLY: { icon: MessageCircle, label: 'Réponse' },
    MENTION: { icon: Star, label: 'Mention' },
    ACHIEVEMENT: { icon: Award, label: 'Badge' },
    LEVEL_UP: { icon: Award, label: 'Niveau' },
    PRICE_ALERT: { icon: AlertTriangle, label: 'Alerte de prix' },
    COMMUNITY_INVITE: { icon: Mail, label: 'Invitation' },
    COMMUNITY_JOIN: { icon: Users, label: 'Communauté' },
    COMMUNITY_POST: { icon: MessageCircle, label: 'Communauté' },
    JOIN_REQUEST: { icon: UserPlus, label: "Demande d'adhésion" },
    JOIN_APPROVED: { icon: UserCheck, label: 'Adhésion acceptée' },
    JOIN_REJECTED: { icon: UserX, label: 'Adhésion refusée' },
    SYSTEM: { icon: Info, label: 'AfriBourse' },
    CERTIFICATE: { icon: Award, label: 'Certificat' },
};

function formatTimeAgo(dateString: string): string {
    const date = new Date(dateString);
    const diffInSeconds = Math.floor((Date.now() - date.getTime()) / 1000);
    if (diffInSeconds < 60) return "À l'instant";
    if (diffInSeconds < 3600) return `Il y a ${Math.floor(diffInSeconds / 60)} min`;
    if (diffInSeconds < 86400) return `Il y a ${Math.floor(diffInSeconds / 3600)} h`;
    if (diffInSeconds < 604800) return `Il y a ${Math.floor(diffInSeconds / 86400)} j`;
    return date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

/** Regroupement par période : Aujourd'hui, Hier, Cette semaine, Plus ancien. */
function dayGroup(dateString: string): string {
    const d = new Date(dateString);
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const diffDays = Math.floor((start.getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 86400000);
    if (diffDays <= 0) return "Aujourd'hui";
    if (diffDays === 1) return 'Hier';
    if (diffDays < 7) return 'Cette semaine';
    return 'Plus ancien';
}

function pageNumbers(current: number, total: number): (number | '…')[] {
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    const out: (number | '…')[] = [1];
    const from = Math.max(2, current - 1);
    const to = Math.min(total - 1, current + 1);
    if (from > 2) out.push('…');
    for (let n = from; n <= to; n++) out.push(n);
    if (to < total - 1) out.push('…');
    out.push(total);
    return out;
}

/** Destination d'une notification (null = rien à ouvrir). */
function targetOf(n: Notification): string | null {
    const meta = n.metadata;
    switch (n.type) {
        case 'NEW_FOLLOWER':
            return n.actor_id ? `/profile/${n.actor_id}` : null;
        case 'ACHIEVEMENT':
        case 'LEVEL_UP':
            return '/achievements';
        case 'PRICE_ALERT': {
            const s = meta?.stockSymbol || meta?.symbol;
            return s ? `/stock/${s}` : null;
        }
        case 'POST_LIKE':
        case 'POST_COMMENT':
        case 'COMMENT_REPLY':
        case 'MENTION':
        case 'NEW_POST':
            if (n.post_id) return `/community?postId=${n.post_id}`;
            return meta?.communitySlug ? `/communities/${meta.communitySlug}` : null;
        case 'COMMUNITY_POST':
            if (n.post_id) return `/communities/post/${n.post_id}`;
            return meta?.communitySlug ? `/communities/${meta.communitySlug}` : null;
        case 'COMMUNITY_INVITE':
        case 'COMMUNITY_JOIN':
        case 'JOIN_REQUEST':
        case 'JOIN_APPROVED':
        case 'JOIN_REJECTED':
            if (meta?.communitySlug) return `/communities/${meta.communitySlug}`;
            return meta?.communityId ? `/communities/${meta.communityId}` : null;
        case 'CERTIFICATE':
            return meta?.certificateId ? `/certificat/${meta.certificateId}` : null;
        case 'SYSTEM':
            return meta?.articleSlug ? `/news/${meta.articleSlug}` : internalPath(meta?.url) ? meta!.url : null;
        default:
            return null;
    }
}

interface RowProps {
    notification: Notification;
    onMarkAsRead: (id: string) => void;
    onOpen: (to: string) => void;
}

function NotificationRow({ notification, onMarkAsRead, onOpen }: RowProps) {
    const meta = TYPE_META[notification.type] ?? { icon: Bell, label: 'Notification' };
    const Icon = notification.type === 'SYSTEM' && notification.metadata?.articleSlug ? Newspaper : meta.icon;
    const to = targetOf(notification);
    const unread = !notification.is_read;

    const open = () => {
        if (unread) onMarkAsRead(notification.id);
        if (to) onOpen(to);
    };

    return (
        <li
            onClick={open}
            onKeyDown={(e) => { if (e.key === 'Enter') open(); }}
            role={to ? 'link' : undefined}
            tabIndex={to ? 0 : undefined}
            className={`group relative flex items-start gap-4 py-4 pl-4 pr-2 -mx-4 sm:mx-0 sm:rounded-xl transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                to ? 'cursor-pointer hover:bg-navy-700/[0.03]' : ''
            } ${unread ? 'bg-brand-50/60' : ''}`}
        >
            {unread && <span className="absolute left-0 top-4 bottom-4 w-1 rounded-full bg-brand-500" aria-hidden="true" />}

            <span className={`flex-shrink-0 w-11 h-11 rounded-xl flex items-center justify-center ${unread ? 'bg-navy-700 text-brand-400' : 'bg-navy-700/[0.06] text-navy-700'}`}>
                <Icon className="w-5 h-5" aria-hidden="true" />
            </span>

            <div className="flex-1 min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wider text-brand-700">{meta.label}</p>
                <p className={`mt-0.5 text-[15px] leading-snug ${unread ? 'font-bold text-navy-700' : 'font-semibold text-navy-700/80'} ${to ? 'group-hover:text-brand-700' : ''} transition-colors`}>
                    {notification.title}
                </p>
                {notification.message && (
                    <p className="text-sm text-slate-500 mt-0.5 leading-snug">{notification.message}</p>
                )}
                <p className="text-xs text-slate-400 mt-1.5">{formatTimeAgo(notification.created_at)}</p>
            </div>

            <div className="flex-shrink-0 flex items-center gap-1 self-center">
                {unread && (
                    <button
                        onClick={(e) => { e.stopPropagation(); onMarkAsRead(notification.id); }}
                        className="p-2 rounded-lg text-slate-400 hover:text-navy-700 hover:bg-navy-700/[0.06] transition-colors"
                        title="Marquer comme lu"
                        aria-label="Marquer comme lu"
                    >
                        <Check className="w-4 h-4" />
                    </button>
                )}
                {to && <ChevronRight className="w-4 h-4 text-slate-300 group-hover:text-brand-500 transition-colors" aria-hidden="true" />}
            </div>
        </li>
    );
}

export default function NotificationsPage() {
    const [page, setPage] = useState(1);
    const [showUnreadOnly, setShowUnreadOnly] = useState(false);
    const navigate = useNavigate();

    const { data: notificationsData, isLoading, isFetching } = useNotifications(page, showUnreadOnly);
    const markAsRead = useMarkNotificationAsRead();
    const markAllAsRead = useMarkAllNotificationsAsRead();

    const notifications = notificationsData?.data || [];
    const totalPages = notificationsData?.totalPages || 1;
    const unreadCount = notificationsData?.unreadCount || 0;

    // Groupes par période, dans l'ordre d'arrivée
    const groups: { label: string; items: Notification[] }[] = [];
    for (const n of notifications) {
        const label = dayGroup(n.created_at);
        const last = groups[groups.length - 1];
        if (last && last.label === label) last.items.push(n);
        else groups.push({ label, items: [n] });
    }

    const setFilter = (unreadOnly: boolean) => { setShowUnreadOnly(unreadOnly); setPage(1); };
    const goTo = (n: number) => {
        setPage(Math.min(Math.max(1, n), totalPages));
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    return (
        <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 pb-24">
            {/* En-tête */}
            <div className="mb-6 pb-6 border-b border-navy-700/10">
                <button onClick={() => navigate(-1)} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-navy-700 mb-2">
                    <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                    Retour
                </button>
                <div className="flex flex-wrap items-end justify-between gap-4">
                    <div>
                        <h1 className="text-3xl font-extrabold text-navy-700">Notifications</h1>
                        <p className="text-slate-500 mt-1">
                            {unreadCount > 0
                                ? <><strong className="text-brand-700 tabular-nums">{unreadCount}</strong> non lue{unreadCount > 1 ? 's' : ''}</>
                                : 'Vous êtes à jour.'}
                        </p>
                    </div>
                    {unreadCount > 0 && (
                        <button
                            onClick={() => markAllAsRead.mutate()}
                            disabled={markAllAsRead.isPending}
                            className="inline-flex items-center gap-2 h-10 px-4 rounded-lg border border-navy-700/15 text-sm font-semibold text-navy-700 hover:border-brand-500 disabled:opacity-50 transition-colors"
                        >
                            {markAllAsRead.isPending ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCheck className="w-4 h-4" aria-hidden="true" />}
                            Tout marquer comme lu
                        </button>
                    )}
                </div>

                {/* Filtre */}
                <div className="mt-5 inline-flex rounded-lg bg-navy-700/[0.05] p-1" role="tablist" aria-label="Filtrer les notifications">
                    {[
                        { value: false, label: 'Toutes' },
                        { value: true, label: 'Non lues', count: unreadCount },
                    ].map((f) => {
                        const active = showUnreadOnly === f.value;
                        return (
                            <button
                                key={f.label}
                                role="tab"
                                aria-selected={active}
                                onClick={() => setFilter(f.value)}
                                className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md text-sm font-semibold transition-colors ${
                                    active ? 'bg-white text-navy-700 shadow-sm' : 'text-slate-500 hover:text-navy-700'
                                }`}
                            >
                                {f.label}
                                {!!f.count && (
                                    <span className="min-w-5 h-5 px-1.5 rounded-full bg-brand-500 text-navy-900 text-[11px] font-extrabold tabular-nums flex items-center justify-center">
                                        {f.count > 99 ? '99+' : f.count}
                                    </span>
                                )}
                            </button>
                        );
                    })}
                </div>
            </div>

            {isLoading ? (
                <div className="flex items-center justify-center py-16">
                    <Loader2 className="w-7 h-7 animate-spin text-brand-500" />
                </div>
            ) : notifications.length === 0 ? (
                <div className="py-16 text-center">
                    <Bell className="w-10 h-10 text-navy-700/20 mx-auto mb-3" aria-hidden="true" />
                    <h2 className="text-lg font-bold text-navy-700 mb-1">
                        {showUnreadOnly ? 'Aucune notification non lue' : 'Aucune notification'}
                    </h2>
                    <p className="text-sm text-slate-500 max-w-sm mx-auto">
                        {showUnreadOnly
                            ? 'Vous avez lu toutes vos notifications.'
                            : "Vous recevrez des notifications quand quelqu'un interagira avec vous ou qu'une alerte se déclenchera."}
                    </p>
                    {showUnreadOnly && (
                        <button onClick={() => setFilter(false)} className="mt-4 text-sm font-semibold text-navy-700 hover:text-brand-700">
                            Voir toutes les notifications
                        </button>
                    )}
                </div>
            ) : (
                <div className={`space-y-8 transition-opacity ${isFetching ? 'opacity-60' : ''}`}>
                    {groups.map((g) => (
                        <section key={g.label} aria-label={g.label}>
                            <h2 className="mb-1 text-[11px] font-bold uppercase tracking-wider text-slate-400">{g.label}</h2>
                            <ul className="divide-y divide-navy-700/10">
                                {g.items.map((n) => (
                                    <NotificationRow
                                        key={n.id}
                                        notification={n}
                                        onMarkAsRead={(id) => markAsRead.mutate(id)}
                                        onOpen={(to) => navigate(to)}
                                    />
                                ))}
                            </ul>
                        </section>
                    ))}
                </div>
            )}

            {totalPages > 1 && (
                <nav aria-label="Pagination des notifications" className="mt-8 pt-6 border-t border-navy-700/10 flex flex-wrap items-center justify-center gap-1.5">
                    <button type="button" onClick={() => goTo(page - 1)} disabled={page === 1 || isFetching}
                        className="inline-flex items-center gap-1 h-9 px-3 rounded-lg text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05] disabled:opacity-30">
                        <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                        Précédent
                    </button>
                    {pageNumbers(page, totalPages).map((n, i) =>
                        n === '…' ? (
                            <span key={`gap-${i}`} className="px-1 text-slate-400">…</span>
                        ) : (
                            <button key={n} type="button" onClick={() => goTo(n)} aria-current={n === page ? 'page' : undefined}
                                className={`h-9 min-w-9 px-3 rounded-lg text-sm font-semibold tabular-nums transition-colors ${n === page ? 'bg-navy-700 text-white' : 'text-navy-700 hover:bg-navy-700/[0.05]'}`}>
                                {n}
                            </button>
                        )
                    )}
                    <button type="button" onClick={() => goTo(page + 1)} disabled={page === totalPages || isFetching}
                        className="inline-flex items-center gap-1 h-9 px-3 rounded-lg text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05] disabled:opacity-30">
                        Suivant
                        <ChevronRight className="w-4 h-4" aria-hidden="true" />
                    </button>
                </nav>
            )}
        </div>
    );
}
