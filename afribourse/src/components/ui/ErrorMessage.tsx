// src/components/ui/ErrorMessage.tsx
import { AlertTriangle, RefreshCw } from 'lucide-react';
import Button from './Button';

interface ErrorMessageProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  fullScreen?: boolean;
}

export default function ErrorMessage({
  title = 'Une erreur est survenue',
  message,
  onRetry,
  fullScreen = false,
}: ErrorMessageProps) {
  const content = (
    <div className="flex flex-col items-center justify-center text-center">
      <div className="w-14 h-14 bg-red-50 rounded-2xl flex items-center justify-center mb-4">
        <AlertTriangle className="w-7 h-7 text-red-600" aria-hidden="true" />
      </div>
      <h3 className="text-xl font-extrabold text-navy-700 mb-2">{title}</h3>
      <p className="text-slate-600 mb-6 max-w-md">{message}</p>
      {onRetry && (
        <Button variant="primary" onClick={onRetry}>
          <RefreshCw className="w-4 h-4 mr-2" />
          Réessayer
        </Button>
      )}
    </div>
  );

  if (fullScreen) {
    return (
      <div className="flex items-center justify-center min-h-[70vh] bg-white p-4" role="alert">
        {content}
      </div>
    );
  }

  return (
    <div className="border-l-2 border-red-500 bg-red-50 p-6" role="alert">
      {content}
    </div>
  );
}