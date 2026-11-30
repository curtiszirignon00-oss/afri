import { runDailyMarketDataCheck } from '../services/marketDataQuality.service';
import cron from './scheduler';
import { scrapeStock, scrapeIndex } from '../services/scraping.service';
import { saveIndices, saveCurrentDayIndexHistory } from '../services/index.service.prisma';
import { saveStocks } from '../services/stock.service.prisma';
import { saveCurrentDayHistory, saveIntradaySnapshots, purgeOldIntradaySnapshots } from '../services/stockHistory.service';
import {
    getActiveAlerts,
    shouldTriggerAlert,
    markAlertAsTriggered,
    createPriceAlertNotification
} from '../services/price-alert.service.prisma';
import { sendPriceAlertEmail } from '../services/email.service';
import { notifyPriceAlert } from '../services/notification.service';
import { updateROIRankStreaks } from '../services/gamification-leaderboard.service';
import { checkMultiCriteriaAlerts } from '../services/alertRules.service';
import { sendWeeklyWatchlistSummaries } from '../services/watchlist-summary.service';
import { precomputeStockAnalyses } from '../services/stock-ai-analysis.service';
import { purgeOldUsageLogs } from '../ai/usageLog';
import prisma from '../config/prisma';

// Tous les crons sont exprimés en UTC : la BRVM siège à Abidjan (GMT+0), donc
// les horaires de séance officiels sont des horaires UTC. Figer la timezone
// évite toute dérive si le serveur n'est pas en UTC.
const UTC = { timezone: 'UTC' } as const;

// Scraping toutes les 15 minutes, uniquement pendant la séance BRVM (la source
// n'est de toute façon rafraîchie que toutes les 15 min).
// '9-15' couvre 09h00→15h59 UTC et '1-5' lundi→vendredi : aucun passage le
// week-end, donc aucune bougie créée hors séance. saveIntradaySnapshots()
// resserre encore la fenêtre à 09h45–15h15 (cf. config/brvmMarket.ts).
cron.schedule('*/15 9-15 * * 1-5', async () => {
    console.log('🔄 Tâche de scraping (séance BRVM, toutes les 15 minutes)');

    try {
        const stocks = await scrapeStock();
        const indices = await scrapeIndex();

        // Sauvegarder les données actuelles
        await saveStocks(stocks);
        await saveIndices(indices);

        // Snapshot intraday (prix + volume cumulé) — no-op hors fenêtre de collecte
        try {
            await saveIntradaySnapshots(stocks);
        } catch (err) {
            console.error('❌ Erreur snapshots intraday:', err);
        }

        console.log('✅ Scraping et sauvegarde terminés avec succès');

        // 🔔 Vérifier les alertes de prix après la mise à jour des données
        await checkPriceAlerts();

    } catch (error) {
        console.error('❌ Erreur lors du scraping:', error);
    }
}, UTC);

// Clôture de séance : historique quotidien + tâches post-clôture.
// 18h00 UTC, lundi→vendredi uniquement — pas de bougie quotidienne le week-end.
cron.schedule('0 18 * * 1-5', async () => {
    try {
        console.log('📊 Sauvegarde de l\'historique du jour (actions + indices)...');
        await saveCurrentDayHistory();
        await saveCurrentDayIndexHistory();

        // Contrôle des données du jour : signale, ne corrige rien
        try {
            await runDailyMarketDataCheck();
        } catch (err) {
            console.error('❌ Erreur contrôle qualité des données de marché:', err);
        }

        // Mettre à jour les streaks de position ROI sandbox (1x/jour après clôture)
        await updateROIRankStreaks();

        // Les notifications « Signal Achat fort / Vente forte » de la watchlist sont arrêtées
        // (nov. 2026) : la watchlist affiche le Score SIMBA et chaque utilisateur définit
        // ses propres alertes multicritères (services/alertRules.service.ts).
    } catch (error) {
        console.error('❌ Erreur lors des tâches de clôture:', error);
    }
}, UTC);

// Analyses SIMBA de la fiche titre : régénérées après la clôture (18h30 UTC,
// après l'historique de 18h00) pour être servies instantanément le lendemain.
cron.schedule('30 18 * * 1-5', async () => {
    try {
        await precomputeStockAnalyses();
    } catch (error) {
        console.error('❌ Erreur pré-calcul des analyses SIMBA:', error);
    }
}, UTC);

// Purge quotidienne des snapshots intraday de plus de 400 jours (3h00 UTC)
// Retention longue : le timeframe 1H doit remonter le plus loin possible.
cron.schedule('0 3 * * *', async () => {
    try {
        const deleted = await purgeOldIntradaySnapshots(400);
        console.log(`🧹 Purge snapshots intraday: ${deleted} supprimés`);
        // Journal d'usage IA : 90 jours suffisent pour le suivi
        await purgeOldUsageLogs(90).catch((err) => console.error('❌ Erreur purge journal IA:', err));
    } catch (error) {
        console.error('❌ Erreur purge snapshots intraday:', error);
    }
}, UTC);

// Fonction pour vérifier et déclencher les alertes de prix
async function checkPriceAlerts() {
    try {
        console.log('🔔 Vérification des alertes de prix...');

        const allActive = await getActiveAlerts();

        // Alertes multicritères de la watchlist : contrôlées ensemble (un seul chargement des données)
        const multi = allActive.filter(a => a.alert_type === 'MULTI');
        if (multi.length > 0) {
            try {
                const fired = await checkMultiCriteriaAlerts(multi);
                console.log(`🔔 Alertes multicritères : ${fired} déclenchée(s) sur ${multi.length}`);
            } catch (err) {
                console.error('❌ Erreur alertes multicritères:', err);
            }
        }
        const activeAlerts = allActive.filter(a => a.alert_type !== 'MULTI');

        if (activeAlerts.length === 0) {
            console.log('ℹ️  Aucune alerte active à vérifier');
            return;
        }

        console.log(`📊 ${activeAlerts.length} alerte(s) active(s) à vérifier`);

        let triggeredCount = 0;

        for (const alert of activeAlerts) {
            try {
                // Récupérer le prix actuel de l'action
                const stock = await prisma.stock.findUnique({
                    where: { symbol: alert.stock_ticker },
                });

                if (!stock) {
                    console.warn(`⚠️  Action ${alert.stock_ticker} non trouvée pour l'alerte ${alert.id}`);
                    continue;
                }

                const currentPrice = stock.current_price;

                // Vérifier si l'alerte doit être déclenchée
                if (shouldTriggerAlert(currentPrice, alert)) {
                    console.log(`🎯 Alerte déclenchée pour ${alert.stock_ticker} (Prix: ${currentPrice})`);

                    // Marquer l'alerte comme déclenchée
                    await markAlertAsTriggered(alert.id, currentPrice);

                    // Déterminer la méthode de notification
                    let notificationMethod: 'EMAIL' | 'IN_APP' | 'BOTH' = 'BOTH';
                    if (alert.notify_email && !alert.notify_in_app) {
                        notificationMethod = 'EMAIL';
                    } else if (!alert.notify_email && alert.notify_in_app) {
                        notificationMethod = 'IN_APP';
                    }

                    // Envoyer l'email si nécessaire
                    let emailSent = false;
                    if (alert.notify_email && alert.user) {
                        try {
                            await sendPriceAlertEmail({
                                email: alert.user.email,
                                name: alert.user.name,
                                stockTicker: alert.stock_ticker,
                                alertType: alert.alert_type as 'ABOVE' | 'BELOW',
                                targetPrice: alert.target_price,
                                currentPrice: currentPrice,
                            });
                            emailSent = true;
                            console.log(`✉️  Email envoyé à ${alert.user.email} pour ${alert.stock_ticker}`);
                        } catch (emailError) {
                            console.error(`❌ Erreur d'envoi d'email pour l'alerte ${alert.id}:`, emailError);
                        }
                    }

                    // Créer un enregistrement de notification
                    await createPriceAlertNotification(
                        alert.id,
                        currentPrice,
                        notificationMethod,
                        emailSent
                    );

                    // Créer la notification inapp (cloche)
                    if (alert.notify_in_app) {
                        try {
                            await notifyPriceAlert(
                                alert.userId,
                                alert.stock_ticker,
                                stock.company_name || alert.stock_ticker,
                                currentPrice,
                                alert.target_price,
                                alert.alert_type as 'ABOVE' | 'BELOW'
                            );
                        } catch (notifError) {
                            console.error(`❌ Erreur notif inapp alerte ${alert.id}:`, notifError);
                        }
                    }

                    triggeredCount++;
                } else {
                    // Log optionnel pour le débogage
                    // console.log(`✓ Alerte ${alert.stock_ticker} non déclenchée (Prix: ${currentPrice}, Cible: ${alert.target_price}, Type: ${alert.alert_type})`);
                }
            } catch (alertError) {
                console.error(`❌ Erreur lors du traitement de l'alerte ${alert.id}:`, alertError);
            }
        }

        console.log(`✅ Vérification des alertes terminée: ${triggeredCount} alerte(s) déclenchée(s)`);
    } catch (error) {
        console.error('❌ Erreur lors de la vérification des alertes de prix:', error);
    }
}

// Tâche cron pour envoyer les résumés watchlist hebdomadaires
// S'exécute tous les lundis à 08h00 UTC
cron.schedule('0 8 * * 1', async () => {
    try {
        console.log('📊 Envoi des résumés watchlist hebdomadaires (IA)...');
        const result = await sendWeeklyWatchlistSummaries();
        console.log(`✅ Résumés watchlist envoyés: ${result.sent} email(s), ${result.skipped} ignoré(s), ${result.errors} erreur(s)`);
    } catch (error) {
        console.error('❌ Erreur lors de l\'envoi des résumés watchlist:', error);
    }
}, UTC);