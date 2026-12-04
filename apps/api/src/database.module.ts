import { Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createDatabase } from '@tender/database';

export const DATABASE = Symbol('database');

@Injectable()
class DatabaseLifecycle implements OnApplicationShutdown {
  constructor(@Inject(DATABASE) private readonly database: ReturnType<typeof createDatabase>) {}

  async onApplicationShutdown() {
    await this.database.close();
  }
}

@Module({
  exports: [DATABASE],
  providers: [
    {
      provide: DATABASE,
      useFactory: () => {
        if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
        return createDatabase(process.env.DATABASE_URL);
      },
    },
    DatabaseLifecycle,
  ],
})
export class DatabaseModule {}
