import { TrendingUp, PiggyBank, DollarSign, ArrowRight } from 'lucide-react';

interface Props {
  portfolioValue: number;
  dividendsCumulative: number;
  newContribution: number;
  totalCapital: number;
}

function Line({ icon: Icon, label, value, iconCls }: { icon: any; label: string; value: number; iconCls: string }) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <Icon className={`w-3.5 h-3.5 shrink-0 ${iconCls}`} />
        <span className="text-xs text-slate-600">{label}</span>
      </div>
      <span className="text-xs font-semibold text-navy-900 tabular-nums">
        {Math.round(value).toLocaleString('fr-FR')} FCFA
      </span>
    </div>
  );
}

export default function ReinvestBanner({ portfolioValue, dividendsCumulative, newContribution, totalCapital }: Props) {
  return (
    <div className="bg-green-50 border border-green-200 rounded-xl p-4 space-y-3">
      <div className="flex items-center gap-2">
        <ArrowRight className="w-3.5 h-3.5 text-green-600" />
        <p className="text-[10px] font-bold text-green-700 uppercase tracking-widest">
          Capital disponible — composition
        </p>
      </div>

      <div className="space-y-2">
        <Line icon={TrendingUp} label="Valeur portefeuille (étape précédente)" value={portfolioValue} iconCls="text-green-500" />
        <Line icon={DollarSign} label="Dividendes cumulés"                     value={dividendsCumulative} iconCls="text-amber-500" />
        <Line icon={PiggyBank}  label="Nouvelle épargne"                         value={newContribution} iconCls="text-brand-500" />
      </div>

      <div className="border-t border-green-200 pt-2 flex items-center justify-between">
        <span className="text-xs font-bold text-green-800">Total disponible</span>
        <span className="text-base font-extrabold text-green-700 tabular-nums">
          {Math.round(totalCapital).toLocaleString('fr-FR')} FCFA
        </span>
      </div>
    </div>
  );
}
