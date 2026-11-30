// Logos allégés (WebP 160 px, ~3 Ko) générés par scripts/optimize-logos.mjs depuis public/logos.
// Les originaux restent dans public/logos (e-mails, liens externes).
const LOGO_MAP: Record<string, string> = {
  ABJC: '/logos/web/logo-ABJC.webp',
  BICB: '/logos/web/logo-BICB.webp',
  BICICI: '/logos/web/logo-BICICI.webp',
  BNBC: '/logos/web/logo-BNBC.webp',
  BOAB: '/logos/web/logo-BOAB.webp',
  BOABF: '/logos/web/logo-BOABF.webp',
  BOAC: '/logos/web/logo-BOAC.webp',
  BOAM: '/logos/web/logo-BOAM.webp',
  BOAN: '/logos/web/logo-BOAN.webp',
  BOAS: '/logos/web/logo-BOAS.webp',
  CABC: '/logos/web/logo-CABC.webp',
  CBIBF: '/logos/web/logo-CBIBF.webp',
  CFAC: '/logos/web/logo-CFAC.webp',
  CIEC: '/logos/web/logo-CIEC.webp',
  ECOC: '/logos/web/logo-ECOC.webp',
  ETIT: '/logos/web/logo-ETIT.webp',
  FTSC: '/logos/web/logo-FTSC.webp',
  LNBB: '/logos/web/logo-LNBB.webp',
  NEIC: '/logos/web/logo-NEIC.webp',
  NSBC: '/logos/web/logo-NSBC.webp',
  NTLC: '/logos/web/logo-NTLC.webp',
  ONTBF: '/logos/web/logo-ONTBF.webp',
  ORAC: '/logos/web/logo-ORAC.webp',
  ORGT: '/logos/web/logo-ORGT.webp',
  PALC: '/logos/web/logo-PALC.webp',
  PRSC: '/logos/web/logo-PRSC.webp',
  SAFC: '/logos/web/logo-SAFC.webp',
  SCRC: '/logos/web/logo-SCRC.webp',
  SDCC: '/logos/web/logo-SDCC.webp',
  SDSC: '/logos/web/logo-SDSC.webp',
  SEMC: '/logos/web/logo-SEMC.webp',
  SGBC: '/logos/web/logo-SGBC.webp',
  SHEC: '/logos/web/logo-SHEC.webp',
  SIBC: '/logos/web/logo-SIBC.webp',
  SICC: '/logos/web/logo-SICC.webp',
  SIVC: '/logos/web/logo-SIVC.webp',
  SLBC: '/logos/web/logo-SLBC.webp',
  SMBC: '/logos/web/logo-SMBC.webp',
  SNTS: '/logos/web/logo-SNTS.webp',
  SOGC: '/logos/web/logo-SOGC.webp',
  SPHC: '/logos/web/logo-SPHC.webp',
  STAC: '/logos/web/logo-STAC.webp',
  STBC: '/logos/web/logo-STBC.webp',
  SVOC: '/logos/web/logo-SVOC.webp',
  TTLC: '/logos/web/logo-TTLC.webp',
  TTLS: '/logos/web/logo-TTLS.webp',
  UNLC: '/logos/web/logo-UNLC.webp',
  UNXC: '/logos/web/logo-UNXC.webp',
};

/**
 * Returns the logo URL for a given stock symbol.
 * Checks the local static map first, then falls back to a remote URL if provided.
 */
export function getStockLogo(symbol: string, remoteUrl?: string | null): string | null {
  const local = LOGO_MAP[symbol?.toUpperCase()];
  if (local) return local;
  return remoteUrl ?? null;
}
