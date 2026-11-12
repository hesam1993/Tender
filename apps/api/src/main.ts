import 'dotenv/config';
import { createApplication } from './application.js';
async function bootstrap() {
  const app = await createApplication();
  await app.listen(Number(process.env.PORT ?? 3001), process.env.HOST ?? '127.0.0.1');
}
void bootstrap();
