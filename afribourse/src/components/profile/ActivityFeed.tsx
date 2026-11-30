// src/components/profile/ActivityFeed.tsx
import { useState } from 'react';
import { useUserPosts } from '../../hooks/useSocial';
import PostCard from './PostCard';
import PostComposer from './PostComposer';
import { Loader2, FileText } from 'lucide-react';

interface ActivityFeedProps {
    userId: string;
    isOwnProfile?: boolean;
}

export default function ActivityFeed({ userId, isOwnProfile = false }: ActivityFeedProps) {
    const [page, setPage] = useState(1);
    const { data, isLoading, error } = useUserPosts(userId, page);

    return (
        <div className="space-y-6">
            {/* Post Composer - Only show for own profile */}
            {isOwnProfile && <PostComposer />}

            <h2 className="text-xl font-extrabold text-navy-700 pt-2">Publications</h2>

            {/* Feed */}
            <div className="divide-y divide-navy-700/10 border-t border-navy-700/10">
                {isLoading && (
                    <div className="py-12 flex items-center justify-center">
                        <Loader2 className="w-6 h-6 animate-spin text-brand-500" />
                    </div>
                )}

                {error && (
                    <div className="py-12 text-center">
                        <p className="text-slate-600">Impossible de charger les publications.</p>
                    </div>
                )}

                {data && data.data.length === 0 && (
                    <div className="py-16 text-center">
                        <FileText className="w-10 h-10 text-navy-700/20 mx-auto mb-3" aria-hidden="true" />
                        <h3 className="text-lg font-extrabold text-navy-700 mb-2">
                            Aucune publication
                        </h3>
                        <p className="text-slate-600">
                            {isOwnProfile ? 'Commencez à partager vos analyses et opinions !' : "Cet investisseur n'a encore rien publié."}
                        </p>
                    </div>
                )}

                {data?.data.map((post: any) => (
                    <PostCard key={post.id} post={post} variant="flat" />
                ))}

                {/* Pagination */}
                {data && data.totalPages > 1 && (
                    <div className="flex justify-center gap-2 pt-4">
                        <button
                            onClick={() => setPage(p => Math.max(1, p - 1))}
                            disabled={page === 1}
                            className="px-4 py-2 rounded-lg text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05] disabled:opacity-30 disabled:cursor-not-allowed"
                        >
                            Précédent
                        </button>
                        <span className="px-4 py-2 text-slate-600">
                            Page {page} sur {data.totalPages}
                        </span>
                        <button
                            onClick={() => setPage(p => Math.min(data.totalPages, p + 1))}
                            disabled={page === data.totalPages}
                            className="px-4 py-2 rounded-lg text-sm font-semibold text-navy-700 hover:bg-navy-700/[0.05] disabled:opacity-30 disabled:cursor-not-allowed"
                        >
                            Suivant
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}
