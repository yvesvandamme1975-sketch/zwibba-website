import { BadRequestException, ConflictException } from '@nestjs/common';

import type { LegalDocument, LegalPolicy } from '../../assets/legal/catalog.mjs';
import type { MarketCountryCode } from '../auth/phone-country';

// Consent is optional, separate from the terms, one purpose per checkbox, and
// withdrawable. The exact wording shown is fixed here and stored with each
// decision so the evidence does not depend on the client.

// First legal catalog version whose privacy notice describes both purposes.
// Until a version at least this recent is published, no consent can be given
// and the app shows no consent box: an older notice does not cover them.
export const CONSENT_MIN_POLICY_VERSION = '2026-12-05';

export const CONSENT_PURPOSES = ['marketing', 'partner_sharing'] as const;
export type ConsentPurpose = (typeof CONSENT_PURPOSES)[number];

export const CONSENT_WORDING: Record<ConsentPurpose, Record<'fr' | 'nl', string>> = {
  marketing: {
    fr: 'J’accepte de recevoir des offres et actualités de Zwibba par e-mail, SMS ou WhatsApp.',
    nl: 'Ik ga ermee akkoord aanbiedingen en nieuws van Zwibba te ontvangen via e-mail, sms of WhatsApp.',
  },
  partner_sharing: {
    fr: 'J’accepte que Zwibba transmette mes coordonnées (nom, téléphone, e-mail, ville) à des partenaires commerciaux, contre rémunération, pour qu’ils me proposent leurs offres.',
    nl: 'Ik ga ermee akkoord dat Zwibba mijn contactgegevens (naam, telefoon, e-mail, stad) tegen vergoeding doorgeeft aan commerciële partners, zodat zij mij hun aanbiedingen kunnen voorstellen.',
  },
};

export type ConsentInput = {
  documentHash?: unknown;
  documentVersion?: unknown;
  locale?: unknown;
  marketing?: unknown;
  partnerSharing?: unknown;
};

export type ConsentRow = {
  createdAt: Date;
  granted: boolean;
  policyVersion: string;
  purpose: string;
};

export type ConsentState = Record<
  'marketing' | 'partnerSharing',
  { decidedAt: Date | null; granted: boolean; policyVersion: string | null }
>;

const INPUT_KEY_BY_PURPOSE: Record<ConsentPurpose, 'marketing' | 'partnerSharing'> = {
  marketing: 'marketing',
  partner_sharing: 'partnerSharing',
};

export function privacyDocumentFor(
  policy: LegalPolicy,
  market: MarketCountryCode,
  locale?: string,
): LegalDocument | null {
  if (!policy.active || policy.version < CONSENT_MIN_POLICY_VERSION) return null;
  const wanted = locale ?? (market === 'BE' ? 'fr-BE' : 'fr-CD');
  return policy.documents.find(
    (doc) => doc.kind === 'privacy' && doc.market === market && doc.locale === wanted,
  ) ?? null;
}

// Newest decision first. On an exact timestamp tie the withdrawal wins: an
// ambiguous history must never read as a grant.
export function compareConsentRecency(
  a: { createdAt: Date; granted: boolean },
  b: { createdAt: Date; granted: boolean },
) {
  return b.createdAt.getTime() - a.createdAt.getTime() || Number(a.granted) - Number(b.granted);
}

// The first row seen for a purpose, newest first, is its current state.
export function resolveConsentState(rows: ConsentRow[]): ConsentState {
  const state: ConsentState = {
    marketing: { decidedAt: null, granted: false, policyVersion: null },
    partnerSharing: { decidedAt: null, granted: false, policyVersion: null },
  };
  const seen = new Set<string>();

  for (const row of [...rows].sort(compareConsentRecency)) {
    if (seen.has(row.purpose)) continue;
    seen.add(row.purpose);
    const key = INPUT_KEY_BY_PURPOSE[row.purpose as ConsentPurpose];
    if (key) state[key] = { decidedAt: row.createdAt, granted: row.granted, policyVersion: row.policyVersion };
  }

  return state;
}

export function planConsentChanges({
  current,
  input,
  market,
  policy,
}: {
  current: ConsentState;
  input: ConsentInput | undefined;
  market: MarketCountryCode;
  policy: LegalPolicy;
}) {
  if (input === undefined || input === null) return [];
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new BadRequestException({ code: 'CONSENT_INVALID', message: 'Choix de consentement invalide.' });
  }

  const changes: Array<{
    documentHash: string;
    granted: boolean;
    locale: string;
    market: MarketCountryCode;
    policyVersion: string;
    purpose: ConsentPurpose;
    wording: string;
  }> = [];
  // A client locale is only honoured when a published notice exists for it in
  // the user's own market; anything else falls back to the market default.
  const requestedLocale = typeof input.locale === 'string' ? input.locale : undefined;
  const document = privacyDocumentFor(policy, market, requestedLocale) ?? privacyDocumentFor(policy, market);

  for (const purpose of CONSENT_PURPOSES) {
    const key = INPUT_KEY_BY_PURPOSE[purpose];
    const value = input[key];

    if (value === undefined) continue;
    // Only an explicit boolean counts: "true", 1 or a pre-filled string never grant.
    if (typeof value !== 'boolean') {
      throw new BadRequestException({ code: 'CONSENT_INVALID', message: 'Choix de consentement invalide.' });
    }
    if (value === current[key].granted) continue;

    if (!document) {
      // A withdrawal must always be possible; a grant needs the notice it refers to.
      if (value) {
        throw new BadRequestException({
          code: 'CONSENT_UNAVAILABLE',
          message: 'Le consentement ne peut pas être enregistré pour le moment.',
        });
      }
      changes.push({
        documentHash: '', granted: false, locale: '', market,
        policyVersion: policy.version, purpose, wording: 'Retrait du consentement.',
      });
      continue;
    }

    if (value && (input.documentVersion !== document.version || input.documentHash !== document.hash)) {
      throw new ConflictException({
        code: 'CONSENT_DOCUMENT_CHANGED',
        message: 'La notice de confidentialité a changé. Rechargez la page avant de donner votre accord.',
      });
    }

    changes.push({
      documentHash: document.hash,
      granted: value,
      locale: document.locale,
      market,
      policyVersion: document.version,
      purpose,
      wording: value
        ? CONSENT_WORDING[purpose][document.locale.startsWith('nl') ? 'nl' : 'fr']
        : 'Retrait du consentement.',
    });
  }

  return changes;
}
