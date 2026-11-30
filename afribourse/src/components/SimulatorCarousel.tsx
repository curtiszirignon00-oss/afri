import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Shield, TrendingUp, BarChart2, Zap, BookOpen, Target } from 'lucide-react';

const IMAGES = [1,2,3,4,5,6,8,9,10].map(n => `/images/simulator/${n}.jpg`);

const VALUE_PROPS: { icon: React.ElementType; label: string; desc: string }[] = [
  { icon: Shield,     label: '1 000 000 FCFA virtuels',     desc: 'Zéro risque de perte — simule comme un vrai investisseur' },
  { icon: TrendingUp, label: '47 actions BRVM',             desc: 'Données officielles, mises à jour en continu' },
  { icon: BarChart2,  label: 'Suivi de performance',        desc: 'Mesure tes gains et pertes comme un professionnel' },
  { icon: Target,     label: 'Portefeuille diversifié',     desc: 'Répartis ton allocation sur tous les secteurs BRVM' },
  { icon: BookOpen,   label: 'Stratégie sur données réelles', desc: 'Construis et teste ta stratégie sur le marché réel' },
  { icon: Zap,        label: 'Passage au réel',             desc: "Passe à l'investissement réel quand tu es prêt" },
];

export default function SimulatorCarousel() {
  const [current, setCurrent] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const dragStartX = useRef(0);
  const autoRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const go = (dir: 1 | -1) => setCurrent(c => (c + dir + IMAGES.length) % IMAGES.length);

  const resetAuto = () => {
    if (autoRef.current) clearInterval(autoRef.current);
    autoRef.current = setInterval(() => setCurrent(c => (c + 1) % IMAGES.length), 3000);
  };

  useEffect(() => {
    resetAuto();
    return () => { if (autoRef.current) clearInterval(autoRef.current); };
  }, []);

  const onPointerDown = (e: React.PointerEvent) => {
    setIsDragging(true);
    dragStartX.current = e.clientX;
    if (autoRef.current) clearInterval(autoRef.current);
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (!isDragging) return;
    setIsDragging(false);
    const delta = e.clientX - dragStartX.current;
    if (Math.abs(delta) > 40) go(delta < 0 ? 1 : -1);
    resetAuto();
  };
  const manualNav = (dir: 1 | -1) => { go(dir); resetAuto(); };

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 mt-20 md:mt-28">
      <div className="grid md:grid-cols-[1.15fr_1fr] gap-12 md:gap-16 items-center">

        {/* — Texte, posé directement sur la page — */}
        <div className="order-2 md:order-1">
          <p className="flex items-center gap-3 text-xs font-bold uppercase tracking-[0.18em] text-brand-700 mb-5">
            <span className="h-0.5 w-8 bg-brand-500" aria-hidden="true" />
            Simulateur BRVM
          </p>
          <h2 className="text-3xl md:text-5xl font-extrabold text-navy-700 leading-[1.1] tracking-tight mb-5">
            De la théorie à la pratique.{' '}
            <span className="text-brand-600">Sans risque.</span>
          </h2>
          <p className="text-slate-600 text-base md:text-lg leading-relaxed max-w-xl mb-10">
            Ton portefeuille simulé fonctionne avec les données officielles de la BRVM.
            Construis ta stratégie, mesure tes performances, et passe à l'investissement
            réel quand tu es prêt.
          </p>

          <ul className="grid sm:grid-cols-2 gap-x-10 border-t border-navy-700/10">
            {VALUE_PROPS.map(({ icon: Icon, label, desc }) => (
              <li key={label} className="flex items-start gap-3 py-4 border-b border-navy-700/10">
                <Icon className="w-5 h-5 text-brand-500 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="text-sm font-semibold text-navy-700">{label}</p>
                  <p className="text-sm text-slate-500 mt-0.5 leading-snug">{desc}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        {/* — Téléphone, sans cadre autour — */}
        <div className="order-1 md:order-2 flex flex-col items-center">
          <div className="relative">
            {/* Halo orange diffus (pas de boîte) */}
            <div
              className="absolute -inset-16 pointer-events-none"
              aria-hidden="true"
              style={{ background: 'radial-gradient(closest-side, rgba(244,132,24,0.18), transparent)' }}
            />

            <div
              className="relative w-[230px] rounded-[38px] border-[7px] border-navy-900 bg-navy-900 shadow-2xl shadow-navy-900/25"
              style={{ aspectRatio: '9 / 19' }}
            >
              {/* Notch */}
              <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[72px] h-[18px] bg-navy-900 rounded-b-2xl z-20" />

              {/* Écran — zone carrousel */}
              <div
                className={`relative w-full h-full overflow-hidden rounded-[32px] bg-navy-900 ${isDragging ? 'cursor-grabbing' : 'cursor-grab'}`}
                onPointerDown={onPointerDown}
                onPointerUp={onPointerUp}
                onPointerLeave={onPointerUp}
              >
                {IMAGES.map((src, i) => (
                  <img
                    key={src}
                    src={src}
                    alt={`Simulateur AfriBourse — écran ${i + 1}`}
                    draggable={false}
                    className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-500 select-none ${
                      i === current ? 'opacity-100 z-10' : 'opacity-0 z-0'
                    }`}
                  />
                ))}
                <div className="absolute bottom-0 inset-x-0 h-10 bg-gradient-to-t from-black/40 to-transparent z-10 pointer-events-none" />
              </div>
            </div>
          </div>

          {/* Navigation : flèches + points, directement sous le téléphone */}
          <div className="relative flex items-center gap-4 mt-8">
            <button
              aria-label="Image précédente"
              onClick={() => manualNav(-1)}
              className="p-1.5 rounded-full text-navy-700 hover:text-brand-700 transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-1.5">
              {IMAGES.map((_, i) => (
                <button
                  key={i}
                  aria-label={`Aller à l'écran ${i + 1}`}
                  aria-current={i === current ? 'true' : undefined}
                  onClick={() => { setCurrent(i); resetAuto(); }}
                  className={`h-1.5 rounded-full transition-all duration-200 cursor-pointer ${
                    i === current ? 'w-5 bg-brand-500' : 'w-1.5 bg-navy-700/20 hover:bg-navy-700/40'
                  }`}
                />
              ))}
            </div>
            <button
              aria-label="Image suivante"
              onClick={() => manualNav(1)}
              className="p-1.5 rounded-full text-navy-700 hover:text-brand-700 transition-colors cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </div>
        </div>

      </div>
    </section>
  );
}
