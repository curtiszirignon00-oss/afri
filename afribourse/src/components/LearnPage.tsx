// src/components/LearnPage.tsx - VERSION CORRIGÉE
import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { Helmet } from 'react-helmet-async';

const SITE_URL = 'https://www.africbourse.com';
const OG_IMAGE = 'https://afribourse-api.onrender.com/api/og/image/page/learn';
import {
    BookOpen,
    Clock,
    Award,
    AlertTriangle,
    ArrowLeft,
    CheckCircle,
    Lock,
    Brain,
    Target,
    TrendingUp,
    Star,
    XCircle,
    MessageSquarePlus,
    HelpCircle,
    BarChart3,
    ChevronLeft,
    ChevronRight,
    Zap,
    Share2,
    Crown,
    FileText,
    ExternalLink,
    Library,
    PieChart,
    CandlestickChart,
    Layers,
    Landmark,
    History,
    Flame,
    Lightbulb,
    ClipboardList,
    PartyPopper,
    GraduationCap,
    Check,
    RotateCcw,
    type LucideIcon,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
    isFormationPremiumModule, FORMATION_UNLOCK_TIERS, FORMATION_PRICE_LABEL,
    FORMATION_FREE_COUNT, FORMATION_PREMIUM_COUNT, FORMATION_FREE_RANGE, FORMATION_PREMIUM_RANGE,
} from '../config/formation';
import toast from 'react-hot-toast';
import { API_BASE_URL, authFetch } from '../config/api';
import { useCreatePost } from '../hooks/useSocial';
import confetti from 'canvas-confetti';
import PremiumPaywall from './PremiumPaywall';
import { AITutor } from './AITutor';
import SilentErrorBoundary from './SilentErrorBoundary';
import { toUserMessage } from '../lib/userFacingError';
import LessonRenderer from './lesson/LessonRenderer';
import { ContentBlock } from '../data/brvm2026News';
import { useAnalytics, ACTION_TYPES } from '../hooks/useAnalytics';
import CertificateModal from './CertificateModal';
import ArticleInteractions from './ArticleInteractions';

// Gamification imports
import { useGamificationSummary } from '../hooks/useGamification';
import { showXPGainToast } from './gamification';
import { useCelebration } from '../contexts/CelebrationContext';
import { requestReviewPrompt } from '../lib/reviewPrompt';
import { useOnboardingGuideContext } from '../context/OnboardingGuideContext';
import { MODULE_ZERO_SLUG, MODULE_ZERO_URL } from '../hooks/useOnboardingGuide';
import PageTour from '../onboarding/PageTour';
import JourneyBanner from '../onboarding/JourneyBanner';
import { LEARN_TOUR } from '../onboarding/tours';

// --- Types ---
import { LearningModule, LearningProgress } from '../types';

interface QuizQuestion {
    id: string;
    question: string;
    options: string[];
    correctAnswer: number;
    explanation?: string;
}

interface QuizState {
    isActive: boolean;
    answers: { [questionId: string]: number };
    score: number | null;
    passed: boolean | null;
    showResults: boolean;
    detailedResults?: any[];
}

function ModuleContent({ module, onComplete }: {
    module: { content?: string | null; content_json?: string | null };
    onComplete?: () => void;
}) {
    const richBlocks = useMemo<ContentBlock[] | null>(() => {
        if (!module.content_json) return null;
        try {
            const parsed = JSON.parse(module.content_json);
            if (Array.isArray(parsed)) return parsed as ContentBlock[];
        } catch {
            // not a block array — fall through to HTML
        }
        return null;
    }, [module.content_json]);

    if (richBlocks) {
        return (
            <div className="py-2">
                <LessonRenderer blocks={richBlocks} onModuleComplete={onComplete} />
            </div>
        );
    }

    if (module.content) {
        return (
            <div
                className="module-content"
                dangerouslySetInnerHTML={{ __html: module.content }}
            />
        );
    }

    return (
        <div className="text-center py-12 px-6">
            <BookOpen className="w-16 h-16 mx-auto text-slate-300 mb-4" />
            <p className="text-slate-500 text-lg">Contenu du module en préparation...</p>
        </div>
    );
}

const CATEGORIES: { id: string; label: string; icon: LucideIcon }[] = [
    { id: 'all',          label: 'Tous les modules',      icon: Library },
    { id: 'brvm',         label: 'Connaissance BRVM',     icon: Landmark },
    { id: 'fondamentale', label: 'Analyse fondamentale',  icon: PieChart },
    { id: 'technique',    label: 'Analyse technique',     icon: CandlestickChart },
    { id: 'portefeuille', label: 'Portefeuille',          icon: Layers },
    { id: 'psychologie',  label: 'Psychologie',           icon: Brain },
];

const CATEGORY_FILTERS: Record<string, number[]> = {
    psychologie:  [0, 3, 8, 13],
    fondamentale: [9, 10, 11, 14, 15, 16],
    technique:    [12, 17, 19],
    portefeuille: [7, 13, 18, 19],
    brvm:         [1, 2, 4, 5],
};

export default function LearnPage() {
    const { isLoggedIn, userProfile } = useAuth();
    const navigate = useNavigate();
    const { trackAction } = useAnalytics();
    const { mutate: createPost, isPending: isSharing } = useCreatePost();

    // Gamification data
    const { data: gamificationSummary, refetch: refetchGamification } = useGamificationSummary();
    const { triggerMilestone, checkNewAchievements } = useCelebration();

    // Onboarding guidé nouveaux utilisateurs
    // On utilise un ref pour éviter le stale-closure dans les useCallback
    // (handleMarkAsCompleted et submitQuiz ont des deps fixes, le ref garantit
    //  qu'ils voient toujours la valeur courante sans se recréer)
    const onboardingGuide = useOnboardingGuideContext();
    // Parcours de démarrage, étape 2 : lire le module 0 et le marquer comme terminé.
    const moduleZeroStep = onboardingGuide.stage === 'module0';
    const onboardingRef = useRef(onboardingGuide);
    useEffect(() => { onboardingRef.current = onboardingGuide; });

    const [modules, setModules] = useState<LearningModule[]>([]);
    const [allModules, setAllModules] = useState<LearningModule[]>([]); // Tous les modules pour vérification
    const [progress, setProgress] = useState<LearningProgress[]>([]);
    const [selectedCategory, setSelectedCategory] = useState<string>('all');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const [quizState, setQuizState] = useState<QuizState>({
        isActive: false,
        answers: {},
        score: null,
        passed: null,
        showResults: false
    });

    const [audioElement] = useState<HTMLAudioElement | null>(null);

    const [currentSlide, setCurrentSlide] = useState(1);
    const [totalSlides, setTotalSlides] = useState(1);

    const [quizQuestions, setQuizQuestions] = useState<QuizQuestion[]>([]);
    /** Module auquel appartiennent les questions chargées (évite d'afficher celles d'un autre module). */
    const [quizSlug, setQuizSlug] = useState<string | null>(null);
    const [quizIndex, setQuizIndex] = useState(0);
    const [quizLoading, setQuizLoading] = useState(false);
    const [quizSubmitting, setQuizSubmitting] = useState(false);
    const submittingQuizRef = useRef(false);
    const completingRef = useRef(false);
    const [quizPassingScore, setQuizPassingScore] = useState(70);

    const [showAITutor, setShowAITutor] = useState(false);
    const [isMotivationMode, setIsMotivationMode] = useState(false);
    const [showModulePaywall, setShowModulePaywall] = useState(false);
    const [showCertificate, setShowCertificate] = useState(false);
    const [showCertPaywall, setShowCertPaywall] = useState(false);

    // Chaque module a sa page : /learn/:slug, et son quiz : /learn/:slug/quiz
    const { slug: routeSlug, view: routeView } = useParams<{ slug?: string; view?: string }>();
    const isQuizRoute = routeView === 'quiz';
    const selectedModule = useMemo<LearningModule | null>(
        () => (routeSlug ? allModules.find(m => m.slug === routeSlug) ?? null : null),
        [routeSlug, allModules],
    );
    const setSelectedModule = useCallback((m: LearningModule | null) => {
        navigate(m ? `/learn/${m.slug}` : '/learn');
    }, [navigate]);

    const isPremiumModule = (orderIndex: number) => isFormationPremiumModule(orderIndex);
    const userHasPremium = FORMATION_UNLOCK_TIERS.includes(userProfile?.subscriptionTier ?? '');
    const userHasInvestisseurPlus = ['investisseur-plus', 'premium', 'pro', 'max'].includes(userProfile?.subscriptionTier ?? '');

    // Ouvre SIMBA en mode motivation après le premier module complété (une seule fois par compte)
    const triggerSimbaMotivation = useCallback(() => {
      const key = `simba_motivation_shown_${userProfile?.id ?? 'anon'}`;
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, 'true');
      setTimeout(() => {
        setIsMotivationMode(true);
        setShowAITutor(true);
      }, 2500);
    }, [userProfile?.id]);

    const [readingProgress, setReadingProgress] = useState(0);
    const contentRef = useRef<HTMLDivElement>(null);

    // --- Fonctions Helper ---
    const getDifficultyLabel = (level: string): string => {
        switch (level) {
            case 'debutant': return 'Débutant';
            case 'intermediaire': return 'Intermédiaire';
            case 'avance': return 'Avancé';
            default: return level ? level.charAt(0).toUpperCase() + level.slice(1) : '';
        }
    };

    const isModuleCompleted = useCallback((moduleSlug: string): boolean => {
        return progress.some(p => p.module.slug === moduleSlug && p.is_completed);
    }, [progress]);

    /** Module payant à acheter ? Source de vérité : le marquage `locked` du serveur, qui relit
     *  l'abonnement réel en base (le profil côté navigateur peut différer : essai, admin…).
     *  Repli sur le profil si le serveur ne renvoie pas encore ce champ. */
    const needsPurchase = useCallback((module: LearningModule): boolean => {
        if (!isPremiumModule(module.order_index ?? 0) || isModuleCompleted(module.slug)) return false;
        return typeof module.locked === 'boolean' ? module.locked : !userHasPremium;
    }, [isModuleCompleted, userHasPremium]); // eslint-disable-line react-hooks/exhaustive-deps

    const isModuleUnlocked = useCallback((module: LearningModule): boolean => {
        if (!module.order_index || module.order_index <= 1) {
            return true;
        }

        // Utiliser allModules au lieu de modules pour trouver le module précédent
        const previousModule = allModules.find(m => m.order_index === (module.order_index! - 1));
        if (!previousModule) return true;

        return isModuleCompleted(previousModule.slug);
    }, [allModules, isModuleCompleted]);

    const getPreviousIncompleteModule = useCallback((module: LearningModule): LearningModule | null => {
        if (!module.order_index || module.order_index <= 1) return null;

        // Utiliser allModules au lieu de modules pour trouver le module précédent
        const previousModule = allModules.find(m => m.order_index === (module.order_index! - 1));
        if (!previousModule) return null;

        return isModuleCompleted(previousModule.slug) ? null : previousModule;
    }, [allModules, isModuleCompleted]);

    const loadModuleQuiz = useCallback(async (moduleSlug: string) => {
        setQuizLoading(true);
        setQuizSlug(null);
        try {
            const response = await authFetch(`${API_BASE_URL}/learning-modules/${moduleSlug}/quiz`);
            if (response.status === 403) {
                // Module payant non débloqué (contrôle serveur)
                setQuizQuestions([]);
                setShowModulePaywall(true);
                return;
            }
            if (response.status === 404) {
                // Pas de quiz pour ce module, pas d'erreur
                setQuizQuestions([]);
                return;
            }
            if (!response.ok) {
                throw new Error('Impossible de charger le quiz');
            }
            const quizData = await response.json();

            // Question sans id ou sans options = quiz bloqué ou crash au rendu : on l'écarte
            const questions = Array.isArray(quizData?.questions) ? quizData.questions : [];
            setQuizQuestions(questions.filter((q: any) => q?.id && Array.isArray(q.options)));
            setQuizPassingScore(quizData.passing_score || 70);
        } catch (error) {
            console.error('Erreur lors du chargement du quiz:', error);
            toast.error('Impossible de charger le quiz');
            setQuizQuestions([]);
        } finally {
            setQuizSlug(moduleSlug);
            setQuizLoading(false);
        }
    }, []);

    // --- Logique de Chargement (Modules + Progression) ---
    const loadData = useCallback(async (silent = false) => {
        if (!silent) setLoading(true);
        setError(null);

        const allModulesUrl = `${API_BASE_URL}/learning-modules`; // Charger TOUS les modules
        const progressUrl = `${API_BASE_URL}/learning-modules/progress`;

        try {
            // authFetch : le serveur ne renvoie le contenu des modules payants qu'aux acheteurs
            const allModulesPromise = authFetch(allModulesUrl).then(res => {
                if (!res.ok) throw new Error(`Erreur ${res.status}: Impossible de charger les modules.`);
                return res.json();
            });

            const progressPromise = authFetch(progressUrl).then(res => {
                if (res.status === 401) return [];
                if (!res.ok) throw new Error(`Erreur ${res.status}`);
                return res.json();
            });

            const [allModulesData, progressData] = await Promise.all([allModulesPromise, progressPromise]);

            // Stocker tous les modules pour la vérification de déverrouillage
            setAllModules(allModulesData || []);

            // Filtrer les modules selon la catégorie thématique sélectionnée
            const catIndices = CATEGORY_FILTERS[selectedCategory];
            const filteredModules = !catIndices
                ? allModulesData
                : (allModulesData || []).filter((m: LearningModule) => catIndices.includes(m.order_index ?? -1));

            setModules(filteredModules || []);
            setProgress(progressData || []);

        } catch (err: any) {
            console.error('Erreur chargement données:', err);
            setError(toUserMessage(err, 'Impossible de charger les modules. Réessayez.'));
            setModules([]);
            setAllModules([]);
            setProgress([]);
        } finally {
            setLoading(false);
        }
    }, [selectedCategory]);

    useEffect(() => {
        loadData();
    }, [loadData]);

    // Session restaurée après le premier chargement (iOS : le token n'est en mémoire
    // qu'après /me) → la progression avait été chargée « anonyme » (vide = modules
    // verrouillés). On la recharge en silence dès que l'utilisateur est connu.
    // Si le profil était déjà connu au montage, le token l'était aussi : pas de rechargement.
    const progressUserRef = useRef<string | null>(userProfile?.id ?? null);
    useEffect(() => {
        const id = userProfile?.id ?? null;
        if (id && id !== progressUserRef.current) {
            progressUserRef.current = id;
            loadData(true);
        }
    }, [userProfile?.id]); // eslint-disable-line react-hooks/exhaustive-deps

    // Détection rétroactive : si un module est déjà complété quand l'onboarding démarre
    useEffect(() => {
        if (!onboardingGuide.isActive || onboardingGuide.steps.cours) return;
        if (progress.some(p => p.is_completed)) {
            onboardingGuide.markStepFromHistory('cours'); // déjà fait : coché sans célébration
        }
    }, [progress, onboardingGuide.isActive, onboardingGuide.steps.cours]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (!selectedModule) return;

        // Attendre que le DOM soit mis à jour après le rendu de dangerouslySetInnerHTML
        const timeoutId = setTimeout(() => {
            const moduleContent = document.querySelector('.module-content');
            const slideElements = moduleContent?.querySelectorAll('.slide[data-slide]') || [];
            const count = slideElements.length;

            console.log('[Slides Debug] Module:', selectedModule.slug);
            console.log('[Slides Debug] Content preview:', selectedModule.content?.substring(0, 200));
            console.log('[Slides Debug] Slides found:', count);

            setTotalSlides(count > 0 ? count : 1);

            if (count > 0) {
                slideElements.forEach(slide => {
                    (slide as HTMLElement).style.display = 'none';
                });

                const currentSlideElement = moduleContent?.querySelector(`.slide[data-slide="${currentSlide}"]`);
                if (currentSlideElement) {
                    (currentSlideElement as HTMLElement).style.display = 'block';
                }
            }

            window.scrollTo({ top: 0, behavior: 'smooth' });
        }, 150);

        return () => clearTimeout(timeoutId);
    }, [selectedModule?.slug, currentSlide]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        setCurrentSlide(1);
    }, [selectedModule?.slug]);

    useEffect(() => {
        if (!selectedModule) {
            setReadingProgress(0);
            return;
        }

        const handleScroll = () => {
            const windowHeight = window.innerHeight;
            const documentHeight = document.documentElement.scrollHeight;
            const scrollTop = window.scrollY;
            const scrollPercent = (scrollTop / (documentHeight - windowHeight)) * 100;
            setReadingProgress(Math.min(Math.max(scrollPercent, 0), 100));
        };

        window.addEventListener('scroll', handleScroll);
        return () => window.removeEventListener('scroll', handleScroll);
    }, [selectedModule]);

    const startQuiz = useCallback(() => {
        if (!isLoggedIn) {
            toast.error("Connectez-vous pour passer le quiz.");
            return;
        }

        // Track le début du quiz
        if (selectedModule) {
            trackAction(ACTION_TYPES.TAKE_QUIZ, 'Début du quiz', {
                moduleSlug: selectedModule.slug,
                moduleTitle: selectedModule.title,
                moduleLevel: selectedModule.difficulty_level
            });
        }

        setQuizIndex(0);
        setQuizState({
            isActive: true,
            answers: {},
            score: null,
            passed: null,
            showResults: false,
            detailedResults: []
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }, [isLoggedIn, selectedModule, trackAction]);

    // ── Reprise : on retient le dernier module ouvert, par utilisateur ──
    const lastModuleKey = `afb_learn_last_module_${userProfile?.id ?? 'anon'}`;
    useEffect(() => {
        if (!selectedModule) return;
        try { localStorage.setItem(lastModuleKey, selectedModule.slug); } catch { /* stockage indisponible */ }
    }, [selectedModule, lastModuleKey]);

    // ── Anciens liens /learn?module=<slug>[&quiz=1] → /learn/<slug>[/quiz] ──
    const [searchParams] = useSearchParams();
    useEffect(() => {
        const legacy = searchParams.get('module');
        if (legacy) navigate(`/learn/${encodeURIComponent(legacy)}${searchParams.get('quiz') === '1' ? '/quiz' : ''}`, { replace: true });
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    // En quittant la page quiz (retour au module, autre page), le quiz en cours est abandonné
    useEffect(() => {
        if (isQuizRoute) return;
        setQuizState(prev => (prev.isActive || prev.showResults)
            ? { isActive: false, answers: {}, score: null, passed: null, showResults: false, detailedResults: [] }
            : prev);
    }, [isQuizRoute, routeSlug]);

    const answerQuestion = useCallback((questionId: string, answerIndex: number) => {
        setQuizState(prev => ({ ...prev, answers: { ...prev.answers, [questionId]: answerIndex } }));
    }, []);

    const submitQuiz = useCallback(async () => {
        if (!selectedModule) return;
        // Double tap = 2 tentatives consommées côté serveur (max 2 / 8 h) : verrou immédiat
        if (submittingQuizRef.current) return;
        submittingQuizRef.current = true;
        setQuizSubmitting(true);

        const toastId = toast.loading('Validation du quiz en cours...');

        try {
            const response = await authFetch(`${API_BASE_URL}/learning-modules/${selectedModule.slug}/submit-quiz`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ answers: quizState.answers })
            });

            if (response.status === 401) {
                toast.dismiss(toastId);
                toast.error('Session expirée. Veuillez vous reconnecter.');
                navigate('/login');
                return;
            }

            if (!response.ok) {
                const errorData = await response.json().catch(() => ({}));
                throw new Error(errorData.message || 'Erreur lors de la soumission du quiz');
            }

            const result = await response.json();
            console.log('📊 Résultat du quiz reçu:', result);
            console.log('📝 Détails des réponses:', result.detailedResults);

            // Afficher les résultats d'abord
            setQuizState(prev => ({
                ...prev,
                score: result.score,
                passed: result.passed,
                showResults: true,
                isActive: false,
                detailedResults: result.detailedResults || []
            }));

            // Tracker le résultat du quiz
            const currentAttempts = progress.find(p => p.module.slug === selectedModule.slug)?.quiz_attempts ?? 0;
            trackAction(
                result.passed ? ACTION_TYPES.QUIZ_PASSED : ACTION_TYPES.QUIZ_FAILED,
                result.passed ? 'Quiz réussi' : 'Quiz échoué',
                {
                    moduleSlug: selectedModule.slug,
                    moduleTitle: selectedModule.title,
                    score: result.score,
                    passingScore: result.passingScore,
                    attempt: currentAttempts + 1,
                    perfect: result.score === 100,
                }
            );

            if (result.passed) {
                toast.success(`Quiz réussi ! Score : ${result.score} %`, { id: toastId });
                // Moment favorable : le serveur vérifie l'éligibilité (≥ 2 modules validés, cadence…)
                requestReviewPrompt('quiz_passed');
                confetti({
                    particleCount: 150,
                    spread: 70,
                    origin: { y: 0.6 },
                    colors: ['#4ADE80', '#22C55E', '#3B82F6', '#8B5CF6']
                });

                // XP réellement crédités par le backend (0 si le module était déjà validé)
                const xpGained: number = result.gamification?.xpGained ?? 0;
                if (xpGained > 0) {
                    showXPGainToast({
                        xpGained,
                        bonusXP: result.gamification?.bonusXP ?? undefined,
                        newAchievements: result.gamification?.newAchievements || [],
                        levelUp: result.levelUp || undefined
                    });
                }

                // Célébrations selon contexte — aucune si ce quiz termine le parcours de démarrage :
                // la fenêtre de félicitations du parcours est alors la seule affichée.
                const journeyEndsHere = onboardingRef.current.isActive && onboardingRef.current.steps.achat && !onboardingRef.current.steps.cours;
                const completedBefore = progress.filter(p => p.is_completed && p.quiz_score != null).length;
                const isFirstCompletion = progress.filter(p => p.is_completed).length === 0;
                if (journeyEndsHere) {
                    // rien : CelebrationModal prend le relais
                } else {
                if (isFirstCompletion) triggerSimbaMotivation();
                if (completedBefore === 0) {
                    // Tout premier quiz validé de la carrière
                    triggerMilestone('first_quiz', { xp: xpGained });
                } else if (result.score === 100) {
                    // Quiz parfait
                    triggerMilestone('perfect_quiz', {
                        value: `Score : ${result.score}%`,
                        xp: xpGained,
                    });
                }

                // Level up détecté par le backend
                if (result.levelUp) {
                    triggerMilestone('level_up', {
                        value: result.levelUp.newLevel ? `Niveau ${result.levelUp.newLevel}` : undefined,
                    });
                }

                // Vérifier les nouveaux badges débloqués
                setTimeout(() => checkNewAchievements(), 800);
                }

                // Refresh gamification data
                refetchGamification();
            } else {
                toast.error(`Score insuffisant: ${result.score}%. Minimum requis: ${result.passingScore}%`, { id: toastId });
            }

            // Onboarding : le quiz compte aussi comme "module terminé"
            if (onboardingRef.current.isActive && !onboardingRef.current.steps.cours) {
                const achatDone = onboardingRef.current.steps.achat;
                onboardingRef.current.completeStep('cours');
                // Achat déjà fait : le parcours se termine, la fenêtre de félicitations suffit.
                if (!achatDone) setTimeout(() => {
                    toast.custom((t) => (
                        <div style={{ opacity: t.visible ? 1 : 0, transition: 'opacity 0.3s', pointerEvents: 'all' }}
                            className="bg-white rounded-2xl shadow-2xl border border-navy-100 p-4 max-w-xs w-full">
                            <div className="flex items-start gap-3">
                                <Flame className="w-6 h-6 text-brand-500 flex-shrink-0" aria-hidden="true" />
                                <div className="flex-1 min-w-0">
                                    <p className="font-bold text-navy-900 text-sm leading-snug">Tu as la finance dans le sang !</p>
                                    <p className="text-xs text-slate-500 mt-1 leading-relaxed">Le savoir c'est bien, le terrain c'est mieux. Place ton premier ordre simulé et regarde ton portefeuille prendre vie.</p>
                                    <button
                                        onClick={() => { toast.dismiss(t.id); navigate('/markets'); }}
                                        className="mt-3 px-4 py-1.5 text-xs font-bold text-white rounded-xl transition-opacity hover:opacity-90 w-full"
                                        style={{ backgroundColor: '#0B375C' }}>
                                        Acheter ma première action →
                                    </button>
                                </div>
                            </div>
                        </div>
                    ), { duration: 9000 });
                }, 1200);
            }

            // Scroller vers les résultats pour que l'utilisateur puisse les voir
            window.scrollTo({ top: 0, behavior: 'smooth' });

            // Recharger les données en arrière-plan SANS perturber l'affichage des résultats
            // Cela met à jour la progression de l'utilisateur
            loadData(true);

        } catch (error: any) {
            console.error('Erreur lors de la soumission du quiz:', error);
            toast.error(toUserMessage(error, 'Erreur lors de la soumission du quiz. Réessayez.'), { id: toastId });
        } finally {
            submittingQuizRef.current = false;
            setQuizSubmitting(false);
        }
    }, [selectedModule, quizState.answers, loadData, progress, triggerSimbaMotivation, trackAction]);

    const retryQuiz = useCallback(() => {
        if (selectedModule) {
            trackAction(ACTION_TYPES.QUIZ_RETRY, 'Relance du quiz', {
                moduleSlug: selectedModule.slug,
                moduleTitle: selectedModule.title,
                previousScore: quizState.score,
            });
            loadModuleQuiz(selectedModule.slug);
        }

        setQuizIndex(0);
        setQuizState({
            isActive: true,
            answers: {},
            score: null,
            passed: null,
            showResults: false,
            detailedResults: []
        });
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }, [selectedModule, loadModuleQuiz, trackAction, quizState.score]);

    useEffect(() => {
        return () => {
            if (audioElement) {
                audioElement.pause();
                audioElement.src = '';
            }
        };
    }, [audioElement]);

    const handleMarkAsCompleted = useCallback(async (moduleSlug: string) => {
        if (!isLoggedIn) {
            toast.error("Connectez-vous pour marquer un module comme terminé.");
            return;
        }
        // Double tap / déjà terminé : ne pas rejouer toasts, XP et célébrations
        if (completingRef.current) return;
        if (progress.some(p => p.module.slug === moduleSlug && p.is_completed)) return;
        completingRef.current = true;

        // Sauvegarde pour rollback éventuel
        const previousProgress = progress;

        // 1. Optimistic update immédiat — l'UI répond avant l'appel réseau
        setProgress(prev => {
            const exists = prev.find(p => p.module.slug === moduleSlug);
            if (exists) {
                return prev.map(p =>
                    p.module.slug === moduleSlug
                        ? { ...p, is_completed: true, completed_at: new Date().toISOString() }
                        : p
                );
            }
            return [...prev, {
                id: `optimistic-${moduleSlug}`,
                is_completed: true,
                quiz_score: null,
                quiz_attempts: 0,
                last_quiz_attempt_at: null,
                time_spent_minutes: null,
                last_accessed_at: new Date().toISOString(),
                completed_at: new Date().toISOString(),
                userId: '',
                moduleId: '',
                module: {
                    slug: moduleSlug,
                    title: selectedModule?.title || '',
                    order_index: selectedModule?.order_index ?? 0,
                },
            }];
        });

        // Ce module termine le parcours de démarrage (achat déjà fait) : seule la fenêtre de
        // félicitations du parcours s'affiche (vers le tableau de bord ou le module 1), sans les
        // célébrations habituelles (toasts, premier module, SIMBA, badge) par-dessus.
        const journeyEndsHere = onboardingRef.current.isActive && onboardingRef.current.steps.achat && !onboardingRef.current.steps.cours;

        // 2. Feedbacks visuels immédiats (avant l'appel réseau)
        if (!journeyEndsHere) {
            toast.success('Module terminé avec succès !');
            showXPGainToast({ xpGained: 200, bonusXP: undefined, newAchievements: [], levelUp: undefined });
        }

        const completedModules = previousProgress.filter(p => p.is_completed).length;
        if (completedModules === 0 && !journeyEndsHere) {
            triggerMilestone('first_module', { xp: 200 });
            triggerSimbaMotivation();
        }

        if (onboardingRef.current.isActive && !onboardingRef.current.steps.cours) {
            onboardingRef.current.completeStep('cours');
            // Achat déjà fait : la fenêtre de fin de parcours prend le relais. Sinon, on rappelle l'étape restante.
            if (!onboardingRef.current.steps.achat) {
                setTimeout(() => {
                    toast('Bien joué ! Il te reste à choisir et acheter ta première action sur la page Marché.', { duration: 6000, icon: <Target className="w-5 h-5 text-brand-600" aria-hidden="true" /> });
                }, 800);
            }
        }

        if (!journeyEndsHere) setTimeout(() => checkNewAchievements(), 800);
        refetchGamification();

        // 3. Appel réseau (l'utilisateur a déjà son feedback)
        try {
            const response = await authFetch(`${API_BASE_URL}/learning-modules/${moduleSlug}/complete`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
            });

            if (!response.ok) {
                const errorData = await response.json().catch(() => ({}));
                throw new Error(errorData.error || errorData.message || `Erreur ${response.status}: Impossible de marquer comme complété.`);
            }

            if (selectedModule) {
                const modProgress = progress.find(p => p.module.slug === selectedModule.slug);
                trackAction(ACTION_TYPES.COMPLETE_MODULE, 'Module complété', {
                    moduleSlug: selectedModule.slug,
                    moduleTitle: selectedModule.title,
                    moduleLevel: selectedModule.difficulty_level,
                    timeSpentMinutes: modProgress?.time_spent_minutes ?? null,
                    quizScore: modProgress?.quiz_score ?? null,
                    quizAttempts: modProgress?.quiz_attempts ?? 0,
                });
            }

            // Sync silencieux en arrière-plan (pas d'await → pas de spinner)
            loadData(true);

            // Certificate check avec l'état optimistic local (pas de 2ème requête réseau)
            const updatedProgress = previousProgress.map(p =>
                p.module.slug === moduleSlug ? { ...p, is_completed: true } : p
            );
            const publishedModules = allModules.filter(m => m.is_published);
            const allDone = publishedModules.length > 0 &&
                publishedModules.every(m => updatedProgress.some(p => p.module.slug === m.slug && p.is_completed));
            if (allDone) {
                setTimeout(() => {
                    confetti({
                        particleCount: 300,
                        spread: 100,
                        origin: { y: 0.5 },
                        colors: ['#4338ca', '#f59e0b', '#10b981', '#3b82f6', '#ec4899']
                    });
                    if (userHasInvestisseurPlus) setShowCertificate(true);
                    else setShowCertPaywall(true);
                }, 800);
            }

        } catch (err: any) {
            // Rollback si l'API échoue
            setProgress(previousProgress);
            console.error('Erreur complétion:', err);
            toast.error(toUserMessage(err, "Le module n'a pas pu être marqué comme terminé. Réessayez."));
        } finally {
            completingRef.current = false;
        }
    }, [isLoggedIn, loadData, selectedModule, trackAction, triggerSimbaMotivation, progress, allModules]);

    useEffect(() => {
        if (selectedModule && (selectedModule.order_index ?? 0) >= 1 && (selectedModule.order_index ?? 0) !== 13) {
            // Réinitialiser l'état du quiz quand on ouvre un nouveau module
            setQuizState({
                isActive: false,
                answers: {},
                score: null,
                passed: null,
                showResults: false,
                detailedResults: []
            });
            loadModuleQuiz(selectedModule.slug);
        }
    }, [selectedModule?.slug, loadModuleQuiz]); // eslint-disable-line react-hooks/exhaustive-deps

    // Clavier pendant le quiz : A–D / 1–4 pour répondre, Entrée pour continuer
    useEffect(() => {
        if (!isQuizRoute || !quizState.isActive || quizState.showResults) return;
        const onKey = (e: KeyboardEvent) => {
            const t = e.target as HTMLElement | null;
            if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
            const q = quizQuestions[quizIndex];
            if (!q) return;
            const k = e.key.toLowerCase();
            const idx = 'abcdef'.indexOf(k) >= 0 ? 'abcdef'.indexOf(k) : '123456'.indexOf(k);
            if (idx >= 0 && idx < q.options.length) { answerQuestion(q.id, idx); return; }
            if (e.key === 'Enter' && quizState.answers[q.id] !== undefined && quizIndex < quizQuestions.length - 1) {
                e.preventDefault();
                setQuizIndex(i => i + 1);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [isQuizRoute, quizState.isActive, quizState.showResults, quizState.answers, quizQuestions, quizIndex, answerQuestion]);

    // --- PAGE D'UN MODULE (/learn/:slug) ET DE SON QUIZ (/learn/:slug/quiz) ---
    if (routeSlug && !selectedModule) {
        return loading ? (
            <div className="flex flex-col items-center justify-center min-h-[60vh]" role="status">
                <div className="animate-spin rounded-full h-10 w-10 border-[3px] border-navy-100 border-t-brand-500 mb-4" />
                <p className="text-slate-500 text-sm font-medium">Chargement du module…</p>
            </div>
        ) : (
            <div className="max-w-2xl mx-auto px-4 py-24 text-center">
                <Helmet><meta name="robots" content="noindex" /></Helmet>
                <BookOpen className="w-12 h-12 mx-auto text-navy-700/20 mb-5" aria-hidden="true" />
                <h1 className="text-2xl font-extrabold text-navy-700 mb-2">Module introuvable</h1>
                <p className="text-slate-600 mb-8">Ce module n'existe pas ou n'est plus publié.</p>
                <Link to="/learn" className="inline-flex items-center gap-2 rounded-lg bg-navy-700 px-6 py-3 text-sm font-bold text-white hover:bg-navy-800 transition-colors">
                    <ArrowLeft className="w-4 h-4" aria-hidden="true" /> Toutes les leçons
                </Link>
            </div>
        );
    }

    if (selectedModule) {
        const isCompleted = isModuleCompleted(selectedModule.slug);
        const moduleProgress = progress.find(p => p.module.slug === selectedModule.slug);
        const hasQuiz = selectedModule.has_quiz;
        // Slugs des modules dont la validation passe par le quiz de profil investisseur
        const PROFILE_QUIZ_SLUGS = ['mental-du-gagnant'];
        const hasProfileQuiz = PROFILE_QUIZ_SLUGS.includes(selectedModule.slug);

        const pathModules = [...allModules]
            .filter(m => m.is_published)
            .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));
        const pos = pathModules.findIndex(m => m.slug === selectedModule.slug);
        const prevModule = pos > 0 ? pathModules[pos - 1] : null;
        const nextModule = pos >= 0 && pos < pathModules.length - 1 ? pathModules[pos + 1] : null;

        const mustBuy = needsPurchase(selectedModule);
        const seqLocked = !mustBuy && !isCompleted && !isModuleUnlocked(selectedModule);
        const blockingModule = seqLocked ? getPreviousIncompleteModule(selectedModule) : null;
        const canRead = !mustBuy && !seqLocked;
        const num = String(selectedModule.order_index ?? 0).padStart(2, '0');
        const moduleUrl = `${SITE_URL}/learn/${selectedModule.slug}`;
        const bestScore = moduleProgress?.quiz_score;

        const eyebrow = (label: string) => (
            <p className="flex items-center gap-3 text-xs font-bold uppercase tracking-[0.18em] text-brand-700 mb-4">
                <span className="h-0.5 w-8 bg-brand-500" aria-hidden="true" />
                {label}
            </p>
        );

        // Bloc « accès » réutilisé : achat, ordre du parcours, connexion
        const accessGate = mustBuy ? (
            <section className="py-10 border-y border-navy-700/10">
                <p className="flex items-center gap-2 text-sm font-bold text-brand-700 mb-2">
                    <Crown className="w-4 h-4" aria-hidden="true" /> Module Premium
                </p>
                <h2 className="text-2xl font-extrabold text-navy-700 mb-2">Ce module fait partie de la Formation Complète</h2>
                <p className="text-slate-600 mb-6 max-w-xl">
                    {FORMATION_PREMIUM_COUNT} modules avancés ({FORMATION_PREMIUM_RANGE}), tous les quiz inclus — paiement unique de {FORMATION_PRICE_LABEL}, accès à vie.
                </p>
                <button
                    type="button"
                    onClick={() => setShowModulePaywall(true)}
                    className="inline-flex items-center gap-2 rounded-lg bg-brand-500 px-6 py-3 text-sm font-bold text-navy-900 hover:bg-brand-400 transition-colors cursor-pointer"
                >
                    <Lock className="w-4 h-4" aria-hidden="true" /> Débloquer · {FORMATION_PRICE_LABEL}
                </button>
            </section>
        ) : seqLocked ? (
            <section className="py-10 border-y border-navy-700/10">
                <p className="flex items-center gap-2 text-sm font-bold text-slate-500 mb-2">
                    <Lock className="w-4 h-4" aria-hidden="true" /> Module verrouillé
                </p>
                {!isLoggedIn ? (
                    <>
                        <h2 className="text-2xl font-extrabold text-navy-700 mb-2">Créez votre compte pour suivre le parcours</h2>
                        <p className="text-slate-600 mb-6 max-w-xl">Les modules se débloquent un par un, au rythme de votre progression. C'est gratuit.</p>
                        <div className="flex flex-wrap gap-3">
                            <Link to="/signup" className="inline-flex items-center gap-2 rounded-lg bg-navy-700 px-6 py-3 text-sm font-bold text-white hover:bg-navy-800 transition-colors">Créer mon compte gratuit</Link>
                            <Link to="/login" className="inline-flex items-center gap-2 rounded-lg px-4 py-3 text-sm font-bold text-navy-700 hover:text-brand-700 transition-colors">Se connecter</Link>
                        </div>
                    </>
                ) : (
                    <>
                        <h2 className="text-2xl font-extrabold text-navy-700 mb-2">Terminez d'abord le module précédent</h2>
                        {blockingModule && (
                            <p className="text-slate-600 mb-6">
                                Pour ouvrir ce module, validez « {blockingModule.title} ».
                            </p>
                        )}
                        {blockingModule && (
                            <Link to={`/learn/${blockingModule.slug}`} className="inline-flex items-center gap-2 rounded-lg bg-navy-700 px-6 py-3 text-sm font-bold text-white hover:bg-navy-800 transition-colors">
                                Aller au module {blockingModule.order_index ?? ''} <ChevronRight className="w-4 h-4" aria-hidden="true" />
                            </Link>
                        )}
                    </>
                )}
            </section>
        ) : null;

        // Barre latérale (bureau) : progression + plan du parcours
        const sidebar = (
            <aside className="hidden lg:block">
                <div className="sticky top-24 space-y-8">
                    <section>
                        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-400 mb-3">Votre progression</p>
                        <dl className="space-y-3 text-sm">
                            <div className="flex items-center justify-between gap-3">
                                <dt className="text-slate-500">Statut</dt>
                                <dd className={`font-semibold ${isCompleted ? 'text-brand-700' : 'text-navy-700'}`}>
                                    {isCompleted ? 'Terminé' : mustBuy ? 'Premium' : seqLocked ? 'Verrouillé' : 'En cours'}
                                </dd>
                            </div>
                            {hasQuiz && bestScore != null && (
                                <div>
                                    <div className="flex items-center justify-between gap-3 mb-1.5">
                                        <dt className="text-slate-500">Meilleur score</dt>
                                        <dd className="font-semibold tabular-nums text-navy-700">{bestScore} %</dd>
                                    </div>
                                    <div className="h-1.5 rounded-full bg-navy-700/10 overflow-hidden" aria-hidden="true">
                                        <div className="h-full rounded-full bg-brand-500" style={{ width: `${bestScore}%` }} />
                                    </div>
                                </div>
                            )}
                            <div className="flex items-center justify-between gap-3">
                                <dt className="text-slate-500">Durée</dt>
                                <dd className="font-semibold text-navy-700">{selectedModule.duration_minutes || 15} min</dd>
                            </div>
                        </dl>
                    </section>

                    <nav aria-label="Plan du parcours" className="pt-6 border-t border-navy-700/10">
                        <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-slate-400 mb-3">Le parcours</p>
                        <ol className="max-h-[52vh] overflow-y-auto pr-1 -mr-1 space-y-0.5">
                            {pathModules.map(m => {
                                const current = m.slug === selectedModule.slug;
                                const done = isModuleCompleted(m.slug);
                                const premium = needsPurchase(m);
                                return (
                                    <li key={m.id}>
                                        <Link
                                            to={`/learn/${m.slug}`}
                                            aria-current={current ? 'page' : undefined}
                                            className={`relative flex items-start gap-2.5 rounded-md px-2.5 py-1.5 text-[13px] leading-snug transition-colors ${current
                                                ? 'bg-navy-700/[0.06] font-semibold text-navy-700'
                                                : 'text-slate-600 hover:text-navy-700 hover:bg-navy-700/[0.04]'
                                                }`}
                                        >
                                            {current && <span className="absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-brand-500" aria-hidden="true" />}
                                            <span className={`font-mono text-[11px] tabular-nums pt-px ${done ? 'text-brand-600' : 'text-slate-400'}`}>
                                                {String(m.order_index ?? 0).padStart(2, '0')}
                                            </span>
                                            <span className="flex-1 line-clamp-2">{m.title}</span>
                                            {done
                                                ? <CheckCircle className="w-3.5 h-3.5 mt-0.5 text-brand-500 shrink-0" aria-label="Terminé" />
                                                : premium
                                                    ? <Crown className="w-3.5 h-3.5 mt-0.5 text-brand-600 shrink-0" aria-label="Premium" />
                                                    : null}
                                        </Link>
                                    </li>
                                );
                            })}
                        </ol>
                    </nav>

                    <button
                        type="button"
                        onClick={() => setShowAITutor(true)}
                        className="flex items-center gap-2 pt-6 border-t border-navy-700/10 w-full text-sm font-semibold text-navy-700 hover:text-brand-700 transition-colors cursor-pointer"
                    >
                        <HelpCircle className="w-4 h-4 text-brand-600" aria-hidden="true" />
                        Une question ? Demander au tuteur IA
                    </button>
                </div>
            </aside>
        );

        const sharedOverlays = (
            <>
                {/* Composant AI Tutor — fermé pendant le quiz. Isolé : un crash du tuteur ne doit pas emporter la leçon. */}
                <SilentErrorBoundary name="AITutor">
                    <AITutor
                        userContext={{
                            currentModule: selectedModule.title,
                            currentLesson: selectedModule.slug,
                            level: (selectedModule.difficulty_level as any) ?? 'débutant',
                            lastQuizScore: moduleProgress?.quiz_score ?? undefined,
                        }}
                        motivationMode={isMotivationMode}
                        isOpen={showAITutor && !quizState.isActive}
                        onClose={() => { setShowAITutor(false); setIsMotivationMode(false); }}
                    />
                </SilentErrorBoundary>
                <PremiumPaywall
                    isOpen={showModulePaywall}
                    onClose={() => setShowModulePaywall(false)}
                    feature={`Ce module fait partie de la Formation Complète (${FORMATION_PREMIUM_RANGE})`}
                    plan="premium-modules"
                />
                <PremiumPaywall
                    isOpen={showCertPaywall}
                    onClose={() => setShowCertPaywall(false)}
                    feature="Le téléchargement et le partage du certificat officiel AfriBourse sont réservés aux abonnés Premium"
                    plan="investisseur-plus"
                />
            </>
        );

        // ─────────────────────────── PAGE QUIZ ───────────────────────────
        if (isQuizRoute) {
            // Questions valables seulement si elles appartiennent à CE module
            const ownQuestions = quizSlug === selectedModule.slug;
            const quizReady = !hasQuiz || (ownQuestions && !quizLoading);
            const total = hasQuiz && ownQuestions ? quizQuestions.length : 0;
            const q = quizQuestions[quizIndex];
            const answeredCount = quizQuestions.filter(qq => quizState.answers[qq.id] !== undefined).length;
            const allAnswered = total > 0 && answeredCount === total;
            const results = quizState.detailedResults ?? [];
            const correctCount = results.filter(r => r.isCorrect).length;
            const optionText = (questionId: string, idx: number | null | undefined) => {
                if (idx == null) return null;
                return quizQuestions.find(qq => qq.id === questionId)?.options?.[idx] ?? null;
            };

            return (
                <div className="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24">
                    <Helmet>
                        <title>{`Quiz — ${selectedModule.title} | AfriBourse`}</title>
                        <meta name="robots" content="noindex" />
                        <link rel="canonical" href={moduleUrl} />
                    </Helmet>

                    <Link to={`/learn/${selectedModule.slug}`} className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-navy-700 transition-colors mb-8">
                        <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Retour au module
                    </Link>

                    {eyebrow(`Quiz · Module ${num}`)}
                    <h1 className="text-2xl md:text-4xl font-extrabold text-navy-700 leading-tight tracking-tight mb-8">
                        {selectedModule.title}
                    </h1>

                    {!isLoggedIn ? (
                        <section className="py-10 border-y border-navy-700/10">
                            <h2 className="text-xl font-extrabold text-navy-700 mb-2">Connectez-vous pour passer le quiz</h2>
                            <p className="text-slate-600 mb-6">Votre score et votre progression sont enregistrés sur votre compte.</p>
                            <div className="flex flex-wrap gap-3">
                                <Link to="/login" className="inline-flex items-center gap-2 rounded-lg bg-navy-700 px-6 py-3 text-sm font-bold text-white hover:bg-navy-800 transition-colors">Se connecter</Link>
                                <Link to="/signup" className="inline-flex items-center gap-2 rounded-lg px-4 py-3 text-sm font-bold text-navy-700 hover:text-brand-700 transition-colors">Créer un compte gratuit</Link>
                            </div>
                        </section>
                    ) : !canRead ? (
                        accessGate
                    ) : !quizReady || (quizState.isActive && quizLoading) ? (
                        <div className="py-16 text-center" role="status">
                            <div className="animate-spin rounded-full h-10 w-10 border-[3px] border-navy-100 border-t-brand-500 mx-auto mb-4" />
                            <p className="text-slate-500 text-sm">Chargement des questions…</p>
                        </div>
                    ) : total === 0 ? (
                        <section className="py-10 border-y border-navy-700/10">
                            <p className="text-slate-600 mb-6">Aucun quiz n'est disponible pour ce module.</p>
                            <Link to={`/learn/${selectedModule.slug}`} className="inline-flex items-center gap-2 text-sm font-bold text-navy-700 hover:text-brand-700">
                                <ArrowLeft className="w-4 h-4" aria-hidden="true" /> Revenir au module
                            </Link>
                        </section>
                    ) : quizState.showResults && quizState.score !== null ? (
                        /* ── Résultats ── */
                        <section id="quiz-results" aria-labelledby="quiz-result-title">
                            <div className="py-8 border-y border-navy-700/10 flex flex-col sm:flex-row sm:items-center gap-6">
                                <p className={`text-6xl md:text-7xl font-extrabold tabular-nums tracking-tight ${quizState.passed ? 'text-brand-600' : 'text-red-600'}`}>
                                    {quizState.score}<span className="text-3xl align-top ml-1">%</span>
                                </p>
                                <div>
                                    <h2 id="quiz-result-title" className="flex items-center gap-2 text-2xl font-extrabold text-navy-700">
                                        {quizState.passed
                                            ? <>Quiz réussi <PartyPopper className="w-6 h-6 text-brand-500" aria-hidden="true" /></>
                                            : 'Pas encore — vous y êtes presque'}
                                    </h2>
                                    <p className="mt-1 text-slate-600">
                                        {correctCount}/{results.length || total} bonnes réponses · minimum requis {quizPassingScore} %
                                        {quizState.passed ? ' · module validé' : ''}
                                    </p>
                                </div>
                            </div>

                            {/* Actions */}
                            <div className="flex flex-wrap items-center gap-3 py-6">
                                {quizState.passed ? (
                                    nextModule ? (
                                        needsPurchase(nextModule) ? (
                                            <button type="button" onClick={() => setShowModulePaywall(true)} className="inline-flex items-center gap-2 rounded-lg bg-brand-500 px-6 py-3 text-sm font-bold text-navy-900 hover:bg-brand-400 transition-colors cursor-pointer">
                                                <Crown className="w-4 h-4" aria-hidden="true" /> Débloquer le module suivant
                                            </button>
                                        ) : (
                                            <Link to={`/learn/${nextModule.slug}`} className="inline-flex items-center gap-2 rounded-lg bg-navy-700 px-6 py-3 text-sm font-bold text-white hover:bg-navy-800 transition-colors">
                                                Module suivant <ChevronRight className="w-4 h-4" aria-hidden="true" />
                                            </Link>
                                        )
                                    ) : (
                                        <Link to="/learn" className="inline-flex items-center gap-2 rounded-lg bg-navy-700 px-6 py-3 text-sm font-bold text-white hover:bg-navy-800 transition-colors">
                                            Voir le parcours
                                        </Link>
                                    )
                                ) : (
                                    <button type="button" onClick={retryQuiz} className="inline-flex items-center gap-2 rounded-lg bg-navy-700 px-6 py-3 text-sm font-bold text-white hover:bg-navy-800 transition-colors cursor-pointer">
                                        <RotateCcw className="w-4 h-4" aria-hidden="true" /> Réessayer le quiz
                                    </button>
                                )}
                                <Link to={`/learn/${selectedModule.slug}`} className="inline-flex items-center gap-2 rounded-lg px-4 py-3 text-sm font-bold text-navy-700 hover:text-brand-700 transition-colors">
                                    Relire le module
                                </Link>
                                {!quizState.passed && (
                                    <button type="button" onClick={() => setShowAITutor(true)} className="inline-flex items-center gap-2 rounded-lg px-4 py-3 text-sm font-bold text-navy-700 hover:text-brand-700 transition-colors cursor-pointer">
                                        <HelpCircle className="w-4 h-4 text-brand-600" aria-hidden="true" /> Revoir mes erreurs avec le tuteur
                                    </button>
                                )}
                            </div>
                            {!quizState.passed && (
                                <p className="-mt-3 mb-6 text-xs text-slate-500">2 tentatives toutes les 8 heures.</p>
                            )}

                            {/* Correction */}
                            <h3 className="flex items-center gap-2 text-lg font-extrabold text-navy-700 mt-4 mb-2">
                                <ClipboardList className="w-5 h-5 text-brand-600" aria-hidden="true" /> Correction
                            </h3>
                            {results.length > 0 ? (
                                <ol className="border-t border-navy-700/10">
                                    {results.map((r, i) => {
                                        const yours = optionText(r.questionId, r.userAnswer);
                                        const right = optionText(r.questionId, r.correctAnswer);
                                        return (
                                            <li key={r.questionId || i} className="py-5 border-b border-navy-700/10 flex items-start gap-4">
                                                {r.isCorrect
                                                    ? <CheckCircle className="w-5 h-5 text-green-600 shrink-0 mt-0.5" aria-label="Bonne réponse" />
                                                    : <XCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" aria-label="Mauvaise réponse" />}
                                                <div className="min-w-0 flex-1">
                                                    <p className="text-xs font-bold uppercase tracking-wide text-slate-400 mb-1">Question {i + 1}</p>
                                                    <p className="font-semibold text-navy-700 leading-snug">{r.question}</p>
                                                    {yours && (
                                                        <p className={`mt-2 text-sm ${r.isCorrect ? 'text-green-700' : 'text-red-600'}`}>
                                                            <span className="font-semibold">Votre réponse :</span> {yours}
                                                        </p>
                                                    )}
                                                    {!r.isCorrect && right && (
                                                        <p className="mt-1 text-sm text-green-700">
                                                            <span className="font-semibold">Bonne réponse :</span> {right}
                                                        </p>
                                                    )}
                                                    {r.explanation && (
                                                        <p className="mt-3 flex items-start gap-2 text-sm text-slate-600 leading-relaxed">
                                                            <Lightbulb className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" aria-hidden="true" />
                                                            <span>{r.explanation}</span>
                                                        </p>
                                                    )}
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ol>
                            ) : (
                                <p className="text-sm text-slate-500">La correction détaillée n'est pas disponible pour ce quiz.</p>
                            )}

                            {/* Partager */}
                            <div className="mt-8 flex flex-wrap items-center justify-between gap-3 pt-6 border-t border-navy-700/10">
                                <p className="flex items-center gap-2 text-sm text-slate-600">
                                    <Share2 className="w-4 h-4 text-brand-600" aria-hidden="true" /> Partagez votre score avec la communauté
                                </p>
                                <button
                                    type="button"
                                    onClick={() => {
                                        const score = quizState.score;
                                        const passed = quizState.passed;
                                        const totalCount = results.length || total;
                                        const emoji = passed ? (score! >= 90 ? '🏆' : '🎉') : '💪';
                                        const content = passed
                                            ? `${emoji} J'ai obtenu ${score}% au quiz "${selectedModule.title}" (${correctCount}/${totalCount} bonnes réponses) ! #AfriBourse #Apprentissage`
                                            : `${emoji} J'ai terminé le quiz "${selectedModule.title}" avec ${score}% (${correctCount}/${totalCount}). Je continue à apprendre ! #AfriBourse #Apprentissage`;
                                        createPost({
                                            type: 'ACHIEVEMENT',
                                            content,
                                            tags: ['quiz', 'apprentissage', selectedModule.slug],
                                            metadata: {
                                                quizScore: score,
                                                moduleName: selectedModule.title,
                                                moduleSlug: selectedModule.slug,
                                                passed,
                                                correctAnswers: correctCount,
                                                totalQuestions: totalCount,
                                            },
                                        }, {
                                            onSuccess: () => { toast.success('Score partagé dans la communauté !'); },
                                            onError: () => { toast.error('Erreur lors du partage. Réessayez.'); },
                                        });
                                    }}
                                    disabled={isSharing}
                                    className="inline-flex items-center gap-2 text-sm font-bold text-navy-700 border-b-2 border-brand-500 pb-0.5 hover:text-brand-700 transition-colors disabled:opacity-50 cursor-pointer"
                                >
                                    {isSharing ? 'Partage…' : 'Partager mon score'}
                                </button>
                            </div>
                        </section>
                    ) : quizState.isActive && q ? (
                        /* ── Question en cours ── */
                        <section aria-live="polite">
                            {/* Progression : un segment par question (cliquable) */}
                            <div className="mb-8">
                                <div className="flex items-center justify-between text-xs font-semibold text-slate-500 mb-2">
                                    <span>Question {quizIndex + 1} sur {total}</span>
                                    <span className="tabular-nums">{answeredCount}/{total} répondue{answeredCount > 1 ? 's' : ''}</span>
                                </div>
                                <div className="flex gap-1">
                                    {quizQuestions.map((qq, i) => {
                                        const answered = quizState.answers[qq.id] !== undefined;
                                        return (
                                            <button
                                                key={qq.id}
                                                type="button"
                                                onClick={() => setQuizIndex(i)}
                                                aria-label={`Aller à la question ${i + 1}${answered ? ' (répondue)' : ''}`}
                                                aria-current={i === quizIndex ? 'step' : undefined}
                                                className={`h-1.5 flex-1 rounded-full transition-colors cursor-pointer ${i === quizIndex ? 'bg-brand-500' : answered ? 'bg-navy-700' : 'bg-navy-700/15 hover:bg-navy-700/30'}`}
                                            />
                                        );
                                    })}
                                </div>
                            </div>

                            <fieldset>
                                <legend className="text-xl md:text-2xl font-bold text-navy-700 leading-snug mb-6">{q.question}</legend>
                                <div role="radiogroup" className="space-y-2">
                                    {q.options.map((option, i) => {
                                        const selected = quizState.answers[q.id] === i;
                                        return (
                                            <button
                                                key={i}
                                                type="button"
                                                role="radio"
                                                aria-checked={selected}
                                                onClick={() => answerQuestion(q.id, i)}
                                                className={`w-full flex items-start gap-4 text-left rounded-lg px-4 py-3.5 transition-colors cursor-pointer ${selected
                                                    ? 'bg-brand-50 ring-1 ring-brand-300'
                                                    : 'hover:bg-navy-700/[0.04]'
                                                    }`}
                                            >
                                                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold transition-colors ${selected ? 'bg-navy-700 text-white' : 'border border-navy-700/20 text-navy-700'}`}>
                                                    {String.fromCharCode(65 + i)}
                                                </span>
                                                <span className={`pt-0.5 ${selected ? 'font-semibold text-navy-700' : 'text-slate-700'}`}>{option}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </fieldset>

                            <div className="mt-8 pt-6 border-t border-navy-700/10 flex items-center justify-between gap-3">
                                <button
                                    type="button"
                                    onClick={() => setQuizIndex(i => Math.max(0, i - 1))}
                                    disabled={quizIndex === 0}
                                    className="inline-flex items-center gap-1.5 text-sm font-bold text-navy-700 hover:text-brand-700 disabled:text-slate-300 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                >
                                    <ChevronLeft className="w-4 h-4" aria-hidden="true" /> Précédente
                                </button>

                                {quizIndex < total - 1 ? (
                                    <button
                                        type="button"
                                        onClick={() => setQuizIndex(i => Math.min(total - 1, i + 1))}
                                        disabled={quizState.answers[q.id] === undefined}
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-navy-700 px-6 py-3 text-sm font-bold text-white hover:bg-navy-800 disabled:bg-navy-700/30 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                    >
                                        Suivante <ChevronRight className="w-4 h-4" aria-hidden="true" />
                                    </button>
                                ) : (
                                    <button
                                        type="button"
                                        onClick={submitQuiz}
                                        disabled={!allAnswered || quizSubmitting}
                                        className="inline-flex items-center gap-2 rounded-lg bg-brand-500 px-6 py-3 text-sm font-bold text-navy-900 hover:bg-brand-400 disabled:bg-brand-200 disabled:cursor-not-allowed transition-colors cursor-pointer"
                                    >
                                        <Target className="w-4 h-4" aria-hidden="true" />
                                        {quizSubmitting ? 'Validation…' : allAnswered ? 'Valider mes réponses' : `Encore ${total - answeredCount} question${total - answeredCount > 1 ? 's' : ''}`}
                                    </button>
                                )}
                            </div>
                            <p className="mt-4 text-xs text-slate-400 hidden sm:block">Astuce : touches A–D pour répondre, Entrée pour continuer.</p>
                        </section>
                    ) : (
                        /* ── Introduction ── */
                        <section className="py-8 border-y border-navy-700/10">
                            <dl className="grid grid-cols-3 gap-4 mb-8">
                                <div><dt className="text-xs text-slate-500">Questions</dt><dd className="text-2xl font-extrabold text-navy-700 tabular-nums">{total}</dd></div>
                                <div><dt className="text-xs text-slate-500">Pour valider</dt><dd className="text-2xl font-extrabold text-navy-700 tabular-nums">{quizPassingScore} %</dd></div>
                                <div><dt className="text-xs text-slate-500">Tentatives</dt><dd className="text-2xl font-extrabold text-navy-700 tabular-nums">2<span className="text-sm font-semibold text-slate-500"> / 8 h</span></dd></div>
                            </dl>
                            {bestScore != null && (
                                <p className="mb-6 text-sm text-slate-600">Votre meilleur score : <strong className="text-navy-700">{bestScore} %</strong>{isCompleted ? ' — module déjà validé.' : '.'}</p>
                            )}
                            <ul className="mb-8 space-y-2 text-sm text-slate-600">
                                <li className="flex items-start gap-2"><Check className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" aria-hidden="true" />Vous pouvez revenir sur une question avant de valider.</li>
                                <li className="flex items-start gap-2"><Check className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" aria-hidden="true" />La correction détaillée s'affiche à la fin.</li>
                            </ul>
                            <button
                                type="button"
                                onClick={startQuiz}
                                className="inline-flex items-center gap-2 rounded-lg bg-brand-500 px-7 py-3.5 text-sm font-bold text-navy-900 hover:bg-brand-400 transition-colors cursor-pointer"
                            >
                                <Brain className="w-4 h-4" aria-hidden="true" /> Commencer le quiz
                            </button>
                        </section>
                    )}

                    {sharedOverlays}
                </div>
            );
        }

        // ─────────────────────────── PAGE MODULE ───────────────────────────
        return (
            <div className="module-page max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 pb-24">
                <Helmet>
                    <title>{`${selectedModule.title} — Module ${selectedModule.order_index ?? 0} | Académie AfriBourse`}</title>
                    {selectedModule.description && <meta name="description" content={selectedModule.description} />}
                    <link rel="canonical" href={moduleUrl} />
                    <meta property="og:type" content="article" />
                    <meta property="og:site_name" content="AfriBourse" />
                    <meta property="og:title" content={`${selectedModule.title} | Académie AfriBourse`} />
                    {selectedModule.description && <meta property="og:description" content={selectedModule.description} />}
                    <meta property="og:image" content={OG_IMAGE} />
                    <meta property="og:url" content={moduleUrl} />
                    <meta name="twitter:card" content="summary_large_image" />
                    <script type="application/ld+json">{JSON.stringify({
                        '@context': 'https://schema.org',
                        '@type': 'LearningResource',
                        name: selectedModule.title,
                        description: selectedModule.description ?? undefined,
                        url: moduleUrl,
                        inLanguage: 'fr',
                        timeRequired: `PT${selectedModule.duration_minutes || 15}M`,
                        educationalLevel: getDifficultyLabel(selectedModule.difficulty_level),
                        isAccessibleForFree: !isPremiumModule(selectedModule.order_index ?? 0),
                        isPartOf: { '@type': 'Course', '@id': `${SITE_URL}/learn#course`, name: 'Formation Investissement BRVM' },
                        provider: { '@type': 'EducationalOrganization', name: 'AfriBourse', url: SITE_URL },
                    })}</script>
                </Helmet>

                {/* Progression de lecture */}
                {canRead && (
                    <div className="fixed top-0 inset-x-0 h-0.5 z-[60] pointer-events-none" aria-hidden="true">
                        <div className="h-full bg-brand-500 transition-[width] duration-150 ease-out" style={{ width: `${readingProgress}%` }} />
                    </div>
                )}

                <Link to="/learn" className="inline-flex items-center gap-1.5 text-sm text-slate-500 hover:text-navy-700 transition-colors mb-8">
                    <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Académie
                </Link>

                {moduleZeroStep && selectedModule.slug === MODULE_ZERO_SLUG && (
                    <div className="mb-8">
                        <JourneyBanner
                            step={2}
                            title="Lis ce module, puis marque-le comme terminé"
                            action={
                                <button
                                    type="button"
                                    onClick={() => {
                                        const btn = document.querySelector<HTMLElement>('[data-tour="mark-complete"]');
                                        if (!btn) return;
                                        btn.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                        btn.classList.add('ring-4', 'ring-brand-400');
                                        window.setTimeout(() => btn.classList.remove('ring-4', 'ring-brand-400'), 2500);
                                    }}
                                    className="h-10 px-4 rounded-lg bg-brand-500 text-sm font-bold text-navy-900 hover:bg-brand-400 cursor-pointer whitespace-nowrap"
                                >
                                    Aller au bouton
                                </button>
                            }
                        >
                            5 minutes de lecture. Le bouton « Marquer comme terminé » se trouve en bas de la page.
                        </JourneyBanner>
                    </div>
                )}

                <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_280px] xl:grid-cols-[minmax(0,1fr)_320px] lg:gap-14">
                    <article className="min-w-0">
                        {/* En-tête, comme un article d'actualité */}
                        {eyebrow(`Module ${num}`)}
                        <h1 className="text-3xl sm:text-4xl lg:text-[2.6rem] font-black text-navy-700 leading-tight tracking-tight mb-5">
                            {selectedModule.title}
                        </h1>
                        <div className="flex items-center gap-x-5 gap-y-2 text-sm text-slate-500 mb-8 flex-wrap border-b border-navy-700/10 pb-6">
                            <span className="flex items-center gap-1.5"><Clock className="w-3.5 h-3.5" aria-hidden="true" />{selectedModule.duration_minutes || 15} min</span>
                            <span className="flex items-center gap-1.5"><BarChart3 className="w-3.5 h-3.5" aria-hidden="true" />{getDifficultyLabel(selectedModule.difficulty_level)}</span>
                            {hasQuiz && <span className="flex items-center gap-1.5"><Brain className="w-3.5 h-3.5" aria-hidden="true" />Quiz inclus</span>}
                            {mustBuy && <span className="flex items-center gap-1.5 font-semibold text-brand-700"><Crown className="w-3.5 h-3.5" aria-hidden="true" />Premium</span>}
                            {isCompleted && <span className="flex items-center gap-1.5 font-semibold text-brand-700"><CheckCircle className="w-3.5 h-3.5" aria-hidden="true" />Terminé</span>}
                        </div>

                        {selectedModule.description && (
                            <p className="text-lg text-slate-600 leading-relaxed mb-10 font-medium border-l-4 border-brand-500 pl-5 py-1">
                                {selectedModule.description}
                            </p>
                        )}

                        {!canRead ? accessGate : (
                            <>
                                <div ref={contentRef}>
                                    <ModuleContent
                                        module={selectedModule}
                                        onComplete={hasProfileQuiz && !isCompleted
                                            ? () => handleMarkAsCompleted(selectedModule.slug)
                                            : undefined}
                                    />
                                </div>

                                {/* Navigation des diapositives */}
                                {totalSlides > 1 && (
                                    <div className="sticky bottom-16 lg:bottom-4 z-20 mt-8 flex items-center justify-between gap-3 rounded-full bg-white/90 backdrop-blur px-2 py-2 shadow-lg shadow-navy-900/10 ring-1 ring-navy-700/10">
                                        <button
                                            type="button"
                                            onClick={() => setCurrentSlide(prev => Math.max(1, prev - 1))}
                                            disabled={currentSlide === 1}
                                            className="inline-flex items-center gap-1 rounded-full px-4 py-2 text-sm font-bold text-navy-700 hover:bg-navy-700/5 disabled:text-slate-300 disabled:hover:bg-transparent transition-colors cursor-pointer"
                                        >
                                            <ChevronLeft className="w-4 h-4" aria-hidden="true" /> <span className="hidden sm:inline">Précédent</span>
                                        </button>
                                        <div className="flex items-center gap-1.5" aria-label={`Partie ${currentSlide} sur ${totalSlides}`}>
                                            {Array.from({ length: totalSlides }, (_, i) => (
                                                <button
                                                    key={i}
                                                    type="button"
                                                    onClick={() => setCurrentSlide(i + 1)}
                                                    aria-label={`Partie ${i + 1}`}
                                                    aria-current={currentSlide === i + 1 ? 'step' : undefined}
                                                    className={`h-1.5 rounded-full transition-all cursor-pointer ${currentSlide === i + 1 ? 'w-5 bg-brand-500' : 'w-1.5 bg-navy-700/20 hover:bg-navy-700/40'}`}
                                                />
                                            ))}
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setCurrentSlide(prev => Math.min(totalSlides, prev + 1))}
                                            disabled={currentSlide === totalSlides}
                                            className="inline-flex items-center gap-1 rounded-full bg-navy-700 px-4 py-2 text-sm font-bold text-white hover:bg-navy-800 disabled:bg-navy-700/30 transition-colors cursor-pointer"
                                        >
                                            <span className="hidden sm:inline">Suivant</span> <ChevronRight className="w-4 h-4" aria-hidden="true" />
                                        </button>
                                    </div>
                                )}

                                {/* Ressources du module : étude de cas PDF + dashboard */}
                                {(selectedModule.attachment_url || selectedModule.dashboard_url) && (() => {
                                    const backendBase = API_BASE_URL.replace(/\/api$/, '');
                                    return (
                                        <section className="mt-12 pt-8 border-t border-navy-700/10">
                                            <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.16em] text-brand-700 mb-4">
                                                <Star className="w-4 h-4 text-brand-500" aria-hidden="true" /> Ressources – étude de cas
                                            </p>
                                            <div className="flex flex-wrap gap-x-6 gap-y-3">
                                                {selectedModule.attachment_url && (
                                                    <a href={`${backendBase}${selectedModule.attachment_url}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-sm font-bold text-navy-700 hover:text-brand-700 transition-colors">
                                                        <FileText className="w-4 h-4 text-brand-600" aria-hidden="true" /> Rapport d'analyse UNIWAX 2026
                                                    </a>
                                                )}
                                                {selectedModule.dashboard_url && (
                                                    <a href={selectedModule.dashboard_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-sm font-bold text-navy-700 hover:text-brand-700 transition-colors">
                                                        <ExternalLink className="w-4 h-4 text-brand-600" aria-hidden="true" /> Dashboard analytique
                                                    </a>
                                                )}
                                            </div>
                                        </section>
                                    );
                                })()}

                                {/* Valider le module */}
                                <section className="mt-12 py-8 border-y border-navy-700/10 flex flex-col sm:flex-row sm:items-center gap-5 justify-between">
                                    {isCompleted ? (
                                        <div>
                                            <p className="flex items-center gap-2 text-lg font-extrabold text-navy-700">
                                                <CheckCircle className="w-5 h-5 text-brand-500" aria-hidden="true" /> Module validé
                                            </p>
                                            {hasQuiz && bestScore != null && <p className="text-sm text-slate-500 mt-1">Meilleur score au quiz : {bestScore} %</p>}
                                        </div>
                                    ) : hasQuiz ? (
                                        <div>
                                            <p className="text-lg font-extrabold text-navy-700">Testez vos connaissances</p>
                                            <p className="text-sm text-slate-500 mt-1">Réussissez le quiz ({quizPassingScore} % minimum) pour valider ce module.</p>
                                        </div>
                                    ) : hasProfileQuiz ? (
                                        <div>
                                            <p className="text-lg font-extrabold text-navy-700">Définissez votre profil d'investisseur</p>
                                            <p className="text-sm text-slate-500 mt-1">Répondez au questionnaire ci-dessus pour valider ce module.</p>
                                        </div>
                                    ) : (
                                        <div>
                                            <p className="text-lg font-extrabold text-navy-700">Vous avez terminé la lecture ?</p>
                                            <p className="text-sm text-slate-500 mt-1">Marquez le module comme terminé pour avancer dans le parcours.</p>
                                        </div>
                                    )}

                                    <div className="flex flex-wrap items-center gap-3 shrink-0">
                                        {hasQuiz && (
                                            <Link
                                                to={`/learn/${selectedModule.slug}/quiz`}
                                                className={`inline-flex items-center gap-2 rounded-lg px-6 py-3 text-sm font-bold transition-colors ${isCompleted ? 'text-navy-700 hover:text-brand-700' : 'bg-brand-500 text-navy-900 hover:bg-brand-400'}`}
                                            >
                                                <Brain className="w-4 h-4" aria-hidden="true" /> {isCompleted ? 'Refaire le quiz' : 'Passer le quiz'}
                                            </Link>
                                        )}
                                        {!hasQuiz && !hasProfileQuiz && !isCompleted && (
                                            <button
                                                type="button"
                                                onClick={() => handleMarkAsCompleted(selectedModule.slug)}
                                                data-tour="mark-complete"
                                                className="inline-flex items-center gap-2 rounded-lg bg-navy-700 px-6 py-3 text-sm font-bold text-white hover:bg-navy-800 transition-colors cursor-pointer"
                                            >
                                                <Award className="w-4 h-4" aria-hidden="true" /> Marquer comme terminé
                                            </button>
                                        )}
                                        {hasProfileQuiz && !isCompleted && (
                                            <button
                                                type="button"
                                                onClick={() => document.querySelector('[data-profile-quiz]')?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                                                className="inline-flex items-center gap-2 rounded-lg bg-navy-700 px-6 py-3 text-sm font-bold text-white hover:bg-navy-800 transition-colors cursor-pointer"
                                            >
                                                <Target className="w-4 h-4" aria-hidden="true" /> Définir mon profil
                                            </button>
                                        )}
                                        {isCompleted && nextModule && (
                                            <Link to={`/learn/${nextModule.slug}`} className="inline-flex items-center gap-2 rounded-lg bg-navy-700 px-6 py-3 text-sm font-bold text-white hover:bg-navy-800 transition-colors">
                                                Module suivant <ChevronRight className="w-4 h-4" aria-hidden="true" />
                                            </Link>
                                        )}
                                    </div>
                                </section>

                                {/* Tuteur (mobile) */}
                                <button
                                    type="button"
                                    onClick={() => setShowAITutor(true)}
                                    className="lg:hidden mt-6 flex items-center gap-2 text-sm font-semibold text-navy-700 hover:text-brand-700 transition-colors cursor-pointer"
                                >
                                    <HelpCircle className="w-4 h-4 text-brand-600" aria-hidden="true" />
                                    Je ne comprends pas quelque chose — demander au tuteur IA
                                </button>

                                {/* Commentaires — key : repartir de zéro à chaque module */}
                                <div className="mt-12">
                                    <ArticleInteractions key={selectedModule.id} articleId={selectedModule.id} />
                                </div>
                            </>
                        )}

                        {/* Module précédent / suivant */}
                        <nav aria-label="Modules voisins" className="mt-12 pt-8 border-t border-navy-700/10 grid sm:grid-cols-2 gap-6">
                            {prevModule ? (
                                <Link to={`/learn/${prevModule.slug}`} className="group">
                                    <span className="flex items-center gap-1 text-xs font-bold uppercase tracking-wide text-slate-400"><ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" /> Précédent</span>
                                    <span className="mt-1 block font-bold text-navy-700 group-hover:text-brand-700 transition-colors leading-snug">
                                        <span className="font-mono text-brand-600 mr-2">{String(prevModule.order_index ?? 0).padStart(2, '0')}</span>{prevModule.title}
                                    </span>
                                </Link>
                            ) : <span />}
                            {nextModule && (
                                <Link to={`/learn/${nextModule.slug}`} className="group sm:text-right">
                                    <span className="flex items-center gap-1 sm:justify-end text-xs font-bold uppercase tracking-wide text-slate-400">Suivant <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" /></span>
                                    <span className="mt-1 block font-bold text-navy-700 group-hover:text-brand-700 transition-colors leading-snug">
                                        <span className="font-mono text-brand-600 mr-2">{String(nextModule.order_index ?? 0).padStart(2, '0')}</span>{nextModule.title}
                                        {needsPurchase(nextModule) && <Crown className="inline w-3.5 h-3.5 ml-1.5 text-brand-600 -mt-0.5" aria-label="Premium" />}
                                    </span>
                                </Link>
                            )}
                        </nav>

                        <p className="text-[11px] text-slate-400 italic border-t border-navy-700/10 pt-6 mt-10">
                            Académie AfriBourse · Module {selectedModule.order_index ?? 0} · Informations éducatives uniquement, pas un conseil en investissement.
                        </p>
                    </article>

                    {sidebar}
                </div>

                {/* Tuteur IA flottant (mobile) */}
                {canRead && !showAITutor && (
                    <button
                        type="button"
                        onClick={() => setShowAITutor(true)}
                        aria-label="Ouvrir le tuteur IA"
                        className="lg:hidden fixed bottom-20 right-4 z-40 rounded-full bg-navy-700 p-3.5 text-white shadow-xl shadow-navy-900/30 hover:bg-navy-800 transition-colors"
                    >
                        <MessageSquarePlus className="w-5 h-5" aria-hidden="true" />
                    </button>
                )}

                {sharedOverlays}
            </div>
        );
    }

    // --- AFFICHAGE LISTE DES MODULES ---
    const completedCount = progress.filter(p => p.is_completed).length;
    // Total sur TOUS les modules (et non la catégorie filtrée, qui faisait dépasser 100 %)
    const totalModules = allModules.filter(m => m.is_published).length || modules.length;
    const progressPercentage = totalModules > 0 ? Math.min(100, Math.round((completedCount / totalModules) * 100)) : 0;

    // Module de reprise : 1) dernier module ouvert non terminé, 2) dernier module entamé
    // (quiz tenté) non terminé, 3) premier module non terminé dans l'ordre du parcours.
    const orderedModules = [...allModules]
        .filter(m => m.is_published)
        .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));
    const resumeModule: LearningModule | null = (() => {
        if (orderedModules.length === 0) return null;
        let lastSlug: string | null = null;
        try { lastSlug = localStorage.getItem(lastModuleKey); } catch { /* stockage indisponible */ }
        const lastOpened = lastSlug ? orderedModules.find(m => m.slug === lastSlug && !isModuleCompleted(m.slug)) : undefined;
        if (lastOpened) return lastOpened;
        const started = progress
            .filter(p => !p.is_completed && p.last_accessed_at)
            .sort((a, b) => new Date(b.last_accessed_at!).getTime() - new Date(a.last_accessed_at!).getTime())[0];
        const startedModule = started ? orderedModules.find(m => m.slug === started.module.slug) : undefined;
        if (startedModule) return startedModule;
        return orderedModules.find(m => !isModuleCompleted(m.slug)) ?? null;
    })();
    const hasStarted = completedCount > 0 || progress.length > 0;
    const resumeIsPaywalled = !!resumeModule
        && needsPurchase(resumeModule);

    const openResumeModule = () => {
        if (!resumeModule) return;
        if (!isLoggedIn) { navigate('/signup'); return; }
        if (resumeIsPaywalled) { setShowModulePaywall(true); return; }
        trackAction(ACTION_TYPES.START_MODULE, 'Reprise du parcours', {
            moduleSlug: resumeModule.slug,
            moduleTitle: resumeModule.title,
            moduleLevel: resumeModule.difficulty_level,
            source: 'resume_button',
        });
        setSelectedModule(resumeModule);
        window.scrollTo({ top: 0 });
    };

    // --- Données pour le certificat ---
    const publishedModules = allModules.filter(m => m.is_published);
    const allModulesCompleted =
        isLoggedIn &&
        publishedModules.length > 0 &&
        publishedModules.every(m => progress.some(p => p.module.slug === m.slug && p.is_completed));

    const certCompletedProgress = progress.filter(p => p.is_completed);
    const scoresWithQuiz = certCompletedProgress.filter(p => p.quiz_score !== null && p.quiz_score !== undefined);
    const certAverageScore = scoresWithQuiz.length > 0
        ? Math.round(scoresWithQuiz.reduce((sum, p) => sum + (p.quiz_score ?? 0), 0) / scoresWithQuiz.length)
        : 87;

    const certDates = certCompletedProgress
        .filter(p => p.completed_at)
        .map(p => new Date(p.completed_at!).getTime());
    const certDurationDays = certDates.length >= 2
        ? Math.max(1, Math.ceil((Math.max(...certDates) - Math.min(...certDates)) / (1000 * 60 * 60 * 24)))
        : certDates.length === 1 ? 1 : 14;

    const certUserName = [userProfile?.name, userProfile?.lastname]
        .filter(Boolean)
        .join(' ') || 'Investisseur';

    const certId = (() => {
        const uid = userProfile?.id || 'anon';
        const hash = uid.split('').reduce((acc: number, c: string) => ((acc * 31 + c.charCodeAt(0)) & 0xfffff), 0);
        return `AF-${new Date().getFullYear()}-${String(Math.abs(hash)).padStart(5, '0')}`;
    })();

    return (
        <div className="max-w-[1680px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-12">
            <Helmet>
                <title>Formation Investissement BRVM — 20 Modules, 9 Gratuits | AfriBourse</title>
                <meta name="description" content="Apprenez à investir sur la BRVM avec 20 modules structurés, des quiz, un tuteur IA et des certificats. 9 modules gratuits pour démarrer, puis la Formation Complète en accès à vie." />
                <meta name="keywords" content="brvm, formation brvm, apprendre brvm, investir brvm, brvm formation gratuite, cours brvm gratuit, brvm bourse débutant, comment investir brvm, brvm action formation, bourse afrique formation, UEMOA investissement formation, éducation financière Afrique" />
                <link rel="canonical" href={`${SITE_URL}/learn`} />
                <meta property="og:type" content="website" />
                <meta property="og:site_name" content="AfriBourse" />
                <meta property="og:title" content="Formation Investissement BRVM — 20 Modules, 9 Gratuits | AfriBourse" />
                <meta property="og:description" content="20 modules sur l'investissement BRVM dont 9 gratuits, avec quiz, tuteur IA et certificats." />
                <meta property="og:image" content={OG_IMAGE} />
                <meta property="og:image:width" content="1200" />
                <meta property="og:image:height" content="630" />
                <meta property="og:url" content={`${SITE_URL}/learn`} />
                <meta name="twitter:card" content="summary_large_image" />
                <meta name="twitter:site" content="@AfriBourse" />
                <meta name="twitter:title" content="Formation BRVM — 9 Modules Gratuits | AfriBourse" />
                <meta name="twitter:description" content="20 modules sur l'investissement BRVM, dont 9 gratuits. Quiz, tuteur IA, certificats." />
                <meta name="twitter:image" content={OG_IMAGE} />
                <script type="application/ld+json">{JSON.stringify({
                  "@context": "https://schema.org",
                  "@type": "BreadcrumbList",
                  "itemListElement": [
                    { "@type": "ListItem", "position": 1, "name": "Accueil", "item": "https://www.africbourse.com/" },
                    { "@type": "ListItem", "position": 2, "name": "Formation", "item": "https://www.africbourse.com/learn" }
                  ]
                })}</script>
                <script type="application/ld+json">{JSON.stringify({
                  "@context": "https://schema.org",
                  "@type": "Course",
                  "@id": "https://www.africbourse.com/learn#course",
                  "name": "Formation Investissement BRVM",
                  "description": "Formation complète en investissement boursier sur la BRVM. 20 modules couvrant les bases, l'analyse technique, fondamentale et les stratégies avancées.",
                  "url": "https://www.africbourse.com/learn",
                  "provider": {
                    "@type": "EducationalOrganization",
                    "@id": "https://www.africbourse.com/#organization",
                    "name": "AfriBourse",
                    "url": "https://www.africbourse.com"
                  },
                  "inLanguage": "fr",
                  "isAccessibleForFree": true,
                  "educationalLevel": "Débutant à Avancé",
                  "teaches": ["Investissement boursier", "Analyse technique", "Analyse fondamentale", "BRVM", "Marchés financiers africains"],
                  "hasCourseInstance": {
                    "@type": "CourseInstance",
                    "courseMode": "online",
                    "inLanguage": "fr"
                  }
                })}</script>
            </Helmet>
            {showCertificate && (
                <CertificateModal
                    onClose={() => setShowCertificate(false)}
                    userName={certUserName}
                    modulesCompleted={certCompletedProgress.length}
                    totalModules={publishedModules.length}
                    averageScore={certAverageScore}
                    durationDays={certDurationDays}
                    certId={certId}
                />
            )}

            <PremiumPaywall
                isOpen={showCertPaywall}
                onClose={() => setShowCertPaywall(false)}
                feature="Le téléchargement et le partage du certificat officiel AfriBourse sont réservés aux abonnés Premium"
                plan="investisseur-plus"
            />
            {/* Paywall Formation Complète (cartes de la liste + bouton Reprendre) */}
            <PremiumPaywall
                isOpen={showModulePaywall}
                onClose={() => setShowModulePaywall(false)}
                feature={`Ce module fait partie de la Formation Complète (${FORMATION_PREMIUM_RANGE})`}
                plan="premium-modules"
            />

            <div className="lg:grid lg:grid-cols-[250px_minmax(0,1fr)] lg:gap-12 xl:gap-16">

                {/* ── Barre latérale : thèmes (défilement horizontal sur mobile) ── */}
                <aside className="mb-8 lg:mb-0 lg:border-r lg:border-navy-700/10 lg:pr-6">
                    <nav aria-label="Thèmes de formation" className="lg:sticky lg:top-24">
                        <p className="hidden lg:block text-[11px] font-bold uppercase tracking-[0.16em] text-slate-400 mb-3 px-3">
                            Thèmes
                        </p>
                        <ul className="flex lg:flex-col gap-1 overflow-x-auto scrollbar-hide -mx-4 px-4 lg:mx-0 lg:px-0 pb-1 lg:pb-0">
                            {CATEGORIES.map(({ id, label, icon: Icon }) => {
                                const active = selectedCategory === id;
                                const count = id === 'all'
                                    ? publishedModules.length
                                    : publishedModules.filter(m => CATEGORY_FILTERS[id]?.includes(m.order_index ?? -1)).length;
                                return (
                                    <li key={id} className="shrink-0">
                                        <button
                                            type="button"
                                            aria-pressed={active}
                                            onClick={() => setSelectedCategory(id)}
                                            className={`group relative flex items-center gap-3 w-full whitespace-nowrap rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors cursor-pointer ${active
                                                ? 'bg-navy-700/[0.06] text-navy-700'
                                                : 'text-slate-600 hover:bg-navy-700/[0.04] hover:text-navy-700'
                                                }`}
                                        >
                                            {active && (
                                                <span className="absolute left-3 right-3 -bottom-px h-0.5 rounded-full bg-brand-500 lg:left-0 lg:right-auto lg:top-2 lg:bottom-2 lg:h-auto lg:w-0.5" aria-hidden="true" />
                                            )}
                                            <Icon className={`w-[18px] h-[18px] shrink-0 transition-colors ${active ? 'text-brand-600' : 'text-slate-400 group-hover:text-brand-600'}`} aria-hidden="true" />
                                            <span className="flex-1 text-left">{label}</span>
                                            {count > 0 && (
                                                <span className="hidden lg:inline text-xs font-medium tabular-nums text-slate-400">{count}</span>
                                            )}
                                        </button>
                                    </li>
                                );
                            })}

                            <li className="shrink-0 lg:mt-4 lg:pt-4 lg:border-t lg:border-navy-700/10 flex items-center">
                                <span className="lg:hidden w-px h-5 bg-navy-700/15 mx-1" aria-hidden="true" />
                                <Link
                                    to="/time-machine"
                                    className="group flex items-center gap-3 w-full whitespace-nowrap rounded-lg px-3 py-2.5 text-sm font-semibold text-slate-600 hover:bg-navy-700/[0.04] hover:text-navy-700 transition-colors"
                                >
                                    <History className="w-[18px] h-[18px] shrink-0 text-slate-400 group-hover:text-brand-600 transition-colors" aria-hidden="true" />
                                    <span className="flex-1 text-left">Time Machine</span>
                                    <span className="text-[9px] font-bold uppercase tracking-wide bg-brand-500 text-navy-900 px-1.5 py-0.5 rounded-full leading-none">Nouveau</span>
                                </Link>
                            </li>
                        </ul>

                        {/* Progression (bureau) */}
                        {isLoggedIn && gamificationSummary && (
                            <dl className="hidden lg:block mt-8 pt-6 border-t border-navy-700/10 space-y-3 px-3 text-sm">
                                <div className="flex items-center gap-3 text-slate-600">
                                    <TrendingUp className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
                                    <dt className="sr-only">Niveau</dt>
                                    <dd>Niveau {gamificationSummary.xp.level} · <span className="font-semibold text-navy-700">{gamificationSummary.xp.title}</span></dd>
                                </div>
                                <div className="flex items-center gap-3 text-slate-600">
                                    <Flame className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
                                    <dt className="sr-only">Série</dt>
                                    <dd>{gamificationSummary.streak.current_streak} jour{gamificationSummary.streak.current_streak > 1 ? 's' : ''} de suite</dd>
                                </div>
                                <div className="flex items-center gap-3 text-slate-600">
                                    <Zap className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
                                    <dt className="sr-only">Expérience</dt>
                                    <dd className="tabular-nums">{gamificationSummary.xp.total_xp.toLocaleString('fr-FR')} XP</dd>
                                </div>
                                {!allModulesCompleted && (
                                    <div className="flex items-center gap-3 text-slate-600">
                                        <Award className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
                                        <dt className="sr-only">Certificat</dt>
                                        <dd>Certificat : encore {Math.max(0, totalModules - completedCount)} module{totalModules - completedCount > 1 ? 's' : ''}</dd>
                                    </div>
                                )}
                            </dl>
                        )}
                    </nav>
                </aside>

                {/* ── Colonne principale ── */}
                <div className="min-w-0">
                {/* En-tête, posé sur la page */}
                <header className="mb-10 md:mb-14">
                    <p className="flex items-center gap-3 text-xs font-bold uppercase tracking-[0.18em] text-brand-700 mb-4">
                        <span className="h-0.5 w-8 bg-brand-500" aria-hidden="true" />
                        Académie AfriBourse
                    </p>
                    <h1 className="text-3xl md:text-5xl font-extrabold text-navy-700 leading-[1.1] tracking-tight">
                        Académie de l'<span className="text-brand-600">Investissement</span>
                    </h1>
                    <p className="mt-3 text-base md:text-lg text-slate-600 max-w-2xl">
                        {totalModules || 20} modules courts, des quiz et un certificat — à votre rythme.
                    </p>
                </header>

                {moduleZeroStep && (
                    <div className="mb-10">
                        <JourneyBanner
                            step={2}
                            title="Termine le module 0 « Prêt pour le décollage ? »"
                            action={
                                <Link to={MODULE_ZERO_URL} className="inline-flex h-10 items-center px-4 rounded-lg bg-brand-500 text-sm font-bold text-navy-900 hover:bg-brand-400 whitespace-nowrap">
                                    Ouvrir le module
                                </Link>
                            }
                        >
                            5 minutes de lecture, puis clique sur « Marquer comme terminé » en bas du module.
                        </JourneyBanner>
                    </div>
                )}
                <PageTour id="learn" steps={LEARN_TOUR} enabled={!loading && !moduleZeroStep} />


                    {/* Reprendre là où l'on s'est arrêté */}
                    {!allModulesCompleted && resumeModule && (
                        <section className="pb-8 mb-8 border-b border-navy-700/10" aria-label="Reprise du parcours" data-tour="learn-resume">
                            <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-brand-700 mb-2">
                                {!isLoggedIn ? 'Commencer le parcours' : hasStarted ? 'Reprendre là où vous vous êtes arrêté' : 'Commencer le parcours'}
                            </p>
                            <div className="flex flex-col sm:flex-row sm:items-end gap-5 sm:gap-8">
                                <div className="min-w-0 flex-1">
                                    <p className="text-xl md:text-2xl font-extrabold text-navy-700 leading-snug">
                                        <span className="font-mono text-brand-600 mr-2 tabular-nums">{String(resumeModule.order_index ?? 0).padStart(2, '0')}</span>
                                        {resumeModule.title}
                                    </p>
                                    {isLoggedIn && (
                                        <div className="mt-4 flex items-center gap-3">
                                            <div className="h-1.5 flex-1 rounded-full bg-navy-700/10 overflow-hidden" role="progressbar" aria-valuenow={progressPercentage} aria-valuemin={0} aria-valuemax={100} aria-label="Progression du parcours">
                                                <div className="h-full rounded-full bg-brand-500 transition-all duration-700" style={{ width: `${progressPercentage}%` }} />
                                            </div>
                                            <span className="text-xs font-semibold tabular-nums text-slate-500 whitespace-nowrap">
                                                {completedCount}/{totalModules} · {progressPercentage} %
                                            </span>
                                        </div>
                                    )}
                                </div>
                                <button
                                    type="button"
                                    onClick={openResumeModule}
                                    className={`inline-flex shrink-0 items-center justify-center gap-2 rounded-lg px-6 py-3 text-sm font-bold transition-colors active:scale-95 cursor-pointer ${resumeIsPaywalled
                                        ? 'bg-brand-500 text-navy-900 hover:bg-brand-400'
                                        : 'bg-navy-700 text-white hover:bg-navy-800'
                                        }`}
                                >
                                    {!isLoggedIn
                                        ? 'Créer mon compte gratuit'
                                        : resumeIsPaywalled
                                            ? <><Crown className="w-4 h-4" aria-hidden="true" /> Débloquer la suite</>
                                            : hasStarted ? 'Continuer' : 'Commencer'}
                                    <ChevronRight className="w-4 h-4" aria-hidden="true" />
                                </button>
                            </div>

                            {/* Progression (mobile / tablette) */}
                            {isLoggedIn && gamificationSummary && (
                                <p className="lg:hidden mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-600">
                                    <span className="inline-flex items-center gap-1.5"><TrendingUp className="w-4 h-4 text-brand-600" aria-hidden="true" />Niveau {gamificationSummary.xp.level}</span>
                                    <span className="inline-flex items-center gap-1.5"><Flame className="w-4 h-4 text-brand-600" aria-hidden="true" />{gamificationSummary.streak.current_streak} j</span>
                                    <span className="inline-flex items-center gap-1.5 tabular-nums"><Zap className="w-4 h-4 text-brand-600" aria-hidden="true" />{gamificationSummary.xp.total_xp.toLocaleString('fr-FR')} XP</span>
                                </p>
                            )}
                        </section>
                    )}

                    {/* Parcours terminé : certificat */}
                    {allModulesCompleted && (
                        <section className="pb-8 mb-8 border-b border-navy-700/10 flex flex-col sm:flex-row sm:items-center gap-5">
                            {userHasInvestisseurPlus
                                ? <Award className="w-10 h-10 text-brand-500 shrink-0" aria-hidden="true" />
                                : <Crown className="w-10 h-10 text-brand-500 shrink-0" aria-hidden="true" />}
                            <div className="flex-1">
                                <p className="text-xl font-extrabold text-navy-700">
                                    {userHasInvestisseurPlus ? 'Félicitations ! Parcours complété' : 'Parcours complété — Certificat verrouillé'}
                                </p>
                                <p className="mt-1 text-sm text-slate-600">
                                    {userHasInvestisseurPlus
                                        ? 'Vous avez terminé tous les modules du Parcours Investisseur BRVM. Votre certificat est disponible.'
                                        : 'Passez à Investisseur+ pour débloquer et télécharger votre certificat officiel AfriBourse.'}
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => userHasInvestisseurPlus ? setShowCertificate(true) : setShowCertPaywall(true)}
                                className={`inline-flex shrink-0 items-center justify-center gap-2 rounded-lg px-5 py-2.5 text-sm font-bold transition-colors active:scale-95 cursor-pointer ${userHasInvestisseurPlus
                                    ? 'bg-navy-700 text-white hover:bg-navy-800'
                                    : 'bg-brand-500 text-navy-900 hover:bg-brand-400'
                                    }`}
                            >
                                {userHasInvestisseurPlus
                                    ? <><Award className="w-4 h-4" aria-hidden="true" /> Voir mon certificat</>
                                    : <><Crown className="w-4 h-4" aria-hidden="true" /> Débloquer le certificat</>}
                            </button>
                        </section>
                    )}

                    {/* Gratuit / Formation Complète */}
                    {!loading && !error && allModules.some(needsPurchase) && (
                        <p className="mb-6 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600">
                            <GraduationCap className="w-4 h-4 text-brand-600 shrink-0" aria-hidden="true" />
                            <span><strong className="text-navy-700">{FORMATION_FREE_COUNT} modules gratuits</strong> ({FORMATION_FREE_RANGE}) ·</span>
                            <span><strong className="text-navy-700">{FORMATION_PREMIUM_COUNT} modules avancés</strong> ({FORMATION_PREMIUM_RANGE}) dans la</span>
                            <Link to="/formation?src=learn_banner" className="inline-flex items-center gap-1 font-bold text-brand-700 hover:text-brand-800 underline decoration-brand-300 underline-offset-4">
                                Formation Complète · {FORMATION_PRICE_LABEL}
                                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                            </Link>
                        </p>
                    )}

                    {loading && (
                        <div className="flex flex-col items-center justify-center min-h-[40vh]" role="status">
                            <div className="animate-spin rounded-full h-10 w-10 border-[3px] border-navy-100 border-t-brand-500 mb-4" />
                            <p className="text-slate-500 text-sm font-medium">Chargement des modules…</p>
                        </div>
                    )}

                    {!loading && error && (
                        <div className="py-16 text-center">
                            <AlertTriangle className="w-10 h-10 mx-auto text-brand-600 mb-4" aria-hidden="true" />
                            <h3 className="text-xl font-bold text-navy-700 mb-2">Erreur de chargement</h3>
                            <p className="text-slate-600 mb-6">{error}</p>
                            <button
                                type="button"
                                onClick={() => loadData()}
                                className="px-6 py-3 bg-navy-700 text-white rounded-lg hover:bg-navy-800 transition-colors font-semibold cursor-pointer"
                            >
                                Réessayer
                            </button>
                        </div>
                    )}

                    {/* ── Modules : grille éditoriale (numéro + filet, titre, infos, résumé, liens) ── */}
                    {!loading && !error && modules.length > 0 && (
                        <>
                            {/* Légende des filets */}
                            <p className="mb-8 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-500" aria-hidden="true">
                                <span className="inline-flex items-center gap-2"><span className="h-1 w-5 rounded-full bg-brand-500" />Terminé</span>
                                <span className="inline-flex items-center gap-2"><span className="h-1 w-5 rounded-full bg-navy-700" />Disponible</span>
                                <span className="inline-flex items-center gap-2"><span className="h-1 w-5 rounded-full bg-[repeating-linear-gradient(90deg,#F48418_0_4px,transparent_4px_7px)]" />Premium</span>
                                <span className="inline-flex items-center gap-2"><span className="h-1 w-5 rounded-full bg-navy-700/15" />Verrouillé</span>
                            </p>

                            <ol className="grid sm:grid-cols-2 2xl:grid-cols-3 gap-x-12 gap-y-14" data-tour="learn-modules">
                                {modules.map((module, index) => {
                                    const isCompleted = isModuleCompleted(module.slug);
                                    const isUnlocked = isModuleUnlocked(module);
                                    const previousModule = getPreviousIncompleteModule(module);
                                    // Module payant non débloqué : le paywall prime sur le verrou de progression,
                                    // pour que l'offre soit visible là où l'intention d'achat est la plus forte.
                                    const isPaywalled = needsPurchase(module);
                                    const isPremiumIncluded = isPremiumModule(module.order_index ?? 0) && !isPaywalled;
                                    const isSequenceLocked = !isUnlocked && !isPaywalled;
                                    const num = module.order_index ?? index + 1;
                                    const started = progress.some(p => p.module.slug === module.slug && !p.is_completed);

                                    const track = (source: string) => trackAction(ACTION_TYPES.START_MODULE, 'Ouverture de module', {
                                        moduleSlug: module.slug,
                                        moduleTitle: module.title,
                                        moduleLevel: module.difficulty_level,
                                        source,
                                    });

                                    const rule = isCompleted
                                        ? 'bg-brand-500'
                                        : isPaywalled
                                            ? 'bg-[repeating-linear-gradient(90deg,#F48418_0_6px,transparent_6px_10px)]'
                                            : isSequenceLocked
                                                ? 'bg-navy-700/15'
                                                : 'bg-navy-700';

                                    const linkCls = 'inline-flex items-center gap-1 text-sm font-semibold text-navy-700 hover:text-brand-700 underline-offset-4 hover:underline transition-colors cursor-pointer';

                                    return (
                                        <li key={module.id} className={`flex flex-col ${isSequenceLocked ? 'opacity-60' : ''}`}>
                                            {/* Numéro + filet */}
                                            <div className="flex items-center gap-3 mb-3" aria-hidden="true">
                                                <span className={`text-4xl font-extrabold tabular-nums leading-none tracking-tight ${isCompleted ? 'text-brand-600' : 'text-navy-700'}`}>
                                                    {num}
                                                </span>
                                                <span className={`h-1 flex-1 rounded-full ${rule}`} />
                                            </div>

                                            <h3 className="text-xl font-bold text-navy-700 leading-snug">
                                                <Link
                                                    to={`/learn/${module.slug}`}
                                                    onClick={() => track('learn_grid_title')}
                                                    className="hover:text-brand-700 transition-colors"
                                                >
                                                    <span className="sr-only">Module {num} : </span>
                                                    {module.title}
                                                </Link>
                                            </h3>

                                            {/* Infos */}
                                            <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500">
                                                <span>{module.duration_minutes || 15} min</span>
                                                <span aria-hidden="true">·</span>
                                                <span>{module.content_type === 'video' ? 'Vidéo' : 'Article'}{module.has_quiz ? ' + quiz' : ''}</span>
                                                <span aria-hidden="true">·</span>
                                                <span>{getDifficultyLabel(module.difficulty_level)}</span>
                                                {isCompleted && (
                                                    <span className="inline-flex items-center gap-1 font-semibold text-brand-700">
                                                        <CheckCircle className="w-3.5 h-3.5" aria-hidden="true" /> Terminé
                                                    </span>
                                                )}
                                                {isPaywalled && (
                                                    <span className="inline-flex items-center gap-1 font-semibold text-brand-700">
                                                        <Crown className="w-3.5 h-3.5" aria-hidden="true" /> Premium · {FORMATION_PRICE_LABEL}
                                                    </span>
                                                )}
                                                {isPremiumIncluded && !isCompleted && (
                                                    <span className="inline-flex items-center gap-1 font-semibold text-navy-700">
                                                        <Crown className="w-3.5 h-3.5 text-brand-500" aria-hidden="true" /> Premium · inclus
                                                    </span>
                                                )}
                                            </p>

                                            {module.description && (
                                                <p className="mt-3 text-[15px] text-slate-600 leading-relaxed line-clamp-4 flex-1">
                                                    {module.description}
                                                </p>
                                            )}

                                            {/* Liens d'action */}
                                            <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
                                                {isPaywalled ? (
                                                    <button type="button" onClick={() => setShowModulePaywall(true)} className="inline-flex items-center gap-1.5 text-sm font-bold text-brand-700 hover:text-brand-800 hover:underline underline-offset-4 cursor-pointer">
                                                        <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                                        Débloquer · {FORMATION_PRICE_LABEL}
                                                    </button>
                                                ) : isSequenceLocked ? (
                                                    <span className="inline-flex items-center gap-1.5 text-sm text-slate-500">
                                                        <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                                                        {previousModule ? <>Après « {previousModule.title} »</> : 'Verrouillé'}
                                                    </span>
                                                ) : (
                                                    <>
                                                        <Link to={`/learn/${module.slug}`} onClick={() => track('learn_grid')} className={linkCls}>
                                                            {isCompleted ? 'Revoir le module' : started ? 'Continuer' : 'Voir le module'}
                                                            <ChevronRight className="w-4 h-4" aria-hidden="true" />
                                                        </Link>
                                                        {module.has_quiz && (
                                                            <Link to={`/learn/${module.slug}/quiz`} onClick={() => track('learn_grid_quiz')} className={linkCls}>
                                                                {isCompleted ? 'Refaire le quiz' : 'Faire le quiz'}
                                                            </Link>
                                                        )}
                                                    </>
                                                )}
                                            </div>
                                        </li>
                                    );
                                })}
                            </ol>
                        </>
                    )}

                    {!loading && !error && modules.length === 0 && (
                        <div className="py-20 text-center">
                            <BookOpen className="w-12 h-12 mx-auto text-navy-700/20 mb-5" aria-hidden="true" />
                            <h3 className="text-xl font-bold text-navy-700 mb-2">Aucun module trouvé</h3>
                            <p className="text-slate-500">
                                {selectedCategory === 'all'
                                    ? 'Aucun module disponible pour le moment.'
                                    : 'Aucun module trouvé dans cette catégorie.'}
                            </p>
                        </div>
                    )}

                    {/* Webinaires */}
                    <section className="mt-16 pt-10 border-t border-navy-700/10 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
                        <div>
                            <p className="flex items-center gap-3 text-xs font-bold uppercase tracking-[0.18em] text-brand-700 mb-3">
                                <span className="h-0.5 w-8 bg-brand-500" aria-hidden="true" />
                                Formation live
                            </p>
                            <h3 className="text-2xl font-extrabold text-navy-700">Rejoignez nos webinaires de formation</h3>
                            <p className="mt-1 text-slate-600">Des sessions en direct avec nos experts, pour aller plus loin.</p>
                        </div>
                        <Link
                            to="/webinaires-eco"
                            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg bg-brand-500 px-6 py-3 text-sm font-bold text-navy-900 hover:bg-brand-400 transition-colors"
                        >
                            Voir les webinaires
                            <ChevronRight className="w-4 h-4" aria-hidden="true" />
                        </Link>
                    </section>
                </div>
            </div>
        </div>
    );
}