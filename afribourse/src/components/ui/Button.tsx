// src/components/ui/Button.tsx
import { ButtonHTMLAttributes, forwardRef } from 'react';
import { Loader2 } from 'lucide-react';
import { Link } from 'react-router-dom';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'success' | 'danger' | 'ghost' | 'outline' | 'brand' | 'navy';
  size?: 'sm' | 'md' | 'lg';
  isLoading?: boolean;
  fullWidth?: boolean;
  /** Destination interne : rend un vrai lien (<a href>) au lieu d'un bouton —
   *  ouverture dans un nouvel onglet possible et lien suivi par les moteurs de recherche. */
  to?: string;
}

const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      children,
      variant = 'primary',
      size = 'md',
      isLoading = false,
      fullWidth = false,
      disabled,
      className = '',
      to,
      ...props
    },
    ref
  ) => {
    // Classes de base
    const baseClasses = 'inline-flex items-center justify-center font-semibold rounded-lg transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-offset-2';

    // Variantes de couleur
    const variantClasses = {
      // Charte : action principale en orange (texte bleu nuit), secondaire en contour bleu marine
      primary: 'bg-brand-500 text-navy-900 hover:bg-brand-600 hover:text-white focus:ring-brand-500 disabled:bg-brand-200',
      secondary: 'bg-white border border-navy-700/15 text-navy-700 hover:border-brand-500 focus:ring-brand-500 disabled:text-slate-400',
      success: 'bg-green-600 text-white hover:bg-green-700 focus:ring-green-500 disabled:bg-green-300',
      danger: 'bg-red-600 text-white hover:bg-red-700 focus:ring-red-500 disabled:bg-red-300',
      ghost: 'bg-transparent text-navy-700 hover:bg-navy-700/[0.06] focus:ring-brand-500',
      outline: 'bg-transparent border-2 border-navy-700 text-navy-700 hover:bg-navy-700 hover:text-white focus:ring-navy-500 disabled:border-navy-300 disabled:text-navy-300',
      brand: 'bg-brand-500 text-navy-900 hover:bg-brand-600 hover:text-white focus:ring-brand-500 disabled:bg-brand-200',
      navy: 'bg-navy-700 text-white hover:bg-navy-800 focus:ring-navy-500 disabled:bg-navy-300',
    };

    // Tailles
    const sizeClasses = {
      sm: 'px-3 py-1.5 text-sm',
      md: 'px-4 py-2 text-base',
      lg: 'px-6 py-3 text-lg',
    };

    // Largeur complète
    const widthClass = fullWidth ? 'w-full' : '';

    // Combinaison des classes
    const classes = `
      ${baseClasses}
      ${variantClasses[variant]}
      ${sizeClasses[size]}
      ${widthClass}
      ${disabled || isLoading ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}
      ${className}
    `.trim().replace(/\s+/g, ' ');

    if (to && !disabled) {
      const { onClick, title, id, style, ...rest } = props;
      void rest;
      return (
        <Link
          to={to}
          className={classes}
          onClick={onClick as unknown as React.MouseEventHandler<HTMLAnchorElement>}
          title={title}
          id={id}
          style={style}
          aria-label={props['aria-label']}
        >
          {children}
        </Link>
      );
    }

    return (
      <button
        ref={ref}
        disabled={disabled || isLoading}
        className={classes}
        {...props}
      >
        {isLoading && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
        {children}
      </button>
    );
  }
);

Button.displayName = 'Button';

export default Button;