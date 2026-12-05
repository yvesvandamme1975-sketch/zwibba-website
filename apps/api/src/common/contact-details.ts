import { BadRequestException } from '@nestjs/common';

import type { MarketCountryCode } from '../auth/phone-country';

// Private contact details. Validation is server-side and market-aware: the
// market always comes from the verified phone number, never from the client.

export const CONTACT_FIELD_NAMES = [
  'firstName',
  'lastName',
  'postName',
  'email',
  'postalCode',
  'commune',
  'whatsappNumber',
  'preferredLanguage',
  'accountType',
  'businessName',
] as const;

export type ContactFieldName = (typeof CONTACT_FIELD_NAMES)[number];
export type ContactDetails = Record<ContactFieldName, string | null>;

export const REQUIRED_CONTACT_FIELDS: Record<MarketCountryCode, readonly ContactFieldName[]> = {
  BE: ['firstName', 'lastName', 'email', 'postalCode'],
  CD: ['firstName', 'lastName'],
};

export const CONTACT_LANGUAGES: Record<MarketCountryCode, readonly string[]> = {
  BE: ['fr', 'nl'],
  CD: ['fr', 'ln', 'sw', 'lua', 'kg'],
};

export const ACCOUNT_TYPES = ['individual', 'business'] as const;

const MAX_NAME_LENGTH = 60;
const MAX_BUSINESS_NAME_LENGTH = 80;
const MAX_EMAIL_LENGTH = 254;

// Letters (any script) with inner spaces, dots, apostrophes and hyphens.
const NAME_PATTERN = /^[\p{L}\p{M}][\p{L}\p{M} .'’-]*$/u;
// Place and shop names may also carry digits and a few separators.
const LABEL_PATTERN = /^[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} .,'’&/()-]*$/u;
// The local part starts with a letter or digit (never "=", "+", "-": those would
// be read as a formula by a spreadsheet) and has no leading, trailing or double dot.
const EMAIL_PATTERN = /^[a-z0-9][a-z0-9!#$%&'*+/=?^_`{|}~-]*(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
const BELGIAN_POSTAL_CODE_PATTERN = /^[1-9]\d{3}$/;
const E164_PATTERN = /^\+[1-9]\d{7,14}$/;

const FIELD_LABELS: Record<ContactFieldName, string> = {
  accountType: 'Le type de compte',
  businessName: 'Le nom de la boutique',
  commune: 'La commune',
  email: 'L’adresse e-mail',
  firstName: 'Le prénom',
  lastName: 'Le nom',
  postName: 'Le post-nom',
  postalCode: 'Le code postal',
  preferredLanguage: 'La langue',
  whatsappNumber: 'Le numéro WhatsApp',
};

export type ContactFieldErrors = Partial<Record<ContactFieldName, string>>;

function cleanText(value: unknown) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') return null;
  // NFC keeps accented names stable; control and invisible format characters are refused upstream.
  return value.normalize('NFC').replace(/\s+/g, ' ').trim();
}

function hasForbiddenCharacters(value: string) {
  return /[\p{Cc}\p{Cf}\p{Co}\p{Cn}<>]/u.test(value);
}

export function emptyContactDetails(): ContactDetails {
  return Object.fromEntries(CONTACT_FIELD_NAMES.map((name) => [name, null])) as ContactDetails;
}

export function missingContactFields(
  contact: Partial<Record<ContactFieldName, string | null | undefined>>,
  market: MarketCountryCode,
) {
  return REQUIRED_CONTACT_FIELDS[market].filter((name) => !String(contact[name] ?? '').trim());
}

export function validateContactDetails(input: unknown, market: MarketCountryCode) {
  const errors: ContactFieldErrors = {};

  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new BadRequestException({ code: 'CONTACT_INVALID', message: 'Coordonnées invalides.' });
  }

  const raw = input as Record<string, unknown>;
  const unknownKeys = Object.keys(raw).filter(
    (key) => !(CONTACT_FIELD_NAMES as readonly string[]).includes(key),
  );

  // Strict allowlist: an unexpected key is a client bug or a probing attempt.
  if (unknownKeys.length > 0) {
    throw new BadRequestException({ code: 'CONTACT_INVALID', message: 'Champ de coordonnées inconnu.' });
  }

  const values = emptyContactDetails();

  for (const name of CONTACT_FIELD_NAMES) {
    const text = cleanText(raw[name]);

    if (text === null || (text && hasForbiddenCharacters(text))) {
      errors[name] = `${FIELD_LABELS[name]} contient des caractères non autorisés.`;
      continue;
    }

    values[name] = text || null;
  }

  const checkPattern = (name: ContactFieldName, pattern: RegExp, maxLength: number) => {
    const value = values[name];
    if (!value || errors[name]) return;
    if (value.length > maxLength) {
      errors[name] = `${FIELD_LABELS[name]} doit contenir ${maxLength} caractères maximum.`;
    } else if (!pattern.test(value)) {
      errors[name] = `${FIELD_LABELS[name]} contient des caractères non autorisés.`;
    }
  };

  checkPattern('firstName', NAME_PATTERN, MAX_NAME_LENGTH);
  checkPattern('lastName', NAME_PATTERN, MAX_NAME_LENGTH);
  checkPattern('postName', NAME_PATTERN, MAX_NAME_LENGTH);
  checkPattern('commune', LABEL_PATTERN, MAX_NAME_LENGTH);
  checkPattern('businessName', LABEL_PATTERN, MAX_BUSINESS_NAME_LENGTH);

  if (values.email && !errors.email) {
    values.email = values.email.toLowerCase();
    if (values.email.length > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.test(values.email)) {
      errors.email = 'L’adresse e-mail est invalide.';
    }
  }

  if (values.postalCode && !errors.postalCode) {
    if (market !== 'BE') {
      values.postalCode = null;
    } else if (!BELGIAN_POSTAL_CODE_PATTERN.test(values.postalCode)) {
      errors.postalCode = 'Le code postal belge doit contenir 4 chiffres.';
    }
  }

  if (values.whatsappNumber && !errors.whatsappNumber) {
    values.whatsappNumber = values.whatsappNumber.replace(/[ .()/-]/g, '');
    if (!E164_PATTERN.test(values.whatsappNumber)) {
      errors.whatsappNumber = 'Le numéro WhatsApp doit être au format international, par exemple +243990000001.';
    }
  }

  if (values.preferredLanguage && !errors.preferredLanguage &&
      !CONTACT_LANGUAGES[market].includes(values.preferredLanguage)) {
    errors.preferredLanguage = 'Langue non proposée pour votre pays.';
  }

  if (values.accountType && !errors.accountType &&
      !(ACCOUNT_TYPES as readonly string[]).includes(values.accountType)) {
    errors.accountType = 'Type de compte invalide.';
  }

  // A shop name only makes sense for a business account.
  if (values.accountType !== 'business') values.businessName = errors.businessName ? values.businessName : null;

  for (const name of REQUIRED_CONTACT_FIELDS[market]) {
    if (!values[name] && !errors[name]) errors[name] = `${FIELD_LABELS[name]} est obligatoire.`;
  }

  if (Object.keys(errors).length > 0) {
    throw new BadRequestException({
      code: 'CONTACT_INVALID',
      fieldErrors: errors,
      message: Object.values(errors)[0],
    });
  }

  return values;
}
