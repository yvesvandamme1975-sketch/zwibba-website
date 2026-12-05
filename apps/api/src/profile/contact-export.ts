import { CONSENT_PURPOSES, type ConsentPurpose } from './contact-consent';

// The only supported way to take contacts out of the database for marketing
// or for a partner. A contact is exported only when the latest decision for
// the requested purpose is a grant. Use this instead of ad-hoc SQL.

export const EXPORT_COLUMNS = [
  'lastName', 'postName', 'firstName', 'phoneNumber', 'whatsappNumber', 'email',
  'city', 'commune', 'postalCode', 'countryCode', 'preferredLanguage',
  'accountType', 'businessName', 'consentAt', 'consentPolicyVersion',
] as const;

type ExportConsentRow = {
  createdAt: Date;
  granted: boolean;
  policyVersion: string;
  purpose: string;
  userId: string;
};

type ExportUser = {
  accountType?: string | null;
  area?: string | null;
  businessName?: string | null;
  commune?: string | null;
  countryCode?: string | null;
  email?: string | null;
  firstName?: string | null;
  id: string;
  lastName?: string | null;
  phoneNumber: string;
  postName?: string | null;
  postalCode?: string | null;
  preferredLanguage?: string | null;
  whatsappNumber?: string | null;
};

export const EXPORT_USER_SELECT = {
  accountType: true, area: true, businessName: true, commune: true, countryCode: true,
  email: true, firstName: true, id: true, lastName: true, phoneNumber: true,
  postName: true, postalCode: true, preferredLanguage: true, whatsappNumber: true,
} as const;

export function assertExportPurpose(value: unknown): ConsentPurpose {
  if (!(CONSENT_PURPOSES as readonly unknown[]).includes(value)) {
    throw new Error(`Unknown purpose. Use one of: ${CONSENT_PURPOSES.join(', ')}.`);
  }
  return value as ConsentPurpose;
}

// Latest decision per user for one purpose; only current grants are kept.
export function currentGrants(rows: ExportConsentRow[], purpose: ConsentPurpose) {
  const latest = new Map<string, ExportConsentRow>();

  for (const row of rows) {
    if (row.purpose !== purpose) continue;
    const known = latest.get(row.userId);
    if (!known || row.createdAt.getTime() > known.createdAt.getTime()) latest.set(row.userId, row);
  }

  return new Map([...latest].filter(([, row]) => row.granted === true));
}

// Spreadsheet formula injection guard. International phone numbers keep their "+".
function csvCell(value: unknown) {
  let text = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text) && !/^\+\d+$/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function buildConsentedContactsCsv({
  consents,
  countryCode,
  purpose,
  users,
}: {
  consents: ExportConsentRow[];
  countryCode?: string;
  purpose: ConsentPurpose;
  users: ExportUser[];
}) {
  const grants = currentGrants(consents, purpose);
  const lines = [EXPORT_COLUMNS.join(',')];
  let count = 0;

  for (const user of [...users].sort((a, b) => a.id.localeCompare(b.id))) {
    const grant = grants.get(user.id);
    if (!grant) continue;
    if (countryCode && user.countryCode !== countryCode) continue;
    count += 1;
    lines.push([
      user.lastName, user.postName, user.firstName, user.phoneNumber, user.whatsappNumber, user.email,
      user.area, user.commune, user.postalCode, user.countryCode, user.preferredLanguage,
      user.accountType, user.businessName, grant.createdAt.toISOString(), grant.policyVersion,
    ].map(csvCell).join(','));
  }

  return { count, csv: `${lines.join('\n')}\n` };
}
