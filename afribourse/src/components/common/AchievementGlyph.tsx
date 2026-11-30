// src/components/common/AchievementGlyph.tsx
// Les badges sont stockés en base avec un émoji (champ `icon`). Pour rester dans la charte,
// on les affiche en icônes vectorielles (lucide) ; un émoji inconnu retombe sur le trophée.
import {
    BookOpen, GraduationCap, Sprout, TrendingUp, Gem, Trophy, Brain, Crown, Zap, Target, Rocket, Medal,
    TreeDeciduous, Coins, Hand, Megaphone, Handshake, Sparkles, Star, Sparkle, Flame, Gift, Dumbbell,
    Sunrise, Moon, Swords, Cake, Earth, HandHeart, Banknote, BarChart3, Wallet, Snowflake, Bot, Bell,
    Search, Video, Newspaper, MessageCircle, Users,
    Mountain, Frown, Meh, Smile, Glasses, Lock, Leaf, Ban, Crosshair, Egg, Briefcase, Shield, Scale, Landmark,
    RefreshCw, Telescope, Microscope, Recycle, Eye, PartyPopper, Library, Calendar, AlertTriangle, ClipboardList,
    Lightbulb, Shirt, ShoppingCart, Plane, Home, Palmtree, Compass, Award, FileText, TrendingDown, type LucideIcon,
} from 'lucide-react';

const EMOJI_ICONS: Record<string, LucideIcon> = {
    '📖': BookOpen, '🎓': GraduationCap, '🌱': Sprout, '📈': TrendingUp, '💎': Gem, '🏆': Trophy,
    '🧠': Brain, '👑': Crown, '⚡': Zap, '🎯': Target, '🚀': Rocket, '🏅': Medal, '🥇': Medal,
    '🌳': TreeDeciduous, '💰': Coins, '👋': Hand, '🗣': Megaphone, '🤝': Handshake, '🌟': Sparkles,
    '⭐': Star, '💫': Sparkle, '🔥': Flame, '🎁': Gift, '💪': Dumbbell, '🌅': Sunrise, '🌙': Moon,
    '⚔': Swords, '🎂': Cake, '🌍': Earth, '🤲': HandHeart, '💵': Banknote, '📊': BarChart3,
    '💸': Wallet, '🧊': Snowflake, '🤖': Bot, '🔔': Bell, '🔍': Search, '🎥': Video, '📰': Newspaper,
    '💬': MessageCircle, '👥': Users,
    // Quiz de profil, sondages, parcours d'accueil, règlement du challenge
    '🏔': Mountain, '😰': Frown, '😟': Meh, '😊': Smile, '😎': Glasses, '🔒': Lock, '🌿': Leaf, '🚫': Ban,
    '🏹': Crosshair, '🐣': Egg, '💼': Briefcase, '🛡': Shield, '⚖': Scale, '🏛': Landmark, '🔄': RefreshCw,
    '🔭': Telescope, '🔬': Microscope, '♻': Recycle, '👁': Eye, '🎉': PartyPopper, '📚': Library, '📅': Calendar,
    '⚠': AlertTriangle, '📋': ClipboardList, '💡': Lightbulb, '👔': Shirt, '🛒': ShoppingCart, '✈': Plane,
    '🏠': Home, '🌴': Palmtree, '🧭': Compass, '🎖': Award, '📄': FileText, '📉': TrendingDown,
};

/** Retire le sélecteur de variation (U+FE0F) pour que « ⚔️ » et « ⚔ » donnent la même icône. */
export function achievementIcon(emoji?: string | null): LucideIcon {
    if (!emoji) return Trophy;
    const key = emoji.replace(/️/g, '').trim();
    return EMOJI_ICONS[key] ?? Trophy;
}

interface Props {
    icon?: string | null;
    className?: string;
}

export default function AchievementGlyph({ icon, className = 'w-6 h-6' }: Props) {
    const Icon = achievementIcon(icon);
    return <Icon className={className} aria-hidden="true" />;
}
