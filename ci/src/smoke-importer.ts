// SPDX-License-Identifier: AGPL-3.0-only
// AOT smoke test of the importer (solution design §9 CI step 6): runs the published binary as Lambda does, tells it
// that a file has arrived and checks that it reads the file and saves its rows for review. Then it asks for exchange rates.
//
//   node ci/src/smoke-importer.ts [--lambda-image] <path-to-binary>     (see lambda-sandbox.ts)
//
// Stand-ins answer for the Data API, S3 and the ECB. SpendTracker.IntegrationTests runs the same SQL on real MySQL.

import { fileURLToPath } from 'node:url';
import { runInLambda, type ServiceAnswer, type ServiceRequest } from './lambda-sandbox.ts';

/** The importer's own settings. The names must be exactly those the App stack gives the Lambda. */
export const importerEnvironment: Readonly<Record<string, string>> = {
  BaseCurrency: 'AUD',
  ExchangeRates__Folder: '{stand-in}/ecb/',
  Database__ResourceArn: 'arn:aws:rds:us-east-1:000000000000:cluster:smoke-test',
  Database__SecretArn: 'arn:aws:secretsmanager:us-east-1:000000000000:secret:smoke-test',
  Database__Name: 'spend_tracker',
  Imports__Bucket: 'smoke-test',
};

const file = 'Date;Details;Amount\r\n31.01.2026;"Näidis; Grocer";-1.054,20\r\n';
const format = {
  ...{ encoding: 'utf-8', delimiter: ';', quote: '"', skipLines: 0, hasHeader: true, dateFormat: 'd.M.yyyy' },
  ...{ decimalSeparator: ',', thousandsSeparator: '.' },
  columns: {
    ...{ date: 0, description: [1], currency: null, balance: null, reference: null },
    amount: { mode: 'signed', amount: 2, invert: false, debit: null, credit: null, indicator: null, debitValue: null, creditValue: null },
  },
};
const expectedRow = { date: '2026-01-31', raw: 'Näidis; Grocer', norm: 'NÄIDIS; GROCER', amount: '-1054.20' };

const rates = `<?xml version="1.0" encoding="UTF-8"?>
<gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref">
<Cube><Cube time="2026-12-31"><Cube currency="AUD" rate="1.6330"/></Cube></Cube></gesmes:Envelope>`;
const expectedRates = [
  { currency: 'EUR', date: '2026-12-31', rate: '1' },
  { currency: 'AUD', date: '2026-12-31', rate: '1.6330' },
];

const rows = (row: Readonly<Record<string, string | number | null>>): ServiceAnswer => ({
  status: 200,
  body: {
    columnMetadata: Object.keys(row).map((label) => ({ label, name: label })),
    records: [Object.values(row).map((v) => (v === null ? { isNull: true } : typeof v === 'number' ? { longValue: v } : { stringValue: v }))],
  },
});

async function main(args: readonly string[]): Promise<void> {
  let received = false;
  let inserted: unknown;
  let ready = false;
  let committed = 0;
  let savedRates: unknown;
  let converted = false;

  const execute = (sql: string, parameters: readonly { value: { stringValue?: string } }[]): ServiceAnswer => {
    if (/^SELECT b\.status/.test(sql)) return rows({ status: 'awaiting_upload', file_version: null });
    if (/SET b\.status = 'reading'/.test(sql)) received = true;
    if (/^SELECT b\.account_id/.test(sql)) return rows({ account_id: 7, currency: 'EUR', file_version: 'v1', format: JSON.stringify(format) });
    if (/^SELECT status/.test(sql)) return rows({ status: 'reading' });
    if (/^INSERT INTO transactions/.test(sql)) {
      inserted = JSON.parse(parameters.find((p) => p.value.stringValue?.startsWith('['))?.value.stringValue ?? 'null');
    }
    if (/^SELECT MAX\(rate_date\)/.test(sql)) return rows({ latest: null });
    if (/^SELECT MIN\(n\.date\)/.test(sql)) return rows({ first_change: '2026-12-31' });
    if (/^INSERT INTO fx_rates/.test(sql)) savedRates = JSON.parse(parameters[0]?.value.stringValue ?? 'null');
    if (/^UPDATE transactions t\s+LEFT JOIN/.test(sql)) converted = true;
    if (/SET status = 'ready_for_review'/.test(sql)) ready = true;
    return { status: 200, body: { numberOfRecordsUpdated: 1, records: [], columnMetadata: [] } };
  };

  await runInLambda({
    args,
    environment: importerEnvironment,
    events: () => [
      {
        ...{ version: '0', source: 'aws.s3', 'detail-type': 'Object Created' },
        detail: { version: '0', bucket: { name: 'smoke-test' }, object: { key: 'imports/42/source.csv', size: file.length, 'version-id': 'v1' } },
      },
      { refreshRates: true },
    ],
    onServiceRequest: ({ method, path, body }: ServiceRequest) => {
      if (path === '/BeginTransaction') return { status: 200, body: { transactionId: 'smoke-test' } };
      if (path === '/CommitTransaction') {
        committed += 1;
        return { status: 200, body: { transactionStatus: 'Transaction Committed' } };
      }
      if (path === '/Execute') {
        const { sql, parameters } = JSON.parse(body) as { sql: string; parameters: { value: { stringValue?: string } }[] };
        return execute(sql, parameters);
      }
      if (method === 'GET' && /imports\/42\/source\.csv\?.*versionId=v1/.test(path)) return { status: 200, text: file };
      // No rates are stored yet, so it asks for the whole history.
      if (method === 'GET' && path === '/ecb/eurofxref-hist.xml') return { status: 200, text: rates, headers: { 'content-type': 'text/xml' } };
      return { status: 400, body: { message: 'unexpected request' } };
    },
    onResult: () => undefined,
  });

  const [row] = (inserted ?? []) as Record<string, unknown>[];
  const wrong = Object.entries(expectedRow).filter(([name, value]) => row?.[name] !== value).map(([name]) => name);
  if (!received || !ready || committed !== 3) throw new Error('the importer did not take the import to review');
  if (wrong.length > 0) throw new Error(`the importer saved the wrong ${wrong.join(', ')}`);
  console.log('ok   read an uploaded file and saved its rows for review');
  if (JSON.stringify(savedRates) !== JSON.stringify(expectedRates) || !converted) throw new Error('the importer did not save the exchange rates');
  console.log('ok   fetched exchange rates and converted transactions');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main(process.argv.slice(2));
}
