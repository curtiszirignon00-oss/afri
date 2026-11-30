// Liste des articles BRVM sans leur contenu — générée par le plugin « brvm-news-meta » (vite.config.ts)
declare module 'virtual:brvm-news-meta' {
  import type { BRVMArticle } from './data/brvm2026News';
  export type BRVMArticleMeta = Omit<BRVMArticle, 'richContent' | 'content'>;
  export const BRVM_NEWS_META: BRVMArticleMeta[];
}
