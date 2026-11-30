// src/components/markets/PeriodSelector.tsx
export type ComparisonPeriod = 7 | 30 | 90 | 180 | 365 | 1095 | 1825;

interface PeriodSelectorProps {
    selected: ComparisonPeriod;
    onChange: (period: ComparisonPeriod) => void;
}

export default function PeriodSelector({ selected, onChange }: PeriodSelectorProps) {
    const periods: { value: ComparisonPeriod; label: string }[] = [
        { value: 7,    label: '7J'   },
        { value: 30,   label: '1M'   },
        { value: 90,   label: '3M'   },
        { value: 180,  label: '6M'   },
        { value: 365,  label: '1A'   },
        { value: 1095, label: '3A'   },
        { value: 1825, label: '5A'   },
    ];

    return (
        <div className="inline-flex gap-1 rounded-lg bg-slate-100 p-1" role="group" aria-label="Période">
            {periods.map((p) => (
                <button
                    key={p.value}
                    type="button"
                    aria-pressed={selected === p.value}
                    onClick={() => onChange(p.value)}
                    className={`min-w-[40px] h-8 px-2.5 rounded-md text-xs font-bold transition cursor-pointer ${
                        selected === p.value ? 'bg-white text-navy-700 shadow-sm' : 'text-slate-500 hover:text-navy-700'
                    }`}
                >
                    {p.label}
                </button>
            ))}
        </div>
    );
}
