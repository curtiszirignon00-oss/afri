// src/components/RouteErrorBoundary.tsx
// Boundary au niveau de la page (dans <main>) : un crash de page laisse le Header,
// la nav mobile et le footer en place, et se réinitialise dès qu'on change de route.
// L'ErrorBoundary global reste le filet de dernier recours (crash du layout/providers).
import { Component, ErrorInfo, ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowLeft, Home, RefreshCw } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { isChunkLoadError, clearSwAndReload } from '../lib/chunkErrors';
import AdminErrorDetails from './errors/AdminErrorDetails';
import { reportClientError } from '../lib/errorReporter';

interface Props {
  children: ReactNode;
  /** Changement de valeur (ex. pathname) → la boundary se réinitialise */
  resetKey: string;
}

interface State {
  error: Error | null;
  componentStack: string | null;
  code: string | null;
  retries: number;
}

export default class RouteErrorBoundary extends Component<Props, State> {
  state: State = { error: null, componentStack: null, code: null, retries: 0 };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[RouteErrorBoundary]', error, info?.componentStack);
    // Chunk après deploy : attendu, pas un bug → pas de remontée
    const code = isChunkLoadError(error) ? null : reportClientError(error, 'route', info?.componentStack);
    this.setState({ componentStack: info?.componentStack ?? null, code });
  }

  componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null, componentStack: null, code: null, retries: 0 });
    }
  }

  private retry = () => {
    this.setState((s) => ({ error: null, componentStack: null, code: null, retries: s.retries + 1 }));
  };

  render() {
    const { error, componentStack, code, retries } = this.state;
    if (!error) return this.props.children;
    return (
      <RouteErrorFallback
        error={error}
        componentStack={componentStack}
        code={code}
        // Après deux essais infructueux, un rechargement complet a plus de chances de réussir
        onRetry={retries < 2 && !isChunkLoadError(error) ? this.retry : null}
      />
    );
  }
}

function RouteErrorFallback({
  error,
  componentStack,
  code,
  onRetry,
}: {
  error: Error;
  componentStack: string | null;
  code: string | null;
  onRetry: (() => void) | null;
}) {
  const navigate = useNavigate();
  const { userProfile } = useAuth();
  const isAdmin = userProfile?.role === 'admin';
  const chunkLoad = isChunkLoadError(error);

  const btn = 'inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors';

  return (
    <div className="flex items-center justify-center min-h-[60vh] px-4 py-10">
      <div className="max-w-md w-full bg-white rounded-xl border border-slate-100 p-6 text-center">
        <div className="w-14 h-14 bg-amber-100 rounded-full flex items-center justify-center mx-auto mb-4">
          <AlertTriangle className="w-7 h-7 text-amber-600" />
        </div>
        <h2 className="text-lg font-bold text-navy-900 mb-2">
          {chunkLoad ? 'Nouvelle version disponible' : 'Cette page n’a pas pu s’afficher'}
        </h2>
        <p className="text-slate-600 text-sm mb-6">
          {chunkLoad
            ? 'AfriBourse vient d’être mis à jour. Rechargez la page pour continuer.'
            : 'Un petit souci technique nous empêche d’afficher cette page. Réessayez, ou continuez votre navigation ailleurs.'}
        </p>

        <div className="flex flex-col gap-2">
          {onRetry ? (
            <button type="button" onClick={onRetry} className={`${btn} bg-navy-700 text-white hover:bg-navy-800`}>
              <RefreshCw className="w-4 h-4" /> Réessayer
            </button>
          ) : (
            <button
              type="button"
              onClick={() => (chunkLoad ? clearSwAndReload() : window.location.reload())}
              className={`${btn} bg-navy-700 text-white hover:bg-navy-800`}
            >
              <RefreshCw className="w-4 h-4" /> Recharger la page
            </button>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => navigate(-1)} className={`${btn} bg-slate-100 text-slate-700 hover:bg-slate-200`}>
              <ArrowLeft className="w-4 h-4" /> Retour
            </button>
            <button type="button" onClick={() => navigate('/')} className={`${btn} bg-slate-100 text-slate-700 hover:bg-slate-200`}>
              <Home className="w-4 h-4" /> Accueil
            </button>
          </div>
        </div>

        <p className="text-xs text-slate-400 mt-5">
          Le problème persiste ? <a href="/contact" className="underline hover:text-slate-600">Contactez-nous</a>
          {code && <> en indiquant le code <span className="font-mono font-semibold text-slate-500">{code}</span></>}
        </p>

        {isAdmin && <AdminErrorDetails error={error} componentStack={componentStack} />}
      </div>
    </div>
  );
}
