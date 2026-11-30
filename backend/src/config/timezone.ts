// Le processus tourne en GMT (UTC+0), l'heure de la BRVM à Abidjan, quel que soit
// le fuseau de la machine. À importer AVANT tout autre module : les dates « locales »
// (setHours, getDay, minuit du jour…) et les crons sans fuseau explicite en dépendent.
process.env.TZ = 'UTC';

export {};
