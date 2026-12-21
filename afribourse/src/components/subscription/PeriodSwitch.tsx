import type { BillingPeriod } from '../../services/plansApi';

export default function PeriodSwitch({ value, onChange, months }: { value: BillingPeriod; onChange: (p: BillingPeriod) => void; months: number }) {
  return (
    <div role="radiogroup" aria-label="Durée de l’abonnement" className="inline-flex rounded-lg border border-navy-700/15 bg-white p-1">
      {(['mensuel', 'annuel'] as const).map((p) => (
        <button key={p} type="button" role="radio" aria-checked={value === p} onClick={() => onChange(p)}
          className={`min-h-10 rounded-md px-4 text-sm font-bold transition-colors ${value === p ? 'bg-navy-700 text-white' : 'text-navy-700 hover:bg-navy-50'}`}>
          {p === 'mensuel' ? '30 jours' : '12 mois'}
          {p === 'annuel' && months > 0 && <span className={`ml-2 font-semibold ${value === p ? 'text-brand-300' : 'text-brand-700'}`}>{months} mois offerts</span>}
        </button>
      ))}
    </div>
  );
}
