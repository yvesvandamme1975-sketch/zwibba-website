import 'reflect-metadata';

import { writeFileSync } from 'node:fs';

import { PrismaService } from '../src/database/prisma.service';
import {
  assertExportPurpose,
  buildConsentedContactsCsv,
  currentGrants,
  EXPORT_USER_SELECT,
} from '../src/profile/contact-export';

/**
 * Exports the contacts whose CURRENT consent covers the requested purpose.
 *
 *   tsx scripts/export-consented-contacts.ts --purpose marketing --out contacts.csv
 *   tsx scripts/export-consented-contacts.ts --purpose partner_sharing --country BE --out partner.csv
 *
 * A withdrawn consent removes the contact from the next export. Nothing is
 * printed but the count: the file holds personal data, keep it out of Git,
 * chat and e-mail attachments, and delete it once it has been used.
 */

function readFlag(argv: string[], name: string) {
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
}

async function main() {
  const argv = process.argv.slice(2);
  const purpose = assertExportPurpose(readFlag(argv, '--purpose'));
  const countryCode = readFlag(argv, '--country');
  const out = readFlag(argv, '--out');

  if (!out) throw new Error('Missing --out FILE.');
  if (countryCode && !['BE', 'CD'].includes(countryCode)) throw new Error('Unknown --country. Use BE or CD.');

  const prisma = new PrismaService();
  await prisma.$connect();

  try {
    const consents = await prisma.contactConsent.findMany({
      select: { createdAt: true, granted: true, policyVersion: true, purpose: true, userId: true },
      where: { purpose },
    });
    const userIds = [...currentGrants(consents, purpose).keys()];
    const users = await prisma.user.findMany({ select: EXPORT_USER_SELECT, where: { id: { in: userIds } } });
    const { count, csv } = buildConsentedContactsCsv({ consents, countryCode, purpose, users });

    // Owner-only file: the export is personal data.
    writeFileSync(out, csv, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    console.log(JSON.stringify({ count, out, purpose, countryCode: countryCode ?? 'all' }));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
