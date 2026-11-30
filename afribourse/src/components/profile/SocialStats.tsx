// src/components/profile/SocialStats.tsx
import { Users, UserPlus, FileText, Lock } from 'lucide-react';

interface SocialStatsProps {
    profile: any;
}

export default function SocialStats({ profile }: SocialStatsProps) {
    const investorProfile = profile.investorProfile;
    const showFollowers = investorProfile?.show_followers_count !== false;
    const showFollowing = investorProfile?.show_following_count !== false;

    const stats = [
        {
            label: 'Abonnés',
            value: profile.stats?.followers_count || 0,
            icon: Users,
            color: 'blue',
            visible: showFollowers,
        },
        {
            label: 'Abonnements',
            value: profile.stats?.following_count || 0,
            icon: UserPlus,
            color: 'purple',
            visible: showFollowing,
        },
        {
            label: 'Publications',
            value: profile.stats?.posts_count || 0,
            icon: FileText,
            color: 'green',
            visible: true,
        },
    ];

    return (
        <section className="py-6">
            <h3 className="font-extrabold text-navy-700 mb-4">Statistiques</h3>
            <div className="space-y-3">
                {stats.map((stat) => {
                    const Icon = stat.icon;
                    return (
                        <div key={stat.label} className="flex items-center justify-between">
                            <div className="flex items-center gap-3">
                                <div className="p-2 bg-navy-700/[0.06] rounded-lg">
                                    <Icon className="w-4 h-4 text-navy-700" aria-hidden="true" />
                                </div>
                                <span className="text-sm text-slate-600">{stat.label}</span>
                            </div>
                            {stat.visible ? (
                                <span className="font-extrabold text-navy-700">{stat.value}</span>
                            ) : (
                                <Lock className="w-4 h-4 text-slate-400" />
                            )}
                        </div>
                    );
                })}
            </div>
        </section>
    );
}
