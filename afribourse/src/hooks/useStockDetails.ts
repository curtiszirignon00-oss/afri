import { useQuery } from '@tanstack/react-query';
import {
  fetchStockHistory,
  fetchIntradayHistory,
  fetchStock52Week,
  fetchStockFundamentals,
  fetchCompanyInfo,
  fetchStockNews,
  fetchShareholders,
  fetchAnnualFinancials,
  fetchStockDividends,
  fetchStockPublications,
  Period
} from '../services/stockApi';
import type { IntradayInterval } from '../services/stockApi';

/**
 * Hook pour récupérer l'historique de prix d'une action
 */
export function useStockHistory(symbol: string, period: Period = '1Y', adjusted: boolean = true) {
  return useQuery({
    queryKey: ['stock-history', symbol, period, adjusted],
    queryFn: () => fetchStockHistory(symbol, period, adjusted),
    enabled: !!symbol, // Ne lance la requête que si le symbole existe
    staleTime: 5 * 60 * 1000, // Considère les données comme fraîches pendant 5 minutes
    gcTime: 10 * 60 * 1000 // Garde en cache pendant 10 minutes
  });
}

/**
 * Hook pour récupérer les bougies intraday (15 min ou 1 h) d'une action.
 * `enabled` permet de ne fetcher que lorsqu'un timeframe intraday est sélectionné.
 * `days` couvre toute la rétention disponible côté backend (plafonné à 400).
 */
export function useIntradayHistory(
  symbol: string,
  enabled: boolean = true,
  days: number = 400,
  interval: IntradayInterval = '1h',
  adjusted: boolean = true
) {
  return useQuery({
    queryKey: ['stock-intraday', symbol, days, interval, adjusted],
    queryFn: () => fetchIntradayHistory(symbol, days, interval, adjusted),
    enabled: !!symbol && enabled,
    staleTime: 5 * 60 * 1000, // le scraper alimente toutes les 15 min
    gcTime: 10 * 60 * 1000
  });
}

/**
 * Dividendes datés d'une action (repères A / D du graphique).
 * `enabled` : ne charger que quand la case « Dividendes » est cochée.
 */
export function useStockDividends(symbol: string, enabled: boolean = true, adjusted: boolean = true) {
  return useQuery({
    queryKey: ['stock-dividends', symbol, adjusted],
    queryFn: () => fetchStockDividends(symbol, adjusted),
    enabled: !!symbol && enabled,
    staleTime: 60 * 60 * 1000, // publiés quelques fois par an
    gcTime: 2 * 60 * 60 * 1000,
  });
}

/**
 * Publications de résultats d'une action (repères « résultats » du graphique).
 * `enabled` : ne charger que quand la case « Résultats » est cochée.
 */
export function useStockPublications(symbol: string, enabled: boolean = true) {
  return useQuery({
    queryKey: ['stock-publications', symbol],
    queryFn: () => fetchStockPublications(symbol),
    enabled: !!symbol && enabled,
    staleTime: 60 * 60 * 1000,
    gcTime: 2 * 60 * 60 * 1000,
  });
}

/**
 * Hook pour récupérer le plus haut/bas sur 52 semaines
 */
export function useStock52Week(symbol: string) {
  return useQuery({
    queryKey: ['stock-52week', symbol],
    queryFn: () => fetchStock52Week(symbol),
    enabled: !!symbol,
    staleTime: 60 * 60 * 1000,  // 1 heure (mis à jour en fin de journée)
    gcTime: 2 * 60 * 60 * 1000
  });
}

/**
 * Hook pour récupérer les données fondamentales d'une action
 */
export function useStockFundamentals(symbol: string) {
  return useQuery({
    queryKey: ['stock-fundamentals', symbol],
    queryFn: () => fetchStockFundamentals(symbol),
    enabled: !!symbol,
    staleTime: 30 * 60 * 1000, // 30 minutes (les fondamentaux changent peu)
    gcTime: 60 * 60 * 1000 // 1 heure
  });
}

/**
 * Hook pour récupérer les informations sur la compagnie
 */
export function useCompanyInfo(symbol: string) {
  return useQuery({
    queryKey: ['company-info', symbol],
    queryFn: () => fetchCompanyInfo(symbol),
    enabled: !!symbol,
    staleTime: 60 * 60 * 1000, // 1 heure (les infos de compagnie changent rarement)
    gcTime: 24 * 60 * 60 * 1000 // 24 heures
  });
}

/**
 * Hook pour récupérer les actualités liées à une action
 */
export function useStockNews(symbol: string, limit: number = 10) {
  return useQuery({
    queryKey: ['stock-news', symbol, limit],
    queryFn: () => fetchStockNews(symbol, limit),
    enabled: !!symbol,
    staleTime: 2 * 60 * 1000, // 2 minutes (les news changent fréquemment)
    gcTime: 5 * 60 * 1000 // 5 minutes
  });
}

/**
 * Hook pour récupérer les actionnaires d'une action
 */
export function useShareholders(symbol: string) {
  return useQuery({
    queryKey: ['shareholders', symbol],
    queryFn: () => fetchShareholders(symbol),
    enabled: !!symbol,
    staleTime: 24 * 60 * 60 * 1000, // 24 heures (les actionnaires changent très rarement)
    gcTime: 7 * 24 * 60 * 60 * 1000 // 7 jours
  });
}

/**
 * Hook pour récupérer les données financières annuelles d'une action
 */
export function useAnnualFinancials(symbol: string, years: number = 5) {
  return useQuery({
    queryKey: ['annual-financials', symbol, years],
    queryFn: () => fetchAnnualFinancials(symbol, years),
    enabled: !!symbol,
    staleTime: 24 * 60 * 60 * 1000, // 24 heures (les données annuelles changent rarement)
    gcTime: 7 * 24 * 60 * 60 * 1000 // 7 jours
  });
}
