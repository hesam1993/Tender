import { createDatabase } from '@tender/database';
import { insertMockVenues } from './venue-catalog.fixture.mjs';

if (process.env.NODE_ENV !== 'development' || !process.env.DATABASE_URL) {
  throw new Error('Venue fixtures require NODE_ENV=development and a local DATABASE_URL.');
}

const url = new URL(process.env.DATABASE_URL);
if (
  !['postgres:', 'postgresql:'].includes(url.protocol) ||
  !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
  process.env.PGHOSTADDR ||
  [...url.searchParams.keys()].some((key) => /^(?:host|hostaddr|connectionString)$/i.test(key))
) {
  throw new Error('Venue fixtures can only target a local PostgreSQL database.');
}

const database = createDatabase(url.toString());
try {
  await insertMockVenues(database);
  console.log('Mock tennis venues are available in the local development catalog.');
} finally {
  await database.close();
}
