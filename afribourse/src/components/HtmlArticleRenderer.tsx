import { useRef, useState, useEffect, useMemo } from 'react';

interface Props {
  html: string;
  /**
   * Aligne l'article sur la charte AfriBourse (bleu marine #0B375C, orange #F48418, titres en Inter).
   * Les analyses HTML arrivent chacune avec leur propre palette (or, vert d'eau, fonds sombres…) :
   * on remappe leurs variables CSS courantes sans toucher au contenu.
   */
  brandTheme?: boolean;
}

// CSS injecté dans l'iframe pour éviter le « grand vide » : les articles ont
// souvent un hero en min-height:Nvh. Comme l'iframe est auto-dimensionnée à la
// hauteur totale du contenu, les unités vh se calculent sur cette hauteur
// énorme → hero démesuré. On neutralise les vh sur les sections d'en-tête et
// on force html/body en hauteur auto.
const NORMALIZE_CSS = `
  html, body { height: auto !important; min-height: 0 !important; }
  .hero, .masthead, .site-header, .cover, header[class],
  [class*="hero"], [class*="masthead"], [class*="cover"] {
    min-height: 0 !important;
  }
`;

// Charte : l'accent (or / vert d'eau / ambre de titre) devient l'orange du logo, le bleu nuit devient
// le bleu marine du logo. Sur fond clair l'orange est assombri pour rester lisible en texte.
const brandCss = (dark: boolean) => {
  const accent = dark ? '#F48418' : '#B35609';
  const accentSoft = 'rgba(244,132,24,.14)';
  const navyBg = dark ? '#061F36' : '#0B375C';
  return `
  @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
  :root {
    --gold: ${accent} !important; --gold-l: #F8AA56 !important; --goldL: #F8AA56 !important;
    --gold-light: #F8AA56 !important; --gold-dim: #B35609 !important; --gold-muted: #8C430B !important;
    --gold-m: ${accentSoft} !important; --gold-soft: ${accentSoft} !important; --gdim: ${accentSoft} !important;
    --gold-line: rgba(244,132,24,.35) !important;
    --balise: #F48418 !important; --hypo: #F48418 !important;
    --accent: ${accent} !important; --teal: ${accent} !important; --teal-dim: #B35609 !important;
    --navy: ${navyBg} !important; --navy2: #082B49 !important; --navy-2: #082B49 !important;
    --navy-mid: #0B375C !important; --nuit: #061F36 !important; --ink-navy: #0B375C !important;
    --ff-head: Inter, system-ui, sans-serif !important; --serif: Inter, system-ui, sans-serif !important;
  }
  h1, h2, h3, h4, .serif, [class*="title"], [class*="headline"] {
    font-family: Inter, system-ui, -apple-system, sans-serif !important;
    letter-spacing: -0.01em;
  }
  h1 { font-weight: 800 !important; }
  h2, h3 { font-weight: 700 !important; }
  a { color: ${dark ? '#F8AA56' : '#0B375C'}; }
  ::selection { background: rgba(244,132,24,.25); }
`;
};

const HEIGHT_MESSAGE = '__afb_article_height';

/**
 * Script exécuté DANS l'iframe. L'iframe est isolée (sandbox sans allow-same-origin) : la page
 * ne peut plus lire son document, donc c'est l'article lui-même qui applique la charte et
 * annonce sa hauteur au parent via postMessage.
 */
function bridgeScript(brandTheme: boolean): string {
  const css = { normalize: NORMALIZE_CSS, light: brandCss(false), dark: brandCss(true) };
  // « < » échappé : le JSON ne peut pas refermer la balise <script>
  const payload = JSON.stringify(css).replace(/</g, '\\u003c');
  return `<script>(function(){
  var CSS=${payload},BRAND=${brandTheme ? 'true' : 'false'};
  function isDark(c){var m=(c||'').match(/rgba?\\(([^)]+)\\)/);if(!m)return false;
    var p=m[1].split(',').map(function(s){return s.trim();});
    if(p.length>3&&Number(p[3])===0)return false;
    return (0.2126*Number(p[0])+0.7152*Number(p[1])+0.0722*Number(p[2]))/255<0.45;}
  function addStyle(id,text){if(document.getElementById(id))return;
    var s=document.createElement('style');s.id=id;s.textContent=text;
    (document.head||document.documentElement).appendChild(s);}
  function apply(measure){try{
    addStyle('__afb_normalize',CSS.normalize);
    if(BRAND&&!document.getElementById('__afb_brand')){
      var bg=document.body?getComputedStyle(document.body).backgroundColor:'';
      var hb=getComputedStyle(document.documentElement).backgroundColor||'';
      var dark=isDark(bg)||(bg.indexOf('rgb(')===-1&&isDark(hb))||isDark(hb);
      addStyle('__afb_brand',dark?CSS.dark:CSS.light);}
    if(measure===false)return;
    var h=Math.max(document.documentElement.scrollHeight||0,document.body?document.body.scrollHeight:0);
    parent.postMessage({type:'${HEIGHT_MESSAGE}',height:h},'*');
  }catch(e){}}
  function measureAll(){apply();setTimeout(apply,600);setTimeout(apply,1800);}
  if(document.readyState==='complete')measureAll();else window.addEventListener('load',measureAll);
  document.addEventListener('DOMContentLoaded',function(){apply(false);});
})();</script>`;
}

export default function HtmlArticleRenderer({ html, brandTheme = false }: Props) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(900);

  // Ajouté en fin de document : s'exécute après le contenu, et ses styles priment sur ceux de l'article.
  const srcDoc = useMemo(() => `${html}\n${bridgeScript(brandTheme)}`, [html, brandTheme]);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      // On n'écoute que NOTRE iframe (son origine est opaque : on l'identifie par sa fenêtre)
      if (!iframeRef.current || e.source !== iframeRef.current.contentWindow) return;
      const data = e.data as { type?: unknown; height?: unknown } | null;
      if (!data || data.type !== HEIGHT_MESSAGE) return;
      const h = Number(data.height);
      if (Number.isFinite(h) && h > 200 && h < 200_000) setHeight(Math.ceil(h) + 60);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  return (
    <iframe
      ref={iframeRef}
      srcDoc={srcDoc}
      // Isolation : scripts autorisés (graphiques des analyses) mais SANS allow-same-origin →
      // le contenu ne peut ni lire la session/le stockage du site, ni appeler l'API au nom du lecteur.
      // Les liens peuvent ouvrir un nouvel onglet normal, ou naviguer sur clic de l'utilisateur.
      sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"
      style={{ width: '100%', height: `${height}px`, border: 'none', display: 'block' }}
      title="article-content"
    />
  );
}
